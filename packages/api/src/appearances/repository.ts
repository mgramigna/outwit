import {
  Appearance,
  AppearanceId,
  CastawayId,
  EpisodeId,
  ExitId,
  ExitKind,
  PhaseId,
  PhaseKind,
  PositiveInt,
  ReturnId,
  ReturnKind,
  SeasonId,
  TribalCouncilId,
  TribeId,
  TribeMembershipId,
} from "@outwit/domain";
import { Array as Arr, Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema, type Statement } from "effect/sql";
import type { ListWindow } from "../http/pagination.ts";
import {
  inValues,
  keyset,
  persistenceError,
  type PersistenceError,
  SortOrder,
  SqliteBoolean,
} from "../persistence.ts";
import {
  CastawaySummary,
  EpisodeSummary,
  PhaseSummary,
  SeasonSummary,
  TribalCouncilSummary,
  TribeSummary,
} from "../summaries.ts";
import {
  AppearanceDetail,
  AppearanceExit,
  AppearanceReturn,
  AppearanceTribeMembership,
  type AppearancesCursorKey,
} from "./api.ts";

export interface AppearanceFilters {
  readonly isWinner?: boolean | undefined;
  readonly isFinalist?: boolean | undefined;
  readonly isJuror?: boolean | undefined;
  readonly isReturnee?: boolean | undefined;
  readonly placement?: ReadonlyArray<number> | undefined;
  readonly exitKind?: ReadonlyArray<ExitKind> | undefined;
}

export interface AppearancesQuery extends ListWindow<AppearancesCursorKey>, AppearanceFilters {
  // Season numbers.
  readonly season?: ReadonlyArray<number> | undefined;
}

export interface CastawayAppearancesQuery extends ListWindow<AppearancesCursorKey> {
  readonly castawayId: CastawayId;
}

export interface SeasonAppearancesQuery
  extends ListWindow<AppearancesCursorKey>, AppearanceFilters {
  readonly seasonId: SeasonId;
}

// `key` ends the cursor for a page stopping at this item. It holds the stored boot_order, which is
// defined for every Appearance (still-in-game ones by name) even where the public `bootOrder` is `null`.
export interface AppearanceListItem {
  readonly key: AppearancesCursorKey;
  readonly appearance: AppearanceDetail;
}

export interface AppearanceRepositoryInterface {
  readonly list: (
    query: AppearancesQuery,
  ) => Effect.Effect<ReadonlyArray<AppearanceListItem>, PersistenceError>;
  readonly listByCastaway: (
    query: CastawayAppearancesQuery,
  ) => Effect.Effect<Option.Option<ReadonlyArray<AppearanceListItem>>, PersistenceError>;
  readonly listBySeason: (
    query: SeasonAppearancesQuery,
  ) => Effect.Effect<Option.Option<ReadonlyArray<AppearanceListItem>>, PersistenceError>;
  readonly findById: (
    id: AppearanceId,
  ) => Effect.Effect<Option.Option<AppearanceDetail>, PersistenceError>;
}

export class AppearanceRepository extends Context.Service<
  AppearanceRepository,
  AppearanceRepositoryInterface
>()("@outwit/api/AppearanceRepository") {}

const APPEARANCE_COLUMNS = `
  a.id,
  s.id AS seasonId,
  s.number AS seasonNumber,
  s.title AS seasonTitle,
  c.id AS castawayId,
  c.name AS castawayName,
  a.billed_name AS billedName,
  a.age,
  a.hometown,
  a.occupation,
  a.placement,
  a.boot_order AS bootOrder,
  a.is_finalist AS isFinalist,
  a.is_winner AS isWinner,
  a.is_juror AS isJuror,
  a.is_returnee AS isReturnee
`;

const EXIT_COLUMNS = `
  e.id,
  e.appearance_id AS appearanceId,
  e.kind,
  e.exit_order AS "order",
  e.day,
  ep.id AS episodeId,
  ep.number AS episodeNumber,
  ep.title AS episodeTitle,
  tc.id AS tribalCouncilId,
  tc.number AS tribalCouncilNumber
`;

const RETURN_COLUMNS = `
  r.id,
  r.appearance_id AS appearanceId,
  r.kind,
  r.return_order AS "order",
  r.day,
  ep.id AS episodeId,
  ep.number AS episodeNumber,
  ep.title AS episodeTitle
`;

