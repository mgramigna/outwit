// Keyset pagination. Each list orders by (sort keys..., id), and its cursor is base64url JSON of
// [list tag, query fingerprint, ...the last row's sort keys, id]. A cursor from another list, or from
// the same list with other filters, parent or order, is a 400: it would silently skip or repeat rows.
// Repositories filter with a row-value comparison (`keyset` in ../persistence.ts) and fetch limit + 1
// rows: the extra row only signals that a next page exists.
import { Effect, Hash, Result, Schema, SchemaIssue, SchemaTransformation } from "effect";
import { Base64Url } from "effect/encoding";
import { SortOrder } from "../persistence.ts";
import { InvalidRequestProblem, INVALID_REQUEST_DETAIL } from "./problems.ts";
import { intQueryParam } from "./params.ts";

export const DEFAULT_LIST_LIMIT = 50;
export const MIN_LIST_LIMIT = 1;
export const MAX_LIST_LIMIT = 100;

export const LIST_TAGS = [
  "seasons",
  "castaways",
  "appearances",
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

// A decoded cursor: where to resume, and the fingerprint of the query it was issued for.
export interface Cursor<Key extends ReadonlyArray<CursorScalar>> {
  readonly fingerprint: number;
  readonly key: Key;
}

export interface CursorCodec<Key extends ReadonlyArray<CursorScalar>> {
  readonly tag: ListTag;
  readonly schema: Schema.Codec<Cursor<Key>, string>;
  readonly encode: (cursor: Cursor<Key>) => string;
  readonly decode: (token: string) => Result.Result<Cursor<Key>, Schema.SchemaError>;
}

export type CursorKey<Codec> = Codec extends CursorCodec<infer Key> ? Key : never;

// What a repository needs to read one page: `limit` already includes the lookahead row.
export interface ListWindow<Key extends ReadonlyArray<CursorScalar>> {
  readonly limit: number;
  readonly order: SortOrder;
  readonly after?: Key | undefined;
}

export interface Page<Item> {
  readonly data: ReadonlyArray<Item>;
  readonly nextCursor: string | null;
}

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const INVALID_CURSOR_MESSAGE = "Must be a valid pagination cursor for this list.";

const MISMATCHED_CURSOR_MESSAGE =
  "Must be used with the same path, filters and order as the request that returned it.";

const RawCursorTuple = Schema.fromJsonString(
  Schema.Array(Schema.Union([Schema.String, Schema.Finite])),
);

const decodeRawCursorTuple = Schema.decodeUnknownEffect(RawCursorTuple);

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

export const OrderQueryParam = SortOrder.annotate({
  description: "Direction of the list's fixed order: `asc` (default) or `desc`.",
  message: 'Must be "asc" or "desc".',
});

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

  const cursorSchema = Schema.Struct({
    fingerprint: Schema.Int,
    key: Schema.toType(keySchema),
  });

  const decodeCursor = Schema.decodeUnknownEffect(cursorSchema);

  const encode = ({ fingerprint, key }: Cursor<Key>): string =>
    Base64Url.encode(JSON.stringify([tag, fingerprint, ...key]));

  const schema: Schema.Codec<Cursor<Key>, string> = Schema.String.annotate({
    description: "Opaque pagination cursor returned by a previous page.",
  }).pipe(
    Schema.decodeTo(
      cursorSchema,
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
                  decodeCursor({ fingerprint: tuple[1], key: tuple.slice(2) }).pipe(
                    Effect.mapError(invalidCursor),
                  ),
                ),
              ),
          });
        },
        encode: (cursor) => Effect.succeed(encode(cursor)),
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
  order: Schema.optionalKey(OrderQueryParam),
});

export const paginate = <Item, Key extends ReadonlyArray<CursorScalar>>(
  rows: ReadonlyArray<Item>,
  limit: number,
  cursor: CursorCodec<Key>,
  fingerprint: number,
  keyOf: (item: Item) => NoInfer<Key>,
): Page<Item> => {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  const last = data.at(-1);

  const nextCursor =
    hasMore && last !== undefined ? cursor.encode({ fingerprint, key: keyOf(last) }) : null;

  return { data, nextCursor };
};

export interface ListQuery<Key extends ReadonlyArray<CursorScalar>> {
  readonly limit?: number | undefined;
  readonly cursor?: Cursor<Key> | undefined;
  readonly order?: SortOrder | undefined;
}

// Identifies which rows a list request pages over, and in what order: everything in its query but the
// page position. 32 bits is enough to catch a reused cursor, which is a mistake and not an attack.
export const queryFingerprint = <Query extends ListQuery<ReadonlyArray<CursorScalar>>>({
  cursor: _cursor,
  limit: _limit,
  order = "asc",
  ...filters
}: Query): number => {
  const entries = Object.entries(filters)
    .filter(([, value]) => value !== undefined)
    .toSorted(([a], [b]) => (a < b ? -1 : 1));

  return Hash.string(JSON.stringify([order, entries]));
};

// One list request end to end: checks the cursor belongs to this query, asks `fetch` for the rows
// plus one lookahead row, and cuts them into a page whose cursor is built from the last item's key.
// `query` must hold everything that selects rows: each filter, and the parent's ID for a nested list.
export const fetchPage = <
  Item,
  Key extends ReadonlyArray<CursorScalar>,
  Query extends ListQuery<NoInfer<Key>>,
  E,
  R,
>(
  cursor: CursorCodec<Key>,
  query: Query,
  fetch: (window: ListWindow<Key>) => Effect.Effect<ReadonlyArray<Item>, E, R>,
  keyOf: (item: Item) => NoInfer<Key>,
): Effect.Effect<Page<Item>, E | InvalidRequestProblem, R> => {
  const limit = resolveLimit(query.limit);
  const fingerprint = queryFingerprint(query);

  if (query.cursor !== undefined && query.cursor.fingerprint !== fingerprint) {
    return Effect.fail(
      new InvalidRequestProblem({
        detail: INVALID_REQUEST_DETAIL,
        invalidParams: [{ name: "cursor", reason: MISMATCHED_CURSOR_MESSAGE }],
      }),
    );
  }

  return Effect.map(
    fetch({ limit: fetchLimit(limit), order: query.order ?? "asc", after: query.cursor?.key }),
    (rows) => paginate(rows, limit, cursor, fingerprint, keyOf),
  );
};
