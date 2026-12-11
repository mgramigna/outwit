import { defineConfig } from "vitest/config";

// `bun run test:corpus`: the opt-in full-corpus regression (#46, #78), kept out of `bun run check`.
export default defineConfig({
  test: {
    name: "scraper-corpus",
    root: import.meta.dirname,
    environment: "node",
    include: ["test/corpus/**/*.test.ts"],
    // The default reporter hides a skipped test's note, which says what cache is missing.
    reporters: ["verbose"],
    // Rebuilding every Season from the cache takes far longer than a unit test.
    testTimeout: 30 * 60 * 1000,
  },
});
