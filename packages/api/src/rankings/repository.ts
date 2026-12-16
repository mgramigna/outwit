import { CastawayId, PositiveInt } from "@outwit/domain";
import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import type { ListWindow } from "../http/pagination.ts";
import {
  inValues,
  keyset,
  persistenceError,
  type PersistenceError,
  SortOrder,
} from "../persistence.ts";
import { CastawaySummary } from "../summaries.ts";
import {
  RankingAppearance,
  RankingEntry,
  RankingScope,
  RankingStat,
  type RankingsCursorKey,
} from "./api.ts";

export interface RankingQuery extends ListWindow<RankingsCursorKey> {
  readonly stat: RankingStat;
  readonly scope: RankingScope;
  readonly season?: ReadonlyArray<number> | undefined;
}

export interface RankingListItem {
  readonly key: RankingsCursorKey;
  readonly entry: RankingEntry;
}

export interface RankingRepositoryInterface {
  // Best first under `order: "asc"`, reversed under `order: "desc"`. Castaways with a total of zero are left out.
  readonly list: (
    query: RankingQuery,
  ) => Effect.Effect<ReadonlyArray<RankingListItem>, PersistenceError>;
}

export class RankingRepository extends Context.Service<
  RankingRepository,
  RankingRepositoryInterface
>()("@outwit/api/RankingRepository") {}

const RankingRequest = Schema.Struct({
  stat: RankingStat,
  scope: RankingScope,
  season: Schema.optional(Schema.Array(PositiveInt)),
  limit: PositiveInt,
  order: SortOrder,
  after: Schema.optional(
    Schema.Tuple([PositiveInt, Schema.NonEmptyString, PositiveInt, Schema.NonEmptyString]),
  ),
});

const RankingRow = Schema.Struct({
  rank: PositiveInt,
  total: PositiveInt,
  castawayId: CastawayId,
  castawayName: Schema.NonEmptyString,
  earliestSeason: PositiveInt,
  appearances: Schema.fromJsonString(Schema.Array(RankingAppearance).check(Schema.isMinLength(1))),
});

interface RankingRow extends Schema.Schema.Type<typeof RankingRow> {}

// One row per Appearance. Each tally is grouped before it is joined, so the joins touch one row per
// Appearance and not one per Vote.
const TALLIES: Readonly<Record<RankingStat, string>> = {
  votes_against: targetTally(0),
  votes_nullified: targetTally(1),
  votes_cast: `
    SELECT voter_id AS appearance_id, COUNT(*) AS amount
    FROM vote
    WHERE voter_id IS NOT NULL
    GROUP BY voter_id
  `,
  jury_votes_received: `
    SELECT finalist_id AS appearance_id, COUNT(*) AS amount
    FROM jury_vote
    GROUP BY finalist_id
  `,
  appearances: `SELECT id AS appearance_id, 1 AS amount FROM appearance`,
  finals: `SELECT id AS appearance_id, 1 AS amount FROM appearance WHERE is_finalist = 1`,
  wins: `SELECT id AS appearance_id, 1 AS amount FROM appearance WHERE is_winner = 1`,
};

// A Double Duo Vote counts once against each of its two targets.
function targetTally(nullified: 0 | 1): string {
  return `
    SELECT appearance_id, COUNT(*) AS amount
    FROM (
      SELECT target_id AS appearance_id FROM vote WHERE nullified = ${nullified}
      UNION ALL
      SELECT second_target_id FROM vote
      WHERE nullified = ${nullified} AND second_target_id IS NOT NULL
    )
    GROUP BY appearance_id
  `;
}

const GROUP_BY: Readonly<Record<RankingScope, string>> = {
  career: "c.id",
  season: "a.id",
};

const toRankingListItem = (row: RankingRow): RankingListItem => ({
  key: [row.total, row.castawayName, row.earliestSeason, row.castawayId],
  entry: RankingEntry.make({
    rank: row.rank,
    total: row.total,
    castaway: CastawaySummary.make({
      id: row.castawayId,
      name: row.castawayName,
    }),
    appearances: row.appearances,
  }),
});

export const RankingRepositoryLive = Layer.effect(
  RankingRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    // `RANK()` runs over the whole filtered ranking in the CTE before keyset filtering or reversal,
    // so tied rows keep their shared rank across pages and under `order=desc`. Negating `total`
    // aligns best-first order with the ascending tie-breaks for one uniform keyset comparison.
    const listRankings = SqlSchema.findAll({
      Request: RankingRequest,
      Result: RankingRow,
      execute: ({ after, limit, order, scope, season, stat }) => {
        const page = keyset(
          sql,
          ["sort_total", "castawayName", "earliestSeason", "castawayId"],
          order,
        );

        const afterFilter =
          after !== undefined
            ? sql`WHERE ${page.after([-after[0], after[1], after[2], after[3]])}`
            : sql``;

        return sql`
          WITH ranked AS (
            SELECT
              RANK() OVER (ORDER BY SUM(tally.amount) DESC) AS rank,
              SUM(tally.amount) AS total,
              -SUM(tally.amount) AS sort_total,
              c.id AS castawayId,
              c.name AS castawayName,
              MIN(s.number) AS earliestSeason,
              json_group_array(
                json_object(
                  'id', a.id,
                  'billedName', a.billed_name,
                  'season', json_object('id', s.id, 'number', s.number, 'title', s.title)
                )
                ORDER BY s.number
              ) AS appearances
            FROM (${sql.literal(TALLIES[stat])}) AS tally
            JOIN appearance a ON a.id = tally.appearance_id
            JOIN castaway c ON c.id = a.castaway_id
            JOIN season s ON s.id = a.season_id
            ${season !== undefined ? sql`WHERE ${inValues(sql, "s.number", season)}` : sql``}
            GROUP BY ${sql.literal(GROUP_BY[scope])}
          )
          SELECT
            rank,
            total,
            castawayId,
            castawayName,
            earliestSeason,
            appearances
          FROM ranked
          ${afterFilter}
          ORDER BY ${page.orderBy}
          LIMIT ${limit}
        `;
      },
    });

    const list = Effect.fn("RankingRepository.list")(function* (query: RankingQuery) {
      const rows = yield* listRankings(query).pipe(persistenceError("RankingRepository.list"));

      return rows.map(toRankingListItem);
    });

    return RankingRepository.of({ list });
  }),
);
