import { Castaway, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { booleanQueryParam, noQueryParams, queryParams, searchQueryParam } from "../http/params.ts";
import { type CursorKey, listCursor, listQueryParams, listResponse } from "../http/pagination.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import { AppearanceSummary, SeasonSummary } from "../summaries.ts";

export const CastawayAppearance = AppearanceSummary.pipe(
  Schema.fieldsAssign({
    season: SeasonSummary,
    placement: Schema.NullOr(PositiveInt),
  }),
).annotate({ identifier: "CastawayAppearance" });

export interface CastawayAppearance extends Schema.Schema.Type<typeof CastawayAppearance> {}

// `wikiPageId` is dataset-only (ADR 0007) and never exposed by the API.
export const CastawayDetail = Schema.Struct({
  id: Castaway.fields.id,
  name: Castaway.fields.name,
  birthDate: Castaway.fields.birthDate,
  appearances: Schema.Array(CastawayAppearance),
}).annotate({ identifier: "CastawayDetail" });

export interface CastawayDetail extends Schema.Schema.Type<typeof CastawayDetail> {}

export const CastawayList = listResponse("CastawayList", CastawayDetail);

export interface CastawayList extends Schema.Schema.Type<typeof CastawayList> {}

export const CastawaysCursor = listCursor("castaways", [Schema.NonEmptyString]);

export type CastawaysCursorKey = CursorKey<typeof CastawaysCursor>;

export const CastawaysApi = HttpApiGroup.make("castaways")
  .add(
    HttpApiEndpoint.get("list", "/", {
      query: queryParams({
        ...listQueryParams(CastawaysCursor),
        name: Schema.optionalKey(
          searchQueryParam(
            "Only Castaways whose name contains this text, ignoring case and accents.",
          ),
        ),
        isReturnee: Schema.optionalKey(
          booleanQueryParam(
            "Only Castaways who have (`true`) or haven't (`false`) played more than one Season.",
          ),
        ),
      }),
      success: CastawayList,
      error: [InvalidRequestProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("get", "/:id", {
      params: { id: Schema.String },
      query: noQueryParams,
      success: CastawayDetail,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1/castaways");
