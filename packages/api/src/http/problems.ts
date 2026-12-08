import { Effect, Schema, SchemaTransformation } from "effect";
import { ProblemDetails } from "effect/http";
import { HttpApiSchema } from "effect/http-api";
import type { PersistenceError } from "../persistence.ts";

const PROBLEM_BASE_URI = "https://outwit.dev/api/docs#";

export const PROBLEM_TYPES = {
  notFound: `${PROBLEM_BASE_URI}problem-not-found`,
  internal: `${PROBLEM_BASE_URI}problem-internal`,
} as const;

export const INTERNAL_PROBLEM_DETAIL = "An unexpected error occurred.";

export const Problem = Schema.Struct({
  type: Schema.String,
  title: Schema.String,
  status: Schema.Int,
  detail: Schema.String,
}).annotate({ identifier: "Problem" });

export interface Problem extends Schema.Schema.Type<typeof Problem> {}

export const notFoundProblem = (detail: string): Problem =>
  Problem.make({
    type: PROBLEM_TYPES.notFound,
    title: "Not Found",
    status: 404,
    detail,
  });

export const internalProblem = (): Problem =>
  Problem.make({
    type: PROBLEM_TYPES.internal,
    title: "Internal Server Error",
    status: 500,
    detail: INTERNAL_PROBLEM_DETAIL,
  });

export class NotFoundProblem extends Schema.TaggedError<
  NotFoundProblem,
  { readonly brand: unique symbol }
>()("NotFoundProblem", {
  detail: Schema.String,
}) {}

export class InternalProblem extends Schema.TaggedError<
  InternalProblem,
  { readonly brand: unique symbol }
>()("InternalProblem", {
  detail: Schema.String,
}) {}

export const NotFoundProblemSchema = Problem.pipe(
  Schema.decodeTo(
    Schema.toType(NotFoundProblem),
    SchemaTransformation.transform({
      decode: (problem) => new NotFoundProblem({ detail: problem.detail }),
      encode: (error) => notFoundProblem(error.detail),
    }),
  ),
  HttpApiSchema.status(404),
  HttpApiSchema.asJson({ contentType: ProblemDetails.contentType }),
).annotate({ description: "Not Found" });

export const InternalProblemSchema = Problem.pipe(
  Schema.decodeTo(
    Schema.toType(InternalProblem),
    SchemaTransformation.transform({
      decode: (problem) => new InternalProblem({ detail: problem.detail }),
      encode: () => internalProblem(),
    }),
  ),
  HttpApiSchema.status(500),
  HttpApiSchema.asJson({ contentType: ProblemDetails.contentType }),
).annotate({ description: "Internal Server Error" });

export const toNotFoundResponse = (detail: string) =>
  ProblemDetails.toResponse(notFoundProblem(detail));

export const toInternalResponse = () => ProblemDetails.toResponse(internalProblem());

// Handlers pipe repository calls through this: the failure is logged, and the client gets a generic 500.
export const orInternalProblem = <A, R>(
  effect: Effect.Effect<A, PersistenceError, R>,
): Effect.Effect<A, InternalProblem, R> =>
  effect.pipe(
    Effect.tapError((error) => Effect.logError(`${error.operation} failed`, error.cause)),
    Effect.mapError(() => new InternalProblem({ detail: INTERNAL_PROBLEM_DETAIL })),
  );
