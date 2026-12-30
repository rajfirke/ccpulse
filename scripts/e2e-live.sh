#!/bin/bash
# End-to-end test of the live path in an isolated environment.
# Uses a temporary CLAUDE_CONFIG_DIR and XDG dirs, so your real ~/.claude is never touched.
# Requires a build first: npm run build
set -u

REPO="$(cd "$(dirname "$0")/.." && pwd)"
CLI="$REPO/packages/cli/dist/index.js"
PORT="${CCPULSE_E2E_PORT:-7879}"
if [ ! -f "$CLI" ]; then
  echo "build first: npm run build"
  exit 1
fi

T=$(mktemp -d "${TMPDIR:-/tmp}/ccpulse-e2e.XXXXXX")
export CLAUDE_CONFIG_DIR="$T/claude" XDG_CACHE_HOME="$T/cache" XDG_CONFIG_HOME="$T/config"
mkdir -p "$T/claude/projects/-tmp-demo" "$T/claude/sessions" "$T/cache" "$T/config"
SID="11111111-2222-3333-4444-555555555555"
FAILS=0
pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; FAILS=$((FAILS + 1)); }

# 1. A transcript for a session in a temp project
node -e '
const fs = require("fs");
const [file, sid] = process.argv.slice(1);
const now = new Date().toISOString();
const lines = [
  { type: "user", cwd: "/tmp/demo", sessionId: sid, timestamp: now, message: { role: "user", content: "hi there" } },
  { type: "assistant", cwd: "/tmp/demo", sessionId: sid, timestamp: now,
    message: { id: "m1", model: "claude-sonnet-4-5", usage: { input_tokens: 5, output_tokens: 7 }, content: [{ type: "text", text: "hello" }] } },
];
fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
' "$T/claude/projects/-tmp-demo/$SID.jsonl" "$SID"

# 2. A live session backed by a real process we own
sleep 600 & SPID=$!
node -e '
const fs = require("fs");
const [file, pid, sid] = process.argv.slice(1);
fs.writeFileSync(file, JSON.stringify({ pid: +pid, sessionId: sid, cwd: "/tmp/demo", status: "busy", name: "e2e demo", startedAt: Date.now(), version: "2.1.358" }));
' "$T/claude/sessions/$SPID.json" "$SPID" "$SID"

# 3. Server on a temp port
node "$CLI" serve --port "$PORT" > "$T/serve.log" 2>&1 & SRV=$!
sleep 2

state_of() {
  curl -s "localhost:$PORT/api/live" | node -e '
    let d = ""; process.stdin.on("data", (c) => (d += c)).on("end", () => {
      const l = JSON.parse(d).find((x) => x.sessionId === process.argv[1]);
      console.log(l ? l.state : "missing");
    });' "$SID"
}

[ "$(state_of)" = "busy" ] && pass "registry busy is reported" || fail "registry busy (got $(state_of))"

code=$(curl -s -o /dev/null -w "%{http_code}" -H "Host: evil.example:$PORT" "localhost:$PORT/api/live")
[ "$code" = "403" ] && pass "DNS-rebinding Host header rejected (403)" || fail "rebinding guard (got $code)"

# 4. WebSocket receives a registry change (busy -> idle) without a refresh
cat > "$T/ws.mjs" <<EOF
const ws = new WebSocket("ws://127.0.0.1:$PORT/ws");
const seen = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.type === "live") {
    const l = d.live.find((x) => x.sessionId === "$SID");
    seen.push(l ? l.state : "missing");
  }
};
setTimeout(() => { console.log(seen.join(",")); process.exit(0); }, 6000);
EOF
node "$T/ws.mjs" > "$T/ws.out" 2>&1 & WSP=$!
sleep 1
node -e '
const fs = require("fs"); const f = process.argv[1];
const d = JSON.parse(fs.readFileSync(f, "utf8")); d.status = "idle"; fs.writeFileSync(f, JSON.stringify(d));
' "$T/claude/sessions/$SPID.json"
wait $WSP
grep -q "idle" "$T/ws.out" && pass "websocket pushed busy→idle without a refresh ($(cat "$T/ws.out"))" || fail "websocket push ($(cat "$T/ws.out"))"

# 5. A permission prompt fired after the last transcript write → needs-input
sleep 1.2
echo "{\"session_id\":\"$SID\",\"message\":\"Claude needs your permission to use Bash\",\"notification_type\":\"permission_prompt\"}" \
  | node "$CLI" hook Notification
sleep 1.5
[ "$(state_of)" = "needs-input" ] && pass "permission prompt → needs-input" || fail "needs-input (got $(state_of))"

# 6. Answering writes to the transcript → needs-input clears
printf '%s\n' "{\"type\":\"user\",\"sessionId\":\"$SID\",\"timestamp\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"message\":{\"role\":\"user\",\"content\":\"yes\"}}" \
  >> "$T/claude/projects/-tmp-demo/$SID.jsonl"
sleep 1.5
[ "$(state_of)" = "idle" ] && pass "transcript write clears needs-input" || fail "clear (got $(state_of))"

# 7. Index totals for the temp session (5 in, 7 out; cost from the priced sonnet model)
curl -s "localhost:$PORT/api/sessions/$SID" | node -e '
let d = ""; process.stdin.on("data", (c) => (d += c)).on("end", () => {
  const s = JSON.parse(d);
  const ok = s.usage.input === 5 && s.usage.output === 7 && s.turnCount === 1 && s.costUsd > 0;
  console.log((ok ? "PASS" : "FAIL") + ": index totals in=" + s.usage.input + " out=" + s.usage.output + " cost=" + s.costUsd);
});'

# 8. Process exits → ended
kill $SPID 2>/dev/null; wait $SPID 2>/dev/null
sleep 1
[ "$(state_of)" = "ended" ] && pass "dead process → ended" || fail "ended (got $(state_of))"

# 9. Hooks: install writes, is idempotent, uninstall is clean (temp settings only)
node "$CLI" hooks install > /dev/null
N1=$(grep -o "ccpulse-hook" "$T/claude/settings.json" | wc -l | tr -d ' ')
node "$CLI" hooks install > /dev/null
N2=$(grep -o "ccpulse-hook" "$T/claude/settings.json" | wc -l | tr -d ' ')
[ "$N1" = "4" ] && [ "$N1" = "$N2" ] && pass "hooks install: 4 events, idempotent" || fail "hooks install ($N1 then $N2)"
node "$CLI" hooks uninstall > /dev/null
! grep -q "ccpulse-hook" "$T/claude/settings.json" && pass "hooks uninstall leaves no ccpulse entries" || fail "hooks uninstall"

kill $SRV 2>/dev/null; wait $SRV 2>/dev/null
echo "---"
echo "failures: $FAILS"
rm -rf "$T"
[ "$FAILS" = "0" ]
