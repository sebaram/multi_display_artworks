import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
const backend = process.env.BACKEND_URL || "http://127.0.0.1:8000";
export default defineConfig({
  plugins: [react()],
  // The webcam worker loads MediaPipe as a module.
  worker: { format: "es" },
  // Found only when the webcam starts otherwise, and the development server then reloads the page.
  optimizeDeps: { include: ["@mediapipe/tasks-vision"] },
  build: {
    rollupOptions: {
      input: {
        main: resolve("index.html"),
        lamPreview: resolve("lam-preview.html"),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      ...Object.fromEntries(
        [
          "/api",
          "/room/",
          "/socket.io",
          "/static",
          "/stream",
          "/visitor-capability",
          "/camera-data",
          "/get-cameras",
          "/marker",
          "/ar-companion/status",
          "/llm",
          "/whisper",
          "/ar/",
          "/gesture-mark/api",
          "/gesture-mark/events",
          "/gesture-mark/stream",
        ].map((path) => [
          path,
          { target: backend, changeOrigin: false, ws: true },
        ]),
      ),
      "^/wall(?:\\?|$)": {
        target: backend,
        changeOrigin: false,
        bypass(request) {
          if (request.method !== "HEAD") return request.url;
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    include: ["tests/unit/**/*.test.{ts,tsx}"],
    setupFiles: ["./tests/unit/setup.ts"],
  },
});
