import { Effect, FileSystem, Path, Result, Schema } from "effect";
import { ScraperConfig } from "../config.ts";
import {
  SurvivoRCacheError,
  type SurvivoRClientError,
  SurvivoRDecodeError,
  type SurvivoRError,
} from "../errors.ts";
import { writeFileAtomic } from "../fs-utils.ts";
import { SurvivoRClient } from "./client.ts";
import {
  SURVIVOR_TABLE_NAMES,
  type SurvivoRBallot,
  type SurvivoRBoot,
  SurvivoRBootOrderRow,
  type SurvivoRCastaway,
  SurvivoRCastawayDetailsRow,
  SurvivoRCastawayRow,
  type SurvivoREpisode,
  SurvivoREpisodeRow,
  type SurvivoRIndexedRow,
  type SurvivoRJuryVote,
  SurvivoRJuryVoteRow,
  SurvivoRSeason,
  SurvivoRSeasonSummaryRow,
  type SurvivoRSha,
  type SurvivoRTableName,
  type SurvivoRTables,
  type SurvivoRTribeSnapshot,
  SurvivoRTribeMappingRow,
  SurvivoRVoteHistoryRow,
} from "./schema.ts";

const JsonArrayFromString = Schema.fromJsonString(Schema.Array(Schema.Json));

const isUsRow = Schema.is(Schema.Struct({ version: Schema.Literal("US") }));

// `castaway_details` has no `version` column; its US people carry `US`-prefixed IDs.
const isUsCastawayDetailsRow = Schema.is(
  Schema.Struct({ castaway_id: Schema.String.check(Schema.isPattern(/^US/)) }),
);

export interface SurvivoRCacheSummary {
  readonly fetched: number;
  readonly alreadyCached: number;
}

const tablePath = (
  path: Path.Path,
  cacheDir: string,
  sha: SurvivoRSha,
  table: SurvivoRTableName,
): string => path.join(cacheDir, sha, `${table}.json`);

// Reads one table from the cache, fetching and caching it first when missing. A body that isn't a
// JSON array never reaches the cache.
const readOrFetchTable = Effect.fn("SurvivoR.readOrFetchTable")(function* (
  sha: SurvivoRSha,
  table: SurvivoRTableName,
): Effect.fn.Return<
  { readonly text: string; readonly fetched: boolean },
  SurvivoRError,
  SurvivoRClient | ScraperConfig | FileSystem.FileSystem | Path.Path
> {
  const config = yield* ScraperConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const client = yield* SurvivoRClient;
  const target = tablePath(path, config.survivorCacheDir, sha, table);

  const cacheError = (operation: string) => (cause: { readonly message: string }) =>
    new SurvivoRCacheError({ sha, table, operation, detail: cause.message, cause });

  const cached = yield* fs.exists(target).pipe(Effect.mapError(cacheError("exists")));

  if (cached) {
    const text = yield* fs.readFileString(target).pipe(Effect.mapError(cacheError("read")));

    return { text, fetched: false };
  }

  const text = yield* client.fetchTable(sha, table);

  yield* Schema.decodeEffect(JsonArrayFromString)(text).pipe(
    Effect.mapError(
      (cause) =>
        new SurvivoRDecodeError({
          sha,
          table,
          detail: `Expected a JSON array: ${cause.message}`,
          cause,
        }),
    ),
  );

  yield* writeFileAtomic(fs, path, target, text).pipe(Effect.mapError(cacheError("write")));

  return { text, fetched: true };
});

// Fills the local cache with every table at `sha` (the `fetch` command's survivoR half).
export const cacheSurvivoRTables = Effect.fn("SurvivoR.cacheTables")(function* (
  sha: SurvivoRSha,
): Effect.fn.Return<
  SurvivoRCacheSummary,
  SurvivoRError,
  SurvivoRClient | ScraperConfig | FileSystem.FileSystem | Path.Path
> {
  let fetched = 0;
  let alreadyCached = 0;

  for (const table of SURVIVOR_TABLE_NAMES) {
    const result = yield* readOrFetchTable(sha, table);

    if (result.fetched) {
      fetched += 1;
    } else {
      alreadyCached += 1;
    }
  }

  return { fetched, alreadyCached };
});

