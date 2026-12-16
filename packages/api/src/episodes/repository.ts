import {
  AppearanceId,
  CastawayId,
  Episode,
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
} from "@outwit/domain";
import { Array as Arr, Context, Effect, Layer, Option, Order, Schema } from "effect";
import { SqlClient, SqlSchema, type Statement } from "effect/sql";
import { ExitRepository, ExitRepositoryLive } from "../exits/repository.ts";
import type { ListWindow } from "../http/pagination.ts";
import { keyset, SortOrder, persistenceError, PersistenceError } from "../persistence.ts";
import {
  AppearanceExit,
  AppearanceReturn,
  AppearanceSummary,
  EpisodeSummary,
  type ExitSummary,
  PhaseSummary,
  ReturnSummary,
  SeasonSummary,
  TribalCouncilSummary,
  TribeSummary,
} from "../summaries.ts";
import {
  EpisodeDetail,
  EpisodeGameState,
  type EpisodesCursorKey,
  GameStateInGameEntry,
  GameStateOutOfGameEntry,
} from "./api.ts";

export interface EpisodeListQuery extends ListWindow<EpisodesCursorKey> {
  readonly seasonId: SeasonId;
}

export interface EpisodeRepositoryInterface {
  readonly listBySeason: (
    query: EpisodeListQuery,
  ) => Effect.Effect<Option.Option<ReadonlyArray<EpisodeDetail>>, PersistenceError>;
  readonly findById: (
    id: EpisodeId,
  ) => Effect.Effect<Option.Option<EpisodeDetail>, PersistenceError>;
  readonly findGameStateById: (
    id: EpisodeId,
  ) => Effect.Effect<Option.Option<EpisodeGameState>, PersistenceError>;
}

export class EpisodeRepository extends Context.Service<
  EpisodeRepository,
  EpisodeRepositoryInterface
>()("@outwit/api/EpisodeRepository") {}

const EpisodeListRequest = Schema.Struct({
  seasonId: SeasonId,
  limit: PositiveInt,
  order: SortOrder,
  after: Schema.optional(Schema.Tuple([PositiveInt, Schema.NonEmptyString])),
});

const EpisodeWithSeasonRow = Episode.pipe(
  Schema.fieldsAssign({
    seasonId: SeasonId,
    seasonNumber: PositiveInt,
    seasonTitle: Schema.NullOr(Schema.String),
  }),
);

const SeasonTribalCouncilRow = Schema.Struct({
  id: TribalCouncilId,
  episodeId: EpisodeId,
  number: PositiveInt,
});

const ReturnSummaryRow = Schema.Struct({
  id: ReturnId,
  returnOrder: PositiveInt,
  kind: ReturnKind,
  day: Schema.NullOr(PositiveInt),
  appearanceId: AppearanceId,
  castawayId: CastawayId,
  billedName: Schema.String,
  episodeId: EpisodeId,
  episodeNumber: PositiveInt,
  episodeTitle: Schema.NullOr(Schema.String),
});

interface ReturnSummaryRow extends Schema.Schema.Type<typeof ReturnSummaryRow> {}

const RETURN_SUMMARY_SELECT = `
  SELECT
    r.id AS id,
    r.return_order AS returnOrder,
    r.kind AS kind,
    r.day AS day,
    a.id AS appearanceId,
    a.castaway_id AS castawayId,
    a.billed_name AS billedName,
    e.id AS episodeId,
    e.number AS episodeNumber,
    e.title AS episodeTitle
  FROM return AS r
  JOIN appearance AS a ON a.id = r.appearance_id
  JOIN episode AS e ON e.id = r.episode_id
`;

const toReturnSummary = (row: ReturnSummaryRow): ReturnSummary =>
  ReturnSummary.make({
    id: row.id,
    appearance: AppearanceSummary.make({
      id: row.appearanceId,
      castawayId: row.castawayId,
      billedName: row.billedName,
    }),
    kind: row.kind,
    order: row.returnOrder,
    day: row.day,
    episode: EpisodeSummary.make({
      id: row.episodeId,
      number: row.episodeNumber,
      title: row.episodeTitle,
    }),
  });

// Every Game State read is bounded by Episode number, so nothing after the Episode is ever selected.
const SeasonThroughEpisode = Schema.Struct({
  seasonId: SeasonId,
  episodeNumber: PositiveInt,
});

const GameStateInGameRow = Schema.Struct({
  phaseId: PhaseId,
  phaseSequence: PositiveInt,
  phaseKind: PhaseKind,
  appearanceId: AppearanceId,
  castawayId: CastawayId,
  billedName: Schema.String,
  // `null` when the Appearance has no Tribe Membership in effect (see GameStateInGameEntry.tribe).
  tribeId: Schema.NullOr(TribeId),
  tribeName: Schema.NullOr(Schema.String),
});

