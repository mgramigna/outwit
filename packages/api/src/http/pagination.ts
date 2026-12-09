// Keyset pagination. Each list orders by (sort keys..., id), and its cursor is base64url JSON of
// [list tag, ...the last row's sort keys, id], so a cursor from another list is a 400. Repositories
// filter with a row-value `(k..., id) > (...)` and fetch `fetchLimit(limit)` (limit + 1) rows: the
// extra row only signals that a next page exists.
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

// One list request end to end: resolves the page size, asks `fetch` for the lookahead row count,
// and cuts the rows into a page whose cursor is built from the last item's key.
export const fetchPage = <Item, Key extends ReadonlyArray<CursorScalar>, E, R>(
  cursor: CursorCodec<Key>,
  limit: number | undefined,
  fetch: (fetchLimit: number) => Effect.Effect<ReadonlyArray<Item>, E, R>,
  keyOf: (item: Item) => NoInfer<Key>,
): Effect.Effect<Page<Item>, E, R> => {
  const pageLimit = resolveLimit(limit);

  return Effect.map(fetch(fetchLimit(pageLimit)), (rows) =>
    paginate(rows, pageLimit, cursor, keyOf),
  );
};
