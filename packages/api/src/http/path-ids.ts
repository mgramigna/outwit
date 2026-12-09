import {
  AppearanceId,
  CastawayId,
  EpisodeId,
  SeasonId,
  TribalCouncilId,
  TribeId,
} from "@outwit/domain";
import { Effect, Option, Schema } from "effect";
import type { PersistenceError } from "../persistence.ts";
import { type InternalProblem, NotFoundProblem, orInternalProblem } from "./problems.ts";

// Path IDs arrive as plain strings so a malformed or wrong-prefix ID is a 404, not a 400 (ADR 0001).
// Handlers decode them here, before any query, so repositories only ever see branded IDs.
export interface PathId<A> {
  readonly notFound: (raw: string) => NotFoundProblem;
  readonly decode: (raw: string) => Effect.Effect<A, NotFoundProblem>;
  // Decodes `raw`, then looks it up; a decode failure or `None` is this resource's 404.
  readonly find: <B, R>(
    raw: string,
    lookup: (id: A) => Effect.Effect<Option.Option<B>, PersistenceError, R>,
  ) => Effect.Effect<B, NotFoundProblem | InternalProblem, R>;
}

const pathId = <A>(resource: string, schema: Schema.Codec<A, string>): PathId<A> => {
  const decodeOption = Schema.decodeOption(schema);

  const notFound = (raw: string) =>
    new NotFoundProblem({ detail: `No ${resource} with ID "${raw}".` });

  const decode = (raw: string) =>
    Effect.fromOption(decodeOption(raw)).pipe(Effect.mapError(() => notFound(raw)));

  return {
    notFound,
    decode,
    find: (raw, lookup) =>
      decode(raw).pipe(
        Effect.flatMap((id) => orInternalProblem(lookup(id))),
        Effect.flatMap((found) =>
          Effect.fromOption(found).pipe(Effect.mapError(() => notFound(raw))),
        ),
      ),
  };
};

export const SeasonPathId = pathId("Season", SeasonId);
export const CastawayPathId = pathId("Castaway", CastawayId);
export const AppearancePathId = pathId("Appearance", AppearanceId);
export const EpisodePathId = pathId("Episode", EpisodeId);
export const TribePathId = pathId("Tribe", TribeId);
export const TribalCouncilPathId = pathId("Tribal Council", TribalCouncilId);