const TRIBE_MEMBERSHIP_COLUMNS = `
  tm.id,
  tm.appearance_id AS appearanceId,
  p.id AS phaseId,
  p.ordinal AS phaseSequence,
  p.kind AS phaseKind,
  t.id AS tribeId,
  t.name AS tribeName,
  se.id AS startEpisodeId,
  se.number AS startEpisodeNumber,
  se.title AS startEpisodeTitle
`;

const ParentIdRow = Schema.Struct({
  id: Schema.String,
});

const AppearancesRequest = Schema.Struct({
  limit: PositiveInt,
  order: SortOrder,
  after: Schema.optional(Schema.Tuple([PositiveInt, PositiveInt, Schema.NonEmptyString])),
  castawayId: Schema.optional(CastawayId),
  seasonId: Schema.optional(SeasonId),
  season: Schema.optional(Schema.Array(PositiveInt)),
  isWinner: Schema.optional(SqliteBoolean),
  isFinalist: Schema.optional(SqliteBoolean),
  isJuror: Schema.optional(SqliteBoolean),
  isReturnee: Schema.optional(SqliteBoolean),
  placement: Schema.optional(Schema.Array(PositiveInt)),
  exitKind: Schema.optional(Schema.Array(ExitKind)),
});

const AppearanceIds = Schema.Array(AppearanceId);

const AppearanceRow = Schema.Struct({
  id: AppearanceId,
  seasonId: SeasonId,
  seasonNumber: PositiveInt,
  seasonTitle: Schema.NullOr(Schema.String),
  castawayId: CastawayId,
  castawayName: Schema.NonEmptyString,
  billedName: Appearance.fields.billedName,
  age: Appearance.fields.age,
  hometown: Appearance.fields.hometown,
  occupation: Appearance.fields.occupation,
  placement: Schema.NullOr(PositiveInt),
  bootOrder: PositiveInt,
  isFinalist: SqliteBoolean,
  isWinner: SqliteBoolean,
  isJuror: SqliteBoolean,
  isReturnee: SqliteBoolean,
});

interface AppearanceRow extends Schema.Schema.Type<typeof AppearanceRow> {}

const ExitRow = Schema.Struct({
  id: ExitId,
  appearanceId: AppearanceId,
  kind: ExitKind,
  order: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episodeId: EpisodeId,
  episodeNumber: PositiveInt,
  episodeTitle: Schema.NullOr(Schema.String),
  tribalCouncilId: Schema.NullOr(TribalCouncilId),
  tribalCouncilNumber: Schema.NullOr(PositiveInt),
});

interface ExitRow extends Schema.Schema.Type<typeof ExitRow> {}

const ReturnRow = Schema.Struct({
  id: ReturnId,
  appearanceId: AppearanceId,
  kind: ReturnKind,
  order: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episodeId: EpisodeId,
  episodeNumber: PositiveInt,
  episodeTitle: Schema.NullOr(Schema.String),
});

interface ReturnRow extends Schema.Schema.Type<typeof ReturnRow> {}

const TribeMembershipRow = Schema.Struct({
  id: TribeMembershipId,
  appearanceId: AppearanceId,
  phaseId: PhaseId,
  phaseSequence: PositiveInt,
  phaseKind: PhaseKind,
  tribeId: TribeId,
  tribeName: Schema.NonEmptyString,
  startEpisodeId: Schema.NullOr(EpisodeId),
  startEpisodeNumber: Schema.NullOr(PositiveInt),
  startEpisodeTitle: Schema.NullOr(Schema.String),
});

interface TribeMembershipRow extends Schema.Schema.Type<typeof TribeMembershipRow> {}

const toAppearanceExit = (row: ExitRow): AppearanceExit =>
  AppearanceExit.make({
    id: row.id,
    kind: row.kind,
    order: row.order,
    day: row.day,
    episode: EpisodeSummary.make({
      id: row.episodeId,
      number: row.episodeNumber,
      title: row.episodeTitle,
    }),
    tribalCouncil:
      row.tribalCouncilId !== null && row.tribalCouncilNumber !== null
        ? TribalCouncilSummary.make({
            id: row.tribalCouncilId,
            number: row.tribalCouncilNumber,
          })
        : null,
  });

const toAppearanceReturn = (row: ReturnRow): AppearanceReturn =>
  AppearanceReturn.make({
    id: row.id,
    kind: row.kind,
    order: row.order,
    day: row.day,
    episode: EpisodeSummary.make({
      id: row.episodeId,
      number: row.episodeNumber,
      title: row.episodeTitle,
    }),
  });

