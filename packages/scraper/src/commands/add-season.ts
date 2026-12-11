import { PositiveInt } from "@outwit/domain";
import { Console, Effect, Option, Schema } from "effect";
import { Argument, Command } from "effect/cli";
import { normalizeWikiTitle } from "../assemble/names.ts";
import { RevisionCache } from "../cache.ts";
import {
  type CacheError,
  CastawayLinkError,
  type ExtractError,
  type ManifestError,
  SeasonManifestExistsError,
  type Sha1MismatchError,
  type SurvivoRClientError,
  type WikiClientError,
  WikiPageNotFoundError,
} from "../errors.ts";
import { extractCastLinks } from "../extract/cast.ts";
import { type CastLink, PageSource } from "../extract/schema.ts";
import type { HtmlParser } from "../html/parser.ts";
import { Manifests, mergeRedirects, redirectPageIdByTitle } from "../manifest.ts";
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
import type { ParsedRevision, ResolvedPageRevision } from "../wiki/schema.ts";

export interface AddSeasonInput {
  readonly season: number;
  readonly title: string;
}

const isCastawayPage = (page: ResolvedPageRevision): boolean =>
  page.ns === 0 && (page.templates ?? []).includes(CASTAWAY_INFOBOX_TEMPLATE);

const nonCastawayDetail = (page: ResolvedPageRevision): string =>
  page.ns !== 0
    ? `Resolved page "${page.title}" is in namespace ${page.ns ?? "unknown"}, expected main namespace (0)`
    : `Resolved page "${page.title}" does not transclude ${CASTAWAY_INFOBOX_TEMPLATE}`;

