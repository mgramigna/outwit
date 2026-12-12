import { Effect, Predicate, Schema, SchemaIssue, SchemaTransformation } from "effect";
import { HttpServerResponse, ProblemDetails } from "effect/http";
import { type HttpApiError, HttpApiSchema } from "effect/http-api";
import type { PersistenceError } from "../persistence.ts";

const PROBLEM_BASE_URI = "https://outwit.dev/api/docs#";

export const PROBLEM_TYPES = {
  invalidRequest: `${PROBLEM_BASE_URI}problem-invalid-request`,
  notFound: `${PROBLEM_BASE_URI}problem-not-found`,
  tooManyRequests: `${PROBLEM_BASE_URI}problem-too-many-requests`,
  internal: `${PROBLEM_BASE_URI}problem-internal`,
} as const;

export const INVALID_REQUEST_DETAIL = "One or more request parameters are invalid.";

export const INTERNAL_PROBLEM_DETAIL = "An unexpected error occurred.";

export const InvalidParam = Schema.Struct({
  name: Schema.String,
  reason: Schema.String,
});

export interface InvalidParam extends Schema.Schema.Type<typeof InvalidParam> {}

export const Problem = Schema.Struct({
  type: Schema.String,
  title: Schema.String,
  status: Schema.Int,
  detail: Schema.String,
  invalidParams: Schema.optionalKey(Schema.Array(InvalidParam)),
}).annotate({ identifier: "Problem" });

export interface Problem extends Schema.Schema.Type<typeof Problem> {}

export const invalidRequestProblem = (
  invalidParams: ReadonlyArray<InvalidParam>,
  detail: string = INVALID_REQUEST_DETAIL,
): Problem =>
  Problem.make({
    type: PROBLEM_TYPES.invalidRequest,
    title: "Bad Request",
    status: 400,
    detail,
    invalidParams,
  });

export const notFoundProblem = (detail: string): Problem =>
  Problem.make({
    type: PROBLEM_TYPES.notFound,
    title: "Not Found",
    status: 404,
    detail,
  });

export const methodNotAllowedProblem = (detail: string): Problem =>
  Problem.make({
    type: ProblemDetails.blankType,
    title: "Method Not Allowed",
    status: 405,
    detail,
  });

export const tooManyRequestsProblem = (detail: string): Problem =>
  Problem.make({
    type: PROBLEM_TYPES.tooManyRequests,
    title: "Too Many Requests",
    status: 429,
    detail,
  });

export const internalProblem = (): Problem =>
  Problem.make({
    type: PROBLEM_TYPES.internal,
    title: "Internal Server Error",
    status: 500,
    detail: INTERNAL_PROBLEM_DETAIL,
  });

export class InvalidRequestProblem extends Schema.TaggedError<
  InvalidRequestProblem,
  { readonly brand: unique symbol }
>()("InvalidRequestProblem", {
  detail: Schema.String,
  invalidParams: Schema.Array(InvalidParam),
}) {}

export class NotFoundProblem extends Schema.TaggedError<
  NotFoundProblem,
  { readonly brand: unique symbol }
>()("NotFoundProblem", {
  detail: Schema.String,
}) {}

export class TooManyRequestsProblem extends Schema.TaggedError<
  TooManyRequestsProblem,
  { readonly brand: unique symbol }
>()("TooManyRequestsProblem", {
  detail: Schema.String,
}) {}

export class InternalProblem extends Schema.TaggedError<
  InternalProblem,
  { readonly brand: unique symbol }
>()("InternalProblem", {
  detail: Schema.String,
}) {}

export const InvalidRequestProblemSchema = Problem.pipe(
  Schema.decodeTo(
    Schema.toType(InvalidRequestProblem),
    SchemaTransformation.transform({
      decode: (problem) =>
        new InvalidRequestProblem({
          detail: problem.detail,
          invalidParams: problem.invalidParams ?? [],
        }),
      encode: (error) => invalidRequestProblem(error.invalidParams, error.detail),
    }),
  ),
  HttpApiSchema.status(400),
  HttpApiSchema.asJson({ contentType: ProblemDetails.contentType }),
).annotate({ description: "Bad Request" });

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

export const TooManyRequestsProblemSchema = Problem.pipe(
  Schema.decodeTo(
    Schema.toType(TooManyRequestsProblem),
    SchemaTransformation.transform({
      decode: (problem) => new TooManyRequestsProblem({ detail: problem.detail }),
      encode: (error) => tooManyRequestsProblem(error.detail),
    }),
  ),
  HttpApiSchema.status(429),
  HttpApiSchema.asJson({ contentType: ProblemDetails.contentType }),
).annotate({ description: "Too Many Requests" });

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

export const toInvalidRequestResponse = (
  invalidParams: ReadonlyArray<InvalidParam>,
  detail: string = INVALID_REQUEST_DETAIL,
) => ProblemDetails.toResponse(invalidRequestProblem(invalidParams, detail));

export const toNotFoundResponse = (detail: string) =>
  ProblemDetails.toResponse(notFoundProblem(detail));

export const toMethodNotAllowedResponse = (detail: string, allowedMethods: ReadonlyArray<string>) =>
  HttpServerResponse.setHeader(
    ProblemDetails.toResponse(methodNotAllowedProblem(detail)),
    "allow",
    allowedMethods.join(", "),
  );

export const toInternalResponse = () => ProblemDetails.toResponse(internalProblem());

const formatSchemaIssues = SchemaIssue.makeFormatterStandardSchemaV1();

const pathSegmentName = (segment: PropertyKey | { readonly key: PropertyKey }): string =>
  String(Predicate.isObject(segment) ? segment.key : segment);

export const invalidParamsFromSchemaError = (
  error: HttpApiError.HttpApiSchemaError,
): ReadonlyArray<InvalidParam> => {
  const fallbackName = error.kind.toLowerCase();
  const { issues } = formatSchemaIssues(error.cause.issue);

  if (issues.length === 0) {
    return [InvalidParam.make({ name: fallbackName, reason: "Invalid value." })];
  }

  return issues.map((issue) => {
    const first = issue.path?.[0];
    const name = first !== undefined ? pathSegmentName(first) : fallbackName;

    return InvalidParam.make({ name, reason: issue.message });
  });
};

// Handlers pipe repository calls through this: the failure is logged, and the client gets a generic 500.
export const orInternalProblem = <A, R>(
  effect: Effect.Effect<A, PersistenceError, R>,
): Effect.Effect<A, InternalProblem, R> =>
  effect.pipe(
    Effect.tapError((error) => Effect.logError(`${error.operation} failed`, error.cause)),
    Effect.mapError(() => new InternalProblem({ detail: INTERNAL_PROBLEM_DETAIL })),
  );
