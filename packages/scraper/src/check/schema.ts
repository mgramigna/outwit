import { PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { AcknowledgementSubject } from "../overrides/schema.ts";

export const InternalCheckName = Schema.Literals([
  "cast_finish_vs_exits",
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

export const WikiFindingSource = Schema.Struct({
  kind: Schema.tag("wiki"),
  page: Schema.NonEmptyString,
  revId: PositiveInt,
  cell: Schema.NonEmptyString,
});

export interface WikiFindingSource extends Schema.Schema.Type<typeof WikiFindingSource> {}

// Tagged union so #69 (survivoR cross-checks) can add a survivoR table/row origin alongside wiki origins.
export const FindingSource = Schema.Union([WikiFindingSource]).pipe(Schema.toTaggedUnion("kind"));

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

export const formatFindingSource = (source: FindingSource): string =>
  `${source.page} @ rev ${source.revId}, ${source.cell}`;
