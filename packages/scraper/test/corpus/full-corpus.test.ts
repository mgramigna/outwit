import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import {
  CorpusOutcome,
  corpusPathsFromConfig,
  formatCorpusOutcome,
  runCorpusRegression,
  ScraperConfig,
  ScraperConfigLive,
} from "../../src/index.ts";

// Opt-in: `bun run test:corpus` (vitest.corpus.config.ts); `bun run check` never runs it. Paths come
// from ScraperConfig, so the OUTWIT_* variables can point it at another corpus or cache.
describe("full-corpus regression (#46, #78)", () => {
  it("rebuilds every manifested Season from the cache and reproduces the committed data/ and seed byte for byte", async (ctx) => {
    const outcome = await Effect.gen(function* () {
      const config = yield* ScraperConfig;

      return yield* runCorpusRegression(corpusPathsFromConfig(config));
    }).pipe(
      Effect.scoped,
      Effect.provide(ScraperConfigLive.pipe(Layer.provideMerge(NodeServices.layer))),
      Effect.runPromise,
    );

    const message = formatCorpusOutcome(outcome);

    if (CorpusOutcome.$is("Skipped")(outcome)) {
      ctx.skip(message);
    }

    expect(outcome._tag, message).toBe("Reproduced");

    await ctx.annotate(message);
  });
});
