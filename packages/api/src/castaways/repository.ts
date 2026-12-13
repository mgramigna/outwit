import { AppearanceId, Castaway, CastawayId, PositiveInt, SeasonId } from "@outwit/domain";
import { Array as Arr, Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema, type Statement } from "effect/sql";
import type { ListWindow } from "../http/pagination.ts";
import {
  containsText,
  keyset,
  persistenceError,
  type PersistenceError,
  SortOrder,
} from "../persistence.ts";
import { SeasonSummary } from "../summaries.ts";
import { CastawayAppearance, CastawayDetail, type CastawaysCursorKey } from "./api.ts";

export interface CastawayListQuery extends ListWindow<CastawaysCursorKey> {
  // Already folded for search.
  readonly name?: string | undefined;
  readonly isReturnee?: boolean | undefined;
}

export interface CastawayRepositoryInterface {
  readonly list: (
    query: CastawayListQuery,
  ) => Effect.Effect<ReadonlyArray<CastawayDetail>, PersistenceError>;
  readonly findById: (
    id: CastawayId,
  ) => Effect.Effect<Option.Option<CastawayDetail>, PersistenceError>;
}

export class CastawayRepository extends Context.Service<
  CastawayRepository,
  CastawayRepositoryInterface
>()("@outwit/api/CastawayRepository") {}

const CASTAWAY_COLUMNS = `
  id,
  name,
  birth_date AS birthDate
`;

const CASTAWAY_APPEARANCE_COLUMNS = `
  a.id,
  a.castaway_id AS castawayId,
  a.billed_name AS billedName,
  a.placement,
  s.id AS seasonId,
  s.number AS seasonNumber,
  s.title AS seasonTitle
`;

const CastawayRow = Schema.Struct({
  id: Castaway.fields.id,
  name: Castaway.fields.name,
  birthDate: Castaway.fields.birthDate,
});

const CastawayListRequest = Schema.Struct({
  limit: PositiveInt,
  order: SortOrder,
  after: Schema.optional(Schema.Tuple([Schema.NonEmptyString, Schema.NonEmptyString])),
  name: Schema.optional(Schema.NonEmptyString),
  isReturnee: Schema.optional(Schema.Boolean),
});

const CastawayAppearanceRow = Schema.Struct({
  id: AppearanceId,
  castawayId: CastawayId,
  billedName: Schema.NonEmptyString,
  placement: Schema.NullOr(PositiveInt),
  seasonId: SeasonId,
  seasonNumber: PositiveInt,
  seasonTitle: Schema.NullOr(Schema.String),
});

interface CastawayAppearanceRow extends Schema.Schema.Type<typeof CastawayAppearanceRow> {}

const toCastawayAppearance = (row: CastawayAppearanceRow): CastawayAppearance =>
  CastawayAppearance.make({
    id: row.id,
    castawayId: row.castawayId,
    billedName: row.billedName,
    season: SeasonSummary.make({
      id: row.seasonId,
      number: row.seasonNumber,
      title: row.seasonTitle,
    }),
    placement: row.placement,
  });

export const CastawayRepositoryLive = Layer.effect(
  CastawayRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    // The order is backed by the castaway_name_id index.
    const castawayPage = (
      columns: string,
      { after, isReturnee, limit, name, order }: CastawayListQuery,
    ) => {
      const page = keyset(sql, ["name", "id"], order);
      const filters: Array<Statement.Fragment> = [];

      if (name !== undefined) {
        filters.push(containsText(sql, "search_name", name));
      }

      if (isReturnee !== undefined) {
        // Only a Castaway's second and later Appearances carry the flag.
        filters.push(sql`
          ${sql.literal(isReturnee ? "EXISTS" : "NOT EXISTS")} (
            SELECT 1 FROM appearance r WHERE r.castaway_id = castaway.id AND r.is_returnee = 1
          )
        `);
      }

      if (after !== undefined) {
        filters.push(page.after(after));
      }

      return sql`
        SELECT ${sql.literal(columns)}
        FROM castaway
        ${filters.length > 0 ? sql`WHERE ${sql.and(filters)}` : sql``}
        ORDER BY ${page.orderBy}
        LIMIT ${limit}
      `;
    };

    const listCastaways = SqlSchema.findAll({
      Request: CastawayListRequest,
      Result: CastawayRow,
      execute: (request) => castawayPage(CASTAWAY_COLUMNS, request),
    });

    // One child query for the whole page, reusing the page's keyset/filter window (never IN (?, ...)).
    // CROSS JOIN pins the join order: with a bound LIMIT, SQLite otherwise starts by scanning every Season.
    const listAppearancesForPage = SqlSchema.findAll({
      Request: CastawayListRequest,
      Result: CastawayAppearanceRow,
      execute: (request) => sql`
        SELECT ${sql.literal(CASTAWAY_APPEARANCE_COLUMNS)}
        FROM (${castawayPage("id", request)}) AS page
        CROSS JOIN appearance a ON a.castaway_id = page.id
        CROSS JOIN season s ON s.id = a.season_id
        ORDER BY s.number, a.id
      `,
    });

    const findCastawayById = SqlSchema.findOneOption({
      Request: CastawayId,
      Result: CastawayRow,
      execute: (id) => sql`
        SELECT ${sql.literal(CASTAWAY_COLUMNS)}
        FROM castaway
        WHERE id = ${id}
      `,
    });

    const listAppearancesByCastawayId = SqlSchema.findAll({
      Request: CastawayId,
      Result: CastawayAppearanceRow,
      execute: (id) => sql`
        SELECT ${sql.literal(CASTAWAY_APPEARANCE_COLUMNS)}
        FROM appearance a
        JOIN season s ON s.id = a.season_id
        WHERE a.castaway_id = ${id}
        ORDER BY s.number, a.id
      `,
    });

    const list = Effect.fn("CastawayRepository.list")(function* (query: CastawayListQuery) {
      const [castaways, appearanceRows] = yield* Effect.all(
        [listCastaways(query), listAppearancesForPage(query)],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("CastawayRepository.list"));

      const appearancesByCastaway = Arr.groupBy(appearanceRows, (row) => row.castawayId);

      return castaways.map((castaway) =>
        CastawayDetail.make({
          ...castaway,
          appearances: (appearancesByCastaway[castaway.id] ?? []).map(toCastawayAppearance),
        }),
      );
    });

    const findById = Effect.fn("CastawayRepository.findById")(function* (id: CastawayId) {
      const [castaway, appearanceRows] = yield* Effect.all(
        [findCastawayById(id), listAppearancesByCastawayId(id)],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("CastawayRepository.findById"));

      return Option.map(castaway, (row) =>
        CastawayDetail.make({
          ...row,
          appearances: appearanceRows.map(toCastawayAppearance),
        }),
      );
    });

    return CastawayRepository.of({ list, findById });
  }),
);
