import { PositiveInt } from "@outwit/domain";
import { Console, Effect, Schema } from "effect";
import { Argument, Command } from "effect/cli";
import { RevisionCache } from "../cache.ts";
import {
  type CacheError,
  type ExtractError,
  ManifestError,
  type Sha1MismatchError,
} from "../errors.ts";
import { PageSource, SeasonExtractedTables } from "../extract/schema.ts";
import { extractSeasonTables } from "../extract/season.ts";
import type { HtmlParser } from "../html/parser.ts";
import { Manifests } from "../manifest.ts";
import type { PageRole, SeasonManifest, SeasonManifestPage } from "../schema.ts";

const SeasonExtractedTablesToPrettyJson = Schema.fromJsonString(SeasonExtractedTables, {
  space: 2,
});

const requireManifestPage = Effect.fn("Scraper.requireManifestPage")(function* (
  manifest: SeasonManifest,
  role: PageRole,
  manifestPath: string,
): Effect.fn.Return<SeasonManifestPage, ManifestError> {
  const page = manifest.pages.find((entry) => entry.role === role);

  if (page === undefined) {
    return yield* new ManifestError({
      path: manifestPath,
      operation: "validate",
      detail: `Season ${manifest.season} manifest is missing required "${role}" page`,
    });
  }

  return page;
});

const readCachedPageHtml = Effect.fn("Scraper.readCachedPageHtml")(function* (
  page: SeasonManifestPage,
): Effect.fn.Return<string, CacheError | Sha1MismatchError, RevisionCache> {
  const cache = yield* RevisionCache;
  const status = yield* cache.status(page.revId);

  if (status.hasWikitext) {
    yield* cache.verifyCachedWikitext(page.revId, page.sha1);
  }

  return yield* cache.readParsoidHtml(page.revId);
});

export const inspectSeason = Effect.fn("Scraper.inspectSeason")(function* (
  season: number,
): Effect.fn.Return<
  SeasonExtractedTables,
  ManifestError | CacheError | Sha1MismatchError | ExtractError,
  Manifests | RevisionCache | HtmlParser
> {
  const manifests = yield* Manifests;
  const manifest = yield* manifests.readSeason(season);
  const manifestPath = manifests.seasonPath(season);

  const seasonPage = yield* requireManifestPage(manifest, "season", manifestPath);
  const epguidePage = yield* requireManifestPage(manifest, "epguide", manifestPath);
  const votetablePage = yield* requireManifestPage(manifest, "votetable", manifestPath);

  const seasonHtml = yield* readCachedPageHtml(seasonPage);
  const epguideHtml = yield* readCachedPageHtml(epguidePage);
  const votetableHtml = yield* readCachedPageHtml(votetablePage);

  return yield* extractSeasonTables({
    season: manifest.season,
    seasonPage: {
      source: PageSource.make({ page: seasonPage.title, revId: seasonPage.revId }),
      html: seasonHtml,
    },
    epguidePage: {
      source: PageSource.make({ page: epguidePage.title, revId: epguidePage.revId }),
      html: epguideHtml,
    },
    votetablePage: {
      source: PageSource.make({ page: votetablePage.title, revId: votetablePage.revId }),
      html: votetableHtml,
    },
  });
});

const seasonArg = Argument.Int("season").pipe(
  Argument.withSchema(PositiveInt),
  Argument.withDescription("Season number (e.g. 1, 45)"),
);

export const inspectCommand = Command.make(
  "inspect",
  {
    season: seasonArg,
  },
  ({ season }) =>
    Effect.gen(function* () {
      const extracted = yield* inspectSeason(season);

      const json = yield* Schema.encodeEffect(SeasonExtractedTablesToPrettyJson)(extracted).pipe(
        Effect.orDie,
      );

      yield* Console.log(json);
    }),
).pipe(
  Command.withDescription("Extract a cached Season's tables and print the extracted rows as JSON"),
);
