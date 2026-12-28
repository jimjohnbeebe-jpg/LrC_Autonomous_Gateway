import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // Whole simulated sessions with real image work: nine took just over the default 5 s with two shards side by side
    // on Jim's PC [handle: `npm test -w engine -- --shard=1/2` and `2/2`, 2026-12-28], and a CI runner is slower [inference].
    testTimeout: 30_000,
  },
});
