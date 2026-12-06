import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Same origin in dev: the API runs on :8000.
    proxy: { "/v1": process.env.API_URL ?? "http://localhost:8000" },
  },
});
