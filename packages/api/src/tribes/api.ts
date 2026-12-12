import { PositiveInt, Tribe } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { noQueryParams, queryParams, SeasonPathParam } from "../http/params.ts";
import { type CursorKey, listCursor, listQueryParams, listResponse } from "../http/pagination.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import { SeasonSummary } from "../summaries.ts";

export const TribeDetail = Schema.Struct({
  id: Tribe.fields.id,
  season: SeasonSummary,
  name: Tribe.fields.name,
  color: Tribe.fields.color,
}).annotate({ identifier: "TribeDetail" });

export interface TribeDetail extends Schema.Schema.Type<typeof TribeDetail> {}

export const TribeList = listResponse("TribeList", TribeDetail);

export interface TribeList extends Schema.Schema.Type<typeof TribeList> {}

export const TribesCursor = listCursor("tribes", [PositiveInt, Schema.NonEmptyString]);

export type TribesCursorKey = CursorKey<typeof TribesCursor>;

export const TribesApi = HttpApiGroup.make("tribes")
  .add(
    HttpApiEndpoint.get("listBySeason", "/seasons/:id/tribes", {
      params: { id: SeasonPathParam },
      query: queryParams(listQueryParams(TribesCursor)),
      success: TribeList,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("get", "/tribes/:id", {
      params: { id: Schema.String },
      query: noQueryParams,
      success: TribeDetail,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1");
