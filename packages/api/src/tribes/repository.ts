import { DerivedTribe, PositiveInt, SeasonId, Tribe, TribeId } from "@outwit/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema, type Statement } from "effect/sql";
import type { ListWindow } from "../http/pagination.ts";
import { keyset, persistenceError, type PersistenceError, SortOrder } from "../persistence.ts";
import { SeasonSummary } from "../summaries.ts";
import { TribeDetail, type TribesCursorKey } from "./api.ts";

export interface TribeListQuery extends ListWindow<TribesCursorKey> {
  readonly seasonId: SeasonId;
}

export interface TribePageEntry {
  readonly tribe: TribeDetail;
  readonly firstPhaseOrdinal: number;
}

export interface TribeRepositoryInterface {
  readonly listBySeason: (
    query: TribeListQuery,
  ) => Effect.Effect<Option.Option<ReadonlyArray<TribePageEntry>>, PersistenceError>;
  readonly findById: (id: TribeId) => Effect.Effect<Option.Option<TribeDetail>, PersistenceError>;
}

export class TribeRepository extends Context.Service<TribeRepository, TribeRepositoryInterface>()(
  "@outwit/api/TribeRepository",
) {}

const TribeListRequest = Schema.Struct({
  seasonId: SeasonId,
  limit: PositiveInt,
  order: SortOrder,
  after: Schema.optional(Schema.Tuple([PositiveInt, Schema.NonEmptyString, Schema.NonEmptyString])),
});

const TribeByIdRow = Tribe.pipe(
  Schema.fieldsAssign({
    seasonId: SeasonId,
    seasonNumber: PositiveInt,
    seasonTitle: Schema.NullOr(Schema.String),
  }),
);

interface TribeByIdRow extends Schema.Schema.Type<typeof TribeByIdRow> {}

const toTribeDetailFromRow = (row: TribeByIdRow): TribeDetail =>
  TribeDetail.make({
    id: row.id,
    season: SeasonSummary.make({
      id: row.seasonId,
      number: row.seasonNumber,
      title: row.seasonTitle,
    }),
    name: row.name,
    color: row.color,
  });

export const TribeRepositoryLive = Layer.effect(
  TribeRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const findSeasonSummary = SqlSchema.findOneOption({
      Request: SeasonId,
      Result: SeasonSummary,
      execute: (id) =>
        sql`
          SELECT id, number, title
          FROM season
          WHERE id = ${id}
        `,
    });

    // Ordered by (first_phase_ordinal, name, id), backed by tribe_season_order.
    const listTribes = SqlSchema.findAll({
      Request: TribeListRequest,
      Result: DerivedTribe,
      execute: ({ after, limit, order, seasonId }) => {
        const page = keyset(sql, ["first_phase_ordinal", "name", "id"], order);
        const filters: Array<Statement.Fragment> = [sql`season_id = ${seasonId}`];

        if (after !== undefined) {
          filters.push(page.after(after));
        }

        return sql`
          SELECT
            id,
            name,
            color,
            first_phase_ordinal AS firstPhaseOrdinal
          FROM tribe
          WHERE ${sql.and(filters)}
          ORDER BY ${page.orderBy}
          LIMIT ${limit}
        `;
      },
    });

    const findTribeById = SqlSchema.findOneOption({
      Request: TribeId,
      Result: TribeByIdRow,
      execute: (id) =>
        sql`
          SELECT
            t.id,
            t.name,
            t.color,
            s.id AS seasonId,
            s.number AS seasonNumber,
            s.title AS seasonTitle
          FROM tribe t
          JOIN season s ON s.id = t.season_id
          WHERE t.id = ${id}
        `,
    });

    const listBySeason = Effect.fn("TribeRepository.listBySeason")(function* (
      query: TribeListQuery,
    ) {
      const [season, rows] = yield* Effect.all(
        [findSeasonSummary(query.seasonId), listTribes(query)],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("TribeRepository.listBySeason"));

      return Option.map(season, (seasonSummary) =>
        rows.map((row) => ({
          firstPhaseOrdinal: row.firstPhaseOrdinal,
          tribe: TribeDetail.make({
            id: row.id,
            season: seasonSummary,
            name: row.name,
            color: row.color,
          }),
        })),
      );
    });

    const findById = Effect.fn("TribeRepository.findById")(function* (id: TribeId) {
      const row = yield* findTribeById(id).pipe(persistenceError("TribeRepository.findById"));

      return Option.map(row, toTribeDetailFromRow);
    });

    return TribeRepository.of({ listBySeason, findById });
  }),
);
