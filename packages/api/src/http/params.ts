// Request parameters shared by the endpoints. For queries, one set of rules applies everywhere (#7):
// - a filter is named after the response field it matches, where there is one
// - comma-separated values mean "any of these"; separate parameters must all match
// - an unknown parameter is a 400, so a mistyped filter never looks like an unfiltered answer
import { foldForSearch, PositiveInt } from "@outwit/domain";
import { Schema, SchemaTransformation } from "effect";

// Documents the path parameter `SeasonPathId` (./path-ids.ts) resolves.
export const SeasonPathParam = Schema.String.annotate({
  description: "The Season's ID (`szn_…`) or its number (e.g. `45`).",
});

const BASE10_INT_PATTERN = /^-?\d+$/;

// The query of an endpoint that takes parameters, naming them when it rejects an unknown one.
export const queryParams = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Struct(fields).annotate({
    messageUnexpectedKey: `Unknown parameter. This endpoint accepts: ${Object.keys(fields).join(", ")}.`,
  });

// The query of an endpoint that takes no parameters. Without a query schema the endpoint would ignore
// whatever it is sent, and Schema never reports excess keys on a struct with no fields.
export const noQueryParams = Schema.Struct({}).check(
  Schema.makeFilter((query) =>
    Object.keys(query).map((name) => ({
      path: [name],
      issue: "Unknown parameter. This endpoint takes no query parameters.",
    })),
  ),
);

// Query params are strings on the wire; OpenAPI documents that encoded side, so the
// description and pattern annotate the string before it decodes to an integer.
export const intQueryParam = (description: string) =>
  Schema.String.annotate({ description }).pipe(
    Schema.check(
      Schema.isPattern(BASE10_INT_PATTERN, {
        message: "Must be a base-10 integer.",
      }),
    ),
    Schema.decodeTo(Schema.Int, SchemaTransformation.numberFromString),
  );

const splitOnCommas = SchemaTransformation.transform({
  decode: (value: string): ReadonlyArray<string> => value.split(",").map((part) => part.trim()),
  encode: (parts: ReadonlyArray<string>) => parts.join(","),
});

const POSITIVE_INT_LIST_MESSAGE =
  "Must be one or more positive integers (>= 1, at most 9 digits) separated by commas.";

// One or more positive integers, e.g. `41` or `41,42,43`.
export const positiveIntListQueryParam = (description: string) =>
  Schema.String.annotate({ description }).pipe(
    Schema.check(
      Schema.isPattern(/^\s*\d{1,9}\s*(,\s*\d{1,9}\s*)*$/, { message: POSITIVE_INT_LIST_MESSAGE }),
    ),
    Schema.decodeTo(Schema.Array(Schema.String), splitOnCommas),
    Schema.decodeTo(
      Schema.Array(PositiveInt.annotate({ message: POSITIVE_INT_LIST_MESSAGE })),
      SchemaTransformation.transform({
        decode: (parts): ReadonlyArray<number> => parts.map(Number),
        encode: (numbers): ReadonlyArray<string> => numbers.map(String),
      }),
    ),
  );

// `?season=` on the lists that span Seasons.
export const seasonNumbersQueryParam = (resources: string) =>
  positiveIntListQueryParam(
    `Only ${resources} in the Seasons with these numbers, separated by commas (e.g. \`45\` or \`41,42,43\`).`,
  );

// One or more values of a closed set or ID type, e.g. `quit` or `quit,medevac`.
export const listQueryParam = <A extends string>(
  item: Schema.Codec<A, string>,
  options: { readonly description: string; readonly message: string },
) =>
  Schema.String.annotate({ description: options.description }).pipe(
    Schema.decodeTo(Schema.Array(Schema.String), splitOnCommas),
    Schema.decodeTo(Schema.Array(item.annotate({ message: options.message }))),
  );

export const booleanQueryParam = (description: string) =>
  Schema.Literals(["true", "false"])
    .annotate({ description, message: 'Must be "true" or "false".' })
    .pipe(
      Schema.decodeTo(
        Schema.Boolean,
        SchemaTransformation.transform({
          decode: (value) => value === "true",
          encode: (value) => (value ? "true" : "false"),
        }),
      ),
    );

// Decodes to the folded term, ready to match a `search_*` column.
export const searchQueryParam = (description: string) =>
  Schema.String.annotate({ description }).pipe(
    Schema.decodeTo(
      Schema.String,
      SchemaTransformation.transform({
        decode: (value) => foldForSearch(value).trim(),
        encode: (value) => value,
      }),
    ),
    Schema.check(
      Schema.isMinLength(1, {
        message: "Must be a non-empty string.",
      }),
    ),
  );
