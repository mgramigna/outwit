import { BunHttpClient, BunRuntime, BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { Command } from "effect/cli";
import { scraperCommand, ScraperLive } from "./cli.ts";
import { SCRAPER_VERSION } from "./config.ts";

const MainLayer = ScraperLive.pipe(
  Layer.provideMerge(BunServices.layer),
  // fetch follows HTTP redirects itself by default, which would send an unpaced request without
  // maxlag to wherever the wiki points. A redirect instead surfaces as a non-2xx response and aborts.
  Layer.provide(BunHttpClient.layerOptions({ redirect: "manual" })),
);

const program = Command.run(scraperCommand, {
  version: SCRAPER_VERSION,
}).pipe(Effect.provide(MainLayer));

BunRuntime.runMain(program);
