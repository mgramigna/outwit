import { AppearanceId, Castaway, CastawayId, PositiveInt, SeasonId } from "@outwit/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { persistenceError, type PersistenceError } from "../persistence.ts";
import { SeasonSummary } from "../summaries.ts";
import { CastawayAppearance, CastawayDetail, type CastawaysCursorKey } from "./api.ts";

export interface CastawayListQuery {
  readonly limit: number;
  readonly after?: CastawaysCursorKey | undefined;
  readonly name?: string | undefined;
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

const CastawayListRequest = Schema.Struct({
  limit: PositiveInt,
  after: Schema.optional(Schema.Tuple([Schema.NonEmptyString, Schema.NonEmptyString])),
  name: Schema.optional(Schema.NonEmptyString),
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

const escapeLikePattern = (value: string): string =>
  value.replace(/[\\%_]/g, (character) => `\\${character}`);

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

const groupAppearancesByCastaway = (
  rows: ReadonlyArray<CastawayAppearanceRow>,
): ReadonlyMap<CastawayId, ReadonlyArray<CastawayAppearance>> => {
  const byCastaway = new Map<CastawayId, Array<CastawayAppearance>>();

  for (const row of rows) {
    const appearance = toCastawayAppearance(row);
    const existing = byCastaway.get(row.castawayId);

    if (existing !== undefined) {
      existing.push(appearance);
    } else {
      byCastaway.set(row.castawayId, [appearance]);
    }
  }

  return byCastaway;
};

export const CastawayRepositoryLive = Layer.effect(
  CastawayRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const buildCastawayWhere = ({ after, name }: Pick<CastawayListQuery, "after" | "name">) => {
      const filters = [];

      if (name !== undefined) {
        const pattern = `%${escapeLikePattern(name)}%`;

        filters.push(sql`name LIKE ${pattern} ESCAPE '\\'`);
      }

      if (after !== undefined) {
        const [afterName, afterId] = after;

        filters.push(sql`(name, id) > (${afterName}, ${afterId})`);
      }

      return filters.length > 0 ? sql`WHERE ${sql.and(filters)}` : sql``;
    };

    // Ordered by (name, id), backed by the castaway_name_id index.
    const listCastaways = SqlSchema.findAll({
      Request: CastawayListRequest,
      Result: Castaway,
      execute: (request) => sql`
        SELECT ${sql.literal(CASTAWAY_COLUMNS)}
        FROM castaway
        ${buildCastawayWhere(request)}
        ORDER BY name, id
        LIMIT ${request.limit}
      `,
    });

    // One child query for the whole page, reusing the page's keyset/filter window (never IN (?, ...)).
    const listAppearancesForPage = SqlSchema.findAll({
      Request: CastawayListRequest,
      Result: CastawayAppearanceRow,
      execute: (request) => sql`
        SELECT ${sql.literal(CASTAWAY_APPEARANCE_COLUMNS)}
        FROM (
          SELECT id
          FROM castaway
          ${buildCastawayWhere(request)}
          ORDER BY name, id
          LIMIT ${request.limit}
        ) AS page
        JOIN appearance a ON a.castaway_id = page.id
        JOIN season s ON s.id = a.season_id
        ORDER BY s.number, a.id
      `,
    });

    const findCastawayById = SqlSchema.findOneOption({
      Request: CastawayId,
      Result: Castaway,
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

      const appearancesByCastaway = groupAppearancesByCastaway(appearanceRows);

      return castaways.map((castaway) =>
        CastawayDetail.make({
          ...castaway,
          appearances: appearancesByCastaway.get(castaway.id) ?? [],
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
