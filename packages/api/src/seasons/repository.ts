import { AppearanceId, CastawayId, PositiveInt, Season, SeasonId } from "@outwit/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema, type Statement } from "effect/sql";
import type { ListWindow } from "../http/pagination.ts";
import {
  containsText,
  inValues,
  keyset,
  persistenceError,
  type PersistenceError,
  SortOrder,
} from "../persistence.ts";
import { AppearanceSummary } from "../summaries.ts";
import { SeasonDetail, type SeasonsCursorKey } from "./api.ts";

export interface SeasonListQuery extends ListWindow<SeasonsCursorKey> {
  readonly number?: ReadonlyArray<number> | undefined;
  // Already folded for search.
  readonly title?: string | undefined;
}

export interface SeasonRepositoryInterface {
  readonly list: (
    query: SeasonListQuery,
  ) => Effect.Effect<ReadonlyArray<SeasonDetail>, PersistenceError>;
  readonly findById: (id: SeasonId) => Effect.Effect<Option.Option<SeasonDetail>, PersistenceError>;
  readonly findIdByNumber: (
    number: number,
  ) => Effect.Effect<Option.Option<SeasonId>, PersistenceError>;
}

export class SeasonRepository extends Context.Service<
  SeasonRepository,
  SeasonRepositoryInterface
>()("@outwit/api/SeasonRepository") {}

const SEASON_COLUMNS = `
  s.id,
  s.number,
  s.title,
  s.location,
  s.filming_start AS filmingStart,
  s.filming_end AS filmingEnd,
  s.premiere_date AS premiereDate,
  s.finale_date AS finaleDate,
  s.day_count AS dayCount,
  w.id AS winnerId,
  w.castaway_id AS winnerCastawayId,
  w.billed_name AS winnerBilledName
`;

const SEASON_FROM = `
  season s
  LEFT JOIN final_tribal_council ftc ON ftc.season_id = s.id
  LEFT JOIN appearance w ON w.id = ftc.winner_id
`;

const SeasonRow = Season.pipe(
  Schema.fieldsAssign({
    winnerId: Schema.NullOr(AppearanceId),
    winnerCastawayId: Schema.NullOr(CastawayId),
    winnerBilledName: Schema.NullOr(Schema.String),
  }),
);

interface SeasonRow extends Schema.Schema.Type<typeof SeasonRow> {}

const toSeasonDetail = (row: SeasonRow): SeasonDetail =>
  SeasonDetail.make({
    id: row.id,
    number: row.number,
    title: row.title,
    location: row.location,
    filmingStart: row.filmingStart,
    filmingEnd: row.filmingEnd,
    premiereDate: row.premiereDate,
    finaleDate: row.finaleDate,
    dayCount: row.dayCount,
    winner:
      row.winnerId !== null && row.winnerCastawayId !== null && row.winnerBilledName !== null
        ? AppearanceSummary.make({
            id: row.winnerId,
            castawayId: row.winnerCastawayId,
            billedName: row.winnerBilledName,
          })
        : null,
  });

const SeasonListRequest = Schema.Struct({
  limit: PositiveInt,
  order: SortOrder,
  after: Schema.optional(Schema.Tuple([PositiveInt, Schema.NonEmptyString])),
  number: Schema.optional(Schema.Array(PositiveInt)),
  title: Schema.optional(Schema.NonEmptyString),
});

export const SeasonRepositoryLive = Layer.effect(
  SeasonRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    // Ordered by (number, id), backed by season.number's UNIQUE index.
    const listSeasons = SqlSchema.findAll({
      Request: SeasonListRequest,
      Result: SeasonRow,
      execute: ({ after, limit, number, order, title }) => {
        const page = keyset(sql, ["s.number", "s.id"], order);
        const filters: Array<Statement.Fragment> = [];

        if (number !== undefined) {
          filters.push(inValues(sql, "s.number", number));
        }

        if (title !== undefined) {
          filters.push(containsText(sql, "s.search_title", title));
        }

        if (after !== undefined) {
          filters.push(page.after(after));
        }

        return sql`
          SELECT ${sql.literal(SEASON_COLUMNS)}
          FROM ${sql.literal(SEASON_FROM)}
          ${filters.length > 0 ? sql`WHERE ${sql.and(filters)}` : sql``}
          ORDER BY ${page.orderBy}
          LIMIT ${limit}
        `;
      },
    });

    const findSeasonById = SqlSchema.findOneOption({
      Request: SeasonId,
      Result: SeasonRow,
      execute: (id) =>
        sql`
          SELECT ${sql.literal(SEASON_COLUMNS)}
          FROM ${sql.literal(SEASON_FROM)}
          WHERE s.id = ${id}
        `,
    });

    const findSeasonIdByNumber = SqlSchema.findOneOption({
      Request: PositiveInt,
      Result: Schema.Struct({ id: SeasonId }),
      execute: (number) => sql`SELECT id FROM season WHERE number = ${number}`,
    });

    const list = Effect.fn("SeasonRepository.list")(function* (query: SeasonListQuery) {
      const rows = yield* listSeasons(query).pipe(persistenceError("SeasonRepository.list"));

      return rows.map(toSeasonDetail);
    });

    const findById = Effect.fn("SeasonRepository.findById")(function* (id: SeasonId) {
      const row = yield* findSeasonById(id).pipe(persistenceError("SeasonRepository.findById"));

      return Option.map(row, toSeasonDetail);
    });

    const findIdByNumber = Effect.fn("SeasonRepository.findIdByNumber")(function* (number: number) {
      const row = yield* findSeasonIdByNumber(number).pipe(
        persistenceError("SeasonRepository.findIdByNumber"),
      );

      return Option.map(row, (season) => season.id);
    });

    return SeasonRepository.of({ list, findById, findIdByNumber });
  }),
);