const GameStateExitRow = Schema.Struct({
  id: ExitId,
  appearanceId: AppearanceId,
  castawayId: CastawayId,
  billedName: Schema.String,
  kind: ExitKind,
  order: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episodeId: EpisodeId,
  episodeNumber: PositiveInt,
  episodeTitle: Schema.NullOr(Schema.String),
  tribalCouncilId: Schema.NullOr(TribalCouncilId),
  tribalCouncilNumber: Schema.NullOr(PositiveInt),
});

interface GameStateExitRow extends Schema.Schema.Type<typeof GameStateExitRow> {}

const GameStateReturnRow = Schema.Struct({
  id: ReturnId,
  appearanceId: AppearanceId,
  kind: ReturnKind,
  order: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episodeId: EpisodeId,
  episodeNumber: PositiveInt,
  episodeTitle: Schema.NullOr(Schema.String),
});

interface GameStateReturnRow extends Schema.Schema.Type<typeof GameStateReturnRow> {}

const toAppearanceExit = (row: GameStateExitRow): AppearanceExit =>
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
        ? TribalCouncilSummary.make({ id: row.tribalCouncilId, number: row.tribalCouncilNumber })
        : null,
  });

const toAppearanceReturn = (row: GameStateReturnRow): AppearanceReturn =>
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

interface OutOfGameItem {
  readonly latestExitOrder: number;
  readonly entry: GameStateOutOfGameEntry;
}

const byLatestExitOrderThenId = Order.combine(
  Order.mapInput(Order.Number, (item: OutOfGameItem) => item.latestExitOrder),
  Order.mapInput(Order.String, (item: OutOfGameItem) => item.entry.appearance.id),
);

