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
import { SqlClient, SqlSchema } from "effect/sql";
import { persistenceError, type PersistenceError, SqliteBoolean } from "../persistence.ts";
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
  type CastawayAppearancesCursorKey,
  type SeasonAppearancesCursorKey,
} from "./api.ts";

export interface CastawayAppearancesQuery {
  readonly castawayId: CastawayId;
  readonly limit: number;
  readonly after?: CastawayAppearancesCursorKey | undefined;
}

export interface SeasonAppearancesQuery {
  readonly seasonId: SeasonId;
  readonly limit: number;
  readonly after?: SeasonAppearancesCursorKey | undefined;
}

// `sortKey` is the stored boot_order, defined for every Appearance (still-in-game ones by name), which
// orders the list and its cursor even where the public `bootOrder` is `null`.
export interface SeasonAppearanceItem {
  readonly sortKey: number;
  readonly appearance: AppearanceDetail;
}

export interface AppearanceRepositoryInterface {
  readonly listByCastaway: (
    query: CastawayAppearancesQuery,
  ) => Effect.Effect<Option.Option<ReadonlyArray<AppearanceDetail>>, PersistenceError>;
  readonly listBySeason: (
    query: SeasonAppearancesQuery,
  ) => Effect.Effect<Option.Option<ReadonlyArray<SeasonAppearanceItem>>, PersistenceError>;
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

const CastawayAppearancesRequest = Schema.Struct({
  castawayId: CastawayId,
  limit: PositiveInt,
  after: Schema.optional(Schema.Tuple([PositiveInt, Schema.NonEmptyString])),
});

const SeasonAppearancesRequest = Schema.Struct({
  seasonId: SeasonId,
  limit: PositiveInt,
  after: Schema.optional(Schema.Tuple([PositiveInt, Schema.NonEmptyString])),
});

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

    const listCastawayAppearances = SqlSchema.findAll({
      Request: CastawayAppearancesRequest,
      Result: AppearanceRow,
      execute: ({ after, castawayId, limit }) => {
        const filters = [sql`a.castaway_id = ${castawayId}`];

        if (after !== undefined) {
          const [afterSeasonNumber, afterId] = after;

          filters.push(sql`(s.number, a.id) > (${afterSeasonNumber}, ${afterId})`);
        }

        return sql`
          SELECT ${sql.literal(APPEARANCE_COLUMNS)}
          FROM appearance a
          JOIN season s ON s.id = a.season_id
          JOIN castaway c ON c.id = a.castaway_id
          WHERE ${sql.and(filters)}
          ORDER BY s.number, a.id
          LIMIT ${limit}
        `;
      },
    });

    const listExitsByCastaway = SqlSchema.findAll({
      Request: CastawayId,
      Result: ExitRow,
      execute: (castawayId) => sql`
        SELECT ${sql.literal(EXIT_COLUMNS)}
        FROM exit e
        JOIN appearance a ON a.id = e.appearance_id
        JOIN episode ep ON ep.id = e.episode_id
        LEFT JOIN tribal_council tc ON tc.id = e.tribal_council_id
        WHERE a.castaway_id = ${castawayId}
        ORDER BY e.exit_order, e.id
      `,
    });

    const listReturnsByCastaway = SqlSchema.findAll({
      Request: CastawayId,
      Result: ReturnRow,
      execute: (castawayId) => sql`
        SELECT ${sql.literal(RETURN_COLUMNS)}
        FROM return r
        JOIN appearance a ON a.id = r.appearance_id
        JOIN episode ep ON ep.id = r.episode_id
        WHERE a.castaway_id = ${castawayId}
        ORDER BY r.return_order, r.id
      `,
    });

