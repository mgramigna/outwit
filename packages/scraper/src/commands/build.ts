import { generateSeedSqlFromDir } from "@outwit/api/generator";
import {
  AuthoredCastawaysFile,
  AuthoredSeasonFile,
  type CalendarDate,
  Castaway,
  PositiveInt,
  type SeasonDataset,
} from "@outwit/domain";
import { Console, Effect, FileSystem, Option, Order, Path, Result, Schema } from "effect";
import { Argument, Command } from "effect/cli";
import type { SecureRandom } from "effect/crypto";
import {
  CastawayFact,
  type SeasonIssue,
  type SeasonNotice,
  SourceIssue,
  violationToIssue,
} from "../assemble/schema.ts";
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
  type SurvivoRError,
  type WikiClientError,
} from "../errors.ts";
import { extractCastTable } from "../extract/cast.ts";
import { extractEpisodeGuideTable } from "../extract/epguide.ts";
import { extractCastawayInfobox, extractSeasonInfobox } from "../extract/infobox.ts";
import { PageSource, SeasonExtractedTables } from "../extract/schema.ts";
import { extractTribecolor } from "../extract/tribecolor.ts";
import { extractVoteTable } from "../extract/votetable.ts";
import { formatPrettyJson, writeFileAtomic } from "../fs-utils.ts";
import type { HtmlParser } from "../html/parser.ts";
import { Ledger } from "../ledger.ts";
import { Manifests, mergeRedirects, redirectPageIdByTitle } from "../manifest.ts";
import { applyVoteCellCorrections, applyVotedOutCorrections } from "../overrides/apply.ts";
import {
  type AliasSupplement,
  type CorrectionOverride,
  emptySeasonOverrides,
  formatCorrectionKey,
  SeasonOverrides,
} from "../overrides/schema.ts";
import { Overrides } from "../overrides/service.ts";
import {
  BlockedSeasonSummary,
  BuildReport,
  type BuildSeasonSummary,
  formatMarkdownReport,
  formatSummaryTable,
  KeptSeasonSummary,
  LeftOutSeasonSummary,
  PublishedSeasonSummary,
} from "../report.ts";
import {
  type PageRole,
  SeasonManifest,
  type SeasonManifestPage,
  SharedManifest,
  type SharedManifestPage,
  TRIBECOLOR_TITLE,
} from "../schema.ts";
import type { SurvivoRClient } from "../survivor/client.ts";
import type { SurvivoRSha, SurvivoRTables } from "../survivor/schema.ts";
import { loadSurvivoRTables, normalizeSurvivoRSeason } from "../survivor/tables.ts";
import { WikiClient } from "../wiki/client.ts";
import { fetchRevisions } from "./fetch.ts";

export interface BuildDatasetOptions {
  readonly seasons?: ReadonlyArray<number> | undefined;
}

export interface PreFailedSeason {
  readonly title: string | null;
  readonly issues: readonly [SeasonIssue, ...Array<SeasonIssue>];
}

export interface BuildPipelineInput {
  readonly attemptedManifests: ReadonlyArray<SeasonManifest>;
  readonly leftOutEntries: ReadonlyArray<LeftOutSeasonSummary>;
  readonly shared: SharedManifest | undefined;
  readonly manifestedSeasonNumbers: ReadonlySet<number>;
  readonly preFailedSeasons?: ReadonlyMap<number, PreFailedSeason> | undefined;
}

