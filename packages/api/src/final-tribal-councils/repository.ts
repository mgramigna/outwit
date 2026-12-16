import {
  AppearanceId,
  CastawayId,
  EpisodeId,
  FinalTribalCouncilId,
  JuryVoteId,
  NonNegativeInt,
  PositiveInt,
  SeasonId,
} from "@outwit/domain";
import { Context, Data, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { PersistenceError, persistenceError } from "../persistence.ts";
import { AppearanceSummary, EpisodeSummary, SeasonSummary } from "../summaries.ts";
import { FinalTribalCouncilDetail, FinalTribalCouncilFinalist, JuryVoteDetail } from "./api.ts";

export type FinalTribalCouncilLookup = Data.TaggedEnum<{
  SeasonNotFound: {};
  NoFinalTribalCouncil: { readonly seasonNumber: number };
  Found: { readonly finalTribalCouncil: FinalTribalCouncilDetail };
}>;

export const FinalTribalCouncilLookup = Data.taggedEnum<FinalTribalCouncilLookup>();

export interface FinalTribalCouncilRepositoryInterface {
  readonly findBySeasonId: (
    seasonId: SeasonId,
  ) => Effect.Effect<FinalTribalCouncilLookup, PersistenceError>;
}

export class FinalTribalCouncilRepository extends Context.Service<
  FinalTribalCouncilRepository,
  FinalTribalCouncilRepositoryInterface
>()("@outwit/api/FinalTribalCouncilRepository") {}

const SeasonFinalTribalCouncilRow = Schema.Struct({
  seasonId: SeasonId,
  seasonNumber: PositiveInt,
  seasonTitle: Schema.NullOr(Schema.String),
  ftcId: Schema.NullOr(FinalTribalCouncilId),
  ftcDay: Schema.NullOr(PositiveInt),
  episodeId: Schema.NullOr(EpisodeId),
  episodeNumber: Schema.NullOr(PositiveInt),
  episodeTitle: Schema.NullOr(Schema.String),
  winnerId: Schema.NullOr(AppearanceId),
  winnerCastawayId: Schema.NullOr(CastawayId),
  winnerBilledName: Schema.NullOr(Schema.String),
});

const FinalistRow = Schema.Struct({
  appearanceId: AppearanceId,
  castawayId: CastawayId,
  billedName: Schema.String,
  juryVotesReceived: NonNegativeInt,
});

interface FinalistRow extends Schema.Schema.Type<typeof FinalistRow> {}

const toFinalist = (row: FinalistRow): FinalTribalCouncilFinalist =>
  FinalTribalCouncilFinalist.make({
    appearance: AppearanceSummary.make({
      id: row.appearanceId,
      castawayId: row.castawayId,
      billedName: row.billedName,
    }),
    juryVotesReceived: row.juryVotesReceived,
  });

const JuryVoteRow = Schema.Struct({
  id: JuryVoteId,
  jurorId: AppearanceId,
  jurorCastawayId: CastawayId,
  jurorBilledName: Schema.String,
  finalistId: AppearanceId,
  finalistCastawayId: CastawayId,
  finalistBilledName: Schema.String,
});

interface JuryVoteRow extends Schema.Schema.Type<typeof JuryVoteRow> {}

const toJuryVoteDetail = (row: JuryVoteRow): JuryVoteDetail =>
  JuryVoteDetail.make({
    id: row.id,
    juror: AppearanceSummary.make({
      id: row.jurorId,
      castawayId: row.jurorCastawayId,
      billedName: row.jurorBilledName,
    }),
    finalist: AppearanceSummary.make({
      id: row.finalistId,
      castawayId: row.finalistCastawayId,
      billedName: row.finalistBilledName,
    }),
  });

export const FinalTribalCouncilRepositoryLive = Layer.effect(
  FinalTribalCouncilRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const findSeasonWithFtc = SqlSchema.findOneOption({
      Request: SeasonId,
      Result: SeasonFinalTribalCouncilRow,
      execute: (seasonId) =>
        sql`
          SELECT
            s.id AS seasonId,
            s.number AS seasonNumber,
            s.title AS seasonTitle,
            ftc.id AS ftcId,
            ftc.day AS ftcDay,
            e.id AS episodeId,
            e.number AS episodeNumber,
            e.title AS episodeTitle,
            w.id AS winnerId,
            w.castaway_id AS winnerCastawayId,
            w.billed_name AS winnerBilledName
          FROM season s
          LEFT JOIN final_tribal_council ftc ON ftc.season_id = s.id
          LEFT JOIN episode e ON e.id = ftc.episode_id
          LEFT JOIN appearance w ON w.id = ftc.winner_id
          WHERE s.id = ${seasonId}
        `,
    });

    // Backed by derived `appearance.is_finalist`, `appearance.placement` and `appearance.boot_order`
    // (ADR 0004); `UNIQUE (season_id, boot_order)` breaks tied Placements totally. The `LEFT JOIN`
    // retains zero-vote Finalists and filters `jury_vote` via `jury_vote_season`.
    const listFinalists = SqlSchema.findAll({
      Request: SeasonId,
      Result: FinalistRow,
      execute: (seasonId) =>
        sql`
          SELECT
            a.id AS appearanceId,
            a.castaway_id AS castawayId,
            a.billed_name AS billedName,
            COALESCE(jv.juryVotesReceived, 0) AS juryVotesReceived
          FROM appearance a
          LEFT JOIN (
            SELECT finalist_id, COUNT(*) AS juryVotesReceived
            FROM jury_vote
            WHERE season_id = ${seasonId}
            GROUP BY finalist_id
          ) jv ON jv.finalist_id = a.id
          WHERE a.season_id = ${seasonId} AND a.is_finalist = 1
          ORDER BY a.placement ASC, a.boot_order DESC
        `,
    });

    const listJuryVotes = SqlSchema.findAll({
      Request: SeasonId,
      Result: JuryVoteRow,
      execute: (seasonId) =>
        sql`
          SELECT
            jv.id,
            j.id AS jurorId,
            j.castaway_id AS jurorCastawayId,
            j.billed_name AS jurorBilledName,
            f.id AS finalistId,
            f.castaway_id AS finalistCastawayId,
            f.billed_name AS finalistBilledName
          FROM jury_vote jv
          JOIN appearance j ON j.id = jv.juror_id
          JOIN appearance f ON f.id = jv.finalist_id
          WHERE jv.season_id = ${seasonId}
          ORDER BY j.boot_order, jv.id
        `,
    });

    const findBySeasonId = Effect.fn("FinalTribalCouncilRepository.findBySeasonId")(function* (
      seasonId: SeasonId,
    ) {
      const [seasonRow, finalistRows, juryVoteRows] = yield* Effect.all(
        [findSeasonWithFtc(seasonId), listFinalists(seasonId), listJuryVotes(seasonId)],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("FinalTribalCouncilRepository.findBySeasonId"));

      if (Option.isNone(seasonRow)) {
        return FinalTribalCouncilLookup.SeasonNotFound();
      }

      const row = seasonRow.value;

      if (row.ftcId === null) {
        return FinalTribalCouncilLookup.NoFinalTribalCouncil({
          seasonNumber: row.seasonNumber,
        });
      }

      if (
        row.episodeId === null ||
        row.episodeNumber === null ||
        row.winnerId === null ||
        row.winnerCastawayId === null ||
        row.winnerBilledName === null
      ) {
        return yield* new PersistenceError({
          operation: "FinalTribalCouncilRepository.findBySeasonId",
          cause: new Error(`Incomplete Final Tribal Council row for season ${row.seasonId}`),
        });
      }

      return FinalTribalCouncilLookup.Found({
        finalTribalCouncil: FinalTribalCouncilDetail.make({
          id: row.ftcId,
          season: SeasonSummary.make({
            id: row.seasonId,
            number: row.seasonNumber,
            title: row.seasonTitle,
          }),
          episode: EpisodeSummary.make({
            id: row.episodeId,
            number: row.episodeNumber,
            title: row.episodeTitle,
          }),
          day: row.ftcDay,
          winner: AppearanceSummary.make({
            id: row.winnerId,
            castawayId: row.winnerCastawayId,
            billedName: row.winnerBilledName,
          }),
          finalists: finalistRows.map(toFinalist),
          juryVotes: juryVoteRows.map(toJuryVoteDetail),
        }),
      });
    });

    return FinalTribalCouncilRepository.of({ findBySeasonId });
  }),
);
