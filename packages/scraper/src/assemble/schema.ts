import {
  CalendarDate,
  Castaway,
  DatasetViolation,
  DerivedSeasonDataset,
  NonNegativeInt,
  PositiveInt,
  SeasonDataset,
} from "@outwit/domain";
import { Schema } from "effect";
import { CheckFinding, SurvivoRIssue } from "../check/schema.ts";

export const CastawayFact = Schema.Struct({
  wikiPageId: PositiveInt,
  name: Schema.NonEmptyString,
  birthDate: Schema.NullOr(CalendarDate),
  revId: PositiveInt,
});

export interface CastawayFact extends Schema.Schema.Type<typeof CastawayFact> {}

export const SourceIssueStage = Schema.Literals([
  "fetch",
  "extract",
  "link",
  "override",
  "assemble",
  "id_match",
  "check",
]);

export type SourceIssueStage = typeof SourceIssueStage.Type;

export const SourceIssue = Schema.Struct({
  kind: Schema.tag("source"),
  stage: SourceIssueStage,
  errorKind: Schema.NonEmptyString,
  page: Schema.NonEmptyString,
  revId: PositiveInt,
  cell: Schema.NonEmptyString,
  detail: Schema.String,
});

export interface SourceIssue extends Schema.Schema.Type<typeof SourceIssue> {}

export const ValidationIssue = Schema.Struct({
  kind: Schema.tag("validation"),
  path: Schema.String,
  message: Schema.String,
});

export interface ValidationIssue extends Schema.Schema.Type<typeof ValidationIssue> {}

export const SeasonIssue = Schema.Union([
  SourceIssue,
  ValidationIssue,
  CheckFinding,
  SurvivoRIssue,
]).pipe(Schema.toTaggedUnion("kind"));

export type SeasonIssue = typeof SeasonIssue.Type;

// `airing_season`: the Season has no Final Tribal Council yet; the notice says what that leaves out.
export const SeasonNoticeKind = Schema.Literals(["billed_name_fallback", "airing_season"]);

export type SeasonNoticeKind = typeof SeasonNoticeKind.Type;

export const SeasonNotice = Schema.Struct({
  kind: SeasonNoticeKind,
  page: Schema.NonEmptyString,
  revId: PositiveInt,
  detail: Schema.String,
});

export interface SeasonNotice extends Schema.Schema.Type<typeof SeasonNotice> {}

export const AssembledSeason = Schema.Struct({
  castaways: Schema.Array(Castaway),
  season: SeasonDataset,
  notices: Schema.Array(SeasonNotice),
});

export interface AssembledSeason extends Schema.Schema.Type<typeof AssembledSeason> {}

export const SeasonPipelineResult = Schema.Union([
  Schema.Struct({
    status: Schema.tag("published"),
    season: SeasonDataset,
    castaways: Schema.Array(Castaway),
    derivedSeason: DerivedSeasonDataset,
    notices: Schema.Array(SeasonNotice),
    // survivoR's last Episode of this Season (0 when it has none): later Episodes went unchecked.
    survivorCheckedThroughEpisode: NonNegativeInt,
  }),
  Schema.Struct({
    status: Schema.tag("blocked"),
    seasonNumber: PositiveInt,
    issues: Schema.NonEmptyArray(SeasonIssue),
  }),
]).pipe(Schema.toTaggedUnion("status"));

export type SeasonPipelineResult = typeof SeasonPipelineResult.Type;

export const violationToIssue = (violation: DatasetViolation): ValidationIssue =>
  ValidationIssue.make({
    path: violation.path,
    message: violation.message,
  });