    const listMembershipsByCastaway = SqlSchema.findAll({
      Request: CastawayId,
      Result: TribeMembershipRow,
      execute: (castawayId) => sql`
        SELECT ${sql.literal(TRIBE_MEMBERSHIP_COLUMNS)}
        FROM tribe_membership tm
        JOIN appearance a ON a.id = tm.appearance_id
        JOIN phase p ON p.id = tm.phase_id
        JOIN tribe t ON t.id = tm.tribe_id
        LEFT JOIN episode se ON se.id = tm.start_episode_id
        WHERE a.castaway_id = ${castawayId}
        ORDER BY p.ordinal, se.number NULLS FIRST, tm.id
      `,
    });

    // Ordered by (boot_order, id), backed by appearance(season_id, boot_order, id).
    const listSeasonAppearances = SqlSchema.findAll({
      Request: SeasonAppearancesRequest,
      Result: AppearanceRow,
      execute: ({ after, limit, seasonId }) => {
        const filters = [sql`a.season_id = ${seasonId}`];

        if (after !== undefined) {
          const [afterBootOrder, afterId] = after;

          filters.push(sql`(a.boot_order, a.id) > (${afterBootOrder}, ${afterId})`);
        }

        return sql`
          SELECT ${sql.literal(APPEARANCE_COLUMNS)}
          FROM appearance a
          JOIN season s ON s.id = a.season_id
          JOIN castaway c ON c.id = a.castaway_id
          WHERE ${sql.and(filters)}
          ORDER BY a.boot_order, a.id
          LIMIT ${limit}
        `;
      },
    });

    const listExitsBySeason = SqlSchema.findAll({
      Request: SeasonId,
      Result: ExitRow,
      execute: (seasonId) => sql`
        SELECT ${sql.literal(EXIT_COLUMNS)}
        FROM exit e
        JOIN episode ep ON ep.id = e.episode_id
        LEFT JOIN tribal_council tc ON tc.id = e.tribal_council_id
        WHERE e.season_id = ${seasonId}
        ORDER BY e.exit_order, e.id
      `,
    });

    const listReturnsBySeason = SqlSchema.findAll({
      Request: SeasonId,
      Result: ReturnRow,
      execute: (seasonId) => sql`
        SELECT ${sql.literal(RETURN_COLUMNS)}
        FROM return r
        JOIN episode ep ON ep.id = r.episode_id
        WHERE r.season_id = ${seasonId}
        ORDER BY r.return_order, r.id
      `,
    });

