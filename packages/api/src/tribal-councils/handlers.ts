import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchPage } from "../http/pagination.ts";
import { SeasonPathId, TribalCouncilPathId } from "../http/path-ids.ts";
import { orInternalProblem } from "../http/problems.ts";
import { type TribalCouncilDetail, TribalCouncilList, TribalCouncilsCursor } from "./api.ts";
import { TribalCouncilRepository } from "./repository.ts";

const keyOf = (council: TribalCouncilDetail) =>
  [council.season.number, council.number, council.id] as const;

export const TribalCouncilsHandlers = HttpApiBuilder.group(
  OutwitApi,
  "tribal-councils",
  (handlers) =>
    Effect.gen(function* () {
      const tribalCouncils = yield* TribalCouncilRepository;
      const seasonPathId = yield* SeasonPathId;

      return handlers
        .handle("list", ({ query }) =>
          fetchPage(
            TribalCouncilsCursor,
            query,
            (window) => orInternalProblem(tribalCouncils.list({ ...query, ...window })),
            keyOf,
          ).pipe(Effect.map((page) => TribalCouncilList.make(page))),
        )
        .handle("listBySeason", ({ params, query }) =>
          seasonPathId.decode(params.id).pipe(
            Effect.flatMap((seasonId) =>
              fetchPage(
                TribalCouncilsCursor,
                { ...query, seasonId },
                (window) =>
                  seasonPathId.orNotFound(
                    params.id,
                    tribalCouncils.listBySeason({ ...query, ...window, seasonId }),
                  ),
                keyOf,
              ),
            ),
            Effect.map((page) => TribalCouncilList.make(page)),
          ),
        )
        .handle("get", ({ params }) =>
          TribalCouncilPathId.find(params.id, tribalCouncils.findById),
        );
    }),
);
