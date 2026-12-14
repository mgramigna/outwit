// What the model sees. Seasons are passed by number and people by name, and results leave out every ID that
// isn't an input to another tool: IDs cost tokens and tell a model nothing.
import { CastawayId, ExitKind, PhaseKind, PositiveInt, ReturnKind } from "@outwit/domain";
import { Context, Schema } from "effect";
import { Tool, Toolkit } from "effect/ai";
import { AppearancesCursor } from "../appearances/api.ts";
import { RankingScope, RankingStat } from "../rankings/repository.ts";

export const MAX_RESULTS = 100;
export const DEFAULT_RESULTS = 50;
export const DEFAULT_RANKING_RESULTS = 10;

// Anything the model can fix by calling again. The message is all it sees.
export class ToolInputError extends Schema.TaggedError<
  ToolInputError,
  { readonly brand: unique symbol }
>()("ToolInputError", {
  message: Schema.String,
}) {}

const SeasonNumber = PositiveInt.annotate({ description: "Season number, e.g. 45." });

const SeasonNumbers = Schema.Array(PositiveInt)
  .check(Schema.isMinLength(1))
  .annotate({ description: "Only these Season numbers. Omit for every Season." });

const CastawayRef = Schema.NonEmptyString.annotate({
  description:
    "A Castaway's name or part of it (ignoring case and accents), or a castawayId from another result. Nicknames may not match: use the real name, or just the surname.",
});

const Limit = (fallback: number) =>
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_RESULTS })).annotate({
    description: `Maximum results, 1 to ${MAX_RESULTS}. Default ${fallback}.`,
  });

const NullableInt = Schema.NullOr(PositiveInt);
const NullableString = Schema.NullOr(Schema.String);

const Departure = Schema.Struct({
  kind: ExitKind,
  episode: PositiveInt,
  day: NullableInt,
});

const Comeback = Schema.Struct({
  kind: ReturnKind,
  episode: PositiveInt,
  day: NullableInt,
});

const AppearanceFacts = Schema.Struct({
  season: PositiveInt,
  castaway: Schema.String,
  castawayId: CastawayId,
  billedName: Schema.String,
  placement: NullableInt,
  age: NullableInt,
  hometown: NullableString,
  occupation: NullableString,
  isFinalist: Schema.Boolean,
  isJuror: Schema.Boolean,
  isReturnee: Schema.Boolean,
  exits: Schema.Array(Departure),
  returns: Schema.Array(Comeback),
});

const SeasonFacts = Schema.Struct({
  number: PositiveInt,
  title: NullableString,
  location: NullableString,
  premiereDate: NullableString,
  finaleDate: NullableString,
  days: NullableInt,
  winner: NullableString,
});

const ListSeasons = Tool.make("list_seasons", {
  description:
    "Every Season with its number, title, location, dates, length in Days and Winner. Use it to turn a title such as Micronesia into a Season number, and for questions about locations, dates or Winners across Seasons.",
  success: Schema.Struct({ seasons: Schema.Array(SeasonFacts) }),
});

const GetSeason = Tool.make("get_season", {
  description:
    "One Season in full: facts, the whole cast by Placement with how each one left, the Tribes in each Phase, and the Jury Votes. Use get_votes for Tribal Council votes.",
  parameters: Schema.Struct({
    season: Schema.optionalKey(
      SeasonNumber.annotate({ description: "Season number. Omit for the latest Season." }),
    ),
  }),
  success: Schema.Struct({
    season: SeasonFacts,
    cast: Schema.Array(AppearanceFacts),
    phases: Schema.Array(
      Schema.Struct({
        kind: PhaseKind,
        startEpisode: PositiveInt,
        tribes: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            members: Schema.Array(
              Schema.String.annotate({
                description: 'Billed name, plus "(from episode N)" for a member who joined later.',
              }),
            ),
          }),
        ),
      }),
    ),
    juryVotes: Schema.Array(Schema.Struct({ juror: Schema.String, votedFor: Schema.String })),
  }),
  failure: ToolInputError,
});

const GetCastaway = Tool.make("get_castaway", {
  description:
    "One Castaway across every Season they played: birth date and, per Appearance, Placement, billed age, hometown and occupation, Tribes, and how they left.",
  parameters: Schema.Struct({ castaway: CastawayRef }),
  success: Schema.Struct({
    castaway: Schema.String,
    castawayId: CastawayId,
    birthDate: NullableString,
    appearances: Schema.Array(
      Schema.Struct({
        ...AppearanceFacts.fields,
        tribes: Schema.Array(Schema.Struct({ phase: PhaseKind, tribe: Schema.String })),
      }),
    ),
  }),
  failure: ToolInputError,
});

