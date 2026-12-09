import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchLimit, paginate, resolveLimit } from "../http/pagination.ts";
import { SeasonPathId } from "../http/path-ids.ts";
import { orInternalProblem } from "../http/problems.ts";
import { SeasonList, SeasonsCursor } from "./api.ts";
import { SeasonRepository } from "./repository.ts";

export const SeasonsHandlers = HttpApiBuilder.group(OutwitApi, "seasons", (handlers) =>
  Effect.gen(function* () {
    const seasons = yield* SeasonRepository;

    return handlers
      .handle("list", ({ query }) => {
        const limit = resolveLimit(query.limit);

        return seasons
          .list({
            limit: fetchLimit(limit),
            after: query.cursor,
            number: query.number,
          })
          .pipe(
            orInternalProblem,
            Effect.map((rows) =>
              SeasonList.make(
                paginate(
                  rows,
                  limit,
                  SeasonsCursor,
                  (season) => [season.number, season.id] as const,
                ),
              ),
            ),
          );
      })
      .handle("get", ({ params }) => SeasonPathId.find(params.id, seasons.findById));
  }),
);
