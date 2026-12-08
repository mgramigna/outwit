import { Effect, Option, Struct } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { NotFoundProblem, orInternalProblem } from "../http/problems.ts";
import { SeasonDetail } from "./api.ts";
import { SeasonRepository } from "./repository.ts";

export const SeasonsHandlers = HttpApiBuilder.group(OutwitApi, "seasons", (handlers) =>
  Effect.gen(function* () {
    const seasons = yield* SeasonRepository;

    return handlers.handle("get", ({ params }) =>
      seasons.findById(params.id).pipe(
        orInternalProblem,
        Effect.flatMap(
          Option.match({
            onNone: () =>
              Effect.fail(new NotFoundProblem({ detail: `No Season with ID "${params.id}".` })),
            onSome: (season) =>
              Effect.succeed(SeasonDetail.make(Struct.assign(season, { winner: null }))),
          }),
        ),
      ),
    );
  }),
);
