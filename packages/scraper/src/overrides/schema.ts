import { CalendarDate, EpisodeKind, ExitKind, NonNegativeInt, PositiveInt } from "@outwit/domain";
import { Result, Schema } from "effect";
import { EpisodeDeparture, FinishBlock, VoteCell, VotedOutCell } from "../extract/schema.ts";

// Shared audit/context fields on every override and acknowledgement entry (ADR 0008).
// `revision` is context only — a revision bump alone never invalidates an entry.
const entryMetaFields = {
  revision: PositiveInt,
  reason: Schema.NonEmptyString,
};

export const CastTribeCellValue = Schema.Struct({
  slug: Schema.NullOr(Schema.NonEmptyString),
  name: Schema.NullOr(Schema.NonEmptyString),
  status: Schema.NullOr(Schema.NonEmptyString),
});

export interface CastTribeCellValue extends Schema.Schema.Type<typeof CastTribeCellValue> {}

// Typed Correction patches, keyed strictly by source keys (never row position or entity IDs).
export const CastCorrectionPatch = Schema.Union([
  Schema.Struct({
    table: Schema.tag("cast"),
    wikiPageId: PositiveInt,
    field: Schema.tag("age"),
    expected: Schema.NullOr(PositiveInt),
    value: Schema.NullOr(PositiveInt),
  }),
  Schema.Struct({
    table: Schema.tag("cast"),
    wikiPageId: PositiveInt,
    field: Schema.tag("hometown"),
    expected: Schema.NullOr(Schema.NonEmptyString),
    value: Schema.NullOr(Schema.NonEmptyString),
  }),
  Schema.Struct({
    table: Schema.tag("cast"),
    wikiPageId: PositiveInt,
    field: Schema.tag("occupation"),
    expected: Schema.NullOr(Schema.NonEmptyString),
    value: Schema.NullOr(Schema.NonEmptyString),
  }),
  Schema.Struct({
    table: Schema.tag("cast"),
    wikiPageId: PositiveInt,
    field: Schema.tag("isReturnee"),
    expected: Schema.Boolean,
    value: Schema.Boolean,
  }),
  Schema.Struct({
    table: Schema.tag("cast"),
    wikiPageId: PositiveInt,
    field: Schema.tag("votesAgainst"),
    expected: Schema.NullOr(NonNegativeInt),
    value: Schema.NullOr(NonNegativeInt),
  }),
  Schema.Struct({
    table: Schema.tag("cast"),
    wikiPageId: PositiveInt,
    field: Schema.tag("finish"),
    expected: Schema.Array(FinishBlock),
    value: Schema.Array(FinishBlock),
  }),
  Schema.Struct({
    table: Schema.tag("cast"),
    wikiPageId: PositiveInt,
    field: Schema.tag("returnStatus"),
    expected: Schema.NullOr(Schema.Array(FinishBlock)),
    value: Schema.NullOr(Schema.Array(FinishBlock)),
  }),
  Schema.Struct({
    table: Schema.tag("cast"),
    wikiPageId: PositiveInt,
    phaseLabel: Schema.NonEmptyString,
    field: Schema.tag("tribe"),
    expected: CastTribeCellValue,
    value: CastTribeCellValue,
  }),
]).pipe(Schema.toTaggedUnion("field"));

export type CastCorrectionPatch = typeof CastCorrectionPatch.Type;

export const EpguideCorrectionPatch = Schema.Union([
  Schema.Struct({
    table: Schema.tag("epguide"),
    episode: PositiveInt,
    field: Schema.tag("title"),
    expected: Schema.NullOr(Schema.NonEmptyString),
    value: Schema.NullOr(Schema.NonEmptyString),
  }),
  Schema.Struct({
    table: Schema.tag("epguide"),
    episode: PositiveInt,
    field: Schema.tag("airDate"),
    expected: Schema.NullOr(Schema.NonEmptyString),
    value: Schema.NullOr(Schema.NonEmptyString),
  }),
  Schema.Struct({
    table: Schema.tag("epguide"),
    episode: PositiveInt,
    field: Schema.tag("kind"),
    expected: EpisodeKind,
    value: EpisodeKind,
  }),
  Schema.Struct({
    table: Schema.tag("epguide"),
    episode: PositiveInt,
    field: Schema.tag("departures"),
    expected: Schema.Array(EpisodeDeparture),
    value: Schema.Array(EpisodeDeparture),
  }),
  Schema.Struct({
    table: Schema.tag("epguide"),
    episode: PositiveInt,
    field: Schema.tag("sideDepartures"),
    expected: Schema.Array(EpisodeDeparture),
    value: Schema.Array(EpisodeDeparture),
  }),
]).pipe(Schema.toTaggedUnion("field"));

