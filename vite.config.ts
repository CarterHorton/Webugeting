import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The React app lives in web/. In development, /api is proxied to `wrangler dev`
// for the API worker (default port 8787) so cookies stay same-origin.
export default defineConfig({
  root: "web",
  plugins: [react()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", ws: true, changeOrigin: false },
    },
  },
});
