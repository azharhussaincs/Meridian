import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  server: {
    port: 5180,
    strictPort: true,
    proxy: { "/api": process.env.API_URL ?? "http://127.0.0.1:8010" },
  },
  build: { chunkSizeWarningLimit: 700 },
  test: { environment: "jsdom", setupFiles: "./src/test/setup.ts", testTimeout: 20_000, include: ["src/**/*.test.{ts,tsx}"] },
});
