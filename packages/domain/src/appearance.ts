import { Schema } from "effect";
import { AppearanceId, CastawayId } from "./ids.ts";
import { NonNegativeInt } from "./primitives.ts";

// One Castaway competing in one Season's cast, with Billed facts (#4). Outcomes are derived, never authored.
export const Appearance = Schema.Struct({
  id: AppearanceId,
  castawayId: CastawayId,
  billedName: Schema.NonEmptyString,
  age: Schema.NullOr(NonNegativeInt),
  hometown: Schema.NullOr(Schema.NonEmptyString),
  occupation: Schema.NullOr(Schema.NonEmptyString),
});

export interface Appearance extends Schema.Schema.Type<typeof Appearance> {}
