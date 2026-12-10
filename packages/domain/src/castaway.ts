import { Schema } from "effect";
import { CalendarDate } from "./date.ts";
import { CastawayId } from "./ids.ts";
import { PositiveInt } from "./primitives.ts";

// A person who has played (#4). `name` is as generally known (the wiki page title).
// `wikiPageId` is the Survivor wiki's numeric page ID (ADR 0007); dataset-only, never exposed by the API.
export const Castaway = Schema.Struct({
  id: CastawayId,
  name: Schema.NonEmptyString,
  birthDate: Schema.NullOr(CalendarDate),
  wikiPageId: PositiveInt,
});

export interface Castaway extends Schema.Schema.Type<typeof Castaway> {}
