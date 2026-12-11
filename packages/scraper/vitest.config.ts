import { configDefaults, defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "scraper",
    environment: "node",
    include: ["test/**/*.test.ts"],
    // The full-corpus regression is opt-in (`bun run test:corpus`, vitest.corpus.config.ts).
    exclude: [...configDefaults.exclude, "test/corpus/**"],
  },
});
