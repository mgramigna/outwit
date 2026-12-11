import { type Castaway, PositiveInt } from "@outwit/domain";
import { Effect, type FileSystem, Option, type Path, Result } from "effect";
import { Argument, Command } from "effect/cli";
import type { SecureRandom } from "effect/crypto";
import { deriveSeasonTitle, normalizeWikiTitle } from "../assemble/season.ts";
import { type SeasonIssue, SourceIssue } from "../assemble/schema.ts";
import { RevisionCache } from "../cache.ts";
import type { ScraperConfig } from "../config.ts";
import {
  type BuildIoError,
  type CacheError,
  type ExtractError,
  type LedgerError,
  ManifestError,
  type OverrideIoError,
  type Sha1MismatchError,
  type SurvivoRError,
  type WikiClientError,
} from "../errors.ts";
import { extractCastLinks } from "../extract/cast.ts";
import { type CastLink, PageSource } from "../extract/schema.ts";
import type { HtmlParser } from "../html/parser.ts";
import { Ledger } from "../ledger.ts";
import { Manifests, mergeRedirects, redirectPageIdByTitle } from "../manifest.ts";
import type { Overrides } from "../overrides/service.ts";
import { type BuildReport, LeftOutSeasonSummary } from "../report.ts";
import {
  CASTAWAY_INFOBOX_TEMPLATE,
  SeasonManifest,
  SeasonManifestPage,
  SharedManifest,
  SharedManifestPage,
  TRIBECOLOR_TITLE,
} from "../schema.ts";
import { SurvivoRClient } from "../survivor/client.ts";
import { WikiClient } from "../wiki/client.ts";
import type { FoundPageLatestRevision, ResolvedPageRevision } from "../wiki/schema.ts";
import { type PreFailedSeason, runBuildPipeline } from "./build.ts";
import { fetchRevisionTargets, type PinnedRevisionTarget } from "./fetch.ts";

export interface UpdateDatasetOptions {
  readonly seasons?: ReadonlyArray<number> | undefined;
}

const isCastawayPage = (page: FoundPageLatestRevision | ResolvedPageRevision): boolean =>
  page.ns === 0 && (page.templates ?? []).includes(CASTAWAY_INFOBOX_TEMPLATE);

const nonCastawayDetail = (page: FoundPageLatestRevision | ResolvedPageRevision): string =>
  page.ns !== 0
    ? `Resolved page "${page.title}" is in namespace ${page.ns ?? "unknown"}, expected main namespace (0)`
    : `Resolved page "${page.title}" does not transclude ${CASTAWAY_INFOBOX_TEMPLATE}`;

const extractErrorToIssue = (error: ExtractError): SourceIssue =>
  SourceIssue.make({
    stage: "extract",
    errorKind: error.kind,
    page: error.page,
    revId: error.revId,
    cell: error.cell,
    detail: error.detail,
  });

const seasonManifestPageEquals = (a: SeasonManifestPage, b: SeasonManifestPage): boolean =>
  a.role === b.role &&
  a.title === b.title &&
  a.pageId === b.pageId &&
  a.revId === b.revId &&
  a.sha1 === b.sha1 &&
  a.revTimestamp === b.revTimestamp;

const seasonManifestEquals = (a: SeasonManifest, b: SeasonManifest): boolean =>
  a.season === b.season &&
  a.survivor.sha === b.survivor.sha &&
  a.survivor.checkedThroughEpisode === b.survivor.checkedThroughEpisode &&
  a.pages.length === b.pages.length &&
  a.pages.every((page, index) => {
    const other = b.pages[index];

    return other !== undefined && seasonManifestPageEquals(page, other);
  });

const sharedManifestPageEquals = (a: SharedManifestPage, b: SharedManifestPage): boolean =>
  a.pageId === b.pageId &&
  a.title === b.title &&
  a.revId === b.revId &&
  a.sha1 === b.sha1 &&
  a.revTimestamp === b.revTimestamp;

