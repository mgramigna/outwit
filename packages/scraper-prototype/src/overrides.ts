// PROTOTYPE (#44): committed, per-Season overrides. Only what the tables can't say; a general pattern is a parser fix.
import type { Overrides } from "./assemble.ts";

export const OVERRIDES: Readonly<Record<number, Overrides>> = {
  7: {
    // The vote table has no "Post-Re-Entry" phase columns: Burton and Lillian re-enter in Episode 8, the same
    // Episode the tribes merge (#40).
    phaseStarts: { "Post-Re-Entry": 8 },
    // The Outcasts' vote-back: a council of exited castaways with no Exit (#48).
    councilMarkers: ["Outcast Vote"],
  },
};