const decodeTable = Effect.fn("SurvivoR.decodeTable")(function* <A, I>(
  sha: SurvivoRSha,
  table: SurvivoRTableName,
  text: string,
  rowSchema: Schema.Codec<A, I>,
  isIncluded: (row: Schema.Json) => boolean,
): Effect.fn.Return<ReadonlyArray<SurvivoRIndexedRow<A>>, SurvivoRDecodeError> {
  const rows = yield* Schema.decodeEffect(JsonArrayFromString)(text).pipe(
    Effect.mapError(
      (cause) =>
        new SurvivoRDecodeError({
          sha,
          table,
          detail: `Expected a JSON array: ${cause.message}`,
          cause,
        }),
    ),
  );

  const decodeRow = Schema.decodeUnknownResult(rowSchema);
  const decoded: Array<SurvivoRIndexedRow<A>> = [];

  for (const [row, raw] of rows.entries()) {
    if (!isIncluded(raw)) {
      continue;
    }

    const result = decodeRow(raw);

    if (Result.isFailure(result)) {
      return yield* new SurvivoRDecodeError({
        sha,
        table,
        detail: `Row ${row}: ${result.failure.message}`,
        cause: result.failure,
      });
    }

    decoded.push({ row, value: result.success });
  }

  return decoded;
});

// Loads every table at `sha` (from the cache, fetching what's missing) and decodes its US rows.
export const loadSurvivoRTables = Effect.fn("SurvivoR.loadTables")(function* (
  sha: SurvivoRSha,
): Effect.fn.Return<
  SurvivoRTables,
  SurvivoRClientError | SurvivoRCacheError | SurvivoRDecodeError,
  SurvivoRClient | ScraperConfig | FileSystem.FileSystem | Path.Path
> {
  const texts = new Map<SurvivoRTableName, string>();

  for (const table of SURVIVOR_TABLE_NAMES) {
    texts.set(table, (yield* readOrFetchTable(sha, table)).text);
  }

  const text = (table: SurvivoRTableName): string => texts.get(table) ?? "[]";

  return {
    sha,
    seasonSummary: yield* decodeTable(
      sha,
      "season_summary",
      text("season_summary"),
      SurvivoRSeasonSummaryRow,
      isUsRow,
    ),
    episodes: yield* decodeTable(sha, "episodes", text("episodes"), SurvivoREpisodeRow, isUsRow),
    castaways: yield* decodeTable(
      sha,
      "castaways",
      text("castaways"),
      SurvivoRCastawayRow,
      isUsRow,
    ),
    castawayDetails: yield* decodeTable(
      sha,
      "castaway_details",
      text("castaway_details"),
      SurvivoRCastawayDetailsRow,
      isUsCastawayDetailsRow,
    ),
    bootOrder: yield* decodeTable(
      sha,
      "boot_order",
      text("boot_order"),
      SurvivoRBootOrderRow,
      isUsRow,
    ),
    voteHistory: yield* decodeTable(
      sha,
      "vote_history",
      text("vote_history"),
      SurvivoRVoteHistoryRow,
      isUsRow,
    ),
    juryVotes: yield* decodeTable(
      sha,
      "jury_votes",
      text("jury_votes"),
      SurvivoRJuryVoteRow,
      isUsRow,
    ),
    tribeMapping: yield* decodeTable(
      sha,
      "tribe_mapping",
      text("tribe_mapping"),
      SurvivoRTribeMappingRow,
      isUsRow,
    ),
  };
});

const ELIMINATION_OUTCOMES = new Set(["Eliminated", "Lost"]);

const UNANIMOUS_DECISION_EVENT = "Unanimous decision";

