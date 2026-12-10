import { generateSeedSqlFromDir } from "@outwit/api/generator";
import {
  AuthoredCastawaysFile,
  AuthoredSeasonFile,
  type Castaway,
  PositiveInt,
  type SeasonDataset,
} from "@outwit/domain";
import { Console, Effect, FileSystem, Option, Order, Path, Result, Schema } from "effect";
import { Argument, Command } from "effect/cli";
import type { SecureRandom } from "effect/crypto";
import {
  CastawayFact,
  type SeasonIssue,
  SourceIssue,
  violationToIssue,
} from "../assemble/schema.ts";
import { CASTAWAY_PAGE_ID_CHANGED } from "../assemble/ids.ts";
import { deriveSeasonTitle, normalizeWikiTitle, runSeasonPipeline } from "../assemble/season.ts";
import { RevisionCache } from "../cache.ts";
import { ScraperConfig } from "../config.ts";
import {
  BuildIoError,
  type CacheError,
  type ExtractError,
  type LedgerError,
  ManifestError,
  type OverrideDecodeError,
  type OverrideIoError,
  type Sha1MismatchError,
  type WikiClientError,
} from "../errors.ts";
import { extractCastTable } from "../extract/cast.ts";
import { extractEpisodeGuide } from "../extract/epguide.ts";
import { extractCastawayInfobox, extractSeasonInfobox } from "../extract/infobox.ts";
import { PageSource, SeasonExtractedTables } from "../extract/schema.ts";
import { extractTribecolor } from "../extract/tribecolor.ts";
import { extractVoteTable } from "../extract/votetable.ts";
import { formatPrettyJson, writeFileAtomic } from "../fs-utils.ts";
import type { HtmlParser } from "../html/parser.ts";
import { Ledger } from "../ledger.ts";
import { Manifests } from "../manifest.ts";
import { emptySeasonOverrides } from "../overrides/schema.ts";
import { Overrides } from "../overrides/service.ts";
import {
  BlockedSeasonSummary,
  BuildReport,
  type BuildSeasonSummary,
  formatMarkdownReport,
  formatSummaryTable,
  LeftOutSeasonSummary,
  PublishedSeasonSummary,
} from "../report.ts";
import {
  type PageRole,
  type SeasonManifest,
  type SeasonManifestPage,
  type SharedManifestPage,
  TRIBECOLOR_TITLE,
} from "../schema.ts";
import { WikiClient } from "../wiki/client.ts";
import { fetchRevisions } from "./fetch.ts";

export interface BuildDatasetOptions {
  readonly seasons?: ReadonlyArray<number> | undefined;
}

const AuthoredCastawaysToJson = Schema.fromJsonString(AuthoredCastawaysFile);
const AuthoredSeasonToJson = Schema.fromJsonString(AuthoredSeasonFile);
const JsonFromString = Schema.fromJsonString(Schema.Json);

const byCastawayNameThenId = Order.combine(
  Order.mapInput(Order.String, (castaway: Castaway) => castaway.name),
  Order.mapInput(Order.String, (castaway: Castaway) => castaway.id),
);

const extractErrorToIssue = (error: ExtractError): SourceIssue =>
  SourceIssue.make({
    stage: "extract",
    errorKind: error.kind,
    page: error.page,
    revId: error.revId,
    cell: error.cell,
    detail: error.detail,
  });

const overrideDecodeErrorToIssue = (
  error: OverrideDecodeError,
  seasonSource: PageSource,
): SourceIssue =>
  SourceIssue.make({
    stage: "override",
    errorKind: "override_decode",
    page: seasonSource.page,
    revId: seasonSource.revId,
    cell: error.key,
    detail: error.detail,
  });

