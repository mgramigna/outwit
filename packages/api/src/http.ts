import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, type HttpServerError } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "./api.ts";
import {
  INTERNAL_PROBLEM_DETAIL,
  InternalProblem,
  NotFoundProblem,
  toInternalResponse,
  toNotFoundResponse,
} from "./problems.ts";
import { Seasons, SeasonsLive } from "./seasons.ts";

const SeasonsHandlers = HttpApiBuilder.group(OutwitApi, "seasons", (handlers) =>
  Effect.gen(function* () {
    const seasons = yield* Seasons;

    return handlers.handle("get", ({ params }) =>
      seasons.findById(params.id).pipe(
        Effect.flatMap(Effect.fromOption),
        Effect.catchTags({
          NoSuchElementError: () =>
            Effect.fail(new NotFoundProblem({ detail: `No Season with ID "${params.id}".` })),
          SeasonReadError: (error) =>
            Effect.logError("Failed to read Season", error).pipe(
              Effect.andThen(Effect.fail(new InternalProblem({ detail: INTERNAL_PROBLEM_DETAIL }))),
            ),
        }),
      ),
    );
  }),
);

const ProblemBoundary = HttpRouter.middleware<{
  handles: HttpServerError.HttpServerError;
}>()(
  (effect) =>
    effect.pipe(
      Effect.catchReason("HttpServerError", "RouteNotFound", (reason) => {
        const path = HttpServerRequest.toURL(reason.request).pipe(
          Option.match({ onNone: () => reason.request.url, onSome: (url) => url.pathname }),
        );

        return Effect.succeed(
          toNotFoundResponse(`No route matches ${reason.request.method} ${path}.`),
        );
      }),
      Effect.catchTag("HttpServerError", (error) =>
        Effect.logError("HTTP server error", error).pipe(Effect.as(toInternalResponse())),
      ),
      Effect.catchDefect((defect) =>
        Effect.logError("Unhandled API error", defect).pipe(Effect.as(toInternalResponse())),
      ),
    ),
  { global: true },
);

export const ApiRoutesNoDeps = Layer.mergeAll(
  HttpApiBuilder.layer(OutwitApi).pipe(Layer.provide(SeasonsHandlers)),
  ProblemBoundary,
);

export const ApiRoutes = ApiRoutesNoDeps.pipe(Layer.provide(SeasonsLive));