const GetVotes = Tool.make("get_votes", {
  description:
    "Who voted for whom at Tribal Councils, with who left at each. Give a season, a voter, a target, or a mix. With a voter or target, each council lists only the matching Votes; with both, only Votes by that voter against that target. Jury Votes are in get_season.",
  parameters: Schema.Struct({
    season: Schema.optionalKey(SeasonNumber),
    episode: Schema.optionalKey(
      PositiveInt.annotate({ description: "Episode number. Needs a season." }),
    ),
    voter: Schema.optionalKey(CastawayRef),
    target: Schema.optionalKey(CastawayRef),
  }),
  success: Schema.Struct({
    matchingVotes: Schema.Int.annotate({ description: "Votes listed below, nullified included." }),
    truncated: Schema.Boolean.annotate({
      description: `True if more than ${MAX_RESULTS} councils matched and the rest were left out.`,
    }),
    councils: Schema.Array(
      Schema.Struct({
        season: PositiveInt,
        episode: PositiveInt,
        episodeTitle: NullableString,
        day: NullableInt,
        tribes: Schema.Array(Schema.String),
        votes: Schema.Array(
          Schema.Struct({
            round: PositiveInt.annotate({ description: "2 or more is a Revote." }),
            voter: NullableString.annotate({ description: "null if never revealed." }),
            targets: Schema.Array(Schema.String).annotate({
              description: "One name, or two for a Double Duo Vote.",
            }),
            nullified: Schema.Boolean.annotate({
              description: "An idol cancelled it, so it didn't count.",
            }),
          }),
        ),
        left: Schema.Array(Schema.Struct({ castaway: Schema.String, kind: ExitKind })),
      }),
    ),
  }),
  failure: ToolInputError,
});

const SearchAppearances = Tool.make("search_appearances", {
  description:
    "Find Appearances (one Castaway in one Season) across Seasons by outcome: Winners, Finalists, Jurors, Returnees, a Placement, or how they left. All filters must match. Results run by Season, then first out to Winner. If nextCursor is not null there are more, so don't count the results as a total.",
  parameters: Schema.Struct({
    seasons: Schema.optionalKey(SeasonNumbers),
    isWinner: Schema.optionalKey(Schema.Boolean),
    isFinalist: Schema.optionalKey(Schema.Boolean),
    isJuror: Schema.optionalKey(Schema.Boolean),
    isReturnee: Schema.optionalKey(
      Schema.Boolean.annotate({ description: "Whether they had played an earlier Season." }),
    ),
    placements: Schema.optionalKey(
      Schema.Array(PositiveInt)
        .check(Schema.isMinLength(1))
        .annotate({ description: "Any of these Placements. 1 is the Winner." }),
    ),
    exitKinds: Schema.optionalKey(
      Schema.Array(ExitKind)
        .check(Schema.isMinLength(1))
        .annotate({ description: "Any of these ways of leaving." }),
    ),
    limit: Schema.optionalKey(Limit(DEFAULT_RESULTS)),
    cursor: Schema.optionalKey(
      AppearancesCursor.schema.annotate({
        description: "nextCursor from the previous call, with the same filters.",
      }),
    ),
  }),
  success: Schema.Struct({
    appearances: Schema.Array(AppearanceFacts),
    nextCursor: NullableString,
  }),
  failure: ToolInputError,
});

const RankCastaways = Tool.make("rank_castaways", {
  description: [
    "Who has the most of something, counted exactly over the whole dataset. Use it for any 'most' or 'record' question instead of counting other results. Stats:",
    "- votes_against: Votes cast against them that counted, Revotes included",
    "- votes_nullified: Votes against them that an idol cancelled",
    "- votes_cast: Votes they cast, Revotes included, Jury Votes not",
    "- jury_votes_received: Jury Votes for them to win",
    "- appearances, finals, wins: Seasons played, finals reached, Seasons won",
  ].join("\n"),
  parameters: Schema.Struct({
    stat: RankingStat,
    scope: Schema.optionalKey(
      RankingScope.annotate({
        description:
          "career (default) adds up every Season a Castaway played; season ranks single Seasons.",
      }),
    ),
    seasons: Schema.optionalKey(SeasonNumbers),
    limit: Schema.optionalKey(Limit(DEFAULT_RANKING_RESULTS)),
  }),
  success: Schema.Struct({
    ranking: Schema.Array(
      Schema.Struct({
        rank: PositiveInt.annotate({ description: "Ties share a rank." }),
        castaway: Schema.String,
        castawayId: CastawayId,
        total: PositiveInt,
        seasons: Schema.Array(PositiveInt).annotate({
          description: "The Seasons that add to the total.",
        }),
      }),
    ),
    tieCutOff: Schema.Boolean.annotate({
      description: "True if others tied with the last rank were left out by the limit.",
    }),
  }),
});

// Strict rejects an argument the tool doesn't have; by default a mistyped filter is dropped and the answer
// looks filtered when it isn't.
const toolAnnotations = (title: string) =>
  Context.make(Tool.Title, title).pipe(
    Context.add(Tool.Strict, true),
    Context.add(Tool.Readonly, true),
    Context.add(Tool.Idempotent, true),
    Context.add(Tool.OpenWorld, false),
  );

export const SurvivorTools = Toolkit.make(
  ListSeasons.annotateMerge(toolAnnotations("List Seasons")),
  GetSeason.annotateMerge(toolAnnotations("Get a Season")),
  GetCastaway.annotateMerge(toolAnnotations("Get a Castaway")),
  GetVotes.annotateMerge(toolAnnotations("Get Tribal Council votes")),
  SearchAppearances.annotateMerge(toolAnnotations("Search Appearances")),
  RankCastaways.annotateMerge(toolAnnotations("Rank Castaways")),
);
