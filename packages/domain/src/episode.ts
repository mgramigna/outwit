import { Schema } from "effect";
import { CalendarDate } from "./date.ts";
import { EpisodeId } from "./ids.ts";
import { PositiveInt } from "./primitives.ts";

// One entry in a Season's numbered episode list (#5).
export const Episode = Schema.Struct({
  id: EpisodeId,
  number: PositiveInt,
  title: Schema.NullOr(Schema.NonEmptyString),
  airDate: Schema.NullOr(CalendarDate),
  firstDay: Schema.NullOr(PositiveInt),
  lastDay: Schema.NullOr(PositiveInt),
});

export interface Episode extends Schema.Schema.Type<typeof Episode> {}
