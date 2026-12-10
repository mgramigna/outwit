import { BunHttpClient, BunRuntime, BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { Command } from "effect/cli";
import { scraperCommand, ScraperLive } from "./cli.ts";
import { SCRAPER_VERSION } from "./config.ts";

const MainLayer = ScraperLive.pipe(
  Layer.provideMerge(BunServices.layer),
  Layer.provide(BunHttpClient.layer),
);

const program = Command.run(scraperCommand, {
  version: SCRAPER_VERSION,
}).pipe(Effect.provide(MainLayer));

BunRuntime.runMain(program);