const toAppearanceTribeMembership = (row: TribeMembershipRow): AppearanceTribeMembership =>
  AppearanceTribeMembership.make({
    id: row.id,
    phase: PhaseSummary.make({
      id: row.phaseId,
      sequence: row.phaseSequence,
      kind: row.phaseKind,
    }),
    tribe: TribeSummary.make({
      id: row.tribeId,
      name: row.tribeName,
    }),
    startEpisode:
      row.startEpisodeId !== null && row.startEpisodeNumber !== null
        ? EpisodeSummary.make({
            id: row.startEpisodeId,
            number: row.startEpisodeNumber,
            title: row.startEpisodeTitle,
          })
        : null,
  });

const toAppearanceDetail = (
  row: AppearanceRow,
  exits: ReadonlyArray<AppearanceExit>,
  returns: ReadonlyArray<AppearanceReturn>,
  tribeMemberships: ReadonlyArray<AppearanceTribeMembership>,
): AppearanceDetail =>
  AppearanceDetail.make({
    id: row.id,
    season: SeasonSummary.make({
      id: row.seasonId,
      number: row.seasonNumber,
      title: row.seasonTitle,
    }),
    castaway: CastawaySummary.make({
      id: row.castawayId,
      name: row.castawayName,
    }),
    billedName: row.billedName,
    age: row.age,
    hometown: row.hometown,
    occupation: row.occupation,
    placement: row.placement,
    bootOrder: row.placement === null ? null : row.bootOrder,
    isFinalist: row.isFinalist,
    isWinner: row.isWinner,
    isJuror: row.isJuror,
    isReturnee: row.isReturnee,
    exits,
    returns,
    tribeMemberships,
  });

