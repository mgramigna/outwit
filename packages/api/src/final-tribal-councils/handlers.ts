import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { SeasonPathId } from "../http/path-ids.ts";
import { NotFoundProblem, orInternalProblem } from "../http/problems.ts";
import { FinalTribalCouncilLookup, FinalTribalCouncilRepository } from "./repository.ts";

export const FinalTribalCouncilsHandlers = HttpApiBuilder.group(
  OutwitApi,
  "final-tribal-councils",
  (handlers) =>
    Effect.gen(function* () {
      const finalTribalCouncils = yield* FinalTribalCouncilRepository;
      const seasonPathId = yield* SeasonPathId;

      return handlers.handle("getBySeason", ({ params }) =>
        seasonPathId.decode(params.id).pipe(
          Effect.flatMap((seasonId) =>
            orInternalProblem(finalTribalCouncils.findBySeasonId(seasonId)),
          ),
          Effect.flatMap(
            FinalTribalCouncilLookup.$match({
              SeasonNotFound: () => Effect.fail(seasonPathId.notFound(params.id)),
              NoFinalTribalCouncil: ({ seasonNumber }) =>
                Effect.fail(
                  new NotFoundProblem({
                    detail: `Season ${seasonNumber} has no Final Tribal Council yet.`,
                  }),
                ),
              Found: ({ finalTribalCouncil }) => Effect.succeed(finalTribalCouncil),
            }),
          ),
        ),
      );
    }),
);
