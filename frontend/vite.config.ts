import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const BACKEND = process.env.VITE_DEV_BACKEND || "http://127.0.0.1:8012";
const proxied = ["/auth", "/resident", "/household", "/rooms", "/iot", "/analytics", "/host", "/simulation", "/public", "/health", "/ws", "/docs", "/openapi.json"];

// Browser page loads (Accept: text/html) must reach the React router, not the API.
// This keeps /host/login and /host/dashboard refreshable in dev, matching vercel.json rewrites.
function isPageNavigation(req: { headers: Record<string, string | string[] | undefined> }) {
  const accept = req.headers.accept;
  const value = Array.isArray(accept) ? accept.join(",") : accept || "";
  return value.includes("text/html");
}

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: Object.fromEntries(
      proxied.map((path) => [
        path,
        {
          target: BACKEND,
          changeOrigin: true,
          ws: path === "/ws",
          bypass: (req: { headers: Record<string, string | string[] | undefined> }) =>
            path === "/ws" ? undefined : isPageNavigation(req) ? "/index.html" : undefined,
        },
      ])
    ),
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
});
