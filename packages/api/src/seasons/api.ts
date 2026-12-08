import { Season } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { InternalProblemSchema, NotFoundProblemSchema } from "../http/problems.ts";

// Wire contract for Season routes. Handlers live in ./handlers.ts, D1 reads in ./repository.ts.

export const SeasonDetail = Season.pipe(
  Schema.fieldsAssign({
    // An Appearance summary once the Final Tribal Council lands; `null` until then.
    winner: Schema.Null,
  }),
).annotate({ identifier: "SeasonDetail" });

export interface SeasonDetail extends Schema.Schema.Type<typeof SeasonDetail> {}

export const SeasonsApi = HttpApiGroup.make("seasons")
  .add(
    HttpApiEndpoint.get("get", "/:id", {
      // IDs are opaque: never validate the prefix on the way in; an unknown ID is just a 404.
      params: { id: Schema.String },
      success: SeasonDetail,
      error: [NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1/seasons");
