import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    // Pure code in src/lib and src/modules, API route handler tests (auth/repo/storage mocked) and server-rendered
    // component markup tests in src/components; pages are not unit-tested.
    include: ["src/lib/**/*.test.{ts,tsx}", "src/i18n/**/*.test.ts", "src/modules/**/*.test.{ts,tsx}", "src/app/api/**/*.test.ts", "src/app/**/actions.test.ts", "src/components/**/*.test.tsx"],
    passWithNoTests: false,
  },
});
