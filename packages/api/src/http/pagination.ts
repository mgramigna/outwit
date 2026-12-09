/**
 * Shared keyset pagination machinery for Outwit list endpoints.
 *
 * ## How to add a list endpoint
 *
 * 1. Define the list's cursor codec with its contract tag (see `LIST_TAGS`) and
 *    sort-key column schemas (excluding the trailing `id`, which is always appended):
 *    ```ts
 *    export const TribesCursor = listCursor("tribes", [PositiveInt, Schema.String]);
 *    ```
 * 2. Define the response envelope schema with a unique OpenAPI identifier:
 *    ```ts
 *    export const TribeList = listResponse("TribeList", TribeDetail);
 *    export interface TribeList extends Schema.Schema.Type<typeof TribeList> {}
 *    ```
 * 3. Declare the endpoint with `listQueryParams(cursor)` (plus any endpoint-specific
 *    filter params such as `positiveIntQueryParam(description)`) and `InvalidRequestProblemSchema`:
 *    ```ts
 *    HttpApiEndpoint.get("list", "/", {
 *      query: { ...listQueryParams(TribesCursor) },
 *      success: TribeList,
 *      error: [InvalidRequestProblemSchema, InternalProblemSchema],
 *    })
 *    ```
 * 4. In the repository, query in the list's exact `(k..., id)` order, filter with
 *    `WHERE (k..., id) > (?..., ?)` when `after` is set, and fetch `LIMIT ${limit}`
 *    where the caller passes `fetchLimit(pageSize)` (`limit + 1`).
 * 5. In the handler, resolve the page size with `resolveLimit(query.limit)`, fetch
 *    `fetchLimit(limit)` rows, and build `{ data, nextCursor }` via `paginate(rows, limit, cursor, keyOf)`.
 */
import { Effect, Result, Schema, SchemaIssue, SchemaTransformation } from "effect";
import { Base64Url } from "effect/encoding";

export const DEFAULT_LIST_LIMIT = 50;
export const MIN_LIST_LIMIT = 1;
export const MAX_LIST_LIMIT = 100;

export const LIST_TAGS = [
  "seasons",
  "castaways",
  "castaway-appearances",
  "season-appearances",
  "episodes",
  "tribes",
  "phases",
  "tribal-councils",
] as const;

export type ListTag = (typeof LIST_TAGS)[number];

export type CursorScalar = string | number;

export type CursorScalarSchema = Schema.Codec<CursorScalar, CursorScalar>;

export type CursorSortKey = readonly [CursorScalarSchema, ...ReadonlyArray<CursorScalarSchema>];

export type CursorKeySchema<SortKey extends CursorSortKey> = Schema.Tuple<
  readonly [...SortKey, typeof Schema.NonEmptyString]
>;

export interface CursorCodec<Key extends ReadonlyArray<CursorScalar>> {
  readonly tag: ListTag;
  readonly schema: Schema.Codec<Key, string>;
  readonly encode: (key: Key) => string;
  readonly decode: (token: string) => Result.Result<Key, Schema.SchemaError>;
}

export interface Page<Item> {
  readonly data: ReadonlyArray<Item>;
  readonly nextCursor: string | null;
}

const BASE10_INT_PATTERN = /^-?\d+$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const INVALID_CURSOR_MESSAGE = "Must be a valid pagination cursor for this list.";

const RawCursorTuple = Schema.fromJsonString(
  Schema.Array(Schema.Union([Schema.String, Schema.Finite])),
);

const decodeRawCursorTuple = Schema.decodeUnknownEffect(RawCursorTuple);

// Query params are strings on the wire; OpenAPI documents that encoded side, so the
// description and pattern annotate the string before it decodes to an integer.
const intQueryParam = (description: string) =>
  Schema.String.annotate({ description }).pipe(
    Schema.check(
      Schema.isPattern(BASE10_INT_PATTERN, {
        message: "Must be a base-10 integer.",
      }),
    ),
    Schema.decodeTo(Schema.Int, SchemaTransformation.numberFromString),
  );

