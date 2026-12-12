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
import { Array as Arr, Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema, type Statement } from "effect/sql";
import { ExitRepository, ExitRepositoryLive } from "../exits/repository.ts";
import type { ListWindow } from "../http/pagination.ts";
import {
  inValues,
  keyset,
  persistenceError,
  type PersistenceError,
  SortOrder,
  SqliteBoolean,
} from "../persistence.ts";
import { AppearanceSummary, EpisodeSummary, SeasonSummary, TribeSummary } from "../summaries.ts";
import { TribalCouncilDetail, type TribalCouncilsCursorKey, TribalCouncilVote } from "./api.ts";

export interface TribalCouncilFilters {
  // Episode numbers.
  readonly episode?: ReadonlyArray<number> | undefined;
  readonly voter?: ReadonlyArray<AppearanceId> | undefined;
  readonly target?: ReadonlyArray<AppearanceId> | undefined;
  readonly hasNullifiedVote?: boolean | undefined;
  readonly hasRevote?: boolean | undefined;
}

export interface TribalCouncilsQuery
  extends ListWindow<TribalCouncilsCursorKey>, TribalCouncilFilters {
  // Season numbers.
  readonly season?: ReadonlyArray<number> | undefined;
}

export interface SeasonTribalCouncilsQuery
  extends ListWindow<TribalCouncilsCursorKey>, TribalCouncilFilters {
  readonly seasonId: SeasonId;
}

export interface TribalCouncilRepositoryInterface {
  readonly list: (
    query: TribalCouncilsQuery,
  ) => Effect.Effect<ReadonlyArray<TribalCouncilDetail>, PersistenceError>;
  readonly listBySeason: (
    query: SeasonTribalCouncilsQuery,
  ) => Effect.Effect<Option.Option<ReadonlyArray<TribalCouncilDetail>>, PersistenceError>;
  readonly findById: (
    id: TribalCouncilId,
  ) => Effect.Effect<Option.Option<TribalCouncilDetail>, PersistenceError>;
}

export class TribalCouncilRepository extends Context.Service<
  TribalCouncilRepository,
  TribalCouncilRepositoryInterface
>()("@outwit/api/TribalCouncilRepository") {}

const TribalCouncilsRequest = Schema.Struct({
  limit: PositiveInt,
  order: SortOrder,
  after: Schema.optional(Schema.Tuple([PositiveInt, PositiveInt, Schema.NonEmptyString])),
  seasonId: Schema.optional(SeasonId),
  season: Schema.optional(Schema.Array(PositiveInt)),
  episode: Schema.optional(Schema.Array(PositiveInt)),
  voter: Schema.optional(Schema.Array(AppearanceId)),
  target: Schema.optional(Schema.Array(AppearanceId)),
  hasNullifiedVote: Schema.optional(Schema.Boolean),
  hasRevote: Schema.optional(Schema.Boolean),
});

const TribalCouncilIds = Schema.Array(TribalCouncilId);

const SeasonIdRow = Schema.Struct({ id: SeasonId });

const TRIBAL_COUNCIL_SELECT = `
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
`;

const TribalCouncilRow = Schema.Struct({
  id: TribalCouncilId,
  number: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  seasonId: SeasonId,
  seasonNumber: PositiveInt,
  seasonTitle: Schema.NullOr(Schema.String),
  episodeId: EpisodeId,
  episodeNumber: PositiveInt,
  episodeTitle: Schema.NullOr(Schema.String),
});

interface TribalCouncilRow extends Schema.Schema.Type<typeof TribalCouncilRow> {}

const TribalCouncilTribeRow = Schema.Struct({
  tribalCouncilId: TribalCouncilId,
  id: TribeId,
  name: Schema.String,
});

const VoteRow = Schema.Struct({
  id: VoteId,
  tribalCouncilId: TribalCouncilId,
  round: PositiveInt,
  nullified: SqliteBoolean,
  voterId: Schema.NullOr(AppearanceId),
  voterCastawayId: Schema.NullOr(CastawayId),
  voterBilledName: Schema.NullOr(Schema.String),
  targetId: AppearanceId,
  targetCastawayId: CastawayId,
  targetBilledName: Schema.String,
  secondTargetId: Schema.NullOr(AppearanceId),
  secondTargetCastawayId: Schema.NullOr(CastawayId),
  secondTargetBilledName: Schema.NullOr(Schema.String),
});

