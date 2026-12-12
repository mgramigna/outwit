import {
  AppearanceId,
  CastawayId,
  EpisodeId,
  PositiveInt,
  SeasonId,
  TribalCouncilId,
  TribeId,
} from "@outwit/domain";
import { Effect, Option, Schema, SchemaTransformation } from "effect";
import type { PersistenceError } from "../persistence.ts";
import { SeasonRepository } from "../seasons/repository.ts";
import { type InternalProblem, NotFoundProblem, orInternalProblem } from "./problems.ts";

// Path IDs arrive as plain strings so a malformed or wrong-prefix ID is a 404, not a 400 (#16).
// Handlers decode them here, before any query, so repositories only ever see branded IDs.
export interface PathId<A, E = never> {
  readonly notFound: (raw: string) => NotFoundProblem;
  readonly decode: (raw: string) => Effect.Effect<A, NotFoundProblem | E>;
  // Fails with this ID's 404 when the lookup finds nothing.
  readonly orNotFound: <B, R>(
    raw: string,
    lookup: Effect.Effect<Option.Option<B>, PersistenceError, R>,
  ) => Effect.Effect<B, NotFoundProblem | InternalProblem, R>;
  readonly find: <B, R>(
    raw: string,
    lookup: (id: A) => Effect.Effect<Option.Option<B>, PersistenceError, R>,
  ) => Effect.Effect<B, NotFoundProblem | InternalProblem | E, R>;
}

const makePathId = <A, E = never>(
  notFound: PathId<A, E>["notFound"],
  decode: PathId<A, E>["decode"],
): PathId<A, E> => {
  const orNotFound: PathId<A, E>["orNotFound"] = (raw, lookup) =>
    orInternalProblem(lookup).pipe(
      Effect.flatMap((found) =>
        Effect.fromOption(found).pipe(Effect.mapError(() => notFound(raw))),
      ),
    );

  return {
    notFound,
    decode,
    orNotFound,
    find: (raw, lookup) => decode(raw).pipe(Effect.flatMap((id) => orNotFound(raw, lookup(id)))),
  };
};

const pathId = <A>(resource: string, schema: Schema.Codec<A, string>): PathId<A> => {
  const decodeOption = Schema.decodeOption(schema);

  const notFound = (raw: string) =>
    new NotFoundProblem({ detail: `No ${resource} with ID "${raw}".` });

  return makePathId<A>(notFound, (raw) =>
    Effect.fromOption(decodeOption(raw)).pipe(Effect.mapError(() => notFound(raw))),
  );
};

const SeasonIdPathId = pathId("Season", SeasonId);

const decodeSeasonNumber = Schema.decodeOption(
  Schema.String.check(Schema.isPattern(/^[1-9]\d*$/)).pipe(
    Schema.decodeTo(PositiveInt, SchemaTransformation.numberFromString),
  ),
);

// A Season can also be addressed by its number. An ID still decodes without a query; a number costs
// one to find its ID, so everything after this works with IDs only.
export const SeasonPathId: Effect.Effect<
  PathId<SeasonId, InternalProblem>,
  never,
  SeasonRepository
> = Effect.map(SeasonRepository, (seasons) => {
  const notFound = (raw: string) =>
    Option.match(decodeSeasonNumber(raw), {
      onNone: () => SeasonIdPathId.notFound(raw),
      onSome: (number) => new NotFoundProblem({ detail: `No Season with number ${number}.` }),
    });

  return makePathId<SeasonId, InternalProblem>(notFound, (raw) =>
    Option.match(decodeSeasonNumber(raw), {
      onNone: () => SeasonIdPathId.decode(raw),
      onSome: (number) =>
        Effect.flatMap(orInternalProblem(seasons.findIdByNumber(number)), (found) =>
          Effect.fromOption(found).pipe(Effect.mapError(() => notFound(raw))),
        ),
    }),
  );
});

export const CastawayPathId = pathId("Castaway", CastawayId);
export const AppearancePathId = pathId("Appearance", AppearanceId);
export const EpisodePathId = pathId("Episode", EpisodeId);
export const TribePathId = pathId("Tribe", TribeId);
export const TribalCouncilPathId = pathId("Tribal Council", TribalCouncilId);
