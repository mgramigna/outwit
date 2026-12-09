import {
  Appearance,
  AppearanceId,
  ExitId,
  ExitKind,
  PositiveInt,
  TribeMembershipId,
} from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { listCursor, listQueryParams, listResponse } from "../http/pagination.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import {
  CastawaySummary,
  EpisodeSummary,
  PhaseSummary,
  SeasonSummary,
  TribalCouncilSummary,
  TribeSummary,
} from "../summaries.ts";

// Wire contract for Appearance routes. Handlers live in ./handlers.ts, D1 reads in ./repository.ts.

export const AppearanceExit = Schema.Struct({
  id: ExitId,
  kind: ExitKind,
  order: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episode: EpisodeSummary,
  tribalCouncil: Schema.NullOr(TribalCouncilSummary),
}).annotate({ identifier: "AppearanceExit" });

export interface AppearanceExit extends Schema.Schema.Type<typeof AppearanceExit> {}

export const AppearanceTribeMembership = Schema.Struct({
  id: TribeMembershipId,
  phase: PhaseSummary,
  tribe: TribeSummary,
  startEpisode: Schema.NullOr(EpisodeSummary),
  startDay: Schema.NullOr(PositiveInt),
}).annotate({ identifier: "AppearanceTribeMembership" });

export interface AppearanceTribeMembership extends Schema.Schema.Type<
  typeof AppearanceTribeMembership
> {}

export const AppearanceDetail = Schema.Struct({
  id: AppearanceId,
  season: SeasonSummary,
  castaway: CastawaySummary,
  billedName: Appearance.fields.billedName,
  age: Appearance.fields.age,
  hometown: Appearance.fields.hometown,
  occupation: Appearance.fields.occupation,
  placement: Schema.NullOr(PositiveInt),
  // Position in the order castaways left the game: 1 is the first out, the Winner last. `null` while
  // the Appearance is still in the game, like `placement`.
  bootOrder: Schema.NullOr(PositiveInt),
  isFinalist: Schema.Boolean,
  isWinner: Schema.Boolean,
  isJuror: Schema.Boolean,
  isReturnee: Schema.Boolean,
  exit: Schema.NullOr(AppearanceExit),
  tribeMemberships: Schema.Array(AppearanceTribeMembership),
}).annotate({ identifier: "AppearanceDetail" });

export interface AppearanceDetail extends Schema.Schema.Type<typeof AppearanceDetail> {}

export const AppearanceList = listResponse("AppearanceList", AppearanceDetail);

export interface AppearanceList extends Schema.Schema.Type<typeof AppearanceList> {}

export const CastawayAppearancesCursor = listCursor("castaway-appearances", [PositiveInt]);

export type CastawayAppearancesCursorKey = Schema.Schema.Type<
  typeof CastawayAppearancesCursor.schema
>;

export const SeasonAppearancesCursor = listCursor("season-appearances", [PositiveInt]);

export type SeasonAppearancesCursorKey = Schema.Schema.Type<typeof SeasonAppearancesCursor.schema>;

export const AppearancesApi = HttpApiGroup.make("appearances")
  .add(
    HttpApiEndpoint.get("listByCastaway", "/castaways/:id/appearances", {
      params: { id: Schema.String },
      query: { ...listQueryParams(CastawayAppearancesCursor) },
      success: AppearanceList,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("listBySeason", "/seasons/:id/appearances", {
      params: { id: Schema.String },
      query: { ...listQueryParams(SeasonAppearancesCursor) },
      success: AppearanceList,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("get", "/appearances/:id", {
      // IDs are opaque: never validate the prefix on the way in; an unknown ID is just a 404.
      params: { id: Schema.String },
      success: AppearanceDetail,
      error: [NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1");
