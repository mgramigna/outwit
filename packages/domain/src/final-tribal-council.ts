import { Schema } from "effect";
import { AppearanceId, EpisodeId, FinalTribalCouncilId, JuryVoteId } from "./ids.ts";
import { PositiveInt } from "./primitives.ts";

// One Juror's vote for a Finalist (ADR 0003).
export const JuryVote = Schema.Struct({
  id: JuryVoteId,
  jurorId: AppearanceId,
  finalistId: AppearanceId,
});

export interface JuryVote extends Schema.Schema.Type<typeof JuryVote> {}

// The closing council (ADR 0003): explicit Winner, Jury Votes nested.
export const FinalTribalCouncil = Schema.Struct({
  id: FinalTribalCouncilId,
  episodeId: EpisodeId,
  day: Schema.NullOr(PositiveInt),
  winnerId: AppearanceId,
  juryVotes: Schema.Array(JuryVote),
});

export interface FinalTribalCouncil extends Schema.Schema.Type<typeof FinalTribalCouncil> {}
