import {
  AppearanceId,
  CastawayId,
  EpisodeId,
  ExitId,
  ExitKind,
  PhaseId,
  PhaseKind,
  PositiveInt,
  ReturnId,
  ReturnKind,
  SeasonId,
  TribalCouncilId,
  TribeId,
} from "@outwit/domain";
import { Schema } from "effect";

// Compact references to other resources (#7). Every route embeds these, never its own variant.

export const SeasonSummary = Schema.Struct({
  id: SeasonId,
  number: PositiveInt,
  // The Season's title; `null` for numbered-only Seasons.
  title: Schema.NullOr(Schema.String),
}).annotate({ identifier: "SeasonSummary" });

export interface SeasonSummary extends Schema.Schema.Type<typeof SeasonSummary> {}

export const CastawaySummary = Schema.Struct({
  id: CastawayId,
  name: Schema.String,
}).annotate({ identifier: "CastawaySummary" });

export interface CastawaySummary extends Schema.Schema.Type<typeof CastawaySummary> {}

export const AppearanceSummary = Schema.Struct({
  id: AppearanceId,
  castawayId: CastawayId,
  billedName: Schema.String,
}).annotate({ identifier: "AppearanceSummary" });

export interface AppearanceSummary extends Schema.Schema.Type<typeof AppearanceSummary> {}

export const EpisodeSummary = Schema.Struct({
  id: EpisodeId,
  number: PositiveInt,
  title: Schema.NullOr(Schema.String),
}).annotate({ identifier: "EpisodeSummary" });

export interface EpisodeSummary extends Schema.Schema.Type<typeof EpisodeSummary> {}

export const TribeSummary = Schema.Struct({
  id: TribeId,
  name: Schema.String,
}).annotate({ identifier: "TribeSummary" });

export interface TribeSummary extends Schema.Schema.Type<typeof TribeSummary> {}

export const TribalCouncilSummary = Schema.Struct({
  id: TribalCouncilId,
  number: PositiveInt,
}).annotate({ identifier: "TribalCouncilSummary" });

export interface TribalCouncilSummary extends Schema.Schema.Type<typeof TribalCouncilSummary> {}

export const PhaseSummary = Schema.Struct({
  id: PhaseId,
  sequence: PositiveInt,
  kind: PhaseKind,
}).annotate({ identifier: "PhaseSummary" });

export interface PhaseSummary extends Schema.Schema.Type<typeof PhaseSummary> {}

export const ExitSummary = Schema.Struct({
  id: ExitId,
  appearance: AppearanceSummary,
  kind: ExitKind,
  order: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episode: EpisodeSummary,
  tribalCouncil: Schema.NullOr(TribalCouncilSummary),
}).annotate({ identifier: "ExitSummary" });

export interface ExitSummary extends Schema.Schema.Type<typeof ExitSummary> {}

export const ReturnSummary = Schema.Struct({
  id: ReturnId,
  appearance: AppearanceSummary,
  kind: ReturnKind,
  order: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episode: EpisodeSummary,
}).annotate({ identifier: "ReturnSummary" });

export interface ReturnSummary extends Schema.Schema.Type<typeof ReturnSummary> {}

// An Exit or Return embedded under the Appearance it belongs to, so it carries no `appearance`.

export const AppearanceExit = Schema.Struct({
  id: ExitId,
  kind: ExitKind,
  order: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episode: EpisodeSummary,
  tribalCouncil: Schema.NullOr(TribalCouncilSummary),
}).annotate({ identifier: "AppearanceExit" });

export interface AppearanceExit extends Schema.Schema.Type<typeof AppearanceExit> {}

export const AppearanceReturn = Schema.Struct({
  id: ReturnId,
  kind: ReturnKind,
  order: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episode: EpisodeSummary,
}).annotate({ identifier: "AppearanceReturn" });

export interface AppearanceReturn extends Schema.Schema.Type<typeof AppearanceReturn> {}
