import { CastawayId, PositiveInt } from "@outwit/domain";
import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { inValues, persistenceError, type PersistenceError } from "../persistence.ts";

export const RankingStat = Schema.Literals([
  "votes_against",
  "votes_nullified",
  "votes_cast",
  "jury_votes_received",
  "appearances",
  "finals",
  "wins",
]);

export type RankingStat = typeof RankingStat.Type;

export const RankingScope = Schema.Literals(["career", "season"]);

export type RankingScope = typeof RankingScope.Type;

const RankingRequest = Schema.Struct({
  stat: RankingStat,
  scope: RankingScope,
  season: Schema.optional(Schema.Array(PositiveInt)),
  limit: PositiveInt,
});

export interface RankingQuery extends Schema.Schema.Type<typeof RankingRequest> {}

export const RankingRow = Schema.Struct({
  rank: PositiveInt,
  total: PositiveInt,
  castawayId: CastawayId,
  castawayName: Schema.String,
  seasons: Schema.fromJsonString(Schema.Array(PositiveInt)),
});

export interface RankingRow extends Schema.Schema.Type<typeof RankingRow> {}

export interface RankingRepositoryInterface {
  // Best first. Castaways with a total of zero are left out.
  readonly list: (
    query: RankingQuery,
  ) => Effect.Effect<ReadonlyArray<RankingRow>, PersistenceError>;
}

export class RankingRepository extends Context.Service<
  RankingRepository,
  RankingRepositoryInterface
>()("@outwit/api/RankingRepository") {}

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

export const RankingRepositoryLive = Layer.effect(
  RankingRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const listRankings = SqlSchema.findAll({
      Request: RankingRequest,
      Result: RankingRow,
      execute: ({ limit, scope, season, stat }) => sql`
        SELECT
          RANK() OVER (ORDER BY SUM(tally.amount) DESC) AS rank,
          SUM(tally.amount) AS total,
          c.id AS castawayId,
          c.name AS castawayName,
          json_group_array(s.number ORDER BY s.number) AS seasons
        FROM (${sql.literal(TALLIES[stat])}) AS tally
        JOIN appearance a ON a.id = tally.appearance_id
        JOIN castaway c ON c.id = a.castaway_id
        JOIN season s ON s.id = a.season_id
        ${season !== undefined ? sql`WHERE ${inValues(sql, "s.number", season)}` : sql``}
        GROUP BY ${sql.literal(GROUP_BY[scope])}
        ORDER BY total DESC, c.name, MIN(s.number), c.id
        LIMIT ${limit}
      `,
    });

    const list = Effect.fn("RankingRepository.list")(function* (query: RankingQuery) {
      return yield* listRankings(query).pipe(persistenceError("RankingRepository.list"));
    });

    return RankingRepository.of({ list });
  }),
);