// Narrows survivoR's tables to one Season, in our vocabulary. Pure.
export const normalizeSurvivoRSeason = (tables: SurvivoRTables, season: number): SurvivoRSeason => {
  const summaryRow = tables.seasonSummary.find((entry) => entry.value.season === season);

  const episodes: Array<SurvivoREpisode> = tables.episodes
    .filter((entry) => entry.value.season === season && entry.value.episode_label !== "Reunion")
    .map((entry) => ({
      episode: entry.value.episode,
      title: entry.value.episode_title ?? null,
      airDate: entry.value.episode_date ?? null,
      row: entry.row,
    }))
    .toSorted((left, right) => left.episode - right.episode);

  const detailsById = new Map<string, SurvivoRIndexedRow<SurvivoRCastawayDetailsRow>>();

  for (const entry of tables.castawayDetails) {
    if (!detailsById.has(entry.value.castaway_id)) {
      detailsById.set(entry.value.castaway_id, entry);
    }
  }

  const castaways: Array<SurvivoRCastaway> = tables.castaways
    .filter((entry) => entry.value.season === season)
    .map((entry) => {
      const details = detailsById.get(entry.value.castaway_id);

      return {
        castawayId: entry.value.castaway_id,
        fullName: entry.value.full_name ?? null,
        shortName: entry.value.castaway ?? null,
        birthDate: details?.value.date_of_birth ?? null,
        row: entry.row,
        detailsRow: details?.row ?? null,
      };
    });

  // `vote_history` and `boot_order` can number the same boot differently (Season 49's `boot_order`
  // skips 10), so a row is matched to the boot it names. Episode tells a castaway's boots apart.
  const bootOrderByCastaway = new Map<string, number>();

  for (const { value: boot } of tables.bootOrder) {
    if (boot.season === season) {
      bootOrderByCastaway.set(`${boot.castaway_id}:${boot.episode}`, boot.order);
    }
  }

  const bootOrderOf = (vote: SurvivoRVoteHistoryRow): number =>
    bootOrderByCastaway.get(`${vote.voted_out_id}:${vote.episode}`) ?? vote.order;

  const eliminationEventByBoot = new Map<string, string>();

  for (const entry of tables.voteHistory) {
    const vote = entry.value;

    if (
      vote.season === season &&
      vote.vote_event !== undefined &&
      ELIMINATION_OUTCOMES.has(vote.vote_event_outcome ?? "")
    ) {
      eliminationEventByBoot.set(`${vote.castaway_id}:${bootOrderOf(vote)}`, vote.vote_event);
    }
  }

  const boots: Array<SurvivoRBoot> = tables.bootOrder
    .filter((entry) => entry.value.season === season)
    .map((entry) => ({
      castawayId: entry.value.castaway_id,
      order: entry.value.order,
      episode: entry.value.episode,
      day: entry.value.day ?? null,
      result: entry.value.result,
      eliminationEvent:
        eliminationEventByBoot.get(`${entry.value.castaway_id}:${entry.value.order}`) ?? null,
      row: entry.row,
    }))
    .toSorted((left, right) => left.order - right.order);

  // A deadlock settled by unanimous decision (S51 Episode 5) is a ballot round on the wiki, which
  // prints the consensus as a tally ("4-0") with one cell per castaway who decided. survivoR prints
  // the round as target-less "Unanimous decision" rows: "No vote" for each castaway who decided,
  // "Eliminated" for the castaway they chose. Each "No vote" row reads as a ballot against the
  // eliminated castaway, so the two sources compare ballot for ballot.
  const unanimousTargetByRound = new Map<string, string>();

  for (const entry of tables.voteHistory) {
    const vote = entry.value;

    if (
      vote.season === season &&
      vote.vote_event === UNANIMOUS_DECISION_EVENT &&
      vote.vote_event_outcome === "Eliminated"
    ) {
      unanimousTargetByRound.set(`${vote.order}:${vote.vote_order}`, vote.castaway_id);
    }
  }

  const ballots: Array<SurvivoRBallot> = [];

  for (const entry of tables.voteHistory) {
    const vote = entry.value;

    if (vote.season !== season) {
      continue;
    }

    const unanimousTarget =
      vote.vote_id === undefined &&
      vote.vote_event === UNANIMOUS_DECISION_EVENT &&
      vote.vote_event_outcome === "No vote"
        ? unanimousTargetByRound.get(`${vote.order}:${vote.vote_order}`)
        : undefined;

    const targetId = vote.vote_id ?? unanimousTarget;

    if (targetId !== undefined) {
      ballots.push({
        voterId: vote.castaway_id,
        targetId,
        round: vote.vote_order,
        nullified: vote.nullified,
        order: bootOrderOf(vote),
        episode: vote.episode,
        row: entry.row,
      });
    }
  }

  const juryVotes: Array<SurvivoRJuryVote> = [];

  for (const entry of tables.juryVotes) {
    const vote = entry.value;

    if (vote.season === season && vote.vote === 1 && vote.finalist_id !== undefined) {
      juryVotes.push({ jurorId: vote.castaway_id, finalistId: vote.finalist_id, row: entry.row });
    }
  }

  const tribeSnapshots: Array<SurvivoRTribeSnapshot> = tables.tribeMapping
    .filter((entry) => entry.value.season === season)
    .map((entry) => ({
      castawayId: entry.value.castaway_id,
      episode: entry.value.episode,
      tribe: entry.value.tribe,
      status: entry.value.tribe_status,
      row: entry.row,
    }));

  const seasonsById = new Map<string, Set<number>>();

  for (const entry of tables.castaways) {
    const bucket = seasonsById.get(entry.value.castaway_id) ?? new Set<number>();

    bucket.add(entry.value.season);
    seasonsById.set(entry.value.castaway_id, bucket);
  }

  const castawaySeasons = Array.from(new Set(castaways.map((entry) => entry.castawayId)), (id) => ({
    castawayId: id,
    seasons: Array.from(seasonsById.get(id) ?? []).toSorted((left, right) => left - right),
  }));

  const coveredSeasons = Array.from(
    new Set(tables.castaways.map((entry) => entry.value.season)),
  ).toSorted((left, right) => left - right);

  return SurvivoRSeason.make({
    season,
    sha: tables.sha,
    summary:
      summaryRow === undefined
        ? null
        : {
            castSize: summaryRow.value.n_cast ?? null,
            winnerId: summaryRow.value.winner_id ?? null,
            row: summaryRow.row,
          },
    episodes,
    castaways,
    boots,
    ballots,
    juryVotes,
    tribeSnapshots,
    castawaySeasons,
    coveredSeasons,
  });
};