const requireManifestPage = Effect.fn("Build.requireManifestPage")(function* (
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

const readCachedHtml = Effect.fn("Build.readCachedHtml")(function* (
  page: SeasonManifestPage,
): Effect.fn.Return<string, CacheError | Sha1MismatchError, RevisionCache> {
  const cache = yield* RevisionCache;
  const status = yield* cache.status(page.revId);

  if (status.hasWikitext) {
    yield* cache.verifyCachedWikitext(page.revId, page.sha1);
  }

  return yield* cache.readParsoidHtml(page.revId);
});

const formatEncodedJson = Effect.fn("Build.formatEncodedJson")(function* (
  rawJson: string,
  targetPath: string,
): Effect.fn.Return<string, BuildIoError> {
  const parsed = yield* Schema.decodeEffect(JsonFromString)(rawJson).pipe(
    Effect.mapError(
      (cause) =>
        new BuildIoError({
          path: targetPath,
          operation: "format-json",
          detail: cause.message,
          cause,
        }),
    ),
  );

  return formatPrettyJson(parsed);
});

const writeAtomicOrBuildError = Effect.fn("Build.writeAtomic")(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  targetPath: string,
  operation: string,
  content: string,
): Effect.fn.Return<void, BuildIoError> {
  yield* writeFileAtomic(fs, path, targetPath, content).pipe(
    Effect.mapError(
      (cause) =>
        new BuildIoError({
          path: targetPath,
          operation,
          detail: cause.message,
          cause,
        }),
    ),
  );
});

interface ReferencedLink {
  readonly rawTitle: string;
  readonly normalizedTitle: string;
  readonly source: PageSource;
  readonly cell: string;
}

export const buildDataset = Effect.fn("Scraper.buildDataset")(function* (
  options?: BuildDatasetOptions,
): Effect.fn.Return<
  BuildReport,
  | ManifestError
  | CacheError
  | Sha1MismatchError
  | WikiClientError
  | LedgerError
  | OverrideIoError
  | BuildIoError,
  | ScraperConfig
  | Manifests
  | Ledger
  | Overrides
  | RevisionCache
  | WikiClient
  | HtmlParser
  | FileSystem.FileSystem
  | Path.Path
  | SecureRandom.SecureRandom
> {
  const config = yield* ScraperConfig;
  const manifests = yield* Manifests;
  const ledgerService = yield* Ledger;
  const overridesService = yield* Overrides;
  const cache = yield* RevisionCache;
  const wikiClient = yield* WikiClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  // Read the committed dataset before writing so every re-scraped entity reuses its ID (ADR 0007).
  const committedLedger = yield* ledgerService.read();

  const committedCastawaysById = new Map(
    Array.from(committedLedger.castawaysByPageId.values(), (castaway) => [castaway.id, castaway]),
  );

  const allManifests = yield* manifests.listSeasons();
  const sharedOption = yield* manifests.readShared();
  const manifestBySeason = new Map(allManifests.map((manifest) => [manifest.season, manifest]));

  const attemptedManifests: Array<SeasonManifest> = [];
  const leftOutEntries: Array<LeftOutSeasonSummary> = [];
  const requestedSeasons = options?.seasons ?? [];

  if (requestedSeasons.length > 0) {
    const requestedSet = new Set(requestedSeasons);

    for (const seasonNumber of Array.from(requestedSet).toSorted((a, b) => a - b)) {
      const manifest = manifestBySeason.get(seasonNumber);

      if (manifest === undefined) {
        leftOutEntries.push(
          LeftOutSeasonSummary.make({
            season: seasonNumber,
            reason: "No revision manifest",
          }),
        );
      } else {
        attemptedManifests.push(manifest);
      }
    }

    for (const manifest of allManifests) {
      if (!requestedSet.has(manifest.season)) {
        leftOutEntries.push(
          LeftOutSeasonSummary.make({
            season: manifest.season,
            reason: "Excluded by Season filter",
          }),
        );
      }
    }
  } else {
    attemptedManifests.push(...allManifests);
  }

  // Fetch any missing pinned revisions first without moving a single pin (ADR 0009, #65).
  if (attemptedManifests.length > 0) {
    yield* fetchRevisions({
      seasons: new Set(attemptedManifests.map((manifest) => manifest.season)),
    });
  }

  const shared = Option.getOrUndefined(sharedOption);
  const castawayPinByPageId = new Map<number, SharedManifestPage>();
  const castawayPageIdByNormalizedTitle = new Map<string, number>();

  for (const pin of shared?.castaways ?? []) {
    castawayPinByPageId.set(pin.pageId, pin);
    castawayPageIdByNormalizedTitle.set(normalizeWikiTitle(pin.title), pin.pageId);
  }

  // Parse pinned Template:Tribecolor wikitext once for the whole run.
  let tribeColors: ReadonlyMap<string, string> = new Map();
  let tribecolorIssue: SourceIssue | null = null;

  const tribecolorPin = shared?.templates.find((entry) => entry.title === TRIBECOLOR_TITLE);

  if (tribecolorPin !== undefined && attemptedManifests.length > 0) {
    yield* cache.verifyCachedWikitext(tribecolorPin.revId, tribecolorPin.sha1);

    const tribecolorWikitext = yield* cache.readWikitext(tribecolorPin.revId);

    const parsedColors = yield* extractTribecolor(
      tribecolorWikitext,
      PageSource.make({ page: tribecolorPin.title, revId: tribecolorPin.revId }),
    ).pipe(Effect.result);

    if (Result.isFailure(parsedColors)) {
      tribecolorIssue = extractErrorToIssue(parsedColors.failure);
    } else {
      tribeColors = parsedColors.success;
    }
  }

  const castawayFactCache = new Map<number, Result.Result<CastawayFact, SourceIssue>>();

  const loadCastawayFact = Effect.fn("Build.loadCastawayFact")(function* (
    pin: SharedManifestPage,
  ): Effect.fn.Return<
    Result.Result<CastawayFact, SourceIssue>,
    CacheError | Sha1MismatchError,
    HtmlParser
  > {
    const cached = castawayFactCache.get(pin.pageId);

    if (cached !== undefined) {
      return cached;
    }

    const status = yield* cache.status(pin.revId);

    if (status.hasWikitext) {
      yield* cache.verifyCachedWikitext(pin.revId, pin.sha1);
    }

    const properties = yield* cache.readProperties(pin.revId);
    const source = PageSource.make({ page: pin.title, revId: pin.revId });
    const parsed = yield* extractCastawayInfobox(properties, source).pipe(Effect.result);

    const outcome: Result.Result<CastawayFact, SourceIssue> = Result.isFailure(parsed)
      ? Result.fail(extractErrorToIssue(parsed.failure))
      : Result.succeed(
          CastawayFact.make({
            wikiPageId: pin.pageId,
            name: pin.title,
            birthDate: parsed.success.birthDate,
            revId: pin.revId,
          }),
        );

    castawayFactCache.set(pin.pageId, outcome);

    return outcome;
  });

  // Track Castaways minted for published Seasons only, keyed by wikiPageId so Returnees share one
  // CastawayId across Seasons while blocked-only Castaways stay out of castaways.json.
  const publishedCastawaysByPageId = new Map<number, Castaway>();
  const publishedSeasons: Array<SeasonDataset> = [];
  const seasonReports: Array<BuildSeasonSummary> = [...leftOutEntries];

  for (const manifest of attemptedManifests) {
    const manifestPath = manifests.seasonPath(manifest.season);
    const seasonPage = yield* requireManifestPage(manifest, "season", manifestPath);
    const epguidePage = yield* requireManifestPage(manifest, "epguide", manifestPath);
    const votetablePage = yield* requireManifestPage(manifest, "votetable", manifestPath);

    const seasonSource = PageSource.make({ page: seasonPage.title, revId: seasonPage.revId });
    const epguideSource = PageSource.make({ page: epguidePage.title, revId: epguidePage.revId });

    const votetableSource = PageSource.make({
      page: votetablePage.title,
      revId: votetablePage.revId,
    });

    const seasonTitle = deriveSeasonTitle(seasonPage.title);
    const seasonHtml = yield* readCachedHtml(seasonPage);
    const epguideHtml = yield* readCachedHtml(epguidePage);
    const votetableHtml = yield* readCachedHtml(votetablePage);
    const seasonProperties = yield* cache.readProperties(seasonPage.revId);

    const seasonIssues: Array<SeasonIssue> = [];

    if (tribecolorIssue !== null) {
      seasonIssues.push(tribecolorIssue);
    }

    const overridesResult = yield* overridesService.readSeason(manifest.season).pipe(
      Effect.map(Result.succeed),
      Effect.catchTag("OverrideDecodeError", (error) => Effect.succeed(Result.fail(error))),
    );

    if (Result.isFailure(overridesResult)) {
      seasonIssues.push(overrideDecodeErrorToIssue(overridesResult.failure, seasonSource));
    }

    const castResult = yield* extractCastTable(seasonHtml, seasonSource).pipe(Effect.result);

    const epguideResult = yield* extractEpisodeGuide(epguideHtml, epguideSource).pipe(
      Effect.result,
    );

    const votetableResult = yield* extractVoteTable(votetableHtml, votetableSource).pipe(
      Effect.result,
    );

    const seasonInfoboxResult = yield* extractSeasonInfobox(seasonProperties, seasonSource).pipe(
      Effect.result,
    );

    if (Result.isFailure(castResult)) {
      seasonIssues.push(extractErrorToIssue(castResult.failure));
    }

    if (Result.isFailure(epguideResult)) {
      seasonIssues.push(extractErrorToIssue(epguideResult.failure));
    }

    if (Result.isFailure(votetableResult)) {
      seasonIssues.push(extractErrorToIssue(votetableResult.failure));
    }

    if (Result.isFailure(seasonInfoboxResult)) {
      seasonIssues.push(extractErrorToIssue(seasonInfoboxResult.failure));
    }

    const pageIdByTitle = new Map<string, number>();
    const castawaysByPageId = new Map<number, CastawayFact>();

    if (Result.isSuccess(castResult)) {
      const referencedLinks: Array<ReferencedLink> = [];

      for (const castRow of castResult.success) {
        referencedLinks.push({
          rawTitle: castRow.page,
          normalizedTitle: normalizeWikiTitle(castRow.page),
          source: seasonSource,
          cell: `cast row ${castRow.row} (${castRow.page})`,
        });
      }

      if (Result.isSuccess(votetableResult)) {
        for (const column of votetableResult.success.columns) {
          if (column.votedOut.page !== null && !column.votedOut.marker) {
            referencedLinks.push({
              rawTitle: column.votedOut.page,
              normalizedTitle: normalizeWikiTitle(column.votedOut.page),
              source: votetableSource,
              cell: `col ${column.col} (ep ${column.episode}) Voted Out`,
            });
          }
        }
      }

      const unresolvedByNormalized = new Map<string, ReferencedLink>();

      for (const link of referencedLinks) {
        const directPageId = castawayPageIdByNormalizedTitle.get(link.normalizedTitle);

        if (directPageId !== undefined) {
          pageIdByTitle.set(link.normalizedTitle, directPageId);
        } else if (!unresolvedByNormalized.has(link.normalizedTitle)) {
          unresolvedByNormalized.set(link.normalizedTitle, link);
        }
      }

      // Resolve any redirected link titles that did not directly match a canonical title in
      // shared.json, without ever moving a manifest pin.
      if (unresolvedByNormalized.size > 0) {
        const unresolvedLinks = Array.from(unresolvedByNormalized.values());

        const resolvedPages = yield* wikiClient
          .resolvePages(unresolvedLinks.map((link) => link.rawTitle))
          .pipe(
            Effect.map(Result.succeed),
            Effect.catchTag("WikiPageNotFoundError", (error) => Effect.succeed(Result.fail(error))),
          );

        if (Result.isFailure(resolvedPages)) {
          const error = resolvedPages.failure;

          const matchedLink =
            unresolvedByNormalized.get(normalizeWikiTitle(error.requestedTitle)) ??
            unresolvedLinks[0]!;

          seasonIssues.push(
            SourceIssue.make({
              stage: "link",
              errorKind: "missing_page",
              page: matchedLink.source.page,
              revId: matchedLink.source.revId,
              cell: matchedLink.cell,
              detail: `Link "${error.requestedTitle}" could not be resolved: ${error.reason}`,
            }),
          );
        } else {
          for (let i = 0; i < unresolvedLinks.length; i++) {
            const link = unresolvedLinks[i]!;
            const resolved = resolvedPages.success[i];

            if (resolved === undefined) {
              continue;
            }

            if (!castawayPinByPageId.has(resolved.pageId)) {
              seasonIssues.push(
                SourceIssue.make({
                  stage: "link",
                  errorKind: "unpinned_castaway",
                  page: link.source.page,
                  revId: link.source.revId,
                  cell: link.cell,
                  detail: `Link "${link.rawTitle}" resolved to "${resolved.title}" (pageId ${resolved.pageId}), which is not pinned in shared.json`,
                }),
              );

              continue;
            }

            pageIdByTitle.set(link.normalizedTitle, resolved.pageId);
            pageIdByTitle.set(normalizeWikiTitle(resolved.title), resolved.pageId);
          }
        }
      }

      const seasonCastPageIds = new Set<number>();

      for (const castRow of castResult.success) {
        const pageId = pageIdByTitle.get(normalizeWikiTitle(castRow.page));

        if (pageId !== undefined) {
          seasonCastPageIds.add(pageId);
        }
      }

      for (const pageId of seasonCastPageIds) {
        const pin = castawayPinByPageId.get(pageId);

        if (pin === undefined) {
          continue;
        }

        const factResult = yield* loadCastawayFact(pin);

        if (Result.isFailure(factResult)) {
          seasonIssues.push(factResult.failure);
        } else {
          castawaysByPageId.set(pageId, factResult.success);
        }
      }
    }

    if (
      seasonIssues.length > 0 ||
      Result.isFailure(overridesResult) ||
      Result.isFailure(castResult) ||
      Result.isFailure(epguideResult) ||
      Result.isFailure(votetableResult) ||
      Result.isFailure(seasonInfoboxResult)
    ) {
      const [firstIssue, ...restIssues] = seasonIssues;

      if (firstIssue === undefined) {
        return yield* Effect.die(`Season ${manifest.season} failed without recording an issue`);
      }

      seasonReports.push(
        BlockedSeasonSummary.make({
          season: manifest.season,
          title: seasonTitle,
          issues: [firstIssue, ...restIssues],
        }),
      );

      continue;
    }

    const tables = SeasonExtractedTables.make({
      season: manifest.season,
      pages: {
        season: seasonSource,
        epguide: epguideSource,
        votetable: votetableSource,
      },
      cast: castResult.success,
      episodes: epguideResult.success,
      voteTable: votetableResult.success,
    });

    const outcome = yield* runSeasonPipeline({
      tables,
      seasonInfobox: seasonInfoboxResult.success,
      pageIdByTitle,
      castawaysByPageId,
      tribeColors,
      overrides: Option.getOrElse(overridesResult.success, () => emptySeasonOverrides),
      ledger: committedLedger,
      existingCastawaysByPageId: publishedCastawaysByPageId,
    });

    if (outcome.status === "blocked") {
      seasonReports.push(
        BlockedSeasonSummary.make({
          season: manifest.season,
          title: seasonTitle,
          issues: outcome.issues,
        }),
      );

      // The committed Season is the only record of which Castaway lost its page ID. Writing it
      // back unchanged keeps the guard in force until the reviewed `wikiPageId` edit lands; dropping
      // it would let the next build mint fresh IDs. (General `kept` handling arrives in #70.)
      const committedSeason = committedLedger.seasonsByNumber.get(manifest.season);

      if (
        committedSeason !== undefined &&
        outcome.issues.some(
          (issue) => issue.kind === "source" && issue.errorKind === CASTAWAY_PAGE_ID_CHANGED,
        )
      ) {
        publishedSeasons.push(committedSeason);

        for (const appearance of committedSeason.appearances) {
          const castaway = committedCastawaysById.get(appearance.castawayId);

          if (castaway !== undefined && !publishedCastawaysByPageId.has(castaway.wikiPageId)) {
            publishedCastawaysByPageId.set(castaway.wikiPageId, castaway);
          }
        }
      }

      continue;
    }

    publishedSeasons.push(outcome.season);

    for (const castaway of outcome.castaways) {
      publishedCastawaysByPageId.set(castaway.wikiPageId, castaway);
    }

    const totalVotes = outcome.season.tribalCouncils.reduce(
      (sum, council) => sum + council.votes.length,
      0,
    );

    seasonReports.push(
      PublishedSeasonSummary.make({
        season: outcome.season.number,
        title: outcome.season.title,
        appearances: outcome.season.appearances.length,
        episodes: outcome.season.episodes.length,
        tribes: outcome.season.tribes.length,
        phases: outcome.season.phases.length,
        tribalCouncils: outcome.season.tribalCouncils.length,
        votes: totalVotes,
        exits: outcome.season.exits.length,
        juryVotes: outcome.season.finalTribalCouncil?.juryVotes.length ?? 0,
        notices: outcome.notices,
      }),
    );
  }

  // Keep only Castaways that have at least one published Appearance.
  const referencedCastawayIds = new Set<string>();

  for (const season of publishedSeasons) {
    for (const appearance of season.appearances) {
      referencedCastawayIds.add(appearance.castawayId);
    }
  }

  const publishedCastaways = Array.from(publishedCastawaysByPageId.values())
    .filter((castaway) => referencedCastawayIds.has(castaway.id))
    .toSorted(byCastawayNameThenId);

  // Write data/castaways.json and data/seasons/<n>.json atomically.
  const castawaysPath = path.join(config.dataDir, "castaways.json");

  const encodedCastaways = yield* Schema.encodeEffect(AuthoredCastawaysToJson)({
    $schema: "./schema/castaways.schema.json",
    castaways: publishedCastaways,
  }).pipe(
    Effect.mapError(
      (cause) =>
        new BuildIoError({
          path: castawaysPath,
          operation: "encode",
          detail: cause.message,
          cause,
        }),
    ),
  );

  const formattedCastaways = yield* formatEncodedJson(encodedCastaways, castawaysPath);

  yield* writeAtomicOrBuildError(fs, path, castawaysPath, "write", formattedCastaways);

  const seasonsDir = path.join(config.dataDir, "seasons");
  const publishedSeasonFileNames = new Set<string>();

  for (const season of publishedSeasons) {
    const fileName = `${season.number}.json`;
    const seasonPath = path.join(seasonsDir, fileName);

    publishedSeasonFileNames.add(fileName);

    const encodedSeason = yield* Schema.encodeEffect(AuthoredSeasonToJson)({
      $schema: "../schema/season.schema.json",
      id: season.id,
      number: season.number,
      title: season.title,
      location: season.location,
      filmingStart: season.filmingStart,
      filmingEnd: season.filmingEnd,
      premiereDate: season.premiereDate,
      finaleDate: season.finaleDate,
      dayCount: season.dayCount,
      episodes: season.episodes,
      tribes: season.tribes,
      phases: season.phases,
      appearances: season.appearances,
      tribeMemberships: season.tribeMemberships,
      tribalCouncils: season.tribalCouncils,
      exits: season.exits,
      returns: season.returns,
      finalTribalCouncil: season.finalTribalCouncil,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new BuildIoError({
            path: seasonPath,
            operation: "encode",
            detail: cause.message,
            cause,
          }),
      ),
    );

    const formattedSeason = yield* formatEncodedJson(encodedSeason, seasonPath);

    yield* writeAtomicOrBuildError(fs, path, seasonPath, "write", formattedSeason);
  }

  // Remove any stale season JSON files from previous runs so data/ and seed.sql stay consistent
  // (the `kept` status arrives in #70).
  const seasonsDirExists = yield* fs.exists(seasonsDir).pipe(
    Effect.mapError(
      (cause) =>
        new BuildIoError({
          path: seasonsDir,
          operation: "exists",
          detail: cause.message,
          cause,
        }),
    ),
  );

  if (seasonsDirExists) {
    const existingFiles = yield* fs.readDirectory(seasonsDir).pipe(
      Effect.mapError(
        (cause) =>
          new BuildIoError({
            path: seasonsDir,
            operation: "list",
            detail: cause.message,
            cause,
          }),
      ),
    );

    for (const fileName of existingFiles) {
      if (fileName.endsWith(".json") && !publishedSeasonFileNames.has(fileName)) {
        const stalePath = path.join(seasonsDir, fileName);

        yield* fs.remove(stalePath, { force: true }).pipe(
          Effect.mapError(
            (cause) =>
              new BuildIoError({
                path: stalePath,
                operation: "remove-stale",
                detail: cause.message,
                cause,
              }),
          ),
        );
      }
    }
  }

  // Regenerate seed SQL through the existing @outwit/api generator.
  const generatedSeed = generateSeedSqlFromDir(config.dataDir);

  if (Result.isFailure(generatedSeed)) {
    const details = generatedSeed.failure
      .map((violation) => {
        const issue = violationToIssue(violation);

        return `${issue.path}: ${issue.message}`;
      })
      .join("; ");

    return yield* new BuildIoError({
      path: config.seedSqlPath,
      operation: "generate-seed-sql",
      detail: `Seed SQL generator rejected written dataset: ${details}`,
    });
  }

  yield* writeAtomicOrBuildError(
    fs,
    path,
    config.seedSqlPath,
    "write-seed-sql",
    generatedSeed.success,
  );

  const sortedSeasons = seasonReports.toSorted((a, b) => a.season - b.season);

  const report = BuildReport.make({
    seasons: sortedSeasons,
    publishedCount: sortedSeasons.filter((entry) => entry.status === "published").length,
    blockedCount: sortedSeasons.filter((entry) => entry.status === "blocked").length,
    leftOutCount: sortedSeasons.filter((entry) => entry.status === "left_out").length,
    castawayCount: publishedCastaways.length,
    reportPath: config.reportPath,
  });

  const markdown = formatMarkdownReport(report);

  yield* writeAtomicOrBuildError(fs, path, config.reportPath, "write-report", markdown);

  yield* Console.log(formatSummaryTable(report));

  return report;
});

const seasonsArg = Argument.Int("seasons").pipe(
  Argument.withSchema(PositiveInt),
  Argument.variadic(),
  Argument.withDescription(
    "Optional Season number(s) to build; omit to build all manifested Seasons",
  ),
);

export const buildCommand = Command.make(
  "build",
  {
    seasons: seasonsArg,
  },
  ({ seasons }) => buildDataset({ seasons }).pipe(Effect.asVoid),
).pipe(
  Command.withDescription(
    "Fetch missing pinned revisions, extract, assemble, validate, write data/, and regenerate seed SQL",
  ),
);
