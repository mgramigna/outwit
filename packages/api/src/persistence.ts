import { Effect, Schema, SchemaTransformation } from "effect";

// A read from D1 failed or returned a row that doesn't match its Schema. Never a client error.
export class PersistenceError extends Schema.TaggedError<
  PersistenceError,
  { readonly brand: unique symbol }
>()("PersistenceError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

// Classifies every failure of a repository operation as a PersistenceError labelled with that operation.
export const persistenceError =
  (operation: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, PersistenceError, R> =>
    Effect.mapError(effect, (cause) => new PersistenceError({ operation, cause }));

// A D1 boolean column (INTEGER 0/1 with a CHECK), decoded to a boolean.
export const SqliteBoolean = Schema.Literals([0, 1]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (value) => value === 1,
      encode: (value) => (value ? 1 : 0),
    }),
  ),
);
