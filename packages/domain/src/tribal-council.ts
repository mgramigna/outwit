import { Schema } from "effect";
import { AppearanceId, EpisodeId, ExitId, TribalCouncilId, TribeId, VoteId } from "./ids.ts";
import { PositiveInt } from "./primitives.ts";

// Target list on a Vote (#51, #60): length 1 everywhere except Double Duo ballots, which name a pair.
export const VoteTargetIds = Schema.Array(AppearanceId).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(2),
  Schema.isUnique(),
);

export type VoteTargetIds = typeof VoteTargetIds.Type;

// One ballot (#6, #51). `voterId` is `null` when never revealed; `round` > 1 is a Revote;
// `targetIds` has length 1 except on Double Duo ballots, where it names the pair.
export const Vote = Schema.Struct({
  id: VoteId,
  round: PositiveInt,
  voterId: Schema.NullOr(AppearanceId),
  targetIds: VoteTargetIds,
  nullified: Schema.Boolean,
});

export interface Vote extends Schema.Schema.Type<typeof Vote> {}

// A convened council within one Episode (#6). Owns its Votes and lists its attending Tribes.
export const TribalCouncil = Schema.Struct({
  id: TribalCouncilId,
  number: PositiveInt,
  episodeId: EpisodeId,
  day: Schema.NullOr(PositiveInt),
  tribeIds: Schema.Array(TribeId),
  votes: Schema.Array(Vote),
});

export interface TribalCouncil extends Schema.Schema.Type<typeof TribalCouncil> {}

// Closed set of departure kinds (#51, #47, #59); an unmodelled departure fails validation rather than using "other".
export const ExitKind = Schema.Literals([
  "voted_out",
  "rock_draw",
  "fire_making",
  "medevac",
  "quit",
  "removed",
  "past_votes",
  "tiebreaker_challenge",
  "coin_flip",
  "default",
  "unpicked",
  "duel",
  "return_challenge",
  "switched",
]);

export type ExitKind = typeof ExitKind.Type;

// An Appearance's departure (#6). `order` is across the Season, copied from the source, never inferred.
export const Exit = Schema.Struct({
  id: ExitId,
  appearanceId: AppearanceId,
  order: PositiveInt,
  kind: ExitKind,
  episodeId: EpisodeId,
  day: Schema.NullOr(PositiveInt),
  tribalCouncilId: Schema.NullOr(TribalCouncilId),
});

export interface Exit extends Schema.Schema.Type<typeof Exit> {}
