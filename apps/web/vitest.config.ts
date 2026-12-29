import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    // Pure code in src/lib and src/modules, route handler and action tests beside them in src/app, and server-rendered
    // component markup tests in src/components.
    include: ["src/lib/**/*.test.{ts,tsx}", "src/i18n/**/*.test.ts", "src/modules/**/*.test.{ts,tsx}", "src/app/**/*.test.ts", "src/components/**/*.test.tsx"],
    passWithNoTests: false,
  },
});
