import { NonNegativeInt, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";

// survivoR (github.com/doehm/survivoR) is a cross-check, never a source (#41, #46). Its JSON tables
// are read at a commit SHA recorded in each Season manifest and cached locally, never committed.

export const SurvivoRSha = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/));

export type SurvivoRSha = typeof SurvivoRSha.Type;

export const SURVIVOR_TABLE_NAMES = [
  "season_summary",
  "episodes",
  "castaways",
  "castaway_details",
  "boot_order",
  "vote_history",
  "jury_votes",
  "tribe_mapping",
] as const;

export const SurvivoRTableName = Schema.Literals(SURVIVOR_TABLE_NAMES);

export type SurvivoRTableName = typeof SurvivoRTableName.Type;

// Raw rows, one Schema per table. R's `NA` is an omitted key, so a column that can be `NA` is an
// optional key. Only the columns the check reads are listed; the rest are ignored. Every table but
// `castaway_details` mixes US rows with other versions, which are filtered out before decoding.

export const SurvivoRSeasonSummaryRow = Schema.Struct({
  season: PositiveInt,
  n_cast: Schema.optionalKey(NonNegativeInt),
  winner_id: Schema.optionalKey(Schema.NonEmptyString),
});

export interface SurvivoRSeasonSummaryRow extends Schema.Schema.Type<
  typeof SurvivoRSeasonSummaryRow
> {}

export const SurvivoREpisodeRow = Schema.Struct({
  season: PositiveInt,
  episode: NonNegativeInt,
  episode_title: Schema.optionalKey(Schema.String),
  episode_date: Schema.optionalKey(Schema.String),
  episode_label: Schema.optionalKey(Schema.String),
});

export interface SurvivoREpisodeRow extends Schema.Schema.Type<typeof SurvivoREpisodeRow> {}

export const SurvivoRCastawayRow = Schema.Struct({
  season: PositiveInt,
  castaway_id: Schema.NonEmptyString,
  full_name: Schema.optionalKey(Schema.String),
  castaway: Schema.optionalKey(Schema.String),
});

export interface SurvivoRCastawayRow extends Schema.Schema.Type<typeof SurvivoRCastawayRow> {}

export const SurvivoRCastawayDetailsRow = Schema.Struct({
  castaway_id: Schema.NonEmptyString,
  date_of_birth: Schema.optionalKey(Schema.String),
});

export interface SurvivoRCastawayDetailsRow extends Schema.Schema.Type<
  typeof SurvivoRCastawayDetailsRow
> {}

export const SurvivoRBootOrderRow = Schema.Struct({
  season: PositiveInt,
  castaway_id: Schema.NonEmptyString,
  order: PositiveInt,
  episode: NonNegativeInt,
  day: Schema.optionalKey(NonNegativeInt),
  result: Schema.String,
});

export interface SurvivoRBootOrderRow extends Schema.Schema.Type<typeof SurvivoRBootOrderRow> {}

export const SurvivoRVoteHistoryRow = Schema.Struct({
  season: PositiveInt,
  episode: NonNegativeInt,
  day: Schema.optionalKey(NonNegativeInt),
  castaway_id: Schema.NonEmptyString,
  // Omitted when the row records no ballot (a lost vote, a rock draw, a fire-making challenge, …).
  vote_id: Schema.optionalKey(Schema.NonEmptyString),
  vote_order: PositiveInt,
  nullified: Schema.Boolean,
  // The boot this row belongs to; a council that produced two boots spans two orders. Usually its
  // `order` in `boot_order`, but the two tables can number a boot differently.
  order: PositiveInt,
  voted_out_id: Schema.optionalKey(Schema.NonEmptyString),
  vote_event: Schema.optionalKey(Schema.String),
  vote_event_outcome: Schema.optionalKey(Schema.String),
});

export interface SurvivoRVoteHistoryRow extends Schema.Schema.Type<typeof SurvivoRVoteHistoryRow> {}

export const SurvivoRJuryVoteRow = Schema.Struct({
  season: PositiveInt,
  castaway_id: Schema.NonEmptyString,
  finalist_id: Schema.optionalKey(Schema.NonEmptyString),
  // A juror × finalist cross product: 1 marks the finalist the juror voted for.
  vote: Schema.optionalKey(Schema.Int),
});

export interface SurvivoRJuryVoteRow extends Schema.Schema.Type<typeof SurvivoRJuryVoteRow> {}

export const SurvivoRTribeMappingRow = Schema.Struct({
  season: PositiveInt,
  episode: NonNegativeInt,
  day: Schema.optionalKey(NonNegativeInt),
  castaway_id: Schema.NonEmptyString,
  tribe: Schema.String,
  tribe_status: Schema.String,
});

export interface SurvivoRTribeMappingRow extends Schema.Schema.Type<
  typeof SurvivoRTribeMappingRow
> {}

// A decoded row paired with its index in the table's JSON array, so a finding can name the row.
export interface SurvivoRIndexedRow<A> {
  readonly row: number;
  readonly value: A;
}

