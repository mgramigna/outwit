import { Effect, Option } from "effect";
import { HttpRouter, HttpServerRequest, type HttpServerError } from "effect/http";
import { toInternalResponse, toNotFoundResponse } from "./problems.ts";

// Last line of defence for anything a handler didn't turn into a declared problem:
// unknown routes become 404 not-found, and anything else a logged, generic 500 internal.
export const ProblemBoundary = HttpRouter.middleware<{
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
