import { Appearance, AppearanceId, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";
import { positiveIntListQueryParam, queryParams } from "../http/params.ts";
import { type CursorKey, listCursor, listQueryParams, listResponse } from "../http/pagination.ts";
import { InternalProblemSchema, InvalidRequestProblemSchema } from "../http/problems.ts";
import { CastawaySummary, SeasonSummary } from "../summaries.ts";

export const RankingStat = Schema.Literals([
  "votes_against",
  "votes_nullified",
  "votes_cast",
  "jury_votes_received",
  "appearances",
  "finals",
  "wins",
]);

export type RankingStat = typeof RankingStat.Type;

export const RankingScope = Schema.Literals(["career", "season"]);

export type RankingScope = typeof RankingScope.Type;

export const RankingAppearance = Schema.Struct({
  id: AppearanceId,
  billedName: Appearance.fields.billedName,
  season: SeasonSummary,
}).annotate({ identifier: "RankingAppearance" });

export interface RankingAppearance extends Schema.Schema.Type<typeof RankingAppearance> {}

export const RankingEntry = Schema.Struct({
  rank: PositiveInt,
  total: PositiveInt,
  castaway: CastawaySummary,
  appearances: Schema.Array(RankingAppearance).check(Schema.isMinLength(1)),
}).annotate({ identifier: "RankingEntry" });

export interface RankingEntry extends Schema.Schema.Type<typeof RankingEntry> {}

export const RankingList = listResponse("RankingList", RankingEntry);

export interface RankingList extends Schema.Schema.Type<typeof RankingList> {}

// Total, Castaway name, earliest Season number, and Castaway ID (best-first order negates total).
export const RankingsCursor = listCursor("rankings", [
  PositiveInt,
  Schema.NonEmptyString,
  PositiveInt,
]);

export type RankingsCursorKey = CursorKey<typeof RankingsCursor>;

const RANKING_STATS = RankingStat.literals.join(", ");

const STAT_DESCRIPTION = [
  "Stat to rank by:",
  "- `votes_against`: Votes cast against them that counted (Revotes included; a Double Duo Vote counts once against each target).",
  "- `votes_nullified`: Votes against them that an idol cancelled (a Double Duo Vote counts once against each target).",
  "- `votes_cast`: Votes they cast (Revotes included; Jury Votes not included).",
  "- `jury_votes_received`: Jury Votes cast for them to win at Final Tribal Council.",
  "- `appearances`: Seasons played.",
  "- `finals`: Final Tribal Councils reached.",
  "- `wins`: Seasons won.",
].join("\n");

const StatQueryParam = RankingStat.annotate({
  description: STAT_DESCRIPTION,
  message: `Must be one of: ${RANKING_STATS}.`,
}).pipe(
  Schema.annotateKey({
    messageMissingKey: `Required. Must be one of: ${RANKING_STATS}.`,
  }),
);

const ScopeQueryParam = RankingScope.annotate({
  description:
    "`career` (default) adds up every Season a Castaway played; `season` ranks single Appearances.",
  message: 'Must be "career" or "season".',
});

export const RankingsApi = HttpApiGroup.make("rankings")
  .add(
    HttpApiEndpoint.get("list", "/", {
      query: queryParams({
        ...listQueryParams(RankingsCursor),
        stat: StatQueryParam,
        scope: Schema.optionalKey(ScopeQueryParam),
        season: Schema.optionalKey(
          positiveIntListQueryParam(
            "Only count Appearances in the Seasons with these numbers, separated by commas (e.g. `45` or `41,42,43`). In `career` scope, each total covers only those Seasons.",
          ),
        ),
      }),
      success: RankingList,
      error: [InvalidRequestProblemSchema, InternalProblemSchema],
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Rank Castaways (or single Appearances with `scope=season`) by a stat, best first. Castaways with a total of zero are left out. Tied rows share a `rank`; `order=desc` reverses the rows while keeping each row's `rank`.",
      }),
    ),
  )
  .prefix("/v1/rankings");
