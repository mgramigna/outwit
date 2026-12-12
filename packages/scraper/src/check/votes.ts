import type { AppearanceId, Vote } from "@outwit/domain";

export interface ExpandedVoteTarget {
  readonly round: number;
  readonly voterId: AppearanceId | null;
  readonly targetId: AppearanceId;
  readonly nullified: boolean;
}

// A Double Duo ballot is one Vote at Tribal Council. The wiki's Votes Against and
// survivoR's vote_history both record it once per target, even when nullified.
export const expandVotesPerTarget = (
  votes: ReadonlyArray<Vote>,
): ReadonlyArray<ExpandedVoteTarget> => {
  const expanded: Array<ExpandedVoteTarget> = [];

  for (const vote of votes) {
    for (const targetId of vote.targetIds) {
      expanded.push({
        round: vote.round,
        voterId: vote.voterId,
        targetId,
        nullified: vote.nullified,
      });
    }
  }

  return expanded;
};
