import { FinalTribalCouncilId, JuryVoteId, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { noQueryParams, SeasonPathParam } from "../http/params.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import { AppearanceSummary, EpisodeSummary, SeasonSummary } from "../summaries.ts";

export const JuryVoteDetail = Schema.Struct({
  id: JuryVoteId,
  juror: AppearanceSummary,
  finalist: AppearanceSummary,
}).annotate({ identifier: "JuryVoteDetail" });

export interface JuryVoteDetail extends Schema.Schema.Type<typeof JuryVoteDetail> {}

export const FinalTribalCouncilDetail = Schema.Struct({
  id: FinalTribalCouncilId,
  season: SeasonSummary,
  episode: EpisodeSummary,
  day: Schema.NullOr(PositiveInt),
  winner: AppearanceSummary,
  juryVotes: Schema.Array(JuryVoteDetail),
}).annotate({ identifier: "FinalTribalCouncilDetail" });

export interface FinalTribalCouncilDetail extends Schema.Schema.Type<
  typeof FinalTribalCouncilDetail
> {}

export const FinalTribalCouncilsApi = HttpApiGroup.make("final-tribal-councils")
  .add(
    HttpApiEndpoint.get("getBySeason", "/seasons/:id/final-tribal-council", {
      params: { id: SeasonPathParam },
      query: noQueryParams,
      success: FinalTribalCouncilDetail,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1");
