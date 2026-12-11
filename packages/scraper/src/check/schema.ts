import { NonNegativeInt, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { AcknowledgementSubject } from "../overrides/schema.ts";

export const InternalCheckName = Schema.Literals([
  "cast_finish_vs_exits",
  "cast_status_vs_side_events",
  "epguide_vs_votetable_departures",
  "votes_against_vs_votes",
  "finish_vs_jury_votes",
  "premiere_date_vs_first_episode",
  "finale_date_vs_last_episode",
  "day_count_vs_last_finish_day",
  "ftc_day_vs_finalist_finish_day",
  "infobox_survivors_vs_cast_count",
  "infobox_episodes_vs_episode_count",
]);

export type InternalCheckName = typeof InternalCheckName.Type;

// The survivoR cross-check (#46, #69): one name per compared fact, so an Acknowledgement names one.
export const SurvivoRCheckName = Schema.Literals([
  "survivor_roster",
  "survivor_identity",
  "survivor_exits",
  "survivor_departure_order",
  "survivor_council_ballots",
  "survivor_jury_votes",
  "survivor_phases",
  "survivor_tribe_memberships",
  "survivor_cast_size",
  "survivor_winner",
  "survivor_premiere_date",
  "survivor_finale_date",
  "survivor_episodes",
  "survivor_birth_date",
]);

export type SurvivoRCheckName = typeof SurvivoRCheckName.Type;

export const WikiFindingSource = Schema.Struct({
  kind: Schema.tag("wiki"),
  page: Schema.NonEmptyString,
  revId: PositiveInt,
  cell: Schema.NonEmptyString,
});

export interface WikiFindingSource extends Schema.Schema.Type<typeof WikiFindingSource> {}

// Rows are indexes into the table's JSON array at `sha`; empty when survivoR has no row for the fact.
export const SurvivoRFindingSource = Schema.Struct({
  kind: Schema.tag("survivor"),
  table: Schema.NonEmptyString,
  sha: Schema.NonEmptyString,
  rows: Schema.Array(NonNegativeInt),
});

export interface SurvivoRFindingSource extends Schema.Schema.Type<typeof SurvivoRFindingSource> {}

export const FindingSource = Schema.Union([WikiFindingSource, SurvivoRFindingSource]).pipe(
  Schema.toTaggedUnion("kind"),
);

export type FindingSource = typeof FindingSource.Type;

export const CheckFinding = Schema.Struct({
  kind: Schema.tag("finding"),
  check: Schema.NonEmptyString,
  subject: AcknowledgementSubject,
  fact: Schema.NonEmptyString,
  ours: Schema.Json,
  other: Schema.Json,
  oursSource: FindingSource,
  otherSource: FindingSource,
});

export interface CheckFinding extends Schema.Schema.Type<typeof CheckFinding> {}

// survivoR data the check can't read (a `result` or `tribe_status` the lookups don't know). Blocks
// its Season until the lookup is extended; an Acknowledgement can't silence it.
export const SurvivoRIssue = Schema.Struct({
  kind: Schema.tag("survivor"),
  errorKind: Schema.NonEmptyString,
  table: Schema.NonEmptyString,
  sha: Schema.NonEmptyString,
  rows: Schema.Array(NonNegativeInt),
  detail: Schema.String,
});

export interface SurvivoRIssue extends Schema.Schema.Type<typeof SurvivoRIssue> {}

const formatRows = (rows: ReadonlyArray<number>): string =>
  rows.length === 0 ? "no row" : `${rows.length === 1 ? "row" : "rows"} ${rows.join(", ")}`;

export const formatSurvivoRLocation = (location: {
  readonly table: string;
  readonly sha: string;
  readonly rows: ReadonlyArray<number>;
}): string =>
  `survivoR ${location.table} @ ${location.sha.slice(0, 7)}, ${formatRows(location.rows)}`;

export const formatFindingSource = (source: FindingSource): string => {
  switch (source.kind) {
    case "wiki":
      return `${source.page} @ rev ${source.revId}, ${source.cell}`;

    case "survivor":
      return formatSurvivoRLocation(source);
  }
};
