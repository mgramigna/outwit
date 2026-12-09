import { PositiveInt, TribalCouncilId, VoteId } from "@outwit/domain";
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
import {
  AppearanceSummary,
  EpisodeSummary,
  ExitSummary,
  SeasonSummary,
  TribeSummary,
} from "../summaries.ts";

// Wire contract for Tribal Council routes. Handlers live in ./handlers.ts, D1 reads in ./repository.ts.

export const TribalCouncilVote = Schema.Struct({
  id: VoteId,
  round: PositiveInt,
  voter: Schema.NullOr(AppearanceSummary),
  target: AppearanceSummary,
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

export const TribalCouncilsCursor = listCursor("tribal-councils", [PositiveInt]);

export type TribalCouncilsCursorKey = Schema.Schema.Type<typeof TribalCouncilsCursor.schema>;

export const TribalCouncilsApi = HttpApiGroup.make("tribal-councils")
  .add(
    HttpApiEndpoint.get("listBySeason", "/seasons/:id/tribal-councils", {
      params: { id: Schema.String },
      query: {
        ...listQueryParams(TribalCouncilsCursor),
        episode: Schema.optionalKey(
          positiveIntQueryParam("Only the Tribal Councils held in the Episode with this number."),
        ),
      },
      success: TribalCouncilList,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("get", "/tribal-councils/:id", {
      // IDs are opaque: never validate the prefix on the way in; an unknown ID is just a 404.
      params: { id: Schema.String },
      success: TribalCouncilDetail,
      error: [NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1");