// Every table's US rows at one SHA.
export interface SurvivoRTables {
  readonly sha: SurvivoRSha;
  readonly seasonSummary: ReadonlyArray<SurvivoRIndexedRow<SurvivoRSeasonSummaryRow>>;
  readonly episodes: ReadonlyArray<SurvivoRIndexedRow<SurvivoREpisodeRow>>;
  readonly castaways: ReadonlyArray<SurvivoRIndexedRow<SurvivoRCastawayRow>>;
  readonly castawayDetails: ReadonlyArray<SurvivoRIndexedRow<SurvivoRCastawayDetailsRow>>;
  readonly bootOrder: ReadonlyArray<SurvivoRIndexedRow<SurvivoRBootOrderRow>>;
  readonly voteHistory: ReadonlyArray<SurvivoRIndexedRow<SurvivoRVoteHistoryRow>>;
  readonly juryVotes: ReadonlyArray<SurvivoRIndexedRow<SurvivoRJuryVoteRow>>;
  readonly tribeMapping: ReadonlyArray<SurvivoRIndexedRow<SurvivoRTribeMappingRow>>;
}

// One Season of survivoR, normalised onto our vocabulary: the Season pipeline's survivoR input.
// Every entry keeps `row`, its index in the source table, for findings.

export const SurvivoRSeasonSummary = Schema.Struct({
  castSize: Schema.NullOr(NonNegativeInt),
  winnerId: Schema.NullOr(Schema.NonEmptyString),
  row: NonNegativeInt,
});

export interface SurvivoRSeasonSummary extends Schema.Schema.Type<typeof SurvivoRSeasonSummary> {}

export const SurvivoREpisode = Schema.Struct({
  episode: NonNegativeInt,
  title: Schema.NullOr(Schema.String),
  airDate: Schema.NullOr(Schema.String),
  row: NonNegativeInt,
});

export interface SurvivoREpisode extends Schema.Schema.Type<typeof SurvivoREpisode> {}

export const SurvivoRCastaway = Schema.Struct({
  castawayId: Schema.NonEmptyString,
  fullName: Schema.NullOr(Schema.String),
  shortName: Schema.NullOr(Schema.String),
  birthDate: Schema.NullOr(Schema.String),
  row: NonNegativeInt,
  // Row in `castaway_details`, when it has one.
  detailsRow: Schema.NullOr(NonNegativeInt),
});

export interface SurvivoRCastaway extends Schema.Schema.Type<typeof SurvivoRCastaway> {}

export const SurvivoRBoot = Schema.Struct({
  castawayId: Schema.NonEmptyString,
  order: PositiveInt,
  episode: NonNegativeInt,
  day: Schema.NullOr(NonNegativeInt),
  result: Schema.String,
  // The `vote_event` of this castaway's own `vote_history` row at this boot when that row says it
  // was eliminated or lost (a rock draw, a countback, a coin flip, …); `null` otherwise.
  eliminationEvent: Schema.NullOr(Schema.String),
  row: NonNegativeInt,
});

export interface SurvivoRBoot extends Schema.Schema.Type<typeof SurvivoRBoot> {}

// One `vote_history` row that records a ballot. A Double Duo pair ballot is one row per target.
export const SurvivoRBallot = Schema.Struct({
  voterId: Schema.NonEmptyString,
  targetId: Schema.NonEmptyString,
  round: PositiveInt,
  nullified: Schema.Boolean,
  // The `order` of the boot this ballot belongs to, as `boot_order` numbers it.
  order: PositiveInt,
  episode: NonNegativeInt,
  row: NonNegativeInt,
});

export interface SurvivoRBallot extends Schema.Schema.Type<typeof SurvivoRBallot> {}

export const SurvivoRJuryVote = Schema.Struct({
  jurorId: Schema.NonEmptyString,
  finalistId: Schema.NonEmptyString,
  row: NonNegativeInt,
});

export interface SurvivoRJuryVote extends Schema.Schema.Type<typeof SurvivoRJuryVote> {}

export const SurvivoRTribeSnapshot = Schema.Struct({
  castawayId: Schema.NonEmptyString,
  episode: NonNegativeInt,
  tribe: Schema.String,
  status: Schema.String,
  row: NonNegativeInt,
});

export interface SurvivoRTribeSnapshot extends Schema.Schema.Type<typeof SurvivoRTribeSnapshot> {}

export const SurvivoRCastawaySeasons = Schema.Struct({
  castawayId: Schema.NonEmptyString,
  seasons: Schema.Array(PositiveInt),
});

export interface SurvivoRCastawaySeasons extends Schema.Schema.Type<
  typeof SurvivoRCastawaySeasons
> {}

export const SurvivoRSeason = Schema.Struct({
  season: PositiveInt,
  sha: SurvivoRSha,
  summary: Schema.NullOr(SurvivoRSeasonSummary),
  // Reunion rows are dropped: a reunion-only broadcast is not an Episode.
  episodes: Schema.Array(SurvivoREpisode),
  castaways: Schema.Array(SurvivoRCastaway),
  boots: Schema.Array(SurvivoRBoot),
  ballots: Schema.Array(SurvivoRBallot),
  juryVotes: Schema.Array(SurvivoRJuryVote),
  tribeSnapshots: Schema.Array(SurvivoRTribeSnapshot),
  // Every US Season each of this Season's castaways appears in, for the identity check.
  castawaySeasons: Schema.Array(SurvivoRCastawaySeasons),
  // Every US Season survivoR has a cast for.
  coveredSeasons: Schema.Array(PositiveInt),
});

export interface SurvivoRSeason extends Schema.Schema.Type<typeof SurvivoRSeason> {}
