import type { AppearanceId, Vote } from "@outwit/domain";

export interface ExpandedVoteTarget {
  readonly round: number;
  readonly voterId: AppearanceId | null;
  readonly targetId: AppearanceId;
  readonly nullified: boolean;
}

// Pair-ballot convention for Double Duo councils (#51, #73):
//
// In our dataset, a Double Duo ballot is one Vote with both pair members in `targetIds` (length 2)
// so per-council ballot counts and vote-table tallies (e.g. "10-1-1") count each ballot once.
//
// Both the Survivor wiki's cast-table "Votes Against" column and survivoR's scalar `vote_history`
// table (one row per `(voter, target)` across the council's two boot orders) tally a pair ballot
// once against each member of the pair:
// - `expandVotesPerTarget` maps each Vote to one `(round, voterId, targetId, nullified)` entry per
//   target in `vote.targetIds` (1 for a solo ballot, 2 for a pair ballot) for per-target tallies
//   and for the survivoR per-council ballot comparison (#69).
// - `countNonNullifiedVotesAgainst` credits +1 Vote Against to each member of `vote.targetIds` on
//   every non-nullified Vote (and 0 to both members when `vote.nullified` is true), matching the
//   wiki's Votes Against column without an Acknowledgement.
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
