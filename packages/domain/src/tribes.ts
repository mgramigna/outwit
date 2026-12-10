import { Schema } from "effect";
import { AppearanceId, EpisodeId, PhaseId, TribeId, TribeMembershipId } from "./ids.ts";
import { PositiveInt } from "./primitives.ts";

const HEX_COLOR_PATTERN = "^#[0-9A-Fa-f]{6}$";

// A named group within one Season; keeps its identity through Swaps (ADR 0002).
export const Tribe = Schema.Struct({
  id: TribeId,
  name: Schema.NonEmptyString,
  color: Schema.NullOr(
    Schema.String.check(
      Schema.isPattern(new RegExp(HEX_COLOR_PATTERN), {
        expected: "a hex color as #RRGGBB",
        toJsonSchema: () => ({ pattern: HEX_COLOR_PATTERN }),
      }),
    ),
  ),
});

export interface Tribe extends Schema.Schema.Type<typeof Tribe> {}

export const PhaseKind = Schema.Literals(["original", "swap", "merged"]);

export type PhaseKind = typeof PhaseKind.Type;

// A stretch of a Season with a stable tribe structure (ADR 0002). Exposed over HTTP as `sequence`.
export const Phase = Schema.Struct({
  id: PhaseId,
  ordinal: PositiveInt,
  kind: PhaseKind,
  startEpisodeId: EpisodeId,
});

export interface Phase extends Schema.Schema.Type<typeof Phase> {}

// An Appearance on a Tribe during a Phase. `startEpisodeId` is `null` when the membership starts with
// its Phase, and non-null when it starts after its Phase began — either a move within the Phase (e.g. a
// mutiny) or a late join (e.g. sitting out on Exile at the start or at a Swap). A non-null
// `startEpisodeId` does not imply a second membership.
export const TribeMembership = Schema.Struct({
  id: TribeMembershipId,
  appearanceId: AppearanceId,
  phaseId: PhaseId,
  tribeId: TribeId,
  startEpisodeId: Schema.NullOr(EpisodeId),
});

export interface TribeMembership extends Schema.Schema.Type<typeof TribeMembership> {}
