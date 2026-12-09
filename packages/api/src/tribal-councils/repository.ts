import {
  AppearanceId,
  CastawayId,
  EpisodeId,
  PositiveInt,
  SeasonId,
  TribalCouncilId,
  TribeId,
  VoteId,
} from "@outwit/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { ExitRepository, ExitRepositoryLive } from "../exits/repository.ts";
import { persistenceError, type PersistenceError, SqliteBoolean } from "../persistence.ts";
import {
  AppearanceSummary,
  EpisodeSummary,
  type ExitSummary,
  SeasonSummary,
  TribeSummary,
} from "../summaries.ts";
import { TribalCouncilDetail, type TribalCouncilsCursorKey, TribalCouncilVote } from "./api.ts";

export interface TribalCouncilListQuery {
  readonly seasonId: SeasonId;
  readonly limit: number;
  readonly after?: TribalCouncilsCursorKey | undefined;
  readonly episode?: number | undefined;
}

export interface TribalCouncilRepositoryInterface {
  readonly listBySeason: (
    query: TribalCouncilListQuery,
  ) => Effect.Effect<Option.Option<ReadonlyArray<TribalCouncilDetail>>, PersistenceError>;
  readonly findById: (
    id: TribalCouncilId,
  ) => Effect.Effect<Option.Option<TribalCouncilDetail>, PersistenceError>;
}

export class TribalCouncilRepository extends Context.Service<
  TribalCouncilRepository,
  TribalCouncilRepositoryInterface
>()("@outwit/api/TribalCouncilRepository") {}

const TribalCouncilListRequest = Schema.Struct({
  seasonId: SeasonId,
  limit: PositiveInt,
  after: Schema.optional(Schema.Tuple([PositiveInt, Schema.NonEmptyString])),
  episode: Schema.optional(PositiveInt),
});

const TribalCouncilRow = Schema.Struct({
  id: TribalCouncilId,
  number: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episodeId: EpisodeId,
  episodeNumber: PositiveInt,
  episodeTitle: Schema.NullOr(Schema.String),
});

const TribalCouncilWithSeasonRow = TribalCouncilRow.pipe(
  Schema.fieldsAssign({
    seasonId: SeasonId,
    seasonNumber: PositiveInt,
    seasonTitle: Schema.NullOr(Schema.String),
  }),
);

const SeasonTribalCouncilTribeRow = Schema.Struct({
  tribalCouncilId: TribalCouncilId,
  id: TribeId,
  name: Schema.String,
});

const VoteRow = Schema.Struct({
  id: VoteId,
  round: PositiveInt,
  nullified: SqliteBoolean,
  voterId: Schema.NullOr(AppearanceId),
  voterCastawayId: Schema.NullOr(CastawayId),
  voterBilledName: Schema.NullOr(Schema.String),
  targetId: AppearanceId,
  targetCastawayId: CastawayId,
  targetBilledName: Schema.String,
});

interface VoteRow extends Schema.Schema.Type<typeof VoteRow> {}

const SeasonVoteRow = VoteRow.pipe(
  Schema.fieldsAssign({
    tribalCouncilId: TribalCouncilId,
  }),
);

const toTribalCouncilVote = (row: VoteRow): TribalCouncilVote =>
  TribalCouncilVote.make({
    id: row.id,
    round: row.round,
    voter:
      row.voterId !== null && row.voterCastawayId !== null && row.voterBilledName !== null
        ? AppearanceSummary.make({
            id: row.voterId,
            castawayId: row.voterCastawayId,
            billedName: row.voterBilledName,
          })
        : null,
    target: AppearanceSummary.make({
      id: row.targetId,
      castawayId: row.targetCastawayId,
      billedName: row.targetBilledName,
    }),
    nullified: row.nullified,
  });

const groupBy = <Item, Key>(
  items: ReadonlyArray<Item>,
  keyOf: (item: Item) => Key,
): ReadonlyMap<Key, ReadonlyArray<Item>> => {
  const grouped = new Map<Key, Array<Item>>();

  for (const item of items) {
    const key = keyOf(item);
    const existing = grouped.get(key);

    if (existing !== undefined) {
      existing.push(item);
    } else {
      grouped.set(key, [item]);
    }
  }

  return grouped;
};