export type EpguideCorrectionPatch = typeof EpguideCorrectionPatch.Type;

export const VoteTableCorrectionPatch = Schema.Union([
  Schema.Struct({
    table: Schema.tag("votetable"),
    episode: PositiveInt,
    ordinal: PositiveInt,
    field: Schema.tag("phaseLabel"),
    expected: Schema.String,
    value: Schema.String,
  }),
  Schema.Struct({
    table: Schema.tag("votetable"),
    episode: PositiveInt,
    ordinal: PositiveInt,
    field: Schema.tag("episode"),
    expected: PositiveInt,
    value: PositiveInt,
  }),
  Schema.Struct({
    table: Schema.tag("votetable"),
    episode: PositiveInt,
    ordinal: PositiveInt,
    field: Schema.tag("votedOut"),
    expected: VotedOutCell,
    value: VotedOutCell,
  }),
  Schema.Struct({
    table: Schema.tag("votetable"),
    episode: PositiveInt,
    ordinal: PositiveInt,
    field: Schema.tag("tally"),
    expected: Schema.String,
    value: Schema.String,
  }),
  Schema.Struct({
    table: Schema.tag("votetable"),
    episode: PositiveInt,
    ordinal: PositiveInt,
    voterWikiPageId: PositiveInt,
    ballotOrdinal: Schema.optionalKey(PositiveInt),
    field: Schema.tag("cell"),
    expected: VoteCell,
    value: VoteCell,
  }),
  Schema.Struct({
    table: Schema.tag("votetable"),
    voterWikiPageId: PositiveInt,
    field: Schema.tag("juryCell"),
    expected: VoteCell,
    value: VoteCell,
  }),
]).pipe(Schema.toTaggedUnion("field"));

export type VoteTableCorrectionPatch = typeof VoteTableCorrectionPatch.Type;

export const InfoboxCorrectionPatch = Schema.Union([
  Schema.Struct({
    table: Schema.tag("infobox"),
    field: Schema.tag("location"),
    expected: Schema.NullOr(Schema.NonEmptyString),
    value: Schema.NullOr(Schema.NonEmptyString),
  }),
  Schema.Struct({
    table: Schema.tag("infobox"),
    field: Schema.tag("filmingStart"),
    expected: Schema.NullOr(CalendarDate),
    value: Schema.NullOr(CalendarDate),
  }),
  Schema.Struct({
    table: Schema.tag("infobox"),
    field: Schema.tag("filmingEnd"),
    expected: Schema.NullOr(CalendarDate),
    value: Schema.NullOr(CalendarDate),
  }),
  Schema.Struct({
    table: Schema.tag("infobox"),
    field: Schema.tag("premiereDate"),
    expected: Schema.NullOr(CalendarDate),
    value: Schema.NullOr(CalendarDate),
  }),
  Schema.Struct({
    table: Schema.tag("infobox"),
    field: Schema.tag("finaleDate"),
    expected: Schema.NullOr(CalendarDate),
    value: Schema.NullOr(CalendarDate),
  }),
  Schema.Struct({
    table: Schema.tag("infobox"),
    field: Schema.tag("dayCount"),
    expected: Schema.NullOr(PositiveInt),
    value: Schema.NullOr(PositiveInt),
  }),
  Schema.Struct({
    table: Schema.tag("infobox"),
    field: Schema.tag("survivors"),
    expected: Schema.NullOr(PositiveInt),
    value: Schema.NullOr(PositiveInt),
  }),
  Schema.Struct({
    table: Schema.tag("infobox"),
    field: Schema.tag("episodes"),
    expected: Schema.NullOr(PositiveInt),
    value: Schema.NullOr(PositiveInt),
  }),
]).pipe(Schema.toTaggedUnion("field"));