interface VoteRow extends Schema.Schema.Type<typeof VoteRow> {}

const toTribalCouncilVote = (row: VoteRow): TribalCouncilVote => {
  const targets = [
    AppearanceSummary.make({
      id: row.targetId,
      castawayId: row.targetCastawayId,
      billedName: row.targetBilledName,
    }),
  ];

  if (
    row.secondTargetId !== null &&
    row.secondTargetCastawayId !== null &&
    row.secondTargetBilledName !== null
  ) {
    targets.push(
      AppearanceSummary.make({
        id: row.secondTargetId,
        castawayId: row.secondTargetCastawayId,
        billedName: row.secondTargetBilledName,
      }),
    );
  }

  return TribalCouncilVote.make({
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
    targets,
    nullified: row.nullified,
  });
};

const TribalCouncilRepositoryLayer = Layer.effect(
  TribalCouncilRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const exitRepository = yield* ExitRepository;

    const findSeasonExists = SqlSchema.findOneOption({
      Request: SeasonId,
      Result: SeasonIdRow,
      execute: (id) => sql`SELECT id FROM season WHERE id = ${id}`,
    });

    // Tribal Councils with a Vote matching every condition. `voter` and `target` go in one call, so
    // that together they mean "voted against", not "voted, and someone voted against".
    const councilsWithVote = (conditions: ReadonlyArray<Statement.Fragment>) =>
      sql`(SELECT v.tribal_council_id FROM vote v WHERE ${sql.and(conditions)})`;

    // Ordered by (Season number, number, id). Within one Season that is tribal_council(season_id,
    // number)'s UNIQUE index; across Seasons SQLite sorts the matches, at most the ~1,000 rows of the
    // whole table.
    const listTribalCouncilRows = SqlSchema.findAll({
      Request: TribalCouncilsRequest,
      Result: TribalCouncilRow,
      execute: (request) => {
        const page = keyset(sql, ["s.number", "tc.number", "tc.id"], request.order);
        const filters: Array<Statement.Fragment> = [];
        const ballot: Array<Statement.Fragment> = [];

        if (request.seasonId !== undefined) {
          filters.push(sql`tc.season_id = ${request.seasonId}`);
        }

        if (request.season !== undefined) {
          filters.push(inValues(sql, "s.number", request.season));
        }

        if (request.episode !== undefined) {
          filters.push(inValues(sql, "e.number", request.episode));
        }

        if (request.voter !== undefined) {
          ballot.push(inValues(sql, "v.voter_id", request.voter));
        }

        if (request.target !== undefined) {
          ballot.push(
            sql.or([
              inValues(sql, "v.target_id", request.target),
              inValues(sql, "v.second_target_id", request.target),
            ]),
          );
        }

        if (ballot.length > 0) {
          filters.push(sql`tc.id IN ${councilsWithVote(ballot)}`);
        }

        if (request.hasNullifiedVote !== undefined) {
          filters.push(
            sql`tc.id ${sql.literal(request.hasNullifiedVote ? "IN" : "NOT IN")} ${councilsWithVote(
              [sql`v.nullified = 1`],
            )}`,
          );
        }

        if (request.hasRevote !== undefined) {
          filters.push(
            sql`tc.id ${sql.literal(request.hasRevote ? "IN" : "NOT IN")} ${councilsWithVote([
              sql`v.round > 1`,
            ])}`,
          );
        }

        if (request.after !== undefined) {
          filters.push(page.after(request.after));
        }

        return sql`
          ${sql.literal(TRIBAL_COUNCIL_SELECT)}
          ${filters.length > 0 ? sql`WHERE ${sql.and(filters)}` : sql``}
          ORDER BY ${page.orderBy}
          LIMIT ${request.limit}
        `;
      },
    });

    const findTribalCouncilRow = SqlSchema.findOneOption({
      Request: TribalCouncilId,
      Result: TribalCouncilRow,
      execute: (id) => sql`
        ${sql.literal(TRIBAL_COUNCIL_SELECT)}
        WHERE tc.id = ${id}
      `,
    });

    const listTribesOf = SqlSchema.findAll({
      Request: TribalCouncilIds,
      Result: TribalCouncilTribeRow,
      execute: (ids) => sql`
        SELECT
          tct.tribal_council_id AS tribalCouncilId,
          t.id AS id,
          t.name AS name
        FROM tribal_council_tribe AS tct
        JOIN tribe AS t ON t.id = tct.tribe_id
        WHERE ${inValues(sql, "tct.tribal_council_id", ids)}
        ORDER BY t.first_phase_ordinal, t.name, t.id
      `,
    });

    const listVotesOf = SqlSchema.findAll({
      Request: TribalCouncilIds,
      Result: VoteRow,
      execute: (ids) => sql`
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
          target.billed_name AS targetBilledName,
          second_target.id AS secondTargetId,
          second_target.castaway_id AS secondTargetCastawayId,
          second_target.billed_name AS secondTargetBilledName
        FROM vote AS v
        LEFT JOIN appearance AS voter ON voter.id = v.voter_id
        JOIN appearance AS target ON target.id = v.target_id
        LEFT JOIN appearance AS second_target ON second_target.id = v.second_target_id
        WHERE ${inValues(sql, "v.tribal_council_id", ids)}
        ORDER BY v.round, v.id
      `,
    });

    // Everything a TribalCouncilDetail embeds, as a function of its row.
    const loadDetails = (ids: ReadonlyArray<TribalCouncilId>) =>
      Effect.map(
        Effect.all(
          [listTribesOf(ids), listVotesOf(ids), exitRepository.listByTribalCouncils(ids)],
          {
            concurrency: "unbounded",
          },
        ),
        ([tribeRows, voteRows, exits]) => {
          const tribesByCouncil = Arr.groupBy(tribeRows, (row) => row.tribalCouncilId);
          const votesByCouncil = Arr.groupBy(voteRows, (row) => row.tribalCouncilId);
          // Every Exit here was at a Tribal Council (the query filters on it), so none land under "".
          const exitsByCouncil = Arr.groupBy(exits, (exit) => exit.tribalCouncil?.id ?? "");

          return (row: TribalCouncilRow): TribalCouncilDetail =>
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
              tribes: (tribesByCouncil[row.id] ?? []).map((tribe) =>
                TribeSummary.make({ id: tribe.id, name: tribe.name }),
              ),
              votes: (votesByCouncil[row.id] ?? []).map(toTribalCouncilVote),
              exits: exitsByCouncil[row.id] ?? [],
            });
        },
      );

    const listDetails = Effect.fnUntraced(function* (request: typeof TribalCouncilsRequest.Type) {
      const rows = yield* listTribalCouncilRows(request);
      const toDetail = yield* loadDetails(rows.map((row) => row.id));

      return rows.map(toDetail);
    });

    const list = Effect.fn("TribalCouncilRepository.list")(function* (query: TribalCouncilsQuery) {
      return yield* listDetails(query).pipe(persistenceError("TribalCouncilRepository.list"));
    });

    const listBySeason = Effect.fn("TribalCouncilRepository.listBySeason")(function* (
      query: SeasonTribalCouncilsQuery,
    ) {
      const [season, details] = yield* Effect.all(
        [findSeasonExists(query.seasonId), listDetails(query)],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("TribalCouncilRepository.listBySeason"));

      return Option.as(season, details);
    });

    const findById = Effect.fn("TribalCouncilRepository.findById")(function* (id: TribalCouncilId) {
      const [council, toDetail] = yield* Effect.all([findTribalCouncilRow(id), loadDetails([id])], {
        concurrency: "unbounded",
      }).pipe(persistenceError("TribalCouncilRepository.findById"));

      return Option.map(council, toDetail);
    });

    return TribalCouncilRepository.of({ list, listBySeason, findById });
  }),
);

export const TribalCouncilRepositoryLive = TribalCouncilRepositoryLayer.pipe(
  Layer.provide(ExitRepositoryLive),
);
