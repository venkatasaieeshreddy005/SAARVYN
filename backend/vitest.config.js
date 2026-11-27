import { defineConfig } from "vitest/config";

// API tests share one seeded test database, so files run one after another.
export default defineConfig({
  test: {
    globals: true,
    include: ["test/**/*.e2e.js"],
    globalSetup: ["./test/global-setup.js"],
    fileParallelism: false,
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 120_000,
    hookTimeout: 300_000,
  },
});