export type InfoboxCorrectionPatch = typeof InfoboxCorrectionPatch.Type;

export const CastawayCorrectionPatch = Schema.Struct({
  table: Schema.tag("castaway"),
  wikiPageId: PositiveInt,
  field: Schema.tag("birthDate"),
  expected: Schema.NullOr(CalendarDate),
  value: Schema.NullOr(CalendarDate),
});

export interface CastawayCorrectionPatch extends Schema.Schema.Type<
  typeof CastawayCorrectionPatch
> {}

export const CorrectionPatch = Schema.Union([
  CastCorrectionPatch,
  EpguideCorrectionPatch,
  VoteTableCorrectionPatch,
  InfoboxCorrectionPatch,
  CastawayCorrectionPatch,
]);

export type CorrectionPatch = typeof CorrectionPatch.Type;

export const CorrectionOverride = Schema.Struct({
  kind: Schema.tag("correction"),
  patch: CorrectionPatch,
  ...entryMetaFields,
});

export interface CorrectionOverride extends Schema.Schema.Type<typeof CorrectionOverride> {}

// Closed set of Supplements consumed by assemble (ADR 0008, #67).
export const AliasSupplement = Schema.Struct({
  kind: Schema.tag("alias"),
  shortName: Schema.NonEmptyString,
  wikiPageId: PositiveInt,
  ...entryMetaFields,
});

export interface AliasSupplement extends Schema.Schema.Type<typeof AliasSupplement> {}

export const ExitKindSupplement = Schema.Struct({
  kind: Schema.tag("exitKind"),
  wikiPageId: PositiveInt,
  episode: PositiveInt,
  exitKind: ExitKind,
  ...entryMetaFields,
});

export interface ExitKindSupplement extends Schema.Schema.Type<typeof ExitKindSupplement> {}

// A vote-table column, keyed by Episode and its printed Voted Out label (S7's "Outcast Vote"), at
// which castaways already out of the game voted some of themselves back in. Its participants who
// vote again later get `voted_back` Returns, and its ballots are dropped (#48, ADR 0006).
export const VoteBackSupplement = Schema.Struct({
  kind: Schema.tag("voteBack"),
  episode: PositiveInt,
  column: Schema.NonEmptyString,
  ...entryMetaFields,
});

export interface VoteBackSupplement extends Schema.Schema.Type<typeof VoteBackSupplement> {}

// A printed phase label (cast-table tribe column or vote-table phase header) that is out-of-game
// time rather than a Phase, such as S7's "Outcasts Twist" and "Post-Re-Entry" (#48).
export const NotAPhaseSupplement = Schema.Struct({
  kind: Schema.tag("notAPhase"),
  phaseLabel: Schema.NonEmptyString,
  ...entryMetaFields,
});

export interface NotAPhaseSupplement extends Schema.Schema.Type<typeof NotAPhaseSupplement> {}

// A printed phase label (cast-table tribe column and vote-table phase header, a trailing "Tribe" or
// "Tribes" aside) that is a move within the preceding Phase rather than a Phase of its own: each
// Appearance whose Tribe there differs from the preceding column's gets a Tribe Membership in the
// preceding Phase, starting in the Episode of the header's first column (ADR 0002). S27's
// "Post-Swap" column is Laura B. joining Galang on Day 1 after switching with Rupert (#47).
export const MidPhaseMoveSupplement = Schema.Struct({
  kind: Schema.tag("midPhaseMove"),
  phaseLabel: Schema.NonEmptyString,
  ...entryMetaFields,
});

export interface MidPhaseMoveSupplement extends Schema.Schema.Type<typeof MidPhaseMoveSupplement> {}

