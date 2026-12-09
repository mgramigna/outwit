import { Schema } from "effect";
import { CalendarDate } from "./date.ts";
import { CastawayId } from "./ids.ts";

// A person who has played (#4). `name` is as generally known (the wiki page title).
export const Castaway = Schema.Struct({
  id: CastawayId,
  name: Schema.NonEmptyString,
  birthDate: Schema.NullOr(CalendarDate),
});

export interface Castaway extends Schema.Schema.Type<typeof Castaway> {}
