import { AppearanceId, PositiveInt, TribalCouncilId, VoteId } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import {
  booleanQueryParam,
  listQueryParam,
  noQueryParams,
  positiveIntListQueryParam,
  queryParams,
  seasonNumbersQueryParam,
  SeasonPathParam,
} from "../http/params.ts";
import { type CursorKey, listCursor, listQueryParams, listResponse } from "../http/pagination.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import {
  AppearanceSummary,
  EpisodeSummary,
  ExitSummary,
  SeasonSummary,
  TribeSummary,
} from "../summaries.ts";

export const TribalCouncilVote = Schema.Struct({
  id: VoteId,
  round: PositiveInt,
  voter: Schema.NullOr(AppearanceSummary),
  targets: Schema.Array(AppearanceSummary).check(Schema.isMinLength(1), Schema.isMaxLength(2)),
  nullified: Schema.Boolean,
}).annotate({ identifier: "TribalCouncilVote" });

export interface TribalCouncilVote extends Schema.Schema.Type<typeof TribalCouncilVote> {}

export const TribalCouncilDetail = Schema.Struct({
  id: TribalCouncilId,
  season: SeasonSummary,
  number: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episode: EpisodeSummary,
  tribes: Schema.Array(TribeSummary),
  votes: Schema.Array(TribalCouncilVote),
  exits: Schema.Array(ExitSummary),
}).annotate({ identifier: "TribalCouncilDetail" });

export interface TribalCouncilDetail extends Schema.Schema.Type<typeof TribalCouncilDetail> {}

export const TribalCouncilList = listResponse("TribalCouncilList", TribalCouncilDetail);

export interface TribalCouncilList extends Schema.Schema.Type<typeof TribalCouncilList> {}

// Both Tribal Council lists (all, a Season's) share one order: Season number, then council number.
export const TribalCouncilsCursor = listCursor("tribal-councils", [PositiveInt, PositiveInt]);

export type TribalCouncilsCursorKey = CursorKey<typeof TribalCouncilsCursor>;

const appearanceIdsQueryParam = (description: string) =>
  listQueryParam(AppearanceId, {
    description,
    message: "Must be one or more Appearance IDs (`apr_…`) separated by commas.",
  });

const tribalCouncilFilters = {
  episode: Schema.optionalKey(
    positiveIntListQueryParam(
      "Only Tribal Councils held in the Episodes with these numbers, separated by commas (e.g. `1` or `13,14`).",
    ),
  ),
  voter: Schema.optionalKey(
    appearanceIdsQueryParam(
      "Only Tribal Councils with a Vote cast by one of these Appearances (`apr_…` IDs, separated by commas). Combined with `target`, the same Vote must match both.",
    ),
  ),
  target: Schema.optionalKey(
    appearanceIdsQueryParam(
      "Only Tribal Councils with a Vote, nullified or not, against one of these Appearances (`apr_…` IDs, separated by commas). Combined with `voter`, the same Vote must match both.",
    ),
  ),
  hasNullifiedVote: Schema.optionalKey(
    booleanQueryParam("Only Tribal Councils with (`true`) or without (`false`) a nullified Vote."),
  ),
  hasRevote: Schema.optionalKey(
    booleanQueryParam(
      "Only Tribal Councils that went (`true`) or didn't go (`false`) to a Revote.",
    ),
  ),
};

export const TribalCouncilsApi = HttpApiGroup.make("tribal-councils")
  .add(
    HttpApiEndpoint.get("list", "/tribal-councils", {
      query: queryParams({
        ...listQueryParams(TribalCouncilsCursor),
        season: Schema.optionalKey(seasonNumbersQueryParam("Tribal Councils")),
        ...tribalCouncilFilters,
      }),
      success: TribalCouncilList,
      error: [InvalidRequestProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("listBySeason", "/seasons/:id/tribal-councils", {
      params: { id: SeasonPathParam },
      query: queryParams({ ...listQueryParams(TribalCouncilsCursor), ...tribalCouncilFilters }),
      success: TribalCouncilList,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("get", "/tribal-councils/:id", {
      params: { id: Schema.String },
      query: noQueryParams,
      success: TribalCouncilDetail,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1");
