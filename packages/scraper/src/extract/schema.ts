import { CalendarDate, EpisodeKind, NonNegativeInt, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";

export const PageSource = Schema.Struct({
  page: Schema.NonEmptyString,
  revId: PositiveInt,
});

export interface PageSource extends Schema.Schema.Type<typeof PageSource> {}

export const FinishEvent = Schema.Union([
  Schema.Struct({
    kind: Schema.tag("voted_out"),
    ordinal: Schema.NullOr(PositiveInt),
  }),
  Schema.Struct({
    kind: Schema.tag("eliminated"),
    ordinal: Schema.NullOr(PositiveInt),
  }),
  Schema.Struct({ kind: Schema.tag("quit") }),
  Schema.Struct({ kind: Schema.tag("evacuated") }),
  Schema.Struct({ kind: Schema.tag("ejected") }),
  Schema.Struct({ kind: Schema.tag("sole_survivor") }),
  Schema.Struct({
    kind: Schema.tag("runner_up"),
    place: Schema.Literals([2, 3]),
  }),
  Schema.Struct({ kind: Schema.tag("jury_vote") }),
  // An episode-guide departure cell naming castaways who came back into the game (S7's vote-back).
  Schema.Struct({ kind: Schema.tag("returned") }),
  // "1st Returnee": back in the game from Redemption Island or the Edge of Extinction.
  Schema.Struct({
    kind: Schema.tag("returnee"),
    ordinal: Schema.NullOr(PositiveInt),
  }),
  // "Switched" (S27 Rupert and Laura B.'s Day 1 swap); `partner` is the "Switched with <name>" name.
  Schema.Struct({
    kind: Schema.tag("switched"),
    partner: Schema.NullOr(Schema.NonEmptyString),
  }),
  // "Removed from Jury" on a return (S38 Chris, S40 Natalie) is not represented (ADR 0006).
  Schema.Struct({ kind: Schema.tag("removed_from_jury") }),
  // "Withdrew from Jury" (S51 Brady, voted out and then leaving instead of serving): jury changes
  // are out of scope (#54), so the line is read but not represented.
  Schema.Struct({ kind: Schema.tag("withdrew_from_jury") }),
]).pipe(Schema.toTaggedUnion("kind"));

export type FinishEvent = typeof FinishEvent.Type;

export const FinishBlock = Schema.Struct({
  events: Schema.Array(FinishEvent),
  juryOrdinal: Schema.NullOr(PositiveInt),
  day: Schema.NullOr(PositiveInt),
  raw: Schema.NonEmptyString,
});

export interface FinishBlock extends Schema.Schema.Type<typeof FinishBlock> {}

export const CastTribeCell = Schema.Struct({
  phaseLabel: Schema.NonEmptyString,
  slug: Schema.NullOr(Schema.NonEmptyString),
  name: Schema.NullOr(Schema.NonEmptyString),
  status: Schema.NullOr(Schema.NonEmptyString),
});

export interface CastTribeCell extends Schema.Schema.Type<typeof CastTribeCell> {}

export const CastLink = Schema.Struct({
  row: PositiveInt,
  col: NonNegativeInt,
  cell: Schema.NonEmptyString,
  link: Schema.NonEmptyString,
});

export interface CastLink extends Schema.Schema.Type<typeof CastLink> {}

export const CastawayInfobox = Schema.Struct({
  birthDate: Schema.NullOr(CalendarDate),
});

export interface CastawayInfobox extends Schema.Schema.Type<typeof CastawayInfobox> {}

export const SeasonInfobox = Schema.Struct({
  location: Schema.NullOr(Schema.NonEmptyString),
  filmingStart: Schema.NullOr(CalendarDate),
  filmingEnd: Schema.NullOr(CalendarDate),
  premiereDate: Schema.NullOr(CalendarDate),
  finaleDate: Schema.NullOr(CalendarDate),
  dayCount: Schema.NullOr(PositiveInt),
  survivors: Schema.NullOr(PositiveInt),
  episodes: Schema.NullOr(PositiveInt),
});

export interface SeasonInfobox extends Schema.Schema.Type<typeof SeasonInfobox> {}

export const CastRow = Schema.Struct({
  row: PositiveInt,
  page: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  age: Schema.NullOr(PositiveInt),
  hometown: Schema.NullOr(Schema.NonEmptyString),
  occupation: Schema.NullOr(Schema.NonEmptyString),
  isReturnee: Schema.Boolean,
  tribes: Schema.Array(CastTribeCell),
  finish: Schema.Array(FinishBlock),
  returnStatus: Schema.NullOr(Schema.Array(FinishBlock)),
  votesAgainst: Schema.NullOr(NonNegativeInt),
});

export interface CastRow extends Schema.Schema.Type<typeof CastRow> {}

// Where an episode guide's side columns (`sideDepartures`) place an event out of the game.
export const SidePlace = Schema.Literals(["redemption_island", "edge_of_extinction"]);

export type SidePlace = typeof SidePlace.Type;

export const EpisodeDeparture = Schema.Struct({
  names: Schema.NonEmptyArray(Schema.NonEmptyString),
  pages: Schema.NonEmptyArray(Schema.NullOr(Schema.NonEmptyString)),
  rounds: Schema.Array(Schema.NonEmptyString),
  tribeKey: Schema.NullOr(Schema.NonEmptyString),
  finish: Schema.Array(FinishBlock),
  // Set only on side departures: the column group (Redemption Island or Edge of Extinction) they sit in.
  place: Schema.optionalKey(SidePlace),
});

export interface EpisodeDeparture extends Schema.Schema.Type<typeof EpisodeDeparture> {}

export const EpisodeRow = Schema.Struct({
  number: PositiveInt,
  title: Schema.NullOr(Schema.NonEmptyString),
  airDate: Schema.NullOr(Schema.NonEmptyString),
  kind: EpisodeKind,
  departures: Schema.Array(EpisodeDeparture),
  sideDepartures: Schema.Array(EpisodeDeparture),
  // True when the guide prints the Episode's outcome as still open ("TBD"): its next council, or the
  // rest of a tied one, is in the next Episode.
  endsOnCliffhanger: Schema.optionalKey(Schema.Boolean),
});

export interface EpisodeRow extends Schema.Schema.Type<typeof EpisodeRow> {}

export const EpisodeGuide = Schema.Struct({
  episodes: Schema.Array(EpisodeRow),
  // The infobox counts the Reunion and any follow-up broadcast even though neither is an Episode.
  postGameBroadcasts: NonNegativeInt,
  // Numbers of the trailing Episodes the airing Season lists before they air, whose departures are
  // still placeholders ("TBD"). They are dropped from `episodes`; the infobox may count them.
  unairedEpisodes: Schema.Array(PositiveInt),
});

export interface EpisodeGuide extends Schema.Schema.Type<typeof EpisodeGuide> {}

export const VoteTarget = Schema.Struct({
  name: Schema.NonEmptyString,
  page: Schema.NullOr(Schema.NonEmptyString),
});

export interface VoteTarget extends Schema.Schema.Type<typeof VoteTarget> {}

// Length 1 everywhere except Double Duo pair ballots, which name a pair (#51, #73).
export const VoteTargets = Schema.Array(VoteTarget).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(2),
);

