import { Console, Effect, type FileSystem, Option, type Path } from "effect";
import { Command } from "effect/cli";
import { RevisionCache } from "../cache.ts";
import type { ScraperConfig } from "../config.ts";
import {
  type CacheError,
  type ManifestError,
  Sha1MismatchError,
  type SurvivoRError,
  type WikiClientError,
} from "../errors.ts";
import { Manifests } from "../manifest.ts";
import type { SurvivoRClient } from "../survivor/client.ts";
import { cacheSurvivoRTables } from "../survivor/tables.ts";
import { WIKI_BATCH_LIMIT, WikiClient } from "../wiki/client.ts";

export interface PinnedRevisionTarget {
  readonly revId: number;
  readonly sha1: string;
  readonly needsProperties: boolean;
}

export interface FetchSummary {
  readonly totalRevisions: number;
  readonly wikitextsFetched: number;
  readonly parsesFetched: number;
  readonly alreadyCached: number;
}

const chunkArray = <A>(items: ReadonlyArray<A>, size: number): ReadonlyArray<ReadonlyArray<A>> => {
  const chunks: Array<ReadonlyArray<A>> = [];

  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }

  return chunks;
};

const registerTarget = Effect.fn("Scraper.registerFetchTarget")(function* (
  targetsByRevId: Map<number, PinnedRevisionTarget>,
  target: PinnedRevisionTarget,
): Effect.fn.Return<void, Sha1MismatchError> {
  const existing = targetsByRevId.get(target.revId);

  if (existing !== undefined) {
    if (existing.sha1 !== target.sha1) {
      return yield* new Sha1MismatchError({
        revId: target.revId,
        expectedSha1: existing.sha1,
        actualSha1: target.sha1,
        source: "manifest",
      });
    }

    if (target.needsProperties && !existing.needsProperties) {
      targetsByRevId.set(target.revId, {
        revId: existing.revId,
        sha1: existing.sha1,
        needsProperties: true,
      });
    }

    return;
  }

  targetsByRevId.set(target.revId, target);
});

export interface FetchRevisionTargetsOptions {
  readonly silent?: boolean | undefined;
}

export const fetchRevisionTargets = Effect.fn("Scraper.fetchRevisionTargets")(function* (
  inputTargets: ReadonlyArray<PinnedRevisionTarget>,
  options?: FetchRevisionTargetsOptions,
): Effect.fn.Return<
  FetchSummary,
  CacheError | Sha1MismatchError | WikiClientError,
  RevisionCache | WikiClient
> {
  const cache = yield* RevisionCache;
  const wikiClient = yield* WikiClient;

  const targetsByRevId = new Map<number, PinnedRevisionTarget>();

  for (const target of inputTargets) {
    yield* registerTarget(targetsByRevId, target);
  }

  const targets = Array.from(targetsByRevId.values());
  const missingWikitext: Array<PinnedRevisionTarget> = [];
  const missingParse: Array<PinnedRevisionTarget> = [];
  let alreadyCached = 0;

  for (const target of targets) {
    const status = yield* cache.status(target.revId);

    if (status.hasWikitext) {
      yield* cache.verifyCachedWikitext(target.revId, target.sha1);
    } else {
      missingWikitext.push(target);
    }

    const needsParse = !status.hasParsoidHtml || (target.needsProperties && !status.hasProperties);

    if (needsParse) {
      missingParse.push(target);
    }

    if (status.hasWikitext && !needsParse) {
      alreadyCached += 1;
    }
  }

  // Fetch wikitext in batches of up to 50 and cache each batch atomically once verified.
  for (const batch of chunkArray(missingWikitext, WIKI_BATCH_LIMIT)) {
    const fetched = yield* wikiClient.fetchWikitexts(batch.map((target) => target.revId));

    for (const target of batch) {
      const revision = fetched.get(target.revId);

      if (revision === undefined) {
        return yield* Effect.die(`WikiClient omitted revision ${target.revId}`);
      }

      yield* cache.writeWikitext(target.revId, revision.wikitext, target.sha1);
    }
  }

  for (const target of missingParse) {
    const parsed = yield* wikiClient.fetchParsoidHtml(target.revId, {
      includeProperties: target.needsProperties,
    });

    yield* cache.writeParsoidHtml(target.revId, parsed.parsoidHtml);

    if (target.needsProperties && parsed.properties !== undefined) {
      yield* cache.writeProperties(target.revId, parsed.properties);
    }
  }

  const summary: FetchSummary = {
    totalRevisions: targets.length,
    wikitextsFetched: missingWikitext.length,
    parsesFetched: missingParse.length,
    alreadyCached,
  };

  if (options?.silent !== true) {
    yield* Console.log(
      `Fetched ${summary.wikitextsFetched} wikitext(s) and ${summary.parsesFetched} Parsoid parse(s) across ${summary.totalRevisions} pinned revision(s) (${summary.alreadyCached} already cached).`,
    );
  }

  return summary;
});

export interface FetchRevisionsOptions {
  readonly seasons?: ReadonlySet<number> | undefined;
}

export const fetchRevisions = Effect.fn("Scraper.fetchRevisions")(function* (
  options?: FetchRevisionsOptions,
): Effect.fn.Return<
  FetchSummary,
  ManifestError | CacheError | Sha1MismatchError | WikiClientError,
  Manifests | RevisionCache | WikiClient
> {
  const manifests = yield* Manifests;

  const allSeasons = yield* manifests.listSeasons();
  const seasonFilter = options?.seasons;

  const seasons =
    seasonFilter === undefined
      ? allSeasons
      : allSeasons.filter((manifest) => seasonFilter.has(manifest.season));

  const shared = yield* manifests.readShared();

  const targets: Array<PinnedRevisionTarget> = [];

  for (const manifest of seasons) {
    for (const page of manifest.pages) {
      targets.push({
        revId: page.revId,
        sha1: page.sha1,
        needsProperties: page.role === "season",
      });
    }
  }

  if (Option.isSome(shared)) {
    for (const castaway of shared.value.castaways) {
      targets.push({
        revId: castaway.revId,
        sha1: castaway.sha1,
        needsProperties: true,
      });
    }

    for (const template of shared.value.templates) {
      targets.push({
        revId: template.revId,
        sha1: template.sha1,
        needsProperties: false,
      });
    }
  }

  return yield* fetchRevisionTargets(targets);
});

// Fills the survivoR cache for every commit a Season manifest pins.
export const fetchPinnedSurvivoR = Effect.fn("Scraper.fetchPinnedSurvivoR")(
  function* (): Effect.fn.Return<
    void,
    ManifestError | SurvivoRError,
    Manifests | SurvivoRClient | ScraperConfig | FileSystem.FileSystem | Path.Path
  > {
    const manifests = yield* Manifests;
    const shas = new Set((yield* manifests.listSeasons()).map((manifest) => manifest.survivor.sha));
    let fetched = 0;
    let alreadyCached = 0;

    for (const sha of shas) {
      const summary = yield* cacheSurvivoRTables(sha);

      fetched += summary.fetched;
      alreadyCached += summary.alreadyCached;
    }

    yield* Console.log(
      `Fetched ${fetched} survivoR table(s) across ${shas.size} pinned commit(s) (${alreadyCached} already cached).`,
    );
  },
);

export const fetchCommand = Command.make("fetch", {}, () =>
  fetchRevisions().pipe(Effect.andThen(fetchPinnedSurvivoR()), Effect.asVoid),
).pipe(
  Command.withDescription(
    "Fill the local caches for every wiki revision and survivoR commit pinned in data/sources/",
  ),
);
