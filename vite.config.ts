import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // В разработке запросы /api уходят на сервер UniTOU (server/, порт 8000).
  server: { proxy: { "/api": "http://127.0.0.1:8000" } },
});