// Pairs one of this Season's Appearances (by its Castaway's wiki page ID) with a survivoR
// `castaway_id` when name matching can't (Amber Brkich/Mariano). Consumed by the survivoR
// cross-check, which matches every other Appearance by name on every run (#46, #69).
export const SurvivorPairingSupplement = Schema.Struct({
  kind: Schema.tag("survivorPairing"),
  wikiPageId: PositiveInt,
  survivorId: Schema.String.check(Schema.isPattern(/^US\d+$/)),
  ...entryMetaFields,
});

export interface SurvivorPairingSupplement extends Schema.Schema.Type<
  typeof SurvivorPairingSupplement
> {}

// Nullable personal facts eligible for takedown without restating the removed value (#53, #67).
export const NullFieldName = Schema.Literals(["birthDate", "age", "hometown", "occupation"]);

export type NullFieldName = typeof NullFieldName.Type;

export const NullFieldSupplement = Schema.Struct({
  kind: Schema.tag("nullField"),
  wikiPageId: PositiveInt,
  field: NullFieldName,
  ...entryMetaFields,
});

export interface NullFieldSupplement extends Schema.Schema.Type<typeof NullFieldSupplement> {}

export const SupplementOverride = Schema.Union([
  AliasSupplement,
  ExitKindSupplement,
  NullFieldSupplement,
  VoteBackSupplement,
  NotAPhaseSupplement,
  MidPhaseMoveSupplement,
  SurvivorPairingSupplement,
]).pipe(Schema.toTaggedUnion("kind"));

export type SupplementOverride = typeof SupplementOverride.Type;

export const SeasonOverride = Schema.Union([
  CorrectionOverride,
  AliasSupplement,
  ExitKindSupplement,
  NullFieldSupplement,
  VoteBackSupplement,
  NotAPhaseSupplement,
  MidPhaseMoveSupplement,
  SurvivorPairingSupplement,
]).pipe(Schema.toTaggedUnion("kind"));

export type SeasonOverride = typeof SeasonOverride.Type;

// Source-keyed subjects for cross-check Acknowledgements (decoded here, consumed in #68).
export const AcknowledgementSubject = Schema.Union([
  Schema.Struct({ kind: Schema.tag("season") }),
  Schema.Struct({ kind: Schema.tag("castaway"), wikiPageId: PositiveInt }),
  Schema.Struct({ kind: Schema.tag("episode"), episode: PositiveInt }),
  Schema.Struct({
    kind: Schema.tag("tribalCouncil"),
    episode: PositiveInt,
    ordinal: PositiveInt,
  }),
  Schema.Struct({ kind: Schema.tag("phase"), phaseLabel: Schema.NonEmptyString }),
  Schema.Struct({ kind: Schema.tag("tribe"), tribeLabel: Schema.NonEmptyString }),
  Schema.Struct({
    kind: Schema.tag("membership"),
    wikiPageId: PositiveInt,
    phaseLabel: Schema.NonEmptyString,
  }),
]).pipe(Schema.toTaggedUnion("kind"));

export type AcknowledgementSubject = typeof AcknowledgementSubject.Type;

export const Acknowledgement = Schema.Struct({
  check: Schema.NonEmptyString,
  subject: AcknowledgementSubject,
  ours: Schema.Json,
  other: Schema.Json,
  ...entryMetaFields,
});

export interface Acknowledgement extends Schema.Schema.Type<typeof Acknowledgement> {}

// Wire format for packages/scraper/overrides/<n>.json.
export const SeasonOverridesFile = Schema.Struct({
  overrides: Schema.optionalKey(Schema.Array(SeasonOverride)),
  acknowledgements: Schema.optionalKey(Schema.Array(Acknowledgement)),
});

export interface SeasonOverridesFile extends Schema.Schema.Type<typeof SeasonOverridesFile> {}

// Normalized overrides payload passed through the Season pipeline.
export const SeasonOverrides = Schema.Struct({
  overrides: Schema.Array(SeasonOverride),
  acknowledgements: Schema.Array(Acknowledgement),
});

export interface SeasonOverrides extends Schema.Schema.Type<typeof SeasonOverrides> {}

export const emptySeasonOverrides: SeasonOverrides = SeasonOverrides.make({
  overrides: [],
  acknowledgements: [],
});