const EpisodeRepositoryLayer = Layer.effect(
  EpisodeRepository,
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

    // Ordered by (number, id), backed by episode(season_id, number)'s UNIQUE index.
    const listEpisodeRows = SqlSchema.findAll({
      Request: EpisodeListRequest,
      Result: Episode,
      execute: ({ after, limit, order, seasonId }) => {
        const page = keyset(sql, ["number", "id"], order);
        const filters: Array<Statement.Fragment> = [sql`season_id = ${seasonId}`];

        if (after !== undefined) {
          filters.push(page.after(after));
        }

        return sql`
          SELECT
            id,
            number,
            kind,
            title,
            air_date AS airDate
          FROM episode
          WHERE ${sql.and(filters)}
          ORDER BY ${page.orderBy}
          LIMIT ${limit}
        `;
      },
    });

    const listSeasonTribalCouncils = SqlSchema.findAll({
      Request: SeasonId,
      Result: SeasonTribalCouncilRow,
      execute: (seasonId) => sql`
        SELECT
          id,
          episode_id AS episodeId,
          number
        FROM tribal_council
        WHERE season_id = ${seasonId}
        ORDER BY number, id
      `,
    });

    const listSeasonReturns = SqlSchema.findAll({
      Request: SeasonId,
      Result: ReturnSummaryRow,
      execute: (seasonId) => sql`
        ${sql.literal(RETURN_SUMMARY_SELECT)}
        WHERE r.season_id = ${seasonId}
        ORDER BY r.return_order, r.id
      `,
    });

    const findEpisodeWithSeason = SqlSchema.findOneOption({
      Request: EpisodeId,
      Result: EpisodeWithSeasonRow,
      execute: (id) => sql`
        SELECT
          e.id AS id,
          e.number AS number,
          e.kind AS kind,
          e.title AS title,
          e.air_date AS airDate,
          s.id AS seasonId,
          s.number AS seasonNumber,
          s.title AS seasonTitle
        FROM episode AS e
        JOIN season AS s ON s.id = e.season_id
        WHERE e.id = ${id}
      `,
    });

    const listEpisodeTribalCouncils = SqlSchema.findAll({
      Request: EpisodeId,
      Result: TribalCouncilSummary,
      execute: (episodeId) => sql`
        SELECT
          id,
          number
        FROM tribal_council
        WHERE episode_id = ${episodeId}
        ORDER BY number, id
      `,
    });

    const listEpisodeReturns = SqlSchema.findAll({
      Request: EpisodeId,
      Result: ReturnSummaryRow,
      execute: (episodeId) => sql`
        ${sql.literal(RETURN_SUMMARY_SELECT)}
        WHERE r.episode_id = ${episodeId}
        ORDER BY r.return_order, r.id
      `,
    });

    // Reads the import-derived Game State directly (ADR 0004): active Phase, in-game Appearances,
    // and each one's Tribe. Ordered by Tribe name (no Tribe last), billed name, Appearance ID —
    // never Boot Order, which would leak who goes next.
    const listInGame = SqlSchema.findAll({
      Request: EpisodeId,
      Result: GameStateInGameRow,
      execute: (episodeId) => sql`
        SELECT
          p.id AS phaseId,
          p.ordinal AS phaseSequence,
          p.kind AS phaseKind,
          a.id AS appearanceId,
          a.castaway_id AS castawayId,
          a.billed_name AS billedName,
          t.id AS tribeId,
          t.name AS tribeName
        FROM episode_game_state AS g
        JOIN phase AS p ON p.id = g.phase_id
        JOIN appearance AS a ON a.id = g.appearance_id
        LEFT JOIN tribe AS t ON t.id = g.tribe_id
        WHERE g.episode_id = ${episodeId}
        ORDER BY CASE WHEN t.id IS NULL THEN 1 ELSE 0 END, t.name, a.billed_name, a.id
      `,
    });

    const listExitsThrough = SqlSchema.findAll({
      Request: SeasonThroughEpisode,
      Result: GameStateExitRow,
      execute: ({ seasonId, episodeNumber }) => sql`
        SELECT
          x.id AS id,
          a.id AS appearanceId,
          a.castaway_id AS castawayId,
          a.billed_name AS billedName,
          x.kind AS kind,
          x.exit_order AS "order",
          x.day AS day,
          e.id AS episodeId,
          e.number AS episodeNumber,
          e.title AS episodeTitle,
          tc.id AS tribalCouncilId,
          tc.number AS tribalCouncilNumber
        FROM exit AS x
        JOIN appearance AS a ON a.id = x.appearance_id
        JOIN episode AS e ON e.id = x.episode_id
        LEFT JOIN tribal_council AS tc ON tc.id = x.tribal_council_id
        WHERE x.season_id = ${seasonId} AND e.number <= ${episodeNumber}
        ORDER BY x.exit_order, x.id
      `,
    });

    const listReturnsThrough = SqlSchema.findAll({
      Request: SeasonThroughEpisode,
      Result: GameStateReturnRow,
      execute: ({ seasonId, episodeNumber }) => sql`
        SELECT
          r.id AS id,
          r.appearance_id AS appearanceId,
          r.kind AS kind,
          r.return_order AS "order",
          r.day AS day,
          e.id AS episodeId,
          e.number AS episodeNumber,
          e.title AS episodeTitle
        FROM return AS r
        JOIN episode AS e ON e.id = r.episode_id
        WHERE r.season_id = ${seasonId} AND e.number <= ${episodeNumber}
        ORDER BY r.return_order, r.id
      `,
    });

    const listBySeason = Effect.fn("EpisodeRepository.listBySeason")(function* (
      query: EpisodeListQuery,
    ) {
      // Every query needs only the Season ID, so they run concurrently.
      const [seasonOption, rows, tribalCouncilRows, exits, returnRows] = yield* Effect.all(
        [
          findSeasonSummary(query.seasonId),
          listEpisodeRows(query),
          listSeasonTribalCouncils(query.seasonId),
          exitRepository.listBySeason(query.seasonId),
          listSeasonReturns(query.seasonId),
        ],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("EpisodeRepository.listBySeason"));

      if (Option.isNone(seasonOption)) {
        return Option.none<ReadonlyArray<EpisodeDetail>>();
      }

      const tribalCouncilsByEpisode = Arr.groupBy(tribalCouncilRows, (row) => row.episodeId);
      const exitsByEpisode = Arr.groupBy(exits, (exit) => exit.episode.id);
      const returnsByEpisode = Arr.groupBy(returnRows, (row) => row.episodeId);
      const season = seasonOption.value;

      const details = rows.map((row) => {
        const councils = (tribalCouncilsByEpisode[row.id] ?? []).map((council) =>
          TribalCouncilSummary.make({ id: council.id, number: council.number }),
        );

        const episodeExits: ReadonlyArray<ExitSummary> = exitsByEpisode[row.id] ?? [];
        const episodeReturns = (returnsByEpisode[row.id] ?? []).map(toReturnSummary);

        return EpisodeDetail.make({
          id: row.id,
          season,
          number: row.number,
          kind: row.kind,
          title: row.title,
          airDate: row.airDate,
          tribalCouncils: councils,
          exits: episodeExits,
          returns: episodeReturns,
        });
      });

      return Option.some<ReadonlyArray<EpisodeDetail>>(details);
    });

    const findById = Effect.fn("EpisodeRepository.findById")(function* (id: EpisodeId) {
      const [episodeOption, tribalCouncils, exits, returnRows] = yield* Effect.all(
        [
          findEpisodeWithSeason(id),
          listEpisodeTribalCouncils(id),
          exitRepository.listByEpisode(id),
          listEpisodeReturns(id),
        ],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("EpisodeRepository.findById"));

      if (Option.isNone(episodeOption)) {
        return Option.none<EpisodeDetail>();
      }

      const row = episodeOption.value;

      return Option.some(
        EpisodeDetail.make({
          id: row.id,
          season: SeasonSummary.make({
            id: row.seasonId,
            number: row.seasonNumber,
            title: row.seasonTitle,
          }),
          number: row.number,
          kind: row.kind,
          title: row.title,
          airDate: row.airDate,
          tribalCouncils,
          exits,
          returns: returnRows.map(toReturnSummary),
        }),
      );
    });

    const findGameStateById = Effect.fn("EpisodeRepository.findGameStateById")(function* (
      id: EpisodeId,
    ) {
      const episodeOption = yield* findEpisodeWithSeason(id).pipe(
        persistenceError("EpisodeRepository.findGameStateById"),
      );

      if (Option.isNone(episodeOption)) {
        return Option.none<EpisodeGameState>();
      }

      const row = episodeOption.value;
      const through = { seasonId: row.seasonId, episodeNumber: row.number };

      const [inGameRows, exitRows, returnRows] = yield* Effect.all(
        [listInGame(id), listExitsThrough(through), listReturnsThrough(through)],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("EpisodeRepository.findGameStateById"));

      const firstInGame = inGameRows[0];

      if (firstInGame === undefined) {
        return yield* new PersistenceError({
          operation: "EpisodeRepository.findGameStateById",
          cause: new Error(`No Game State rows found for Episode "${id}".`),
        });
      }

      const phase = PhaseSummary.make({
        id: firstInGame.phaseId,
        sequence: firstInGame.phaseSequence,
        kind: firstInGame.phaseKind,
      });

      const exitsByAppearance = Arr.groupBy(exitRows, (exit) => exit.appearanceId);
      const returnsByAppearance = Arr.groupBy(returnRows, (entry) => entry.appearanceId);

      const exitsOf = (appearanceId: AppearanceId) =>
        (exitsByAppearance[appearanceId] ?? []).map(toAppearanceExit);

      const returnsOf = (appearanceId: AppearanceId) =>
        (returnsByAppearance[appearanceId] ?? []).map(toAppearanceReturn);

      const inGame = inGameRows.map((entry) =>
        GameStateInGameEntry.make({
          appearance: AppearanceSummary.make({
            id: entry.appearanceId,
            castawayId: entry.castawayId,
            billedName: entry.billedName,
          }),
          tribe:
            entry.tribeId !== null && entry.tribeName !== null
              ? TribeSummary.make({ id: entry.tribeId, name: entry.tribeName })
              : null,
          exits: exitsOf(entry.appearanceId),
          returns: returnsOf(entry.appearanceId),
        }),
      );

      const inGameIds = new Set(inGameRows.map((entry) => entry.appearanceId));
      const outOfGame: Array<OutOfGameItem> = [];

      for (const exits of Object.values(exitsByAppearance)) {
        const latest = exits.at(-1);

        if (latest === undefined || inGameIds.has(latest.appearanceId)) {
          continue;
        }

        outOfGame.push({
          latestExitOrder: latest.order,
          entry: GameStateOutOfGameEntry.make({
            appearance: AppearanceSummary.make({
              id: latest.appearanceId,
              castawayId: latest.castawayId,
              billedName: latest.billedName,
            }),
            exits: exits.map(toAppearanceExit),
            returns: returnsOf(latest.appearanceId),
          }),
        });
      }

      return Option.some(
        EpisodeGameState.make({
          episode: EpisodeSummary.make({ id: row.id, number: row.number, title: row.title }),
          season: SeasonSummary.make({
            id: row.seasonId,
            number: row.seasonNumber,
            title: row.seasonTitle,
          }),
          phase,
          inGame,
          outOfGame: outOfGame.toSorted(byLatestExitOrderThenId).map((item) => item.entry),
        }),
      );
    });

    return EpisodeRepository.of({ listBySeason, findById, findGameStateById });
  }),
);

export const EpisodeRepositoryLive = EpisodeRepositoryLayer.pipe(Layer.provide(ExitRepositoryLive));
