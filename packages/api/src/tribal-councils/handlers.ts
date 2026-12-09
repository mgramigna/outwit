import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchLimit, paginate, resolveLimit } from "../http/pagination.ts";
import { SeasonPathId, TribalCouncilPathId } from "../http/path-ids.ts";
import { TribalCouncilList, TribalCouncilsCursor } from "./api.ts";
import { TribalCouncilRepository } from "./repository.ts";

export const TribalCouncilsHandlers = HttpApiBuilder.group(
  OutwitApi,
  "tribal-councils",
  (handlers) =>
    Effect.gen(function* () {
      const tribalCouncils = yield* TribalCouncilRepository;

      return handlers
        .handle("listBySeason", ({ params, query }) => {
          const limit = resolveLimit(query.limit);

          return SeasonPathId.find(params.id, (seasonId) =>
            tribalCouncils.listBySeason({
              seasonId,
              limit: fetchLimit(limit),
              after: query.cursor,
              episode: query.episode,
            }),
          ).pipe(
            Effect.map((rows) =>
              TribalCouncilList.make(
                paginate(
                  rows,
                  limit,
                  TribalCouncilsCursor,
                  (council) => [council.number, council.id] as const,
                ),
              ),
            ),
          );
        })
        .handle("get", ({ params }) =>
          TribalCouncilPathId.find(params.id, tribalCouncils.findById),
        );
    }),
);
