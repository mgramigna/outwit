import { Schema } from "effect";
import { CalendarDate } from "./date.ts";
import { EpisodeId } from "./ids.ts";
import { PositiveInt } from "./primitives.ts";

export const EpisodeKind = Schema.Literals(["regular", "recap"]);

export type EpisodeKind = typeof EpisodeKind.Type;

export const Episode = Schema.Struct({
  id: EpisodeId,
  number: PositiveInt,
  kind: EpisodeKind,
  title: Schema.NullOr(Schema.NonEmptyString),
  airDate: Schema.NullOr(CalendarDate),
});

export interface Episode extends Schema.Schema.Type<typeof Episode> {}
