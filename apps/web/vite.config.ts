import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 静的ホスティングのどの階層に置いても動くよう、相対パスで出力する
export default defineConfig({
  base: "./",
  plugins: [react()],
  server: { port: 5173 },
  build: { chunkSizeWarningLimit: 1500 },
});
