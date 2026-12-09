import { PositiveInt, Season } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import {
  listCursor,
  listQueryParams,
  listResponse,
  positiveIntQueryParam,
} from "../http/pagination.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import { AppearanceSummary } from "../summaries.ts";

// Wire contract for Season routes. Handlers live in ./handlers.ts, D1 reads in ./repository.ts.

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

export type SeasonsCursorKey = Schema.Schema.Type<typeof SeasonsCursor.schema>;

export const SeasonsApi = HttpApiGroup.make("seasons")
  .add(
    HttpApiEndpoint.get("list", "/", {
      query: {
        ...listQueryParams(SeasonsCursor),
        number: Schema.optionalKey(
          positiveIntQueryParam("Only the Season with this number (e.g. 45)."),
        ),
      },
      success: SeasonList,
      error: [InvalidRequestProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("get", "/:id", {
      // IDs are opaque: never validate the prefix on the way in; an unknown ID is just a 404.
      params: { id: Schema.String },
      success: SeasonDetail,
      error: [NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1/seasons");