export const addSeason = Effect.fn("Scraper.addSeason")(function* (
  input: AddSeasonInput,
): Effect.fn.Return<
  string,
  | SeasonManifestExistsError
  | ManifestError
  | CacheError
  | Sha1MismatchError
  | WikiClientError
  | ExtractError
  | CastawayLinkError
  | SurvivoRClientError,
  Manifests | WikiClient | SurvivoRClient | RevisionCache | HtmlParser
> {
  const manifests = yield* Manifests;
  const wikiClient = yield* WikiClient;
  const survivorClient = yield* SurvivoRClient;
  const cache = yield* RevisionCache;

  const exists = yield* manifests.seasonExists(input.season);

  if (exists) {
    return yield* new SeasonManifestExistsError({
      season: input.season,
      path: manifests.seasonPath(input.season),
    });
  }

  const existingShared = yield* manifests.readShared();
  const existingCastawaysByPageId = new Map<number, SharedManifestPage>();
  const existingTemplatesByPageId = new Map<number, SharedManifestPage>();

  if (Option.isSome(existingShared)) {
    for (const entry of existingShared.value.castaways) {
      existingCastawaysByPageId.set(entry.pageId, entry);
    }

    for (const entry of existingShared.value.templates) {
      existingTemplatesByPageId.set(entry.pageId, entry);
    }
  }

  // Keep existing shared pins untouched (ADR 0009: pins move only through `update`).
  const hasTribecolor = Array.from(existingTemplatesByPageId.values()).some(
    (entry) => entry.title === TRIBECOLOR_TITLE,
  );

  const epguideTitle = `Template:S${input.season}epguide`;
  const votetableTitle = `Template:S${input.season}votetable`;

  const initialTitles = hasTribecolor
    ? [input.title, epguideTitle, votetableTitle]
    : [input.title, epguideTitle, votetableTitle, TRIBECOLOR_TITLE];

  const resolved = yield* wikiClient.resolvePages(initialTitles);

  const seasonPage = resolved[0];
  const epguidePage = resolved[1];
  const votetablePage = resolved[2];
  const tribecolorPage = hasTribecolor ? undefined : resolved[3];

  if (
    seasonPage === undefined ||
    epguidePage === undefined ||
    votetablePage === undefined ||
    (!hasTribecolor && tribecolorPage === undefined)
  ) {
    return yield* Effect.die("resolvePages returned fewer pages than requested");
  }

  // Reuse cached Parsoid HTML if this exact season revision was already fetched; otherwise fetch
  // once and defer writing to the cache until every castaway link is verified.
  const seasonCacheStatus = yield* cache.status(seasonPage.revId);
  let seasonHtml: string;
  let fetchedSeasonParse: ParsedRevision | undefined;

  if (seasonCacheStatus.hasParsoidHtml) {
    if (seasonCacheStatus.hasWikitext) {
      yield* cache.verifyCachedWikitext(seasonPage.revId, seasonPage.sha1);
    }

    seasonHtml = yield* cache.readParsoidHtml(seasonPage.revId);
  } else {
    fetchedSeasonParse = yield* wikiClient.fetchParsoidHtml(seasonPage.revId);
    seasonHtml = fetchedSeasonParse.parsoidHtml;
  }

  const castLinks = yield* extractCastLinks(
    seasonHtml,
    PageSource.make({ page: seasonPage.title, revId: seasonPage.revId }),
  );

  const firstCellByLink = new Map<string, CastLink>();

  for (const entry of castLinks) {
    if (!firstCellByLink.has(entry.link)) {
      firstCellByLink.set(entry.link, entry);
    }
  }

  const resolvedCastaways = yield* wikiClient
    .resolvePages(
      castLinks.map((entry) => entry.link),
      { checkTemplates: [CASTAWAY_INFOBOX_TEMPLATE] },
    )
    .pipe(
      Effect.mapError((error) => {
        if (!(error instanceof WikiPageNotFoundError)) {
          return error;
        }

        const castLink = firstCellByLink.get(error.requestedTitle);

        if (castLink === undefined) {
          return error;
        }

        return new CastawayLinkError({
          kind: "missing_page",
          page: seasonPage.title,
          revId: seasonPage.revId,
          cell: castLink.cell,
          link: castLink.link,
          resolvedTitle: error.resolvedTitle,
          detail: error.reason,
        });
      }),
    );

  if (resolvedCastaways.length !== castLinks.length) {
    return yield* Effect.die("resolvePages returned fewer castaway pages than requested");
  }

  for (let i = 0; i < castLinks.length; i++) {
    const castLink = castLinks[i]!;
    const resolvedPage = resolvedCastaways[i]!;

    if (!isCastawayPage(resolvedPage)) {
      return yield* new CastawayLinkError({
        kind: "non_castaway_page",
        page: seasonPage.title,
        revId: seasonPage.revId,
        cell: castLink.cell,
        link: castLink.link,
        resolvedTitle: resolvedPage.title,
        detail: nonCastawayDetail(resolvedPage),
      });
    }
  }

  const nextCastawaysByPageId = new Map(existingCastawaysByPageId);
  let newCastawaysPinned = 0;

  for (const resolvedPage of resolvedCastaways) {
    if (!nextCastawaysByPageId.has(resolvedPage.pageId)) {
      nextCastawaysByPageId.set(
        resolvedPage.pageId,
        SharedManifestPage.make({
          pageId: resolvedPage.pageId,
          title: resolvedPage.title,
          revId: resolvedPage.revId,
          sha1: resolvedPage.sha1,
          revTimestamp: resolvedPage.revTimestamp,
        }),
      );
      newCastawaysPinned += 1;
    }
  }

  // A cast link that isn't its castaway's pinned title reached the pin through a redirect.
  const resolvedRedirects = new Map<string, number>();

  for (let i = 0; i < castLinks.length; i++) {
    const linkTitle = normalizeWikiTitle(castLinks[i]!.link);
    const pin = nextCastawaysByPageId.get(resolvedCastaways[i]!.pageId)!;

    if (linkTitle !== normalizeWikiTitle(pin.title)) {
      resolvedRedirects.set(linkTitle, pin.pageId);
    }
  }

  const nextTemplatesByPageId = new Map(existingTemplatesByPageId);

  if (tribecolorPage !== undefined && !nextTemplatesByPageId.has(tribecolorPage.pageId)) {
    nextTemplatesByPageId.set(
      tribecolorPage.pageId,
      SharedManifestPage.make({
        pageId: tribecolorPage.pageId,
        title: tribecolorPage.title,
        revId: tribecolorPage.revId,
        sha1: tribecolorPage.sha1,
        revTimestamp: tribecolorPage.revTimestamp,
      }),
    );
  }

  const nextShared = SharedManifest.make({
    castaways: Array.from(nextCastawaysByPageId.values()),
    templates: Array.from(nextTemplatesByPageId.values()),
    redirects: mergeRedirects(
      redirectPageIdByTitle(Option.getOrUndefined(existingShared)),
      resolvedRedirects,
      new Set(nextCastawaysByPageId.keys()),
    ),
  });

  // The first survivoR pin: nothing is checked yet, so the Season starts at Episode 0.
  const survivorSha = yield* survivorClient.resolveHead();

  const manifest = SeasonManifest.make({
    season: input.season,
    survivor: { sha: survivorSha, checkedThroughEpisode: 0 },
    pages: [
      SeasonManifestPage.make({
        role: "season",
        title: seasonPage.title,
        pageId: seasonPage.pageId,
        revId: seasonPage.revId,
        sha1: seasonPage.sha1,
        revTimestamp: seasonPage.revTimestamp,
      }),
      SeasonManifestPage.make({
        role: "epguide",
        title: epguidePage.title,
        pageId: epguidePage.pageId,
        revId: epguidePage.revId,
        sha1: epguidePage.sha1,
        revTimestamp: epguidePage.revTimestamp,
      }),
      SeasonManifestPage.make({
        role: "votetable",
        title: votetablePage.title,
        pageId: votetablePage.pageId,
        revId: votetablePage.revId,
        sha1: votetablePage.sha1,
        revTimestamp: votetablePage.revTimestamp,
      }),
    ],
  });

  // All network calls and validations succeeded; commit manifests and the fetched season parse.
  yield* manifests.writeShared(nextShared);

  const writtenPath = yield* manifests.writeSeason(manifest);

  if (fetchedSeasonParse !== undefined) {
    yield* cache.writeParsoidHtml(seasonPage.revId, fetchedSeasonParse.parsoidHtml);
  }

  yield* Console.log(
    `Added Season ${input.season} (${seasonPage.title}, rev ${seasonPage.revId}; ${newCastawaysPinned} new castaway pin(s)) -> ${writtenPath}`,
  );

  return writtenPath;
});

const seasonArg = Argument.Int("season").pipe(
  Argument.withSchema(PositiveInt),
  Argument.withDescription("Season number (e.g. 1, 45)"),
);

const titleArg = Argument.String("title").pipe(
  Argument.withSchema(Schema.NonEmptyString),
  Argument.withDescription("Survivor wiki page title for the Season"),
);

export const addSeasonCommand = Command.make(
  "add-season",
  {
    season: seasonArg,
    title: titleArg,
  },
  (config) => addSeason(config).pipe(Effect.asVoid),
).pipe(
  Command.withDescription(
    "Resolve a Season page, its templates, and its castaway pages, and write its revision manifests",
  ),
);
