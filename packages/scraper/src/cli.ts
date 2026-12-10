import { Layer } from "effect";
import { Command } from "effect/cli";
import { RevisionCacheLive } from "./cache.ts";
import { addSeasonCommand } from "./commands/add-season.ts";
import { fetchCommand } from "./commands/fetch.ts";
import { SCRAPER_VERSION, ScraperConfigLive } from "./config.ts";
import { ManifestsLive } from "./manifest.ts";
import { WikiClientLive } from "./wiki/client.ts";

export const scraperCommand = Command.make("scraper").pipe(
  Command.withDescription("Survivor wiki scraper CLI for Outwit"),
  Command.withSubcommands([addSeasonCommand, fetchCommand]),
);

const ScraperServicesLive = Layer.mergeAll(WikiClientLive, ManifestsLive, RevisionCacheLive);

export const ScraperLive = ScraperServicesLive.pipe(Layer.provide(ScraperConfigLive));

export const runScraperCli = Command.runWith(scraperCommand, {
  version: SCRAPER_VERSION,
});
