import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchPage } from "../http/pagination.ts";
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
        .handle("listBySeason", ({ params, query }) =>
          fetchPage(
            TribalCouncilsCursor,
            query.limit,
            (limit) =>
              SeasonPathId.find(params.id, (seasonId) =>
                tribalCouncils.listBySeason({
                  seasonId,
                  limit,
                  after: query.cursor,
                  episode: query.episode,
                }),
              ),
            (council) => [council.number, council.id] as const,
          ).pipe(Effect.map((page) => TribalCouncilList.make(page))),
        )
        .handle("get", ({ params }) =>
          TribalCouncilPathId.find(params.id, tribalCouncils.findById),
        );
    }),
);
