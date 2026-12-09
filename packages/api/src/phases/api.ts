import { PhaseId, PhaseKind, PositiveInt, TribeMembershipId } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { listCursor, listQueryParams, listResponse } from "../http/pagination.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import { AppearanceSummary, EpisodeSummary, TribeSummary } from "../summaries.ts";

// Wire contract for Phase routes. Handlers live in ./handlers.ts, D1 reads in ./repository.ts.

export const PhaseTribeMembership = Schema.Struct({
  id: TribeMembershipId,
  appearance: AppearanceSummary,
  tribe: TribeSummary,
  startEpisode: Schema.NullOr(EpisodeSummary),
  startDay: Schema.NullOr(PositiveInt),
}).annotate({ identifier: "PhaseTribeMembership" });

export interface PhaseTribeMembership extends Schema.Schema.Type<typeof PhaseTribeMembership> {}

export const PhaseDetail = Schema.Struct({
  id: PhaseId,
  sequence: PositiveInt,
  kind: PhaseKind,
  startEpisode: EpisodeSummary,
  startDay: Schema.NullOr(PositiveInt),
  tribeMemberships: Schema.Array(PhaseTribeMembership),
}).annotate({ identifier: "PhaseDetail" });

export interface PhaseDetail extends Schema.Schema.Type<typeof PhaseDetail> {}

export const PhaseList = listResponse("PhaseList", PhaseDetail);

export interface PhaseList extends Schema.Schema.Type<typeof PhaseList> {}

export const PhasesCursor = listCursor("phases", [PositiveInt]);

export type PhasesCursorKey = Schema.Schema.Type<typeof PhasesCursor.schema>;

export const PhasesApi = HttpApiGroup.make("phases")
  .add(
    HttpApiEndpoint.get("listBySeason", "/seasons/:id/phases", {
      params: { id: Schema.String },
      query: { ...listQueryParams(PhasesCursor) },
      success: PhaseList,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1");