export const AppearanceRepositoryLive = Layer.effect(
  AppearanceRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const findCastawayExists = SqlSchema.findOneOption({
      Request: CastawayId,
      Result: ParentIdRow,
      execute: (id) => sql`SELECT id FROM castaway WHERE id = ${id}`,
    });

    const findSeasonExists = SqlSchema.findOneOption({
      Request: SeasonId,
      Result: ParentIdRow,
      execute: (id) => sql`SELECT id FROM season WHERE id = ${id}`,
    });

    // Ordered by (Season number, boot_order, id). Within one Season that is appearance(season_id,
    // boot_order)'s UNIQUE index; across Seasons SQLite sorts the matches, at most the ~1,000 rows of
    // the whole table.
    const listAppearanceRows = SqlSchema.findAll({
      Request: AppearancesRequest,
      Result: AppearanceRow,
      execute: (request) => {
        const page = keyset(sql, ["s.number", "a.boot_order", "a.id"], request.order);
        const filters: Array<Statement.Fragment> = [];

        if (request.castawayId !== undefined) {
          filters.push(sql`a.castaway_id = ${request.castawayId}`);
        }

        if (request.seasonId !== undefined) {
          filters.push(sql`a.season_id = ${request.seasonId}`);
        }

        if (request.season !== undefined) {
          filters.push(inValues(sql, "s.number", request.season));
        }

        for (const [column, value] of [
          ["a.is_winner", request.isWinner],
          ["a.is_finalist", request.isFinalist],
          ["a.is_juror", request.isJuror],
          ["a.is_returnee", request.isReturnee],
        ] as const) {
          if (value !== undefined) {
            filters.push(sql`${sql.literal(column)} = ${value}`);
          }
        }

        if (request.placement !== undefined) {
          filters.push(inValues(sql, "a.placement", request.placement));
        }

        if (request.exitKind !== undefined) {
          filters.push(sql`
            EXISTS (
              SELECT 1
              FROM exit x
              WHERE x.appearance_id = a.id AND ${inValues(sql, "x.kind", request.exitKind)}
            )
          `);
        }

        if (request.after !== undefined) {
          filters.push(page.after(request.after));
        }

        return sql`
          SELECT ${sql.literal(APPEARANCE_COLUMNS)}
          FROM appearance a
          JOIN season s ON s.id = a.season_id
          JOIN castaway c ON c.id = a.castaway_id
          ${filters.length > 0 ? sql`WHERE ${sql.and(filters)}` : sql``}
          ORDER BY ${page.orderBy}
          LIMIT ${request.limit}
        `;
      },
    });

    const findAppearanceById = SqlSchema.findOneOption({
      Request: AppearanceId,
      Result: AppearanceRow,
      execute: (id) => sql`
        SELECT ${sql.literal(APPEARANCE_COLUMNS)}
        FROM appearance a
        JOIN season s ON s.id = a.season_id
        JOIN castaway c ON c.id = a.castaway_id
        WHERE a.id = ${id}
      `,
    });

    const listExitsOf = SqlSchema.findAll({
      Request: AppearanceIds,
      Result: ExitRow,
      execute: (ids) => sql`
        SELECT ${sql.literal(EXIT_COLUMNS)}
        FROM exit e
        JOIN episode ep ON ep.id = e.episode_id
        LEFT JOIN tribal_council tc ON tc.id = e.tribal_council_id
        WHERE ${inValues(sql, "e.appearance_id", ids)}
        ORDER BY e.exit_order, e.id
      `,
    });

    const listReturnsOf = SqlSchema.findAll({
      Request: AppearanceIds,
      Result: ReturnRow,
      execute: (ids) => sql`
        SELECT ${sql.literal(RETURN_COLUMNS)}
        FROM return r
        JOIN episode ep ON ep.id = r.episode_id
        WHERE ${inValues(sql, "r.appearance_id", ids)}
        ORDER BY r.return_order, r.id
      `,
    });

    const listMembershipsOf = SqlSchema.findAll({
      Request: AppearanceIds,
      Result: TribeMembershipRow,
      execute: (ids) => sql`
        SELECT ${sql.literal(TRIBE_MEMBERSHIP_COLUMNS)}
        FROM tribe_membership tm
        JOIN phase p ON p.id = tm.phase_id
        JOIN tribe t ON t.id = tm.tribe_id
        LEFT JOIN episode se ON se.id = tm.start_episode_id
        WHERE ${inValues(sql, "tm.appearance_id", ids)}
        ORDER BY p.ordinal, se.number NULLS FIRST, tm.id
      `,
    });

    // Everything an AppearanceDetail embeds, as a function of its row.
    const loadDetails = (ids: ReadonlyArray<AppearanceId>) =>
      Effect.map(
        Effect.all([listExitsOf(ids), listReturnsOf(ids), listMembershipsOf(ids)], {
          concurrency: "unbounded",
        }),
        ([exitRows, returnRows, membershipRows]) => {
          const exits = Arr.groupBy(exitRows, (row) => row.appearanceId);
          const returns = Arr.groupBy(returnRows, (row) => row.appearanceId);
          const memberships = Arr.groupBy(membershipRows, (row) => row.appearanceId);

          return (row: AppearanceRow): AppearanceDetail =>
            toAppearanceDetail(
              row,
              (exits[row.id] ?? []).map(toAppearanceExit),
              (returns[row.id] ?? []).map(toAppearanceReturn),
              (memberships[row.id] ?? []).map(toAppearanceTribeMembership),
            );
        },
      );

    const listItems = Effect.fnUntraced(function* (request: typeof AppearancesRequest.Type) {
      const rows = yield* listAppearanceRows(request);
      const toDetail = yield* loadDetails(rows.map((row) => row.id));

      return rows.map((row): AppearanceListItem => ({
        key: [row.seasonNumber, row.bootOrder, row.id],
        appearance: toDetail(row),
      }));
    });

    const list = Effect.fn("AppearanceRepository.list")(function* (query: AppearancesQuery) {
      return yield* listItems(query).pipe(persistenceError("AppearanceRepository.list"));
    });

    const listByCastaway = Effect.fn("AppearanceRepository.listByCastaway")(function* (
      query: CastawayAppearancesQuery,
    ) {
      const [castaway, items] = yield* Effect.all(
        [findCastawayExists(query.castawayId), listItems(query)],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("AppearanceRepository.listByCastaway"));

      return Option.as(castaway, items);
    });

    const listBySeason = Effect.fn("AppearanceRepository.listBySeason")(function* (
      query: SeasonAppearancesQuery,
    ) {
      const [season, items] = yield* Effect.all(
        [findSeasonExists(query.seasonId), listItems(query)],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("AppearanceRepository.listBySeason"));

      return Option.as(season, items);
    });

    const findById = Effect.fn("AppearanceRepository.findById")(function* (id: AppearanceId) {
      const [appearance, toDetail] = yield* Effect.all(
        [findAppearanceById(id), loadDetails([id])],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("AppearanceRepository.findById"));

      return Option.map(appearance, toDetail);
    });

    return AppearanceRepository.of({ list, listByCastaway, listBySeason, findById });
  }),
);