const groupExitsByTribalCouncil = (
  exits: ReadonlyArray<ExitSummary>,
): ReadonlyMap<TribalCouncilId, ReadonlyArray<ExitSummary>> => {
  const grouped = new Map<TribalCouncilId, Array<ExitSummary>>();

  for (const exit of exits) {
    if (exit.tribalCouncil === null) {
      continue;
    }

    const key = exit.tribalCouncil.id;
    const existing = grouped.get(key);

    if (existing !== undefined) {
      existing.push(exit);
    } else {
      grouped.set(key, [exit]);
    }
  }

  return grouped;
};

const TribalCouncilRepositoryLayer = Layer.effect(
  TribalCouncilRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const exitRepository = yield* ExitRepository;

    const findSeasonSummary = SqlSchema.findOneOption({
      Request: SeasonId,
      Result: SeasonSummary,
      execute: (seasonId) => sql`
        SELECT
          id,
          number,
          title
        FROM season
        WHERE id = ${seasonId}
      `,
    });

    // Ordered by (number, id), backed by tribal_council(season_id, number)'s UNIQUE index.
    const listTribalCouncilRows = SqlSchema.findAll({
      Request: TribalCouncilListRequest,
      Result: TribalCouncilRow,
      execute: ({ after, episode, limit, seasonId }) => {
        const filters = [sql`tc.season_id = ${seasonId}`];

        if (episode !== undefined) {
          filters.push(sql`e.season_id = ${seasonId}`, sql`e.number = ${episode}`);
        }

        if (after !== undefined) {
          const [afterNumber, afterId] = after;

          filters.push(sql`(tc.number, tc.id) > (${afterNumber}, ${afterId})`);
        }

        return sql`
          SELECT
            tc.id AS id,
            tc.number AS number,
            tc.day AS day,
            e.id AS episodeId,
            e.number AS episodeNumber,
            e.title AS episodeTitle
          FROM tribal_council AS tc
          JOIN episode AS e ON e.id = tc.episode_id
          WHERE ${sql.and(filters)}
          ORDER BY tc.number, tc.id
          LIMIT ${limit}
        `;
      },
    });

    const listSeasonTribes = SqlSchema.findAll({
      Request: SeasonId,
      Result: SeasonTribalCouncilTribeRow,
      execute: (seasonId) => sql`
        SELECT
          tct.tribal_council_id AS tribalCouncilId,
          t.id AS id,
          t.name AS name
        FROM tribal_council_tribe AS tct
        JOIN tribe AS t ON t.id = tct.tribe_id
        WHERE tct.season_id = ${seasonId}
        ORDER BY t.first_phase_ordinal, t.name, t.id
      `,
    });

    const listSeasonVotes = SqlSchema.findAll({
      Request: SeasonId,
      Result: SeasonVoteRow,
      execute: (seasonId) => sql`
        SELECT
          v.id AS id,
          v.tribal_council_id AS tribalCouncilId,
          v.round AS round,
          v.nullified AS nullified,
          voter.id AS voterId,
          voter.castaway_id AS voterCastawayId,
          voter.billed_name AS voterBilledName,
          target.id AS targetId,
          target.castaway_id AS targetCastawayId,
          target.billed_name AS targetBilledName
        FROM vote AS v
        LEFT JOIN appearance AS voter ON voter.id = v.voter_id
        JOIN appearance AS target ON target.id = v.target_id
        WHERE v.season_id = ${seasonId}
        ORDER BY v.round, v.id
      `,
    });

    const findTribalCouncilWithSeason = SqlSchema.findOneOption({
      Request: TribalCouncilId,
      Result: TribalCouncilWithSeasonRow,
      execute: (id) => sql`
        SELECT
          tc.id AS id,
          tc.number AS number,
          tc.day AS day,
          s.id AS seasonId,
          s.number AS seasonNumber,
          s.title AS seasonTitle,
          e.id AS episodeId,
          e.number AS episodeNumber,
          e.title AS episodeTitle
        FROM tribal_council AS tc
        JOIN season AS s ON s.id = tc.season_id
        JOIN episode AS e ON e.id = tc.episode_id
        WHERE tc.id = ${id}
      `,
    });

    const listTribalCouncilTribes = SqlSchema.findAll({
      Request: TribalCouncilId,
      Result: TribeSummary,
      execute: (tribalCouncilId) => sql`
        SELECT
          t.id AS id,
          t.name AS name
        FROM tribal_council_tribe AS tct
        JOIN tribe AS t ON t.id = tct.tribe_id
        WHERE tct.tribal_council_id = ${tribalCouncilId}
        ORDER BY t.first_phase_ordinal, t.name, t.id
      `,
    });

    const listTribalCouncilVotes = SqlSchema.findAll({
      Request: TribalCouncilId,
      Result: VoteRow,
      execute: (tribalCouncilId) => sql`
        SELECT
          v.id AS id,
          v.round AS round,
          v.nullified AS nullified,
          voter.id AS voterId,
          voter.castaway_id AS voterCastawayId,
          voter.billed_name AS voterBilledName,
          target.id AS targetId,
          target.castaway_id AS targetCastawayId,
          target.billed_name AS targetBilledName
        FROM vote AS v
        LEFT JOIN appearance AS voter ON voter.id = v.voter_id
        JOIN appearance AS target ON target.id = v.target_id
        WHERE v.tribal_council_id = ${tribalCouncilId}
        ORDER BY v.round, v.id
      `,
    });

    const listBySeason = Effect.fn("TribalCouncilRepository.listBySeason")(function* (
      query: TribalCouncilListQuery,
    ) {
      // Every query is keyed by the Season ID, so they all run in one concurrent round trip.
      const [seasonOption, rows, tribeRows, voteRows, exits] = yield* Effect.all(
        [
          findSeasonSummary(query.seasonId).pipe(
            persistenceError("TribalCouncilRepository.listBySeason"),
          ),
          listTribalCouncilRows(query).pipe(
            persistenceError("TribalCouncilRepository.listBySeason"),
          ),
          listSeasonTribes(query.seasonId).pipe(
            persistenceError("TribalCouncilRepository.listBySeason"),
          ),
          listSeasonVotes(query.seasonId).pipe(
            persistenceError("TribalCouncilRepository.listBySeason"),
          ),
          exitRepository.listBySeasonWithTribalCouncil(query.seasonId),
        ],
        { concurrency: "unbounded" },
      );

      if (Option.isNone(seasonOption)) {
        return Option.none<ReadonlyArray<TribalCouncilDetail>>();
      }

      const tribesByCouncil = groupBy(tribeRows, (row) => row.tribalCouncilId);
      const votesByCouncil = groupBy(voteRows, (row) => row.tribalCouncilId);
      const exitsByCouncil = groupExitsByTribalCouncil(exits);
      const season = seasonOption.value;

      const details = rows.map((row) => {
        const tribes = (tribesByCouncil.get(row.id) ?? []).map((tribe) =>
          TribeSummary.make({ id: tribe.id, name: tribe.name }),
        );

        const votes = (votesByCouncil.get(row.id) ?? []).map(toTribalCouncilVote);
        const councilExits: ReadonlyArray<ExitSummary> = exitsByCouncil.get(row.id) ?? [];

        return TribalCouncilDetail.make({
          id: row.id,
          season,
          number: row.number,
          day: row.day,
          episode: EpisodeSummary.make({
            id: row.episodeId,
            number: row.episodeNumber,
            title: row.episodeTitle,
          }),
          tribes,
          votes,
          exits: councilExits,
        });
      });

      return Option.some<ReadonlyArray<TribalCouncilDetail>>(details);
    });

    const findById = Effect.fn("TribalCouncilRepository.findById")(function* (id: TribalCouncilId) {
      const [councilOption, tribes, voteRows, exits] = yield* Effect.all(
        [
          findTribalCouncilWithSeason(id).pipe(
            persistenceError("TribalCouncilRepository.findById"),
          ),
          listTribalCouncilTribes(id).pipe(persistenceError("TribalCouncilRepository.findById")),
          listTribalCouncilVotes(id).pipe(persistenceError("TribalCouncilRepository.findById")),
          exitRepository.listByTribalCouncil(id),
        ],
        { concurrency: "unbounded" },
      );

      if (Option.isNone(councilOption)) {
        return Option.none<TribalCouncilDetail>();
      }

      const row = councilOption.value;

      return Option.some(
        TribalCouncilDetail.make({
          id: row.id,
          season: SeasonSummary.make({
            id: row.seasonId,
            number: row.seasonNumber,
            title: row.seasonTitle,
          }),
          number: row.number,
          day: row.day,
          episode: EpisodeSummary.make({
            id: row.episodeId,
            number: row.episodeNumber,
            title: row.episodeTitle,
          }),
          tribes,
          votes: voteRows.map(toTribalCouncilVote),
          exits,
        }),
      );
    });

    return TribalCouncilRepository.of({ listBySeason, findById });
  }),
);

export const TribalCouncilRepositoryLive = TribalCouncilRepositoryLayer.pipe(
  Layer.provide(ExitRepositoryLive),
);
