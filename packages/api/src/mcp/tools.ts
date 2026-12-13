// What the model sees. Seasons are passed by number and people by name, and results leave out every ID that
// isn't an input to another tool: IDs cost tokens and tell a model nothing.
import { ExitKind, PhaseKind, PositiveInt, ReturnKind } from "@outwit/domain";
import { Context, Schema } from "effect";
import { Tool, Toolkit } from "effect/ai";

// Anything the model can fix by calling again. The message is all it sees.
export class ToolInputError extends Schema.TaggedError<
  ToolInputError,
  { readonly brand: unique symbol }
>()("ToolInputError", {
  message: Schema.String,
}) {}

const SeasonNumber = PositiveInt.annotate({ description: "Season number, e.g. 45." });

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
    "One Season in full: facts, the whole cast by Placement with how each one left, the Tribes in each Phase, and the Jury Votes.",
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
);
