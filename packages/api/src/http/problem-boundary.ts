import { Effect, Option } from "effect";
import { type FindMyWay, HttpRouter, HttpServerRequest, type HttpServerError } from "effect/http";
import { type HttpApi, HttpApiError, type HttpApiGroup } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { DOCS_GET_PATHS } from "./docs.ts";
import {
  invalidParamsFromSchemaError,
  toInternalResponse,
  toInvalidRequestResponse,
  toMethodNotAllowedResponse,
  toNotFoundResponse,
} from "./problems.ts";
import { routeMethodsLookup } from "./routes.ts";

const requestPath = (request: HttpServerRequest.HttpServerRequest): string =>
  HttpServerRequest.toURL(request).pipe(
    Option.match({ onNone: () => request.url, onSome: (url) => url.pathname }),
  );

// Last line of defence for anything a handler didn't turn into a declared problem:
// unsupported methods on known routes become 405 with Allow, unknown routes become 404 not-found,
// request decode failures become 400 invalid-request, and anything else a logged, generic 500 internal.
// `extraGetPaths` are GET routes served outside the HttpApi (the docs), so they get 405s too.
export const problemBoundaryFor = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
  extraGetPaths: ReadonlyArray<FindMyWay.PathInput> = [],
) =>
  HttpRouter.middleware<{
    handles: HttpServerError.HttpServerError;
  }>()(
    Effect.gen(function* () {
      const config = yield* HttpRouter.RouterConfig;
      const allowedMethodsFor = routeMethodsLookup(api, extraGetPaths, config);

      return (effect) =>
        effect.pipe(
          Effect.catchReason("HttpServerError", "RouteNotFound", (reason) => {
            const path = requestPath(reason.request);
            const allowed = allowedMethodsFor(reason.request.url);

            if (allowed.length > 0) {
              return Effect.succeed(
                toMethodNotAllowedResponse(
                  `Method ${reason.request.method} is not allowed for ${path}.`,
                  allowed,
                ),
              );
            }

            return Effect.succeed(
              toNotFoundResponse(`No route matches ${reason.request.method} ${path}.`),
            );
          }),
          Effect.catchTag("HttpServerError", (error) =>
            Effect.logError("HTTP server error", error).pipe(Effect.as(toInternalResponse())),
          ),
          Effect.catchDefect((defect) => {
            if (HttpApiError.HttpApiSchemaError.is(defect)) {
              if (defect.kind === "Body" || defect.kind === "ResponseHeaders") {
                return Effect.logError("Response encoding error", defect).pipe(
                  Effect.as(toInternalResponse()),
                );
              }

              return Effect.succeed(toInvalidRequestResponse(invalidParamsFromSchemaError(defect)));
            }

            return Effect.logError("Unhandled API error", defect).pipe(
              Effect.as(toInternalResponse()),
            );
          }),
        );
    }),
    { global: true },
  );

export const ProblemBoundary = problemBoundaryFor(OutwitApi, DOCS_GET_PATHS);
