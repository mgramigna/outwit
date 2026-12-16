import { FinalTribalCouncilId, JuryVoteId, NonNegativeInt, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { noQueryParams, SeasonPathParam } from "../http/params.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import { AppearanceSummary, EpisodeSummary, SeasonSummary } from "../summaries.ts";

export const FinalTribalCouncilFinalist = Schema.Struct({
  appearance: AppearanceSummary,
  juryVotesReceived: NonNegativeInt.annotate({
    description: "Number of Jury Votes cast for this Finalist (0 if none).",
  }),
}).annotate({ identifier: "FinalTribalCouncilFinalist" });

export interface FinalTribalCouncilFinalist extends Schema.Schema.Type<
  typeof FinalTribalCouncilFinalist
> {}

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
  finalists: Schema.Array(FinalTribalCouncilFinalist).annotate({
    description:
      "Every Finalist at the Final Tribal Council, including zero-vote Finalists, ordered by Placement ascending (Winner first) then Boot Order descending.",
  }),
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
