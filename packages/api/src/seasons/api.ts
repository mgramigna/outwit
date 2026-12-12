import { PositiveInt, Season } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import {
  noQueryParams,
  positiveIntListQueryParam,
  queryParams,
  searchQueryParam,
  SeasonPathParam,
} from "../http/params.ts";
import { type CursorKey, listCursor, listQueryParams, listResponse } from "../http/pagination.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import { AppearanceSummary } from "../summaries.ts";

export const SeasonDetail = Season.pipe(
  Schema.fieldsAssign({
    // The Season's Winner (from its Final Tribal Council), or `null` if it has no Final Tribal Council yet.
    winner: Schema.NullOr(AppearanceSummary),
  }),
).annotate({ identifier: "SeasonDetail" });

export interface SeasonDetail extends Schema.Schema.Type<typeof SeasonDetail> {}

export const SeasonList = listResponse("SeasonList", SeasonDetail);

export interface SeasonList extends Schema.Schema.Type<typeof SeasonList> {}

export const SeasonsCursor = listCursor("seasons", [PositiveInt]);

export type SeasonsCursorKey = CursorKey<typeof SeasonsCursor>;

export const SeasonsApi = HttpApiGroup.make("seasons")
  .add(
    HttpApiEndpoint.get("list", "/", {
      query: queryParams({
        ...listQueryParams(SeasonsCursor),
        number: Schema.optionalKey(
          positiveIntListQueryParam(
            "Only the Seasons with these numbers, separated by commas (e.g. `45` or `41,42,43`).",
          ),
        ),
        title: Schema.optionalKey(
          searchQueryParam(
            "Only Seasons whose title contains this text, ignoring case and accents. Seasons without a title never match.",
          ),
        ),
      }),
      success: SeasonList,
      error: [InvalidRequestProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("get", "/:id", {
      params: { id: SeasonPathParam },
      query: noQueryParams,
      success: SeasonDetail,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1/seasons");
