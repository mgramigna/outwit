import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { InternalProblemSchema, NotFoundProblemSchema } from "./problems.ts";
import { SeasonDetail } from "./seasons.ts";

export const SeasonsGroup = HttpApiGroup.make("seasons")
  .add(
    HttpApiEndpoint.get("get", "/:id", {
      params: { id: Schema.String },
      success: SeasonDetail,
      error: [NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1/seasons");

export const OutwitApi = HttpApi.make("outwit").add(SeasonsGroup).prefix("/api");
