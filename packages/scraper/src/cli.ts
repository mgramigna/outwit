import { Layer } from "effect";
import { Command } from "effect/cli";
import { SecureRandom } from "effect/crypto";
import { RevisionCacheLive } from "./cache.ts";
import { addSeasonCommand } from "./commands/add-season.ts";
import { buildCommand } from "./commands/build.ts";
import { fetchCommand } from "./commands/fetch.ts";
import { inspectCommand } from "./commands/inspect.ts";
import { updateCommand } from "./commands/update.ts";
import { SCRAPER_VERSION, ScraperConfigLive, WikiPolicyLive } from "./config.ts";
import { HtmlParserLive } from "./html/parser.ts";
import { LedgerLive } from "./ledger.ts";
import { ManifestsLive } from "./manifest.ts";
import { OverridesLive } from "./overrides/service.ts";
import { SurvivoRClientLive } from "./survivor/client.ts";
import { WikiClientLive } from "./wiki/client.ts";

export const scraperCommand = Command.make("scraper").pipe(
  Command.withDescription("Survivor wiki scraper CLI for Outwit"),
  Command.withSubcommands([
    addSeasonCommand,
    fetchCommand,
    updateCommand,
    buildCommand,
    inspectCommand,
  ]),
);

// Needs ScraperConfig and WikiPolicy, so tests can supply a policy whose limits (such as the 30 s
// backoff cap) are reachable within three attempts. Leaves out SurvivoRClient, which tests replace
// with a fake so no test reaches GitHub.
export const ScraperServicesLive = Layer.mergeAll(
  WikiClientLive,
  ManifestsLive,
  LedgerLive,
  OverridesLive,
  RevisionCacheLive,
  HtmlParserLive,
  SecureRandom.layerWebCrypto,
);

export const ScraperLive = Layer.mergeAll(ScraperServicesLive, SurvivoRClientLive).pipe(
  Layer.provideMerge(ScraperConfigLive),
  Layer.provide(WikiPolicyLive),
);

export const runScraperCli = Command.runWith(scraperCommand, {
  version: SCRAPER_VERSION,
});