const SeasonOverridesFileFromJson = Schema.fromJsonString(SeasonOverridesFile);

const STRICT_DECODE_OPTIONS = {
  errors: "all",
  onExcessProperty: "error",
} as const;

const normalizeOverridesFile = (file: SeasonOverridesFile): SeasonOverrides =>
  SeasonOverrides.make({
    overrides: file.overrides ?? [],
    acknowledgements: file.acknowledgements ?? [],
  });

export const decodeSeasonOverridesJson = (
  rawJson: string,
): Result.Result<SeasonOverrides, Schema.SchemaError> =>
  Result.map(
    Schema.decodeResult(SeasonOverridesFileFromJson)(rawJson, STRICT_DECODE_OPTIONS),
    normalizeOverridesFile,
  );

export const formatCorrectionKey = (patch: CorrectionPatch): string => {
  switch (patch.table) {
    case "cast":
      return patch.field === "tribe"
        ? `correction:cast:wikiPageId=${patch.wikiPageId}:phase="${patch.phaseLabel}":tribe`
        : `correction:cast:wikiPageId=${patch.wikiPageId}:${patch.field}`;

    case "epguide":
      return `correction:epguide:ep=${patch.episode}:${patch.field}`;

    case "votetable":
      switch (patch.field) {
        case "cell": {
          const ballotSuffix =
            patch.ballotOrdinal === undefined ? "" : `:ballot=${patch.ballotOrdinal}`;

          return `correction:votetable:ep=${patch.episode},ord=${patch.ordinal}:voter=${patch.voterWikiPageId}${ballotSuffix}:cell`;
        }

        case "juryCell":
          return `correction:votetable:jury:voter=${patch.voterWikiPageId}:juryCell`;

        default:
          return `correction:votetable:ep=${patch.episode},ord=${patch.ordinal}:${patch.field}`;
      }

    case "infobox":
      return `correction:infobox:${patch.field}`;

    case "castaway":
      return `correction:castaway:wikiPageId=${patch.wikiPageId}:${patch.field}`;
  }
};

export const formatSupplementKey = (supplement: SupplementOverride): string => {
  switch (supplement.kind) {
    case "alias":
      return `supplement:alias:"${supplement.shortName}"->wikiPageId=${supplement.wikiPageId}`;

    case "exitKind":
      return `supplement:exitKind:wikiPageId=${supplement.wikiPageId}:ep=${supplement.episode}`;

    case "nullField":
      return `supplement:nullField:wikiPageId=${supplement.wikiPageId}:${supplement.field}`;

    case "voteBack":
      return `supplement:voteBack:ep=${supplement.episode}:${JSON.stringify(supplement.column)}`;

    case "notAPhase":
      return `supplement:notAPhase:${JSON.stringify(supplement.phaseLabel)}`;

    case "midPhaseMove":
      return `supplement:midPhaseMove:${JSON.stringify(supplement.phaseLabel)}`;

    case "survivorPairing":
      return `supplement:survivorPairing:wikiPageId=${supplement.wikiPageId}->${supplement.survivorId}`;
  }
};

export const formatAcknowledgementSubject = (subject: AcknowledgementSubject): string => {
  switch (subject.kind) {
    case "season":
      return "season";

    case "castaway":
      return `castaway:wikiPageId=${subject.wikiPageId}`;

    case "episode":
      return `episode:ep=${subject.episode}`;

    case "tribalCouncil":
      return `tribalCouncil:ep=${subject.episode},ord=${subject.ordinal}`;

    case "phase":
      return `phase:${JSON.stringify(subject.phaseLabel)}`;

    case "tribe":
      return `tribe:${JSON.stringify(subject.tribeLabel)}`;

    case "membership":
      return `membership:wikiPageId=${subject.wikiPageId}:phase=${JSON.stringify(subject.phaseLabel)}`;
  }
};

export const formatAcknowledgementKey = (ack: Pick<Acknowledgement, "check" | "subject">): string =>
  `acknowledgement:${ack.check}:${formatAcknowledgementSubject(ack.subject)}`;