export const LimitQueryParam = intQueryParam(
  `Maximum number of items to return (${MIN_LIST_LIMIT}–${MAX_LIST_LIMIT}, default ${DEFAULT_LIST_LIMIT}).`,
).pipe(
  Schema.check(
    Schema.isBetween(
      { minimum: MIN_LIST_LIMIT, maximum: MAX_LIST_LIMIT },
      {
        message: `Must be an integer between ${MIN_LIST_LIMIT} and ${MAX_LIST_LIMIT}.`,
      },
    ),
  ),
);

// A filter that must be a positive integer, e.g. `?number=` or `?episode=`.
export const positiveIntQueryParam = (description: string) =>
  intQueryParam(description).pipe(
    Schema.check(
      Schema.isGreaterThanOrEqualTo(1, {
        message: "Must be a positive integer (>= 1).",
      }),
    ),
  );

export const resolveLimit = (limit: number | undefined): number => limit ?? DEFAULT_LIST_LIMIT;

export const fetchLimit = (limit: number): number => limit + 1;

export const listResponse = <Item extends Schema.Top>(identifier: string, item: Item) =>
  Schema.Struct({
    data: Schema.Array(item),
    nextCursor: Schema.NullOr(Schema.String),
  }).annotate({ identifier });

export const listCursor = <const Tag extends ListTag, const SortKey extends CursorSortKey>(
  tag: Tag,
  sortKey: SortKey,
): CursorCodec<Schema.Schema.Type<CursorKeySchema<SortKey>>> => {
  type Key = Schema.Schema.Type<CursorKeySchema<SortKey>>;

  const keySchema: CursorKeySchema<SortKey> = Schema.Tuple([...sortKey, Schema.NonEmptyString]);
  const decodeKey = Schema.decodeUnknownEffect(keySchema);

  const encode = (key: Key): string => Base64Url.encode(JSON.stringify([tag, ...key]));

  const schema: Schema.Codec<Key, string> = Schema.String.annotate({
    description: "Opaque pagination cursor returned by a previous page.",
  }).pipe(
    Schema.decodeTo(
      Schema.toType(keySchema),
      SchemaTransformation.transformEffect({
        decode: (token, options) => {
          const invalidCursor = () =>
            new SchemaIssue.InvalidValue({ message: INVALID_CURSOR_MESSAGE }, token, options);

          if (!BASE64URL_PATTERN.test(token)) {
            return Effect.fail(invalidCursor());
          }

          return Result.match(Base64Url.decodeString(token), {
            onFailure: () => Effect.fail(invalidCursor()),
            onSuccess: (json) =>
              decodeRawCursorTuple(json).pipe(
                Effect.mapError(invalidCursor),
                Effect.filterOrFail((tuple) => tuple[0] === tag, invalidCursor),
                Effect.flatMap((tuple) =>
                  decodeKey(tuple.slice(1)).pipe(Effect.mapError(invalidCursor)),
                ),
              ),
          });
        },
        encode: (key) => Effect.succeed(encode(key)),
      }),
    ),
  );

  const decode = Schema.decodeUnknownResult(schema);

  return { tag, schema, encode, decode };
};

export const listQueryParams = <Key extends ReadonlyArray<CursorScalar>>(
  cursor: CursorCodec<Key>,
) => ({
  limit: Schema.optionalKey(LimitQueryParam),
  cursor: Schema.optionalKey(cursor.schema),
});

export const paginate = <Item, Key extends ReadonlyArray<CursorScalar>>(
  rows: ReadonlyArray<Item>,
  limit: number,
  cursor: CursorCodec<Key>,
  keyOf: (item: Item) => NoInfer<Key>,
): Page<Item> => {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  const last = data.at(-1);
  const nextCursor = hasMore && last !== undefined ? cursor.encode(keyOf(last)) : null;

  return { data, nextCursor };
};
