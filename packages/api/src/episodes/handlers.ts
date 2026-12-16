import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchPage } from "../http/pagination.ts";
import { EpisodePathId, SeasonPathId } from "../http/path-ids.ts";
import { EpisodeList, EpisodesCursor } from "./api.ts";
import { EpisodeRepository } from "./repository.ts";

export const EpisodesHandlers = HttpApiBuilder.group(OutwitApi, "episodes", (handlers) =>
  Effect.gen(function* () {
    const episodes = yield* EpisodeRepository;
    const seasonPathId = yield* SeasonPathId;

    return handlers
      .handle("listBySeason", ({ params, query }) =>
        seasonPathId.decode(params.id).pipe(
          Effect.flatMap((seasonId) =>
            fetchPage(
              EpisodesCursor,
              { ...query, seasonId },
              (window) =>
                seasonPathId.orNotFound(params.id, episodes.listBySeason({ ...window, seasonId })),
              (episode) => [episode.number, episode.id] as const,
            ),
          ),
          Effect.map((page) => EpisodeList.make(page)),
        ),
      )
      .handle("get", ({ params }) => EpisodePathId.find(params.id, episodes.findById))
      .handle("gameState", ({ params }) =>
        EpisodePathId.find(params.id, episodes.findGameStateById),
      );
  }),
);
