import { Effect, Schema, SchemaTransformation } from "effect";
import type { SqlClient, Statement } from "effect/sql";

// A read from D1 failed or returned a row that doesn't match its Schema. Never a client error.
export class PersistenceError extends Schema.TaggedError<
  PersistenceError,
  { readonly brand: unique symbol }
>()("PersistenceError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

// Classifies every failure of a repository operation as a PersistenceError labelled with that operation.
// A PersistenceError from a nested repository call passes through, keeping its more specific label.
export const persistenceError =
  (operation: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, PersistenceError, R> =>
    Effect.mapError(effect, (cause) =>
      cause instanceof PersistenceError ? cause : new PersistenceError({ operation, cause }),
    );

export const SqliteBoolean = Schema.Literals([0, 1]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (value) => value === 1,
      encode: (value) => (value ? 1 : 0),
    }),
  ),
);

export const SortOrder = Schema.Literals(["asc", "desc"]);

export type SortOrder = typeof SortOrder.Type;

// ORDER BY and "rows after this key" for one keyset-paginated list. `columns` are the list's sort keys
// in order, ending with a unique one; `desc` reverses all of them, so it is exactly `asc` backwards.
export const keyset = (
  sql: SqlClient.SqlClient,
  columns: ReadonlyArray<string>,
  order: SortOrder,
) => ({
  orderBy: sql.literal(columns.map((column) => `${column} ${order.toUpperCase()}`).join(", ")),
  after: (key: ReadonlyArray<string | number>): Statement.Fragment =>
    sql`(${sql.literal(columns.join(", "))}) ${sql.literal(order === "asc" ? ">" : "<")} (${sql.csv(
      key.map((value) => sql`${value}`),
    )})`,
});

// `IN` over any number of values: D1 allows 100 bound parameters per query, and this binds one.
export const inValues = (
  sql: SqlClient.SqlClient,
  column: string,
  values: ReadonlyArray<string | number>,
): Statement.Fragment =>
  sql`${sql.literal(column)} IN (SELECT value FROM json_each(${JSON.stringify(values)}))`;

// Matches a folded search term (`foldForSearch`) anywhere in a folded `search_*` column. `instr` and not
// LIKE, whose pattern D1 limits to 50 bytes.
export const containsText = (
  sql: SqlClient.SqlClient,
  column: string,
  term: string,
): Statement.Fragment => sql`instr(${sql.literal(column)}, ${term}) > 0`;