export interface BuildPipelineResult {
  readonly report: BuildReport;
  readonly publishedSeasonNumbers: ReadonlySet<number>;
  readonly keptSeasonNumbers: ReadonlySet<number>;
  readonly blockedSeasonNumbers: ReadonlySet<number>;
  readonly castawayPageIdsByPublishedSeason: ReadonlyMap<number, ReadonlySet<number>>;
  // survivoR's last Episode of each published Season, for its manifest's `checkedThroughEpisode`.
  readonly survivorCheckedThroughEpisodeBySeason: ReadonlyMap<number, number>;
  // Link titles this run resolved through the wiki to a pinned castaway, by normalized title: the
  // redirects shared.json doesn't record yet.
  readonly resolvedRedirects: ReadonlyMap<string, number>;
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

interface CandidatePublishedSeason {
  readonly season: SeasonDataset;
  readonly castaways: ReadonlyArray<Castaway>;
  readonly notices: ReadonlyArray<SeasonNotice>;
  readonly title: string | null;
  readonly castawayFactsByPageId: ReadonlyMap<number, CastawayFact>;
  readonly overrides: SeasonOverrides;
  readonly survivorSha: SurvivoRSha;
  readonly survivorCheckedThroughEpisode: number;
}

type BirthDateOverrideEntry =
  | {
      readonly kind: "takedown";
      readonly seasonNumber: number;
    }
  | {
      readonly kind: "correction";
      readonly seasonNumber: number;
      readonly value: CalendarDate | null;
      readonly fact: CastawayFact;
      readonly override: CorrectionOverride;
    };

interface ReconciledPublishedCastaways {
  readonly published: ReadonlyArray<CandidatePublishedSeason>;
  readonly blockedBySeason: ReadonlyMap<number, ReadonlyArray<SourceIssue>>;
  readonly reconciledBirthDateByPageId: ReadonlyMap<number, CalendarDate | null>;
}

// Reconciles shared Castaway facts (currently `birthDate`) across all candidate published Seasons
// independently of Season build order (ADR 0008, ADR 0009):
// - A `nullField` takedown in any published Season holds in `castaways.json` (`birthDate: null`),
//   and any other Season with a non-null `castaway:birthDate` Correction for that Castaway is
//   blocked with `override_conflict`.
// - Otherwise, if one or more Seasons apply a `castaway:birthDate` Correction and all agree on the
//   same value, that value holds in `castaways.json`; if they disagree, all conflicting Seasons
//   are blocked with `override_conflict` so no override is silently lost.
const reconcilePublishedCastaways = (
  candidates: ReadonlyArray<CandidatePublishedSeason>,
): ReconciledPublishedCastaways => {
  const blockedBySeason = new Map<number, Array<SourceIssue>>();

  const addConflict = (seasonNumber: number, issue: SourceIssue): void => {
    const existing = blockedBySeason.get(seasonNumber);

    if (existing === undefined) {
      blockedBySeason.set(seasonNumber, [issue]);
    } else {
      existing.push(issue);
    }
  };

  let surviving = [...candidates];
  let reconciledBirthDateByPageId = new Map<number, CalendarDate | null>();

  // Fixed-point loop ensures a Season blocked for one Castaway conflict does not leave its
  // other Castaway overrides applied to surviving Seasons.
  while (true) {
    const entriesByPageId = new Map<number, Array<BirthDateOverrideEntry>>();

    for (const candidate of surviving) {
      const seasonNumber = candidate.season.number;
      const seasonPageIds = new Set(candidate.castaways.map((castaway) => castaway.wikiPageId));
      const takedownPageIds = new Set<number>();
      const correctionByPageId = new Map<number, CorrectionOverride>();

      for (const override of candidate.overrides.overrides) {
        if (override.kind === "nullField" && override.field === "birthDate") {
          takedownPageIds.add(override.wikiPageId);
        } else if (
          override.kind === "correction" &&
          override.patch.table === "castaway" &&
          override.patch.field === "birthDate"
        ) {
          correctionByPageId.set(override.patch.wikiPageId, override);
        }
      }

      for (const castaway of candidate.castaways) {
        const pageId = castaway.wikiPageId;

        if (!seasonPageIds.has(pageId)) {
          continue;
        }

        const bucket = entriesByPageId.get(pageId) ?? [];

        if (!entriesByPageId.has(pageId)) {
          entriesByPageId.set(pageId, bucket);
        }

        if (takedownPageIds.has(pageId)) {
          bucket.push({ kind: "takedown", seasonNumber });
        } else {
          const correction = correctionByPageId.get(pageId);
          const fact = candidate.castawayFactsByPageId.get(pageId);

          if (correction !== undefined && fact !== undefined) {
            bucket.push({
              kind: "correction",
              seasonNumber,
              value: castaway.birthDate,
              fact,
              override: correction,
            });
          }
        }
      }
    }

    const nextReconciled = new Map<number, CalendarDate | null>();
    const newlyBlockedSeasons = new Set<number>();

    for (const [pageId, entries] of entriesByPageId) {
      const takedowns = entries
        .filter(
          (entry): entry is Extract<BirthDateOverrideEntry, { readonly kind: "takedown" }> =>
            entry.kind === "takedown",
        )
        .toSorted((a, b) => a.seasonNumber - b.seasonNumber);

      const corrections = entries
        .filter(
          (entry): entry is Extract<BirthDateOverrideEntry, { readonly kind: "correction" }> =>
            entry.kind === "correction",
        )
        .toSorted((a, b) => a.seasonNumber - b.seasonNumber);

      if (takedowns.length > 0) {
        nextReconciled.set(pageId, null);

        const takedownSeasonList = takedowns.map((entry) => entry.seasonNumber).join(", ");

        for (const correction of corrections) {
          if (correction.value !== null) {
            newlyBlockedSeasons.add(correction.seasonNumber);
            addConflict(
              correction.seasonNumber,
              SourceIssue.make({
                stage: "override",
                errorKind: "override_conflict",
                page: correction.fact.name,
                revId: correction.fact.revId,
                cell: formatCorrectionKey(correction.override.patch),
                detail: `birthDate Correction in Season ${correction.seasonNumber} (${JSON.stringify(correction.value)}) conflicts with birthDate nullField takedown in Season(s) ${takedownSeasonList}`,
              }),
            );
          }
        }

        continue;
      }

      if (corrections.length > 0) {
        const distinctValues = new Set(corrections.map((entry) => entry.value));

        if (distinctValues.size === 1) {
          nextReconciled.set(pageId, corrections[0]!.value);
        } else {
          const summary = corrections
            .map((entry) => `Season ${entry.seasonNumber}=${JSON.stringify(entry.value)}`)
            .join(", ");

          for (const correction of corrections) {
            newlyBlockedSeasons.add(correction.seasonNumber);
            addConflict(
              correction.seasonNumber,
              SourceIssue.make({
                stage: "override",
                errorKind: "override_conflict",
                page: correction.fact.name,
                revId: correction.fact.revId,
                cell: formatCorrectionKey(correction.override.patch),
                detail: `birthDate Correction conflicts across Seasons (${summary})`,
              }),
            );
          }
        }
      }
    }

    reconciledBirthDateByPageId = nextReconciled;

    if (newlyBlockedSeasons.size === 0) {
      break;
    }

    surviving = surviving.filter((candidate) => !newlyBlockedSeasons.has(candidate.season.number));
  }

  return {
    published: surviving,
    blockedBySeason,
    reconciledBirthDateByPageId,
  };
};

const resolveReferencedLinks = Effect.fn("Build.resolveReferencedLinks")(function* (
  links: ReadonlyArray<ReferencedLink>,
  castawayPageIdByNormalizedTitle: ReadonlyMap<string, number>,
  castawayPinByPageId: ReadonlyMap<number, SharedManifestPage>,
  pageIdByTitle: Map<string, number>,
  seasonIssues: Array<SeasonIssue>,
  resolvedRedirects: Map<string, number>,
): Effect.fn.Return<void, WikiClientError, WikiClient> {
  const wikiClient = yield* WikiClient;
  const unresolvedByNormalized = new Map<string, ReferencedLink>();

  for (const link of links) {
    if (pageIdByTitle.has(link.normalizedTitle)) {
      continue;
    }

    const directPageId = castawayPageIdByNormalizedTitle.get(link.normalizedTitle);

    if (directPageId !== undefined) {
      pageIdByTitle.set(link.normalizedTitle, directPageId);
    } else if (!unresolvedByNormalized.has(link.normalizedTitle)) {
      unresolvedByNormalized.set(link.normalizedTitle, link);
    }
  }

  // Resolve any redirected link titles that shared.json neither pins nor records as a redirect,
  // without ever moving a manifest pin.
  if (unresolvedByNormalized.size === 0) {
    return;
  }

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
      unresolvedByNormalized.get(normalizeWikiTitle(error.requestedTitle)) ?? unresolvedLinks[0]!;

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

    return;
  }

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
    resolvedRedirects.set(link.normalizedTitle, resolved.pageId);
  }
});

