import { Episode, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { listCursor, listQueryParams, listResponse } from "../http/pagination.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import { ExitSummary, ReturnSummary, SeasonSummary, TribalCouncilSummary } from "../summaries.ts";

export const EpisodeDetail = Schema.Struct({
  id: Episode.fields.id,
  season: SeasonSummary,
  number: Episode.fields.number,
  kind: Episode.fields.kind,
  title: Episode.fields.title,
  airDate: Episode.fields.airDate,
  tribalCouncils: Schema.Array(TribalCouncilSummary),
  exits: Schema.Array(ExitSummary),
  returns: Schema.Array(ReturnSummary),
}).annotate({ identifier: "EpisodeDetail" });

export interface EpisodeDetail extends Schema.Schema.Type<typeof EpisodeDetail> {}

export const EpisodeList = listResponse("EpisodeList", EpisodeDetail);

export interface EpisodeList extends Schema.Schema.Type<typeof EpisodeList> {}

export const EpisodesCursor = listCursor("episodes", [PositiveInt]);

export type EpisodesCursorKey = Schema.Schema.Type<typeof EpisodesCursor.schema>;

export const EpisodesApi = HttpApiGroup.make("episodes")
  .add(
    HttpApiEndpoint.get("listBySeason", "/seasons/:id/episodes", {
      params: { id: Schema.String },
      query: { ...listQueryParams(EpisodesCursor) },
      success: EpisodeList,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("get", "/episodes/:id", {
      params: { id: Schema.String },
      success: EpisodeDetail,
      error: [NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1");
