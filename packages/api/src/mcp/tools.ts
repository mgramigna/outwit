// What the model sees. Seasons are passed by number and people by name, and results leave out every ID that
// isn't an input to another tool: IDs cost tokens and tell a model nothing.
import { PositiveInt } from "@outwit/domain";
import { Context, Schema } from "effect";
import { Tool, Toolkit } from "effect/ai";

const NullableInt = Schema.NullOr(PositiveInt);
const NullableString = Schema.NullOr(Schema.String);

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
);
