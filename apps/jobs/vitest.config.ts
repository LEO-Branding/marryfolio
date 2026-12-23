import { defineConfig } from "vitest/config";

// Files run one at a time: the int tests share one database, and the demo wedding slug and guest tokens are global,
// so reset-demo.int.test.ts and the seed-demo tests would otherwise fight over who holds them.
// The demo int tests purge and seed two tenants (with password hashing) per test; a CI runner needs well over the
// 5 s default for that, like the 15 s the other packages set.
export default defineConfig({
  test: { environment: "node", fileParallelism: false, testTimeout: 30_000, hookTimeout: 30_000 },
});
