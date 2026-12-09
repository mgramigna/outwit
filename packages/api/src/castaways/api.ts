import { Castaway, PositiveInt } from "@outwit/domain";
import { Schema, SchemaTransformation } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { listCursor, listQueryParams, listResponse } from "../http/pagination.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import { AppearanceSummary, SeasonSummary } from "../summaries.ts";

// Wire contract for Castaway routes. Handlers live in ./handlers.ts, D1 reads in ./repository.ts.

export const CastawayAppearance = AppearanceSummary.pipe(
  Schema.fieldsAssign({
    season: SeasonSummary,
    placement: Schema.NullOr(PositiveInt),
  }),
).annotate({ identifier: "CastawayAppearance" });

export interface CastawayAppearance extends Schema.Schema.Type<typeof CastawayAppearance> {}

export const CastawayDetail = Castaway.pipe(
  Schema.fieldsAssign({
    appearances: Schema.Array(CastawayAppearance),
  }),
).annotate({ identifier: "CastawayDetail" });

export interface CastawayDetail extends Schema.Schema.Type<typeof CastawayDetail> {}

export const CastawayList = listResponse("CastawayList", CastawayDetail);

export interface CastawayList extends Schema.Schema.Type<typeof CastawayList> {}

export const CastawaysCursor = listCursor("castaways", [Schema.NonEmptyString]);

export type CastawaysCursorKey = Schema.Schema.Type<typeof CastawaysCursor.schema>;

export const NameFilterQueryParam = Schema.String.annotate({
  description: "Case-insensitive substring of the Castaway's name (ASCII case folding).",
}).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (value) => value.trim(),
      encode: (value) => value,
    }),
  ),
  Schema.check(
    Schema.isMinLength(1, {
      message: "Must be a non-empty string.",
    }),
  ),
);

export const CastawaysApi = HttpApiGroup.make("castaways")
  .add(
    HttpApiEndpoint.get("list", "/", {
      query: {
        ...listQueryParams(CastawaysCursor),
        name: Schema.optionalKey(NameFilterQueryParam),
      },
      success: CastawayList,
      error: [InvalidRequestProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("get", "/:id", {
      // IDs are opaque: never validate the prefix on the way in; an unknown ID is just a 404.
      params: { id: Schema.String },
      success: CastawayDetail,
      error: [NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1/castaways");
