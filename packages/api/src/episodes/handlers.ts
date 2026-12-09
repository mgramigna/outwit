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

    return handlers
      .handle("listBySeason", ({ params, query }) =>
        fetchPage(
          EpisodesCursor,
          query.limit,
          (limit) =>
            SeasonPathId.find(params.id, (seasonId) =>
              episodes.listBySeason({ seasonId, limit, after: query.cursor }),
            ),
          (episode) => [episode.number, episode.id] as const,
        ).pipe(Effect.map((page) => EpisodeList.make(page))),
      )
      .handle("get", ({ params }) => EpisodePathId.find(params.id, episodes.findById));
  }),
);
