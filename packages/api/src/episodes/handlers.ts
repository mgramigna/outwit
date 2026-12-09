import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchLimit, paginate, resolveLimit } from "../http/pagination.ts";
import { EpisodePathId, SeasonPathId } from "../http/path-ids.ts";
import { EpisodeList, EpisodesCursor } from "./api.ts";
import { EpisodeRepository } from "./repository.ts";

export const EpisodesHandlers = HttpApiBuilder.group(OutwitApi, "episodes", (handlers) =>
  Effect.gen(function* () {
    const episodes = yield* EpisodeRepository;

    return handlers
      .handle("listBySeason", ({ params, query }) => {
        const limit = resolveLimit(query.limit);

        return SeasonPathId.find(params.id, (seasonId) =>
          episodes.listBySeason({ seasonId, limit: fetchLimit(limit), after: query.cursor }),
        ).pipe(
          Effect.map((rows) =>
            EpisodeList.make(
              paginate(
                rows,
                limit,
                EpisodesCursor,
                (episode) => [episode.number, episode.id] as const,
              ),
            ),
          ),
        );
      })
      .handle("get", ({ params }) => EpisodePathId.find(params.id, episodes.findById));
  }),
);