export const runBuildPipeline = Effect.fn("Scraper.runBuildPipeline")(function* (
  input: BuildPipelineInput,
): Effect.fn.Return<
  BuildPipelineResult,
  | ManifestError
  | CacheError
  | Sha1MismatchError
  | WikiClientError
  | LedgerError
  | OverrideIoError
  | BuildIoError
  | SurvivoRError,
  | ScraperConfig
  | Manifests
  | Ledger
  | Overrides
  | RevisionCache
  | WikiClient
  | SurvivoRClient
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
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const { attemptedManifests, leftOutEntries, shared, manifestedSeasonNumbers, preFailedSeasons } =
    input;

  // Read the committed dataset before writing so every re-scraped entity reuses its ID (ADR 0007)
  // and any previously published Season that fails is kept at its last good data (#46, #70).
  const committedLedger = yield* ledgerService.read();

  const committedCastawaysById = new Map(
    Array.from(committedLedger.castawaysByPageId.values(), (castaway) => [castaway.id, castaway]),
  );

  const castawayPinByPageId = new Map<number, SharedManifestPage>();
  const castawayPageIdByNormalizedTitle = new Map(redirectPageIdByTitle(shared));
  const resolvedRedirects = new Map<string, number>();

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

  // Seasons pinned to the same survivoR commit share one load of its tables.
  const survivorTablesBySha = new Map<SurvivoRSha, SurvivoRTables>();

  const loadSurvivoRTablesOnce = Effect.fn("Build.loadSurvivoRTablesOnce")(function* (
    sha: SurvivoRSha,
  ) {
    const cached = survivorTablesBySha.get(sha);

    if (cached !== undefined) {
      return cached;
    }

    const loaded = yield* loadSurvivoRTables(sha);

    survivorTablesBySha.set(sha, loaded);

    return loaded;
  });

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

    const html = yield* cache.readParsoidHtml(pin.revId);
    const source = PageSource.make({ page: pin.title, revId: pin.revId });
    const parsed = yield* extractCastawayInfobox(html, source).pipe(Effect.result);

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

  // Track CastawayIds minted for candidate published Seasons so Returnees share one CastawayId
  // across newly-published Seasons; shared Castaway facts reconcile after all Seasons run.
  const runCastawaysByPageId = new Map<number, Castaway>();
  const candidatePublished: Array<CandidatePublishedSeason> = [];
  const preservedSeasonsByNumber = new Map<number, SeasonDataset>();
  const keptSeasonNumbers = new Set<number>();
  const blockedSeasonNumbers = new Set<number>();
  const seasonReports: Array<BuildSeasonSummary> = [...leftOutEntries];

  const recordFailedSeason = (
    seasonNumber: number,
    title: string | null,
    issues: readonly [SeasonIssue, ...Array<SeasonIssue>],
  ): void => {
    const committedSeason = committedLedger.seasonsByNumber.get(seasonNumber);

    if (committedSeason !== undefined) {
      keptSeasonNumbers.add(seasonNumber);
      preservedSeasonsByNumber.set(seasonNumber, committedSeason);

      for (const appearance of committedSeason.appearances) {
        const castaway = committedCastawaysById.get(appearance.castawayId);

        if (castaway !== undefined && !runCastawaysByPageId.has(castaway.wikiPageId)) {
          runCastawaysByPageId.set(castaway.wikiPageId, castaway);
        }
      }

      seasonReports.push(
        KeptSeasonSummary.make({
          season: seasonNumber,
          title,
          issues,
        }),
      );
    } else {
      blockedSeasonNumbers.add(seasonNumber);
      seasonReports.push(
        BlockedSeasonSummary.make({
          season: seasonNumber,
          title,
          issues,
        }),
      );
    }
  };

  // Preserve previously committed Seasons that were excluded by a filter (still manifested).
  const attemptedNumbers = new Set(attemptedManifests.map((manifest) => manifest.season));

  for (const [seasonNumber, committedSeason] of committedLedger.seasonsByNumber) {
    if (
      manifestedSeasonNumbers.has(seasonNumber) &&
      !attemptedNumbers.has(seasonNumber) &&
      !(preFailedSeasons?.has(seasonNumber) ?? false)
    ) {
      preservedSeasonsByNumber.set(seasonNumber, committedSeason);

      for (const appearance of committedSeason.appearances) {
        const castaway = committedCastawaysById.get(appearance.castawayId);

        if (castaway !== undefined && !runCastawaysByPageId.has(castaway.wikiPageId)) {
          runCastawaysByPageId.set(castaway.wikiPageId, castaway);
        }
      }
    }
  }

  for (const [seasonNumber, failed] of preFailedSeasons ?? []) {
    recordFailedSeason(seasonNumber, failed.title, failed.issues);
  }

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

    const epguideResult = yield* extractEpisodeGuideTable(epguideHtml, epguideSource).pipe(
      Effect.result,
    );

    const votetableResult = yield* extractVoteTable(votetableHtml, votetableSource).pipe(
      Effect.result,
    );

    const seasonInfoboxResult = yield* extractSeasonInfobox(seasonHtml, seasonSource).pipe(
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

    const decodedOverrides = Result.isSuccess(overridesResult)
      ? Option.getOrElse(overridesResult.success, () => emptySeasonOverrides)
      : emptySeasonOverrides;

    const votedOutCorrections: Array<CorrectionOverride> = [];
    const voteCellCorrections: Array<CorrectionOverride> = [];
    const aliasSupplements: Array<AliasSupplement> = [];

    for (const override of decodedOverrides.overrides) {
      if (
        override.kind === "correction" &&
        override.patch.table === "votetable" &&
        override.patch.field === "votedOut"
      ) {
        votedOutCorrections.push(override);
      } else if (
        override.kind === "correction" &&
        override.patch.table === "votetable" &&
        (override.patch.field === "cell" || override.patch.field === "juryCell")
      ) {
        voteCellCorrections.push(override);
      } else if (override.kind === "alias") {
        aliasSupplements.push(override);
      }
    }

    let workingVoteTable = Result.isSuccess(votetableResult) ? votetableResult.success : null;
    let appliedVotedOutCorrections = false;
    let appliedVoteCellCorrections = false;

    // Apply Voted Out Corrections before resolving Voted Out links so a valid Correction repairs
    // a broken link and a stale Correction's key still appears in the build report.
    if (
      workingVoteTable !== null &&
      Result.isSuccess(overridesResult) &&
      votedOutCorrections.length > 0
    ) {
      const patched = applyVotedOutCorrections(
        workingVoteTable,
        votetableSource,
        votedOutCorrections,
      );

      workingVoteTable = patched.voteTable;
      seasonIssues.push(...patched.issues);
      appliedVotedOutCorrections = true;
    }

    const pageIdByTitle = new Map<string, number>();
    const castawaysByPageId = new Map<number, CastawayFact>();

    if (Result.isSuccess(castResult)) {
      const preCellLinks: Array<ReferencedLink> = [];

      for (const castRow of castResult.success) {
        preCellLinks.push({
          rawTitle: castRow.page,
          normalizedTitle: normalizeWikiTitle(castRow.page),
          source: seasonSource,
          cell: `cast row ${castRow.row} (${castRow.page})`,
        });
      }

      if (workingVoteTable !== null) {
        for (const column of workingVoteTable.columns) {
          if (column.votedOut.page !== null && !column.votedOut.marker) {
            preCellLinks.push({
              rawTitle: column.votedOut.page,
              normalizedTitle: normalizeWikiTitle(column.votedOut.page),
              source: votetableSource,
              cell: `col ${column.col} (ep ${column.episode}) Voted Out`,
            });
          }
        }

        for (const voterRow of workingVoteTable.voters) {
          if (voterRow.page !== null) {
            preCellLinks.push({
              rawTitle: voterRow.page,
              normalizedTitle: normalizeWikiTitle(voterRow.page),
              source: votetableSource,
              cell: `row ${voterRow.rows[0]!} (${voterRow.name})`,
            });
          }
        }
      }

      if (Result.isSuccess(epguideResult)) {
        for (const episodeRow of epguideResult.success.episodes) {
          const epCell = `episode ${episodeRow.number} Eliminated`;

          for (const departure of [...episodeRow.departures, ...episodeRow.sideDepartures]) {
            for (const page of departure.pages) {
              if (page !== null) {
                preCellLinks.push({
                  rawTitle: page,
                  normalizedTitle: normalizeWikiTitle(page),
                  source: epguideSource,
                  cell: epCell,
                });
              }
            }
          }
        }
      }

      yield* resolveReferencedLinks(
        preCellLinks,
        castawayPageIdByNormalizedTitle,
        castawayPinByPageId,
        pageIdByTitle,
        seasonIssues,
        resolvedRedirects,
      );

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

      if (
        workingVoteTable !== null &&
        Result.isSuccess(overridesResult) &&
        voteCellCorrections.length > 0 &&
        seasonIssues.length === 0
      ) {
        const patchedCells = applyVoteCellCorrections({
          cast: castResult.success,
          voteTable: workingVoteTable,
          votetableSource,
          pageIdByTitle,
          castawaysByPageId,
          corrections: voteCellCorrections,
          aliasSupplements,
        });

        workingVoteTable = patchedCells.voteTable;
        seasonIssues.push(...patchedCells.issues);
        appliedVoteCellCorrections = true;
      }

      if (workingVoteTable !== null) {
        const ballotLinks: Array<ReferencedLink> = [];

        for (const voterRow of workingVoteTable.voters) {
          const rowNumber = voterRow.rows[0]!;

          for (let colIndex = 0; colIndex < workingVoteTable.columns.length; colIndex++) {
            const column = workingVoteTable.columns[colIndex]!;
            const slot = voterRow.cells[colIndex];

            if (slot === undefined) {
              continue;
            }

            for (let slotIndex = 0; slotIndex < slot.length; slotIndex++) {
              const cell = slot[slotIndex]!;

              if (cell.kind === "vote") {
                const cellRow = voterRow.rows[slotIndex] ?? rowNumber;

                for (const target of cell.targets) {
                  if (target.page !== null) {
                    ballotLinks.push({
                      rawTitle: target.page,
                      normalizedTitle: normalizeWikiTitle(target.page),
                      source: votetableSource,
                      cell: `row ${cellRow} (${voterRow.name}) col ${column.col} (ep ${column.episode})`,
                    });
                  }
                }
              }
            }
          }
        }

        yield* resolveReferencedLinks(
          ballotLinks,
          castawayPageIdByNormalizedTitle,
          castawayPinByPageId,
          pageIdByTitle,
          seasonIssues,
          resolvedRedirects,
        );
      }
    }

    if (
      seasonIssues.length > 0 ||
      Result.isFailure(overridesResult) ||
      Result.isFailure(castResult) ||
      Result.isFailure(epguideResult) ||
      workingVoteTable === null ||
      Result.isFailure(seasonInfoboxResult)
    ) {
      const [firstIssue, ...restIssues] = seasonIssues;

      if (firstIssue === undefined) {
        return yield* Effect.die(`Season ${manifest.season} failed without recording an issue`);
      }

      recordFailedSeason(manifest.season, seasonTitle, [firstIssue, ...restIssues]);

      continue;
    }

    const pipelineOverrides = SeasonOverrides.make({
      overrides: decodedOverrides.overrides.filter((override) => {
        if (override.kind !== "correction" || override.patch.table !== "votetable") {
          return true;
        }

        if (appliedVotedOutCorrections && override.patch.field === "votedOut") {
          return false;
        }

        if (
          appliedVoteCellCorrections &&
          (override.patch.field === "cell" || override.patch.field === "juryCell")
        ) {
          return false;
        }

        return true;
      }),
      acknowledgements: decodedOverrides.acknowledgements,
    });

    const tables = SeasonExtractedTables.make({
      season: manifest.season,
      pages: {
        season: seasonSource,
        epguide: epguideSource,
        votetable: votetableSource,
      },
      cast: castResult.success,
      episodes: epguideResult.success.episodes,
      postGameBroadcasts: epguideResult.success.postGameBroadcasts,
      unairedEpisodes: epguideResult.success.unairedEpisodes,
      voteTable: workingVoteTable,
    });

    const survivorTables = yield* loadSurvivoRTablesOnce(manifest.survivor.sha);

    const outcome = yield* runSeasonPipeline({
      tables,
      seasonInfobox: seasonInfoboxResult.success,
      pageIdByTitle,
      castawaysByPageId,
      tribeColors,
      overrides: pipelineOverrides,
      ledger: committedLedger,
      existingCastawaysByPageId: runCastawaysByPageId,
      survivor: normalizeSurvivoRSeason(survivorTables, manifest.season),
    });

    if (outcome.status === "blocked") {
      recordFailedSeason(manifest.season, seasonTitle, outcome.issues);

      continue;
    }

    for (const castaway of outcome.castaways) {
      if (!runCastawaysByPageId.has(castaway.wikiPageId)) {
        runCastawaysByPageId.set(castaway.wikiPageId, castaway);
      }
    }

    candidatePublished.push({
      season: outcome.season,
      castaways: outcome.castaways,
      notices: outcome.notices,
      title: seasonTitle,
      castawayFactsByPageId: castawaysByPageId,
      overrides: decodedOverrides,
      survivorSha: manifest.survivor.sha,
      survivorCheckedThroughEpisode: outcome.survivorCheckedThroughEpisode,
    });
  }

  const reconciled = reconcilePublishedCastaways(candidatePublished);
  const newlyPublishedSeasons: Array<SeasonDataset> = [];
  const publishedSeasonNumbers = new Set<number>();
  const castawayPageIdsByPublishedSeason = new Map<number, ReadonlySet<number>>();
  const survivorCheckedThroughEpisodeBySeason = new Map<number, number>();
  const publishedCastawaysByPageId = new Map<number, Castaway>();

  for (const candidate of candidatePublished) {
    const conflictIssues = reconciled.blockedBySeason.get(candidate.season.number);

    if (conflictIssues !== undefined && conflictIssues.length > 0) {
      const [firstIssue, ...restIssues] = conflictIssues;

      if (firstIssue !== undefined) {
        recordFailedSeason(candidate.season.number, candidate.title, [firstIssue, ...restIssues]);
      }

      continue;
    }

    newlyPublishedSeasons.push(candidate.season);
    publishedSeasonNumbers.add(candidate.season.number);
    survivorCheckedThroughEpisodeBySeason.set(
      candidate.season.number,
      candidate.survivorCheckedThroughEpisode,
    );
    castawayPageIdsByPublishedSeason.set(
      candidate.season.number,
      new Set(candidate.castaways.map((castaway) => castaway.wikiPageId)),
    );

    for (const castaway of candidate.castaways) {
      const birthDate = reconciled.reconciledBirthDateByPageId.has(castaway.wikiPageId)
        ? reconciled.reconciledBirthDateByPageId.get(castaway.wikiPageId)!
        : castaway.birthDate;

      publishedCastawaysByPageId.set(
        castaway.wikiPageId,
        Castaway.make({
          id: castaway.id,
          name: castaway.name,
          birthDate,
          wikiPageId: castaway.wikiPageId,
        }),
      );
    }

    const totalVotes = candidate.season.tribalCouncils.reduce(
      (sum, council) => sum + council.votes.length,
      0,
    );

    seasonReports.push(
      PublishedSeasonSummary.make({
        season: candidate.season.number,
        title: candidate.season.title,
        appearances: candidate.season.appearances.length,
        episodes: candidate.season.episodes.length,
        tribes: candidate.season.tribes.length,
        phases: candidate.season.phases.length,
        tribalCouncils: candidate.season.tribalCouncils.length,
        votes: totalVotes,
        exits: candidate.season.exits.length,
        juryVotes: candidate.season.finalTribalCouncil?.juryVotes.length ?? 0,
        notices: candidate.notices,
        survivorSha: candidate.survivorSha,
        survivorCheckedThroughEpisode: candidate.survivorCheckedThroughEpisode,
      }),
    );
  }

  for (const committedSeason of preservedSeasonsByNumber.values()) {
    for (const appearance of committedSeason.appearances) {
      const castaway = committedCastawaysById.get(appearance.castawayId);

      if (castaway !== undefined && !publishedCastawaysByPageId.has(castaway.wikiPageId)) {
        publishedCastawaysByPageId.set(castaway.wikiPageId, castaway);
      }
    }
  }

  // Keep only Castaways that have at least one published or preserved Appearance.
  const referencedCastawayIds = new Set<string>();

  for (const season of [...newlyPublishedSeasons, ...preservedSeasonsByNumber.values()]) {
    for (const appearance of season.appearances) {
      referencedCastawayIds.add(appearance.castawayId);
    }
  }

  const publishedCastaways = Array.from(publishedCastawaysByPageId.values())
    .filter((castaway) => referencedCastawayIds.has(castaway.id))
    .toSorted(byCastawayNameThenId);

  // Write data/castaways.json atomically (leaving it untouched if byte-identical).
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

  const castawaysExists = yield* fs.exists(castawaysPath).pipe(
    Effect.mapError(
      (cause) =>
        new BuildIoError({
          path: castawaysPath,
          operation: "exists",
          detail: cause.message,
          cause,
        }),
    ),
  );

  const existingCastawaysRaw = castawaysExists
    ? yield* fs.readFileString(castawaysPath).pipe(
        Effect.mapError(
          (cause) =>
            new BuildIoError({
              path: castawaysPath,
              operation: "read",
              detail: cause.message,
              cause,
            }),
        ),
      )
    : undefined;

  if (existingCastawaysRaw !== formattedCastaways) {
    yield* writeAtomicOrBuildError(fs, path, castawaysPath, "write", formattedCastaways);
  }

  // Write data/seasons/<n>.json ONLY for newly published Seasons; kept and excluded committed
  // Seasons stay untouched on disk so they survive byte for byte.
  const seasonsDir = path.join(config.dataDir, "seasons");

  const activeSeasonFileNames = new Set<string>(
    Array.from(preservedSeasonsByNumber.keys(), (seasonNumber) => `${seasonNumber}.json`),
  );

  for (const season of newlyPublishedSeasons) {
    const fileName = `${season.number}.json`;
    const seasonPath = path.join(seasonsDir, fileName);

    activeSeasonFileNames.add(fileName);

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

  // Remove orphaned season files whose manifests no longer exist so data/ and seed.sql stay consistent.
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
      if (fileName.endsWith(".json") && !activeSeasonFileNames.has(fileName)) {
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
    keptCount: sortedSeasons.filter((entry) => entry.status === "kept").length,
    blockedCount: sortedSeasons.filter((entry) => entry.status === "blocked").length,
    leftOutCount: sortedSeasons.filter((entry) => entry.status === "left_out").length,
    castawayCount: publishedCastaways.length,
    reportPath: config.reportPath,
  });

  const markdown = formatMarkdownReport(report);

  yield* writeAtomicOrBuildError(fs, path, config.reportPath, "write-report", markdown);

  yield* Console.log(formatSummaryTable(report));

  return {
    report,
    publishedSeasonNumbers,
    keptSeasonNumbers,
    blockedSeasonNumbers,
    castawayPageIdsByPublishedSeason,
    survivorCheckedThroughEpisodeBySeason,
    resolvedRedirects,
  };
});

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
  | BuildIoError
  | SurvivoRError,
  | ScraperConfig
  | Manifests
  | Ledger
  | Overrides
  | RevisionCache
  | WikiClient
  | SurvivoRClient
  | HtmlParser
  | FileSystem.FileSystem
  | Path.Path
  | SecureRandom.SecureRandom
