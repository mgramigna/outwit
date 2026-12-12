import { Effect } from "effect";
import type { ExtractError } from "../errors.ts";
import type { HtmlParser } from "../html/parser.ts";
import { extractCastTable } from "./cast.ts";
import { extractEpisodeGuideTable } from "./epguide.ts";
import { type PageSource, SeasonExtractedTables } from "./schema.ts";
import { extractVoteTable } from "./votetable.ts";

export interface SeasonHtmlInput {
  readonly season: number;
  readonly seasonPage: {
    readonly source: PageSource;
    readonly html: string;
  };
  readonly epguidePage: {
    readonly source: PageSource;
    readonly html: string;
  };
  readonly votetablePage: {
    readonly source: PageSource;
    readonly html: string;
  };
}

export const extractSeasonTables = Effect.fn("Extract.extractSeasonTables")(function* (
  input: SeasonHtmlInput,
): Effect.fn.Return<SeasonExtractedTables, ExtractError, HtmlParser> {
  const cast = yield* extractCastTable(input.seasonPage.html, input.seasonPage.source);
  const guide = yield* extractEpisodeGuideTable(input.epguidePage.html, input.epguidePage.source);
  const voteTable = yield* extractVoteTable(input.votetablePage.html, input.votetablePage.source);

  return SeasonExtractedTables.make({
    season: input.season,
    pages: {
      season: input.seasonPage.source,
      epguide: input.epguidePage.source,
      votetable: input.votetablePage.source,
    },
    cast,
    episodes: guide.episodes,
    postGameBroadcasts: guide.postGameBroadcasts,
    unairedEpisodes: guide.unairedEpisodes,
    voteTable,
  });
});
