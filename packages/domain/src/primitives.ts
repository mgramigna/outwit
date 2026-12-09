import { Schema } from "effect";

// An integer >= 1: season/episode/council numbers, ordinals, rounds, Days, Exit orders.
export const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

// An integer >= 0, e.g. a billed age.
export const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
