import {
  AppearanceId,
  CastawayId,
  EpisodeId,
  ExitId,
  ExitKind,
  PositiveInt,
  SeasonId,
  TribalCouncilId,
} from "@outwit/domain";
import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { persistenceError, type PersistenceError } from "../persistence.ts";
import {
  AppearanceSummary,
  EpisodeSummary,
  ExitSummary,
  TribalCouncilSummary,
} from "../summaries.ts";

export interface ExitRepositoryInterface {
  readonly listBySeason: (
    seasonId: SeasonId,
  ) => Effect.Effect<ReadonlyArray<ExitSummary>, PersistenceError>;
  readonly listByEpisode: (
    episodeId: EpisodeId,
  ) => Effect.Effect<ReadonlyArray<ExitSummary>, PersistenceError>;
  readonly listBySeasonWithTribalCouncil: (
    seasonId: SeasonId,
  ) => Effect.Effect<ReadonlyArray<ExitSummary>, PersistenceError>;
  readonly listByTribalCouncil: (
    tribalCouncilId: TribalCouncilId,
  ) => Effect.Effect<ReadonlyArray<ExitSummary>, PersistenceError>;
}

export class ExitRepository extends Context.Service<ExitRepository, ExitRepositoryInterface>()(
  "@outwit/api/ExitRepository",
) {}

const ExitSummaryRow = Schema.Struct({
  id: ExitId,
  exitOrder: PositiveInt,
  kind: ExitKind,
  day: Schema.NullOr(PositiveInt),
  appearanceId: AppearanceId,
  castawayId: CastawayId,
  billedName: Schema.String,
  episodeId: EpisodeId,
  episodeNumber: PositiveInt,
  episodeTitle: Schema.NullOr(Schema.String),
  tribalCouncilId: Schema.NullOr(TribalCouncilId),
  tribalCouncilNumber: Schema.NullOr(PositiveInt),
});

interface ExitSummaryRow extends Schema.Schema.Type<typeof ExitSummaryRow> {}

const EXIT_SUMMARY_SELECT = `
  SELECT
    x.id AS id,
    x.exit_order AS exitOrder,
    x.kind AS kind,
    x.day AS day,
    a.id AS appearanceId,
    a.castaway_id AS castawayId,
    a.billed_name AS billedName,
    e.id AS episodeId,
    e.number AS episodeNumber,
    e.title AS episodeTitle,
    tc.id AS tribalCouncilId,
    tc.number AS tribalCouncilNumber
  FROM exit AS x
  JOIN appearance AS a ON a.id = x.appearance_id
  JOIN episode AS e ON e.id = x.episode_id
  LEFT JOIN tribal_council AS tc ON tc.id = x.tribal_council_id
`;

const toExitSummary = (row: ExitSummaryRow): ExitSummary =>
  ExitSummary.make({
    id: row.id,
    appearance: AppearanceSummary.make({
      id: row.appearanceId,
      castawayId: row.castawayId,
      billedName: row.billedName,
    }),
    kind: row.kind,
    order: row.exitOrder,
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

// Shared ExitSummary queries used by Episode and Tribal Council repositories.
export const ExitRepositoryLive = Layer.effect(
  ExitRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const selectBySeason = SqlSchema.findAll({
      Request: SeasonId,
      Result: ExitSummaryRow,
      execute: (seasonId) => sql`
        ${sql.literal(EXIT_SUMMARY_SELECT)}
        WHERE x.season_id = ${seasonId}
        ORDER BY x.exit_order
      `,
    });

    const selectByEpisode = SqlSchema.findAll({
      Request: EpisodeId,
      Result: ExitSummaryRow,
      execute: (episodeId) => sql`
        ${sql.literal(EXIT_SUMMARY_SELECT)}
        WHERE x.episode_id = ${episodeId}
        ORDER BY x.exit_order
      `,
    });

    const selectBySeasonWithTribalCouncil = SqlSchema.findAll({
      Request: SeasonId,
      Result: ExitSummaryRow,
      execute: (seasonId) => sql`
        ${sql.literal(EXIT_SUMMARY_SELECT)}
        WHERE x.season_id = ${seasonId} AND x.tribal_council_id IS NOT NULL
        ORDER BY x.exit_order
      `,
    });

    const selectByTribalCouncil = SqlSchema.findAll({
      Request: TribalCouncilId,
      Result: ExitSummaryRow,
      execute: (tribalCouncilId) => sql`
        ${sql.literal(EXIT_SUMMARY_SELECT)}
        WHERE x.tribal_council_id = ${tribalCouncilId}
        ORDER BY x.exit_order
      `,
    });

    const listBySeason = Effect.fn("ExitRepository.listBySeason")(function* (seasonId: SeasonId) {
      const rows = yield* selectBySeason(seasonId).pipe(
        persistenceError("ExitRepository.listBySeason"),
      );

      return rows.map(toExitSummary);
    });

    const listByEpisode = Effect.fn("ExitRepository.listByEpisode")(function* (
      episodeId: EpisodeId,
    ) {
      const rows = yield* selectByEpisode(episodeId).pipe(
        persistenceError("ExitRepository.listByEpisode"),
      );

      return rows.map(toExitSummary);
    });

    const listBySeasonWithTribalCouncil = Effect.fn("ExitRepository.listBySeasonWithTribalCouncil")(
      function* (seasonId: SeasonId) {
        const rows = yield* selectBySeasonWithTribalCouncil(seasonId).pipe(
          persistenceError("ExitRepository.listBySeasonWithTribalCouncil"),
        );

        return rows.map(toExitSummary);
      },
    );

    const listByTribalCouncil = Effect.fn("ExitRepository.listByTribalCouncil")(function* (
      tribalCouncilId: TribalCouncilId,
    ) {
      const rows = yield* selectByTribalCouncil(tribalCouncilId).pipe(
        persistenceError("ExitRepository.listByTribalCouncil"),
      );

      return rows.map(toExitSummary);
    });

    return ExitRepository.of({
      listBySeason,
      listByEpisode,
      listBySeasonWithTribalCouncil,
      listByTribalCouncil,
    });
  }),
);
