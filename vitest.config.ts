import { defineConfig } from "vitest/config";

// 画面テスト(apps/web/e2e)は Playwright で実行するので、ここでは対象にしない
export default defineConfig({ test: { include: ["packages/**/test/**/*.test.ts"] } });