const sharedManifestPageListEquals = (
  a: ReadonlyArray<SharedManifestPage>,
  b: ReadonlyArray<SharedManifestPage>,
): boolean => {
  const sortedA = a.toSorted((x, y) => x.pageId - y.pageId);
  const sortedB = b.toSorted((x, y) => x.pageId - y.pageId);

  return (
    sortedA.length === sortedB.length &&
    sortedA.every((entry, index) => {
      const other = sortedB[index];

      return other !== undefined && sharedManifestPageEquals(entry, other);
    })
  );
};

const redirectListKey = (manifest: SharedManifest): string =>
  JSON.stringify(
    (manifest.redirects ?? [])
      .map((redirect) => [redirect.title, redirect.pageId] as const)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );

const sharedManifestEquals = (a: SharedManifest, b: SharedManifest): boolean =>
  sharedManifestPageListEquals(a.castaways, b.castaways) &&
  sharedManifestPageListEquals(a.templates, b.templates) &&
  redirectListKey(a) === redirectListKey(b);

const recordPreFailed = (
  map: Map<number, { readonly title: string | null; readonly issues: Array<SeasonIssue> }>,
  seasonNumber: number,
  title: string | null,
  issue: SeasonIssue,
): void => {
  const existing = map.get(seasonNumber);

  if (existing === undefined) {
    map.set(seasonNumber, { title, issues: [issue] });
  } else {
    existing.issues.push(issue);
  }
};

