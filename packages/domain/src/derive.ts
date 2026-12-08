import { Schema } from "effect";
import type { Dataset } from "./dataset.ts";
import { Season } from "./season.ts";

// Derived dataset computed at import time (ADR 0004). Seasons have no derived facts yet.
export const DerivedDataset = Schema.Struct({
  seasons: Schema.Array(Season),
});

export interface DerivedDataset extends Schema.Schema.Type<typeof DerivedDataset> {}

export function deriveDataset(dataset: Dataset): DerivedDataset {
  return {
    seasons: [...dataset.seasons].toSorted((a, b) => a.number - b.number),
  };
}
