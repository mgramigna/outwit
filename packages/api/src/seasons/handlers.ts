import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchPage } from "../http/pagination.ts";
import { SeasonPathId } from "../http/path-ids.ts";
import { orInternalProblem } from "../http/problems.ts";
import { SeasonList, SeasonsCursor } from "./api.ts";
import { SeasonRepository } from "./repository.ts";

export const SeasonsHandlers = HttpApiBuilder.group(OutwitApi, "seasons", (handlers) =>
  Effect.gen(function* () {
    const seasons = yield* SeasonRepository;
    const seasonPathId = yield* SeasonPathId;

    return handlers
      .handle("list", ({ query }) =>
        fetchPage(
          SeasonsCursor,
          query,
          (window) =>
            orInternalProblem(
              seasons.list({ ...window, number: query.number, title: query.title }),
            ),
          (season) => [season.number, season.id] as const,
        ).pipe(Effect.map((page) => SeasonList.make(page))),
      )
      .handle("get", ({ params }) => seasonPathId.find(params.id, seasons.findById));
  }),
);