export const updateDataset = Effect.fn("Scraper.updateDataset")(function* (
  options?: UpdateDatasetOptions,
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
  const ledgerService = yield* Ledger;
  const cache = yield* RevisionCache;
  const wikiClient = yield* WikiClient;

  const allManifests = yield* manifests.listSeasons();
  const sharedOption = yield* manifests.readShared();
  const committedLedger = yield* ledgerService.read();
  const manifestBySeason = new Map(allManifests.map((manifest) => [manifest.season, manifest]));

  const committedCastawaysById = new Map<string, Castaway>(
    Array.from(committedLedger.castawaysByPageId.values(), (castaway) => [castaway.id, castaway]),
  );

  const requestedSeasons = options?.seasons ?? [];
  const targetManifests: Array<SeasonManifest> = [];
  const excludedManifests: Array<SeasonManifest> = [];
  const leftOutEntries: Array<LeftOutSeasonSummary> = [];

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
        targetManifests.push(manifest);
      }
    }

    for (const manifest of allManifests) {
      if (!requestedSet.has(manifest.season)) {
        excludedManifests.push(manifest);
        leftOutEntries.push(
          LeftOutSeasonSummary.make({
            season: manifest.season,
            reason: "Excluded by Season filter",
          }),
        );
      }
    }
  } else {
    targetManifests.push(...allManifests);
  }

  const manifestedSeasonNumbers = new Set(allManifests.map((manifest) => manifest.season));

  if (targetManifests.length === 0) {
    const emptyResult = yield* runBuildPipeline({
      attemptedManifests: [],
      leftOutEntries,
      shared: Option.getOrUndefined(sharedOption),
      manifestedSeasonNumbers,
    });

    return emptyResult.report;
  }

  // Every targeted Season is re-checked against survivoR's latest commit; the pin advances with the
  // rest of the manifest, only for Seasons that publish.
  const survivorHead = yield* (yield* SurvivoRClient).resolveHead();

  const oldShared = Option.getOrUndefined(sharedOption);
  const oldCastawaysByPageId = new Map<number, SharedManifestPage>();
  const oldRedirects = redirectPageIdByTitle(oldShared);
  const oldCastawayPageIdByNormalizedTitle = new Map(oldRedirects);

  for (const pin of oldShared?.castaways ?? []) {
    oldCastawaysByPageId.set(pin.pageId, pin);
    oldCastawayPageIdByNormalizedTitle.set(normalizeWikiTitle(pin.title), pin.pageId);
  }

  const oldTemplatesByPageId = new Map<number, SharedManifestPage>();

  for (const pin of oldShared?.templates ?? []) {
    oldTemplatesByPageId.set(pin.pageId, pin);
  }

  const oldTribecolorPin = oldShared?.templates.find((entry) => entry.title === TRIBECOLOR_TITLE);

  // Cache of castaway pageIds referenced by each Season's existing (old) manifest.
  const oldSeasonCastPageIdsCache = new Map<number, Option.Option<ReadonlySet<number>>>();

  const readOldSeasonCastPageIds = Effect.fn("Update.readOldSeasonCastPageIds")(function* (
    manifest: SeasonManifest,
  ): Effect.fn.Return<
    Option.Option<ReadonlySet<number>>,
    CacheError | Sha1MismatchError | WikiClientError | ManifestError,
    RevisionCache | WikiClient | HtmlParser
  > {
    const cached = oldSeasonCastPageIdsCache.get(manifest.season);

    if (cached !== undefined) {
      return cached;
    }

    // A previously committed Season's appearances already record every castaway pageId from its
    // currently pinned manifest without any extra cache or network reads.
    const committedSeason = committedLedger.seasonsByNumber.get(manifest.season);

    if (committedSeason !== undefined) {
      const pageIds = new Set<number>();

      for (const appearance of committedSeason.appearances) {
        const castaway = committedCastawaysById.get(appearance.castawayId);

        if (castaway !== undefined) {
          pageIds.add(castaway.wikiPageId);
        }
      }

      const result = Option.some<ReadonlySet<number>>(pageIds);

      oldSeasonCastPageIdsCache.set(manifest.season, result);

      return result;
    }

    const seasonPage = manifest.pages.find((entry) => entry.role === "season");

    if (seasonPage === undefined) {
      return yield* new ManifestError({
        path: manifests.seasonPath(manifest.season),
        operation: "validate",
        detail: `Season ${manifest.season} manifest is missing required "season" page`,
      });
    }

    const status = yield* cache.status(seasonPage.revId);

    if (!status.hasParsoidHtml) {
      yield* fetchRevisionTargets([{ revId: seasonPage.revId, sha1: seasonPage.sha1 }], {
        silent: true,
      });
    } else if (status.hasWikitext) {
      yield* cache.verifyCachedWikitext(seasonPage.revId, seasonPage.sha1);
    }

    const html = yield* cache.readParsoidHtml(seasonPage.revId);

    const extracted = yield* extractCastLinks(
      html,
      PageSource.make({ page: seasonPage.title, revId: seasonPage.revId }),
    ).pipe(Effect.result);

    if (Result.isFailure(extracted)) {
      oldSeasonCastPageIdsCache.set(manifest.season, Option.none());

      return Option.none();
    }

    const pageIds = new Set<number>();
    const unresolvedLinks: Array<string> = [];

    for (const link of extracted.success) {
      const direct = oldCastawayPageIdByNormalizedTitle.get(normalizeWikiTitle(link.link));

      if (direct !== undefined) {
        pageIds.add(direct);
      } else {
        unresolvedLinks.push(link.link);
      }
    }

    if (unresolvedLinks.length > 0) {
      const resolved = yield* wikiClient.resolvePages(unresolvedLinks).pipe(
        Effect.map(Result.succeed),
        Effect.catchTag("WikiPageNotFoundError", () => Effect.succeed(Result.fail(undefined))),
      );

      if (Result.isFailure(resolved)) {
        oldSeasonCastPageIdsCache.set(manifest.season, Option.none());

        return Option.none();
      }

      for (const page of resolved.success) {
        pageIds.add(page.pageId);
      }
    }

    const result = Option.some<ReadonlySet<number>>(pageIds);

    oldSeasonCastPageIdsCache.set(manifest.season, result);

    return result;
  });

  // Collect all pinned pageIds to check for newer `lastrevid`s in batches of 50.
  const pageIdsToCheck = new Set<number>();

  for (const manifest of targetManifests) {
    for (const page of manifest.pages) {
      pageIdsToCheck.add(page.pageId);
    }
  }

  if (oldTribecolorPin !== undefined) {
    pageIdsToCheck.add(oldTribecolorPin.pageId);
  }

  const initialTargetCastawayPageIds = new Set<number>();

  if (requestedSeasons.length === 0) {
    for (const pageId of oldCastawaysByPageId.keys()) {
      pageIdsToCheck.add(pageId);
      initialTargetCastawayPageIds.add(pageId);
    }
  } else {
    for (const manifest of targetManifests) {
      const castPageIdsOption = yield* readOldSeasonCastPageIds(manifest);

      if (Option.isSome(castPageIdsOption)) {
        for (const pageId of castPageIdsOption.value) {
          if (oldCastawaysByPageId.has(pageId)) {
            pageIdsToCheck.add(pageId);
            initialTargetCastawayPageIds.add(pageId);
          }
        }
      }
    }
  }

  const latestByPageId = yield* wikiClient.fetchLatestRevisionsByPageId(
    Array.from(pageIdsToCheck),
    { checkTemplates: [CASTAWAY_INFOBOX_TEMPLATE] },
  );

  const preFailedIssues = new Map<
    number,
    { readonly title: string | null; readonly issues: Array<SeasonIssue> }
  >();

  // Build candidate Season manifests for targeted Seasons.
  const candidateManifestBySeason = new Map<number, SeasonManifest>();
  const seasonPageChanged = new Set<number>();

  for (const manifest of targetManifests) {
    const oldSeasonPage = manifest.pages.find((entry) => entry.role === "season");
    const seasonTitle = oldSeasonPage === undefined ? null : deriveSeasonTitle(oldSeasonPage.title);
    const nextPages: Array<SeasonManifestPage> = [];
    let hasMissing = false;

    for (const page of manifest.pages) {
      const latest = latestByPageId.get(page.pageId);

      if (latest === undefined || latest.status === "missing") {
        hasMissing = true;
        recordPreFailed(
          preFailedIssues,
          manifest.season,
          seasonTitle,
          SourceIssue.make({
            stage: "fetch",
            errorKind: "missing_page",
            page: page.title,
            revId: page.revId,
            cell: page.role,
            detail: `Pinned ${page.role} page "${page.title}" (pageId ${page.pageId}) is missing on the wiki: ${latest?.reason ?? "not returned"}`,
          }),
        );

        continue;
      }

      if (latest.lastRevId !== page.revId || latest.title !== page.title) {
        if (page.role === "season") {
          seasonPageChanged.add(manifest.season);
        }

        nextPages.push(
          SeasonManifestPage.make({
            role: page.role,
            title: latest.title,
            pageId: page.pageId,
            revId: latest.revId,
            sha1: latest.sha1,
            revTimestamp: latest.revTimestamp,
          }),
        );
      } else {
        nextPages.push(page);
      }
    }

    if (!hasMissing) {
      const [firstPage, ...restPages] = nextPages;

      if (firstPage === undefined) {
        return yield* new ManifestError({
          path: manifests.seasonPath(manifest.season),
          operation: "validate",
          detail: `Season ${manifest.season} manifest has no pages`,
        });
      }

      candidateManifestBySeason.set(
        manifest.season,
        SeasonManifest.make({
          season: manifest.season,
          pages: [firstPage, ...restPages],
          survivor: {
            sha: survivorHead,
            checkedThroughEpisode: manifest.survivor.checkedThroughEpisode,
          },
        }),
      );
    }
  }

  // Evaluate Template:Tribecolor candidate pin.
  const candidateTemplatesByPageId = new Map(oldTemplatesByPageId);
  let candidateTribecolorPin = oldTribecolorPin;
  let tribecolorMoved = false;

  if (oldTribecolorPin !== undefined) {
    const latestTribecolor = latestByPageId.get(oldTribecolorPin.pageId);

    if (latestTribecolor === undefined || latestTribecolor.status === "missing") {
      const issue = SourceIssue.make({
        stage: "fetch",
        errorKind: "missing_page",
        page: oldTribecolorPin.title,
        revId: oldTribecolorPin.revId,
        cell: "template",
        detail: `Pinned ${TRIBECOLOR_TITLE} (pageId ${oldTribecolorPin.pageId}) is missing on the wiki: ${latestTribecolor?.reason ?? "not returned"}`,
      });

      for (const manifest of targetManifests) {
        const oldSeasonPage = manifest.pages.find((entry) => entry.role === "season");

        recordPreFailed(
          preFailedIssues,
          manifest.season,
          oldSeasonPage === undefined ? null : deriveSeasonTitle(oldSeasonPage.title),
          issue,
        );
      }
    } else if (
      latestTribecolor.lastRevId !== oldTribecolorPin.revId ||
      latestTribecolor.title !== oldTribecolorPin.title
    ) {
      candidateTribecolorPin = SharedManifestPage.make({
        pageId: oldTribecolorPin.pageId,
        title: latestTribecolor.title,
        revId: latestTribecolor.revId,
        sha1: latestTribecolor.sha1,
        revTimestamp: latestTribecolor.revTimestamp,
      });
      candidateTemplatesByPageId.set(oldTribecolorPin.pageId, candidateTribecolorPin);
      tribecolorMoved = true;
    }
  }

  // Evaluate checked castaway pins.
  const candidateCastawaysByPageId = new Map(oldCastawaysByPageId);
  const checkedValidCastawayPageIdByNormalizedTitle = new Map<string, number>();
  const movedCastawayPageIds = new Set<number>();
  const missingCastawayPageIds = new Set<number>();
  const nonCastawayByPageId = new Map<number, FoundPageLatestRevision>();

  for (const pageId of initialTargetCastawayPageIds) {
    const oldPin = oldCastawaysByPageId.get(pageId);

    if (oldPin === undefined) {
      continue;
    }

    const latest = latestByPageId.get(pageId);

    if (latest === undefined || latest.status === "missing") {
      missingCastawayPageIds.add(pageId);

      continue;
    }

    if (!isCastawayPage(latest)) {
      nonCastawayByPageId.set(pageId, latest);

      continue;
    }

    checkedValidCastawayPageIdByNormalizedTitle.set(normalizeWikiTitle(latest.title), pageId);

    if (latest.lastRevId !== oldPin.revId || latest.title !== oldPin.title) {
      candidateCastawaysByPageId.set(
        pageId,
        SharedManifestPage.make({
          pageId,
          title: latest.title,
          revId: latest.revId,
          sha1: latest.sha1,
          revTimestamp: latest.revTimestamp,
        }),
      );
      movedCastawayPageIds.add(pageId);
    }
  }

  // Fetch candidate season pages that moved (or are not yet cached) so we can discover castaway
  // links before rebuilding.
  const seasonsNeedingLinkDiscovery: Array<SeasonManifest> = [];
  const seasonPageFetchTargets: Array<PinnedRevisionTarget> = [];

  for (const manifest of targetManifests) {
    if (preFailedIssues.has(manifest.season)) {
      continue;
    }

    const candidate = candidateManifestBySeason.get(manifest.season);

    if (candidate === undefined) {
      continue;
    }

    const oldCastIdsOption = yield* readOldSeasonCastPageIds(manifest);

    const hasMissingOrInvalidCastaway =
      Option.isSome(oldCastIdsOption) &&
      Array.from(oldCastIdsOption.value).some(
        (pageId) => missingCastawayPageIds.has(pageId) || nonCastawayByPageId.has(pageId),
      );

    if (seasonPageChanged.has(manifest.season) || hasMissingOrInvalidCastaway) {
      seasonsNeedingLinkDiscovery.push(candidate);

      const seasonPage = candidate.pages.find((entry) => entry.role === "season");

      if (seasonPage !== undefined) {
        seasonPageFetchTargets.push({
          revId: seasonPage.revId,
          sha1: seasonPage.sha1,
        });
      }
    }
  }

  if (seasonPageFetchTargets.length > 0) {
    yield* fetchRevisionTargets(seasonPageFetchTargets, { silent: true });
  }

  // Discover and validate castaway links for every targeted Season whose season page changed
  // or whose pinned castaway went missing/non-castaway.
  const candidateCastPageIdsBySeason = new Map<number, ReadonlySet<number>>();

  for (const candidate of seasonsNeedingLinkDiscovery) {
    const seasonPage = candidate.pages.find((entry) => entry.role === "season");

    if (seasonPage === undefined) {
      continue;
    }

    const seasonSource = PageSource.make({ page: seasonPage.title, revId: seasonPage.revId });
    const seasonTitle = deriveSeasonTitle(seasonPage.title);
    const seasonHtml = yield* cache.readParsoidHtml(seasonPage.revId);

    const castLinksResult = yield* extractCastLinks(seasonHtml, seasonSource).pipe(Effect.result);

    if (Result.isFailure(castLinksResult)) {
      recordPreFailed(
        preFailedIssues,
        candidate.season,
        seasonTitle,
        extractErrorToIssue(castLinksResult.failure),
      );

      continue;
    }

    const castLinks = castLinksResult.success;
    const firstCellByLink = new Map<string, CastLink>();

    for (const entry of castLinks) {
      if (!firstCellByLink.has(entry.link)) {
        firstCellByLink.set(entry.link, entry);
      }
    }

    const seasonCastPageIds = new Set<number>();
    const unresolvedLinks: Array<CastLink> = [];

    for (const entry of castLinks) {
      const matchedPageId = checkedValidCastawayPageIdByNormalizedTitle.get(
        normalizeWikiTitle(entry.link),
      );

      if (matchedPageId !== undefined) {
        seasonCastPageIds.add(matchedPageId);
      } else {
        unresolvedLinks.push(entry);
      }
    }

    if (unresolvedLinks.length > 0) {
      const resolvedResult = yield* wikiClient
        .resolvePages(
          unresolvedLinks.map((entry) => entry.link),
          { checkTemplates: [CASTAWAY_INFOBOX_TEMPLATE] },
        )
        .pipe(
          Effect.map(Result.succeed),
          Effect.catchTag("WikiPageNotFoundError", (error) => Effect.succeed(Result.fail(error))),
        );

      if (Result.isFailure(resolvedResult)) {
        const error = resolvedResult.failure;
        const matchedLink = firstCellByLink.get(error.requestedTitle) ?? unresolvedLinks[0]!;

        recordPreFailed(
          preFailedIssues,
          candidate.season,
          seasonTitle,
          SourceIssue.make({
            stage: "link",
            errorKind: "missing_page",
            page: seasonPage.title,
            revId: seasonPage.revId,
            cell: matchedLink.cell,
            detail: `Castaway link "${error.requestedTitle}" could not be resolved: ${error.reason}`,
          }),
        );

        continue;
      }

      let hasNonCastaway = false;

      for (let i = 0; i < unresolvedLinks.length; i++) {
        const castLink = unresolvedLinks[i]!;
        const resolved = resolvedResult.success[i];

        if (resolved === undefined) {
          continue;
        }

        if (!isCastawayPage(resolved)) {
          hasNonCastaway = true;
          recordPreFailed(
            preFailedIssues,
            candidate.season,
            seasonTitle,
            SourceIssue.make({
              stage: "link",
              errorKind: "non_castaway_page",
              page: seasonPage.title,
              revId: seasonPage.revId,
              cell: castLink.cell,
              detail: nonCastawayDetail(resolved),
            }),
          );

          continue;
        }

        seasonCastPageIds.add(resolved.pageId);
        checkedValidCastawayPageIdByNormalizedTitle.set(
          normalizeWikiTitle(resolved.title),
          resolved.pageId,
        );

        const nextPin = SharedManifestPage.make({
          pageId: resolved.pageId,
          title: resolved.title,
          revId: resolved.revId,
          sha1: resolved.sha1,
          revTimestamp: resolved.revTimestamp,
        });

        const oldPin = oldCastawaysByPageId.get(resolved.pageId);

        candidateCastawaysByPageId.set(resolved.pageId, nextPin);

        if (
          oldPin !== undefined &&
          (nextPin.revId !== oldPin.revId || nextPin.title !== oldPin.title)
        ) {
          movedCastawayPageIds.add(resolved.pageId);
        }
      }

      if (hasNonCastaway) {
        continue;
      }
    }

    candidateCastPageIdsBySeason.set(candidate.season, seasonCastPageIds);
  }

  // Collect the active rebuild set: non-preFailed targeted Seasons, PLUS any excluded Season
  // that shares a moved castaway pin or depends on a moved Template:Tribecolor.
  const rebuildManifests: Array<SeasonManifest> = [];
  const activeMovedCastawayPageIds = new Set<number>();

  for (const manifest of targetManifests) {
    if (preFailedIssues.has(manifest.season)) {
      continue;
    }

    const candidate = candidateManifestBySeason.get(manifest.season);

    if (candidate === undefined) {
      continue;
    }

    rebuildManifests.push(candidate);

    const castIds =
      candidateCastPageIdsBySeason.get(manifest.season) ??
      Option.getOrElse(yield* readOldSeasonCastPageIds(manifest), () => new Set<number>());

    for (const pageId of castIds) {
      if (movedCastawayPageIds.has(pageId)) {
        activeMovedCastawayPageIds.add(pageId);
      }
    }
  }

  const pulledInSeasons = new Set<number>();

  if (
    excludedManifests.length > 0 &&
    (activeMovedCastawayPageIds.size > 0 || (tribecolorMoved && rebuildManifests.length > 0))
  ) {
    for (const excluded of excludedManifests) {
      let affected = tribecolorMoved && rebuildManifests.length > 0;

      if (!affected) {
        const excludedCastIdsOption = yield* readOldSeasonCastPageIds(excluded);

        if (Option.isSome(excludedCastIdsOption)) {
          for (const pageId of excludedCastIdsOption.value) {
            if (activeMovedCastawayPageIds.has(pageId)) {
              affected = true;

              break;
            }
          }
        }
      }

      if (affected) {
        pulledInSeasons.add(excluded.season);
        // Keep the excluded Season's own three pages at their existing pins; only shared pins moved.
        rebuildManifests.push(excluded);
      }
    }
  }

  const finalLeftOutEntries = leftOutEntries.filter((entry) => !pulledInSeasons.has(entry.season));

  // Fetch all missing candidate revisions needed to run the build pipeline for rebuildManifests.
  const buildFetchTargets: Array<PinnedRevisionTarget> = [];
  const castawaysNeededForBuild = new Set<number>();

  for (const manifest of rebuildManifests) {
    for (const page of manifest.pages) {
      buildFetchTargets.push({
        revId: page.revId,
        sha1: page.sha1,
      });
    }

    const discoveredIds = candidateCastPageIdsBySeason.get(manifest.season);

    if (discoveredIds !== undefined) {
      for (const pageId of discoveredIds) {
        castawaysNeededForBuild.add(pageId);
      }
    } else {
      const oldManifest = manifestBySeason.get(manifest.season);

      if (oldManifest !== undefined) {
        const oldIdsOption = yield* readOldSeasonCastPageIds(oldManifest);

        if (Option.isSome(oldIdsOption)) {
          for (const pageId of oldIdsOption.value) {
            castawaysNeededForBuild.add(pageId);
          }
        }
      }
    }
  }

  if (rebuildManifests.length > 0 && candidateTribecolorPin !== undefined) {
    buildFetchTargets.push({
      revId: candidateTribecolorPin.revId,
      sha1: candidateTribecolorPin.sha1,
    });
  }

  for (const pageId of castawaysNeededForBuild) {
    const pin = candidateCastawaysByPageId.get(pageId);

    if (pin !== undefined) {
      buildFetchTargets.push({
        revId: pin.revId,
        sha1: pin.sha1,
      });
    }
  }

  if (buildFetchTargets.length > 0) {
    yield* fetchRevisionTargets(buildFetchTargets, { silent: true });
  }

  const candidateShared =
    candidateCastawaysByPageId.size > 0 || candidateTemplatesByPageId.size > 0
      ? SharedManifest.make({
          castaways: Array.from(candidateCastawaysByPageId.values()),
          templates: Array.from(candidateTemplatesByPageId.values()),
          redirects: mergeRedirects(
            oldRedirects,
            new Map(),
            new Set(candidateCastawaysByPageId.keys()),
          ),
        })
      : undefined;

  const preFailedMap = new Map<number, PreFailedSeason>();

  for (const [seasonNumber, entry] of preFailedIssues) {
    const [firstIssue, ...restIssues] = entry.issues;

    if (firstIssue !== undefined) {
      preFailedMap.set(seasonNumber, {
        title: entry.title,
        issues: [firstIssue, ...restIssues],
      });
    }
  }

  const buildResult = yield* runBuildPipeline({
    attemptedManifests: rebuildManifests.toSorted((a, b) => a.season - b.season),
    leftOutEntries: finalLeftOutEntries,
    shared: candidateShared,
    manifestedSeasonNumbers,
    preFailedSeasons: preFailedMap,
  });

  // Advance Season manifests ONLY for Seasons that passed (`published`).
  for (const manifest of targetManifests) {
    if (!buildResult.publishedSeasonNumbers.has(manifest.season)) {
      continue;
    }

    const candidate = candidateManifestBySeason.get(manifest.season);

    if (candidate === undefined) {
      continue;
    }

    const advanced = SeasonManifest.make({
      season: candidate.season,
      pages: candidate.pages,
      survivor: {
        sha: candidate.survivor.sha,
        checkedThroughEpisode:
          buildResult.survivorCheckedThroughEpisodeBySeason.get(manifest.season) ??
          candidate.survivor.checkedThroughEpisode,
      },
    });

    if (!seasonManifestEquals(manifest, advanced)) {
      yield* manifests.writeSeason(advanced);
    }
  }

  // Reconcile and commit shared.json:
  // - Advance Template:Tribecolor only when at least one Season passed with it.
  // - Advance/add castaway pins referenced by passing Seasons; keep old pins for castaways
  //   referenced only by kept/blocked/left-out Seasons; drop castaway pins no Season references.
  const publishedCastawayPageIds = new Set<number>();

  for (const pageIds of buildResult.castawayPageIdsByPublishedSeason.values()) {
    for (const pageId of pageIds) {
      publishedCastawayPageIds.add(pageId);
    }
  }

  const allActiveCastawayPageIds = new Set<number>(publishedCastawayPageIds);
  let canPruneOldPins = true;

  for (const manifest of allManifests) {
    if (buildResult.publishedSeasonNumbers.has(manifest.season)) {
      continue;
    }

    const oldCastIdsOption = yield* readOldSeasonCastPageIds(manifest);

    if (Option.isNone(oldCastIdsOption)) {
      canPruneOldPins = false;
    } else {
      for (const pageId of oldCastIdsOption.value) {
        allActiveCastawayPageIds.add(pageId);
      }
    }
  }

  const finalCastawaysByPageId = new Map<number, SharedManifestPage>();

  for (const pageId of allActiveCastawayPageIds) {
    if (publishedCastawayPageIds.has(pageId)) {
      const candidatePin = candidateCastawaysByPageId.get(pageId);

      if (candidatePin !== undefined) {
        finalCastawaysByPageId.set(pageId, candidatePin);
      }
    } else {
      const oldPin = oldCastawaysByPageId.get(pageId);

      if (oldPin !== undefined) {
        finalCastawaysByPageId.set(pageId, oldPin);
      }
    }
  }

  if (!canPruneOldPins) {
    for (const [pageId, oldPin] of oldCastawaysByPageId) {
      if (!finalCastawaysByPageId.has(pageId)) {
        finalCastawaysByPageId.set(pageId, oldPin);
      }
    }
  }

  const finalTemplatesByPageId = new Map(oldTemplatesByPageId);

  if (
    tribecolorMoved &&
    buildResult.publishedSeasonNumbers.size > 0 &&
    candidateTribecolorPin !== undefined
  ) {
    finalTemplatesByPageId.set(candidateTribecolorPin.pageId, candidateTribecolorPin);
  }

  const finalShared = SharedManifest.make({
    castaways: Array.from(finalCastawaysByPageId.values()),
    templates: Array.from(finalTemplatesByPageId.values()),
    redirects: mergeRedirects(
      oldRedirects,
      buildResult.resolvedRedirects,
      new Set(finalCastawaysByPageId.keys()),
    ),
  });

  if (
    (oldShared === undefined &&
      (finalShared.castaways.length > 0 || finalShared.templates.length > 0)) ||
    (oldShared !== undefined && !sharedManifestEquals(oldShared, finalShared))
  ) {
    yield* manifests.writeShared(finalShared);
  }

  return buildResult.report;
});

const seasonsArg = Argument.Int("seasons").pipe(
  Argument.withSchema(PositiveInt),
  Argument.variadic(),
  Argument.withDescription(
    "Optional Season number(s) to update; omit to update all manifested Seasons",
  ),
);

export const updateCommand = Command.make(
  "update",
  {
    seasons: seasonsArg,
  },
  ({ seasons }) => updateDataset({ seasons }).pipe(Effect.asVoid),
).pipe(
  Command.withDescription(
    "Check pinned pages for newer wiki revisions, advance passing manifests, and rebuild data/",
  ),
);
