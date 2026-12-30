import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  server: {
    port: 5173,
    // changeOrigin rewrites Host to 127.0.0.1:7878, which the server's host guard expects.
    proxy: {
      "/api": { target: "http://127.0.0.1:7878", changeOrigin: true },
      "/ws": { target: "ws://127.0.0.1:7878", ws: true, changeOrigin: true },
    },
  },
});