    const listMembershipsBySeason = SqlSchema.findAll({
      Request: SeasonId,
      Result: TribeMembershipRow,
      execute: (seasonId) => sql`
        SELECT ${sql.literal(TRIBE_MEMBERSHIP_COLUMNS)}
        FROM tribe_membership tm
        JOIN phase p ON p.id = tm.phase_id
        JOIN tribe t ON t.id = tm.tribe_id
        LEFT JOIN episode se ON se.id = tm.start_episode_id
        WHERE tm.season_id = ${seasonId}
        ORDER BY p.ordinal, se.number NULLS FIRST, tm.id
      `,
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

    const listExitsByAppearanceId = SqlSchema.findAll({
      Request: AppearanceId,
      Result: ExitRow,
      execute: (id) => sql`
        SELECT ${sql.literal(EXIT_COLUMNS)}
        FROM exit e
        JOIN episode ep ON ep.id = e.episode_id
        LEFT JOIN tribal_council tc ON tc.id = e.tribal_council_id
        WHERE e.appearance_id = ${id}
        ORDER BY e.exit_order, e.id
      `,
    });

    const listReturnsByAppearanceId = SqlSchema.findAll({
      Request: AppearanceId,
      Result: ReturnRow,
      execute: (id) => sql`
        SELECT ${sql.literal(RETURN_COLUMNS)}
        FROM return r
        JOIN episode ep ON ep.id = r.episode_id
        WHERE r.appearance_id = ${id}
        ORDER BY r.return_order, r.id
      `,
    });

    const listMembershipsByAppearanceId = SqlSchema.findAll({
      Request: AppearanceId,
      Result: TribeMembershipRow,
      execute: (id) => sql`
        SELECT ${sql.literal(TRIBE_MEMBERSHIP_COLUMNS)}
        FROM tribe_membership tm
        JOIN phase p ON p.id = tm.phase_id
        JOIN tribe t ON t.id = tm.tribe_id
        LEFT JOIN episode se ON se.id = tm.start_episode_id
        WHERE tm.appearance_id = ${id}
        ORDER BY p.ordinal, se.number NULLS FIRST, tm.id
      `,
    });

    const listByCastaway = Effect.fn("AppearanceRepository.listByCastaway")(function* (
      query: CastawayAppearancesQuery,
    ) {
      const [castaway, appearanceRows, exitRows, returnRows, membershipRows] = yield* Effect.all(
        [
          findCastawayExists(query.castawayId),
          listCastawayAppearances(query),
          listExitsByCastaway(query.castawayId),
          listReturnsByCastaway(query.castawayId),
          listMembershipsByCastaway(query.castawayId),
        ],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("AppearanceRepository.listByCastaway"));

      if (Option.isNone(castaway)) {
        return Option.none();
      }

      const exitsByAppearance = Arr.groupBy(exitRows, (row) => row.appearanceId);
      const returnsByAppearance = Arr.groupBy(returnRows, (row) => row.appearanceId);
      const membershipsByAppearance = Arr.groupBy(membershipRows, (row) => row.appearanceId);

      return Option.some(
        appearanceRows.map((row) =>
          toAppearanceDetail(
            row,
            (exitsByAppearance[row.id] ?? []).map(toAppearanceExit),
            (returnsByAppearance[row.id] ?? []).map(toAppearanceReturn),
            (membershipsByAppearance[row.id] ?? []).map(toAppearanceTribeMembership),
          ),
        ),
      );
    });

    const listBySeason = Effect.fn("AppearanceRepository.listBySeason")(function* (
      query: SeasonAppearancesQuery,
    ) {
      const [season, appearanceRows, exitRows, returnRows, membershipRows] = yield* Effect.all(
        [
          findSeasonExists(query.seasonId),
          listSeasonAppearances(query),
          listExitsBySeason(query.seasonId),
          listReturnsBySeason(query.seasonId),
          listMembershipsBySeason(query.seasonId),
        ],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("AppearanceRepository.listBySeason"));

      if (Option.isNone(season)) {
        return Option.none();
      }

      const exitsByAppearance = Arr.groupBy(exitRows, (row) => row.appearanceId);
      const returnsByAppearance = Arr.groupBy(returnRows, (row) => row.appearanceId);
      const membershipsByAppearance = Arr.groupBy(membershipRows, (row) => row.appearanceId);

      return Option.some(
        appearanceRows.map((row) => ({
          sortKey: row.bootOrder,
          appearance: toAppearanceDetail(
            row,
            (exitsByAppearance[row.id] ?? []).map(toAppearanceExit),
            (returnsByAppearance[row.id] ?? []).map(toAppearanceReturn),
            (membershipsByAppearance[row.id] ?? []).map(toAppearanceTribeMembership),
          ),
        })),
      );
    });

    const findById = Effect.fn("AppearanceRepository.findById")(function* (id: AppearanceId) {
      const [appearance, exitRows, returnRows, membershipRows] = yield* Effect.all(
        [
          findAppearanceById(id),
          listExitsByAppearanceId(id),
          listReturnsByAppearanceId(id),
          listMembershipsByAppearanceId(id),
        ],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("AppearanceRepository.findById"));

      return Option.map(appearance, (row) =>
        toAppearanceDetail(
          row,
          exitRows.map(toAppearanceExit),
          returnRows.map(toAppearanceReturn),
          membershipRows.map(toAppearanceTribeMembership),
        ),
      );
    });

    return AppearanceRepository.of({ listByCastaway, listBySeason, findById });
  }),
);
