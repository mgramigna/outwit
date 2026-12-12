import {
  AppearanceId,
  CastawayId,
  Episode,
  EpisodeId,
  PositiveInt,
  ReturnId,
  ReturnKind,
  SeasonId,
  TribalCouncilId,
} from "@outwit/domain";
import { Array as Arr, Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema, type Statement } from "effect/sql";
import { ExitRepository, ExitRepositoryLive } from "../exits/repository.ts";
import type { ListWindow } from "../http/pagination.ts";
import { keyset, SortOrder, persistenceError, type PersistenceError } from "../persistence.ts";
import {
  AppearanceSummary,
  EpisodeSummary,
  type ExitSummary,
  ReturnSummary,
  SeasonSummary,
  TribalCouncilSummary,
} from "../summaries.ts";
import { EpisodeDetail, type EpisodesCursorKey } from "./api.ts";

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

    return EpisodeRepository.of({ listBySeason, findById });
  }),
);

export const EpisodeRepositoryLive = EpisodeRepositoryLayer.pipe(Layer.provide(ExitRepositoryLive));