> {
  const manifests = yield* Manifests;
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

  const result = yield* runBuildPipeline({
    attemptedManifests,
    leftOutEntries,
    shared: Option.getOrUndefined(sharedOption),
    manifestedSeasonNumbers: new Set(allManifests.map((manifest) => manifest.season)),
  });

  // build never moves a pin, survivoR's SHA included; it only records how far that pinned commit
  // checked a Season it published (a new manifest starts at Episode 0).
  for (const manifest of attemptedManifests) {
    const checkedThroughEpisode = result.survivorCheckedThroughEpisodeBySeason.get(manifest.season);

    if (
      checkedThroughEpisode !== undefined &&
      checkedThroughEpisode !== manifest.survivor.checkedThroughEpisode
    ) {
      yield* manifests.writeSeason(
        SeasonManifest.make({
          season: manifest.season,
          pages: manifest.pages,
          survivor: { sha: manifest.survivor.sha, checkedThroughEpisode },
        }),
      );
    }
  }

  // Recording a redirect moves no pin: it only spares the next build (and the offline corpus
  // rebuild, which can't ask) the lookup this one made.
  if (Option.isSome(sharedOption) && result.resolvedRedirects.size > 0) {
    const shared = sharedOption.value;

    yield* manifests.writeShared(
      SharedManifest.make({
        castaways: shared.castaways,
        templates: shared.templates,
        redirects: mergeRedirects(
          redirectPageIdByTitle(shared),
          result.resolvedRedirects,
          new Set(shared.castaways.map((pin) => pin.pageId)),
        ),
      }),
    );
  }

  return result.report;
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
