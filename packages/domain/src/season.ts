import { Schema } from "effect";
import { CalendarDate } from "./date.ts";
import { SeasonId } from "./ids.ts";

const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

// The authored Season-level facts (#4). Every key is present; unknown facts are `null`.
export const Season = Schema.Struct({
  id: SeasonId,
  number: PositiveInt,
  title: Schema.NullOr(Schema.NonEmptyString),
  location: Schema.NullOr(Schema.NonEmptyString),
  filmingStart: Schema.NullOr(CalendarDate),
  filmingEnd: Schema.NullOr(CalendarDate),
  premiereDate: Schema.NullOr(CalendarDate),
  finaleDate: Schema.NullOr(CalendarDate),
  dayCount: Schema.NullOr(PositiveInt),
});

export interface Season extends Schema.Schema.Type<typeof Season> {}
