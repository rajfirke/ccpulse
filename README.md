# ccpulse

**Workspace-first monitor for Claude Code sessions.** See which folders have live
sessions, which ones are waiting on you, and what each workspace has used, from the
terminal or a local web UI. Everything runs on your machine. Nothing is sent anywhere.

- **CLI:** `status`, `top`, `watch`, `sessions`, `show`, `stats`, `search`, `resume`
- **Web UI:** `serve` → http://127.0.0.1:7878. Workspace tree, live feed, session detail, stats, and transcript search.

## Features

- **Live state per session:** `busy`, `idle`, `needs input`, or `ended`. Liveness is checked against the real process.
- **Workspace grouping:** git repos (worktrees collapse into their main repo), parent folders you choose, and `.code-workspace` files.
- **Agents fanned out:** every subagent a session launched, with its type, model, tokens, cost, run time, and a timeline of when each one ran.
- **Every prompt you typed,** in full and in order, with copy buttons. Tool results are not counted as prompts.
- **Cost per model:** each message is priced with the model it used, so a session that switched models adds up correctly. Models with no price show `n/a` rather than a guess.
- **Session IDs** wrap instead of clipping, and copy on click.
- **Usage per workspace:** tokens, prompts, tool calls, and cost.
- **Full-text search** across every transcript.
- **Live updates:** the web UI pushes changes over WebSocket, with no refresh.
- **Read-only** on `~/.claude`. The one optional write, hook install, is reversible (see below).

## Requirements

- macOS for notifications and `resume` (they use AppleScript). Core and the web UI are portable.
- Node.js 22.13 or newer. Uses the built-in `node:sqlite`, so there are no native dependencies.
- Claude Code, which writes sessions to `~/.claude/projects`.

## Install

```bash
git clone https://github.com/rajfirke/ccpulse.git
cd ccpulse
npm install
npm run build
npm run ccpulse -- status
```

Optional, for a global `ccpulse` command: `npm link -w packages/cli`.

## Usage

| Command | What it shows |
|---|---|
| `ccpulse status` | Workspace tree with live sessions (default). `--all` shows everything. |
| `ccpulse top` | Live view that updates as sessions change. `q` quits. |
| `ccpulse watch` | Logs state changes and sends macOS notifications when a session finishes or needs input. `--no-notify` to log only. |
| `ccpulse sessions` | Session table. `--json`, `--workspace <name>`, `--all`. |
| `ccpulse show <id>` | One session's details, cost by model, and its last turns. Id prefixes work. |
| `ccpulse agents <id>` | The agents a session fanned out, with each one's model, tokens, cost, and run time. `--json` for scripts. |
| `ccpulse prompts <id>` | Every prompt you typed in a session, in full. `--json` for scripts. |
| `ccpulse stats` | Usage by workspace. `--days N`. |
| `ccpulse search <text>` | Full-text search across transcripts. |
| `ccpulse resume <id>` | Opens Terminal in the session's folder and resumes it. `--print` shows the command without running it. |
| `ccpulse serve` | Starts the web UI on 127.0.0.1:7878. `--port N` to change it. |
| `ccpulse config` | Shows the config, or changes it with `--add-root`, `--remove-root`, `--add-workspace`. |

## Needs-input alerts (optional hooks)

Without hooks, everything works except the precise "needs input" state. With hooks,
ccpulse knows when Claude is blocked on a permission or question.

```bash
npm run ccpulse -- hooks install --dry-run   # preview the change
npm run ccpulse -- hooks install             # apply it
npm run ccpulse -- hooks uninstall           # remove it
```

**What install changes, and what it guarantees:**

- It adds one entry per event (`Notification`, `Stop`, `SessionStart`, `SessionEnd`) to `~/.claude/settings.json`. Each command contains the marker `ccpulse-hook`.
- It does not touch your other hooks or settings. The rest of the file is preserved.
- It backs up the file to `~/.config/ccpulse/backups/` before each change, then writes atomically (temp file plus rename), so Claude Code never reads a half-written file.
- Every hook command ends in `|| true`, prints nothing, and exits 0. A hook can't interrupt or error a Claude Code session, even if the repo moved or Node was upgraded.
- Uninstall removes only the `ccpulse-hook` entries.

The hook commands use absolute paths. If you move the repo or upgrade Node, re-run `hooks install`.

## How it works

| Need | Source (read-only) |
|---|---|
| Which sessions are running, busy or idle | `~/.claude/sessions/<pid>.json`, checked with `kill -0` |
| Transcript, tokens, tools, model, branch | `~/.claude/projects/<dir>/<session>.jsonl`, indexed incrementally |
| Subagent usage | `<session>/subagents/*.jsonl`, folded into the parent session |
| "Needs input" | Hook events, opt-in (see above) |

The index is a SQLite file in `~/.cache/ccpulse/`, one per Claude config root. Re-indexing only reads files whose size or mtime changed. Assistant turns are deduplicated by message id, so streamed duplicates aren't counted twice.

**Live states:** `busy` · `idle` · `needs input` (a blocking prompt fired and the transcript hasn't been written since) · `ended`.

**Workspaces:** a session groups under its git root (worktrees collapse into the main repo), under a parent folder you configure, or under a `.code-workspace` file. Anything else groups by its own folder.

## Configuration

`~/.config/ccpulse/config.json`. Every key is optional.

```json
{
  "workspaceRoots": ["~/Documents/clients"],
  "codeWorkspaces": ["~/work/team.code-workspace"],
  "pricingOverrides": {
    "my-model": { "inputPerMTok": 1, "outputPerMTok": 2 }
  },
  "notifications": true,
  "port": 7878
}
```

`pricingOverrides` match model names by substring. Prices are USD per million tokens.

## Cost

Cost uses only known prices: a built-in table for Claude models plus your overrides. A model with no price shows `n/a`, never a guess. This keeps custom or gateway model names from showing wrong numbers. Add a model under `pricingOverrides` to get its cost.

Each message is priced with the model it used, so a session that switched models adds up correctly. Subagents are priced the same way. The drawer's **Cost by model** table shows the breakdown, and a `*` marks a total that leaves out a model with no price.

## Privacy and security

- Nothing leaves your machine: no telemetry and no network calls. Transcripts stay local.
- The server listens on `127.0.0.1` only. It also rejects any request whose `Host` header isn't localhost, which blocks DNS-rebinding attacks from web pages.
- `resume` only accepts UUID session ids and shell-quotes the folder path.
- The server has no login. It is safe because of the localhost binding and the host check. Don't expose the port.

## Development

```bash
npm test              # core unit tests: parser, workspaces, pricing, indexer, hooks, attention state
npm run typecheck     # strict TypeScript across packages
npm run test:e2e      # live path in an isolated temp environment: state, WebSocket, needs-input, hooks
npm run dev:ui        # Vite dev server, proxies /api and /ws to :7878
```

Layout: `packages/core` (indexing, state, workspaces, hooks), `packages/cli`,
`packages/server` (Fastify and WebSocket), and `packages/ui` (React and Vite).

## Known limits

- macOS first. Notifications and `resume` depend on AppleScript.
- Workspace grouping is by folder and git root. Unusual layouts may need a `workspaceRoots` or `.code-workspace` entry.
- `resume` opens a new Terminal window, so it's covered by manual testing only.
- Hooks apply to sessions started after install. Claude Code may need a restart, or a `/hooks` review, to pick them up.

## License

MIT. See [LICENSE](LICENSE).
