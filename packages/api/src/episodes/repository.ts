import { Episode, EpisodeId, PositiveInt, SeasonId, TribalCouncilId } from "@outwit/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { ExitRepository, ExitRepositoryLive } from "../exits/repository.ts";
import { persistenceError, type PersistenceError } from "../persistence.ts";
import { type ExitSummary, SeasonSummary, TribalCouncilSummary } from "../summaries.ts";
import { EpisodeDetail, type EpisodesCursorKey } from "./api.ts";

export interface EpisodeListQuery {
  readonly seasonId: SeasonId;
  readonly limit: number;
  readonly after?: EpisodesCursorKey | undefined;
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

const groupBy = <Item, Key>(
  items: ReadonlyArray<Item>,
  keyOf: (item: Item) => Key,
): ReadonlyMap<Key, ReadonlyArray<Item>> => {
  const grouped = new Map<Key, Array<Item>>();

  for (const item of items) {
    const key = keyOf(item);
    const existing = grouped.get(key);

    if (existing !== undefined) {
      existing.push(item);
    } else {
      grouped.set(key, [item]);
    }
  }

  return grouped;
};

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
      execute: ({ after, limit, seasonId }) => {
        const filters = [sql`season_id = ${seasonId}`];

        if (after !== undefined) {
          const [afterNumber, afterId] = after;

          filters.push(sql`(number, id) > (${afterNumber}, ${afterId})`);
        }

        return sql`
          SELECT
            id,
            number,
            title,
            air_date AS airDate,
            first_day AS firstDay,
            last_day AS lastDay
          FROM episode
          WHERE ${sql.and(filters)}
          ORDER BY number, id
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

    const findEpisodeWithSeason = SqlSchema.findOneOption({
      Request: EpisodeId,
      Result: EpisodeWithSeasonRow,
      execute: (id) => sql`
        SELECT
          e.id AS id,
          e.number AS number,
          e.title AS title,
          e.air_date AS airDate,
          e.first_day AS firstDay,
          e.last_day AS lastDay,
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

    const listBySeason = Effect.fn("EpisodeRepository.listBySeason")(function* (
      query: EpisodeListQuery,
    ) {
      // Every query is keyed by the Season ID, so they all run in one concurrent round trip.
      const [seasonOption, rows, tribalCouncilRows, exits] = yield* Effect.all(
        [
          findSeasonSummary(query.seasonId).pipe(
            persistenceError("EpisodeRepository.listBySeason"),
          ),
          listEpisodeRows(query).pipe(persistenceError("EpisodeRepository.listBySeason")),
          listSeasonTribalCouncils(query.seasonId).pipe(
            persistenceError("EpisodeRepository.listBySeason"),
          ),
          exitRepository.listBySeason(query.seasonId),
        ],
        { concurrency: "unbounded" },
      );

      if (Option.isNone(seasonOption)) {
        return Option.none<ReadonlyArray<EpisodeDetail>>();
      }

      const tribalCouncilsByEpisode = groupBy(tribalCouncilRows, (row) => row.episodeId);
      const exitsByEpisode = groupBy(exits, (exit) => exit.episode.id);
      const season = seasonOption.value;

      const details = rows.map((row) => {
        const councils = (tribalCouncilsByEpisode.get(row.id) ?? []).map((council) =>
          TribalCouncilSummary.make({ id: council.id, number: council.number }),
        );

        const episodeExits: ReadonlyArray<ExitSummary> = exitsByEpisode.get(row.id) ?? [];

        return EpisodeDetail.make({
          id: row.id,
          season,
          number: row.number,
          title: row.title,
          airDate: row.airDate,
          firstDay: row.firstDay,
          lastDay: row.lastDay,
          tribalCouncils: councils,
          exits: episodeExits,
        });
      });

      return Option.some<ReadonlyArray<EpisodeDetail>>(details);
    });

    const findById = Effect.fn("EpisodeRepository.findById")(function* (id: EpisodeId) {
      const [episodeOption, tribalCouncils, exits] = yield* Effect.all(
        [
          findEpisodeWithSeason(id).pipe(persistenceError("EpisodeRepository.findById")),
          listEpisodeTribalCouncils(id).pipe(persistenceError("EpisodeRepository.findById")),
          exitRepository.listByEpisode(id),
        ],
        { concurrency: "unbounded" },
      );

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
          title: row.title,
          airDate: row.airDate,
          firstDay: row.firstDay,
          lastDay: row.lastDay,
          tribalCouncils,
          exits,
        }),
      );
    });

    return EpisodeRepository.of({ listBySeason, findById });
  }),
);

export const EpisodeRepositoryLive = EpisodeRepositoryLayer.pipe(Layer.provide(ExitRepositoryLive));