export type VoteTargets = typeof VoteTargets.Type;

export const VoteCell = Schema.Union([
  Schema.Struct({
    kind: Schema.tag("vote"),
    targets: VoteTargets,
    nullified: Schema.Boolean,
    groupKey: Schema.NonEmptyString,
  }),
  Schema.Struct({ kind: Schema.tag("no_vote") }),
  Schema.Struct({ kind: Schema.tag("absent") }),
  Schema.Struct({ kind: Schema.tag("out") }),
  Schema.Struct({
    kind: Schema.tag("status"),
    status: Schema.NonEmptyString,
  }),
  Schema.Struct({ kind: Schema.tag("jury_finalist") }),
]).pipe(Schema.toTaggedUnion("kind"));

export type VoteCell = typeof VoteCell.Type;

export const VotedOutCell = Schema.Struct({
  text: Schema.NonEmptyString,
  page: Schema.NullOr(Schema.NonEmptyString),
  key: Schema.NullOr(Schema.NonEmptyString),
  marker: Schema.Boolean,
});

export interface VotedOutCell extends Schema.Schema.Type<typeof VotedOutCell> {}

export const VoteColumn = Schema.Struct({
  col: NonNegativeInt,
  phaseLabel: Schema.String,
  episode: PositiveInt,
  votedOut: VotedOutCell,
  tally: Schema.String,
  tallyId: Schema.NonEmptyString,
  isJury: Schema.Boolean,
});

export interface VoteColumn extends Schema.Schema.Type<typeof VoteColumn> {}

export const VoterRow = Schema.Struct({
  name: Schema.NonEmptyString,
  page: Schema.NullOr(Schema.NonEmptyString),
  rows: Schema.NonEmptyArray(NonNegativeInt),
  cells: Schema.Array(Schema.Array(VoteCell)),
});

export interface VoterRow extends Schema.Schema.Type<typeof VoterRow> {}

export const VoteTable = Schema.Struct({
  columns: Schema.Array(VoteColumn),
  voters: Schema.Array(VoterRow),
});

export interface VoteTable extends Schema.Schema.Type<typeof VoteTable> {}

export const SeasonExtractedTables = Schema.Struct({
  season: PositiveInt,
  pages: Schema.Struct({
    season: PageSource,
    epguide: PageSource,
    votetable: PageSource,
  }),
  cast: Schema.Array(CastRow),
  episodes: Schema.Array(EpisodeRow),
  postGameBroadcasts: EpisodeGuide.fields.postGameBroadcasts,
  unairedEpisodes: EpisodeGuide.fields.unairedEpisodes,
  voteTable: VoteTable,
});

export interface SeasonExtractedTables extends Schema.Schema.Type<typeof SeasonExtractedTables> {}
