import {
  Appearance,
  AppearanceId,
  ExitId,
  ExitKind,
  PositiveInt,
  ReturnId,
  ReturnKind,
  TribeMembershipId,
} from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import {
  booleanQueryParam,
  listQueryParam,
  noQueryParams,
  positiveIntListQueryParam,
  queryParams,
  seasonNumbersQueryParam,
  SeasonPathParam,
} from "../http/params.ts";
import { type CursorKey, listCursor, listQueryParams, listResponse } from "../http/pagination.ts";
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

export const AppearanceExit = Schema.Struct({
  id: ExitId,
  kind: ExitKind,
  order: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episode: EpisodeSummary,
  tribalCouncil: Schema.NullOr(TribalCouncilSummary),
}).annotate({ identifier: "AppearanceExit" });

export interface AppearanceExit extends Schema.Schema.Type<typeof AppearanceExit> {}

export const AppearanceReturn = Schema.Struct({
  id: ReturnId,
  kind: ReturnKind,
  order: PositiveInt,
  day: Schema.NullOr(PositiveInt),
  episode: EpisodeSummary,
}).annotate({ identifier: "AppearanceReturn" });

export interface AppearanceReturn extends Schema.Schema.Type<typeof AppearanceReturn> {}

export const AppearanceTribeMembership = Schema.Struct({
  id: TribeMembershipId,
  phase: PhaseSummary,
  tribe: TribeSummary,
  startEpisode: Schema.NullOr(EpisodeSummary),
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
  // Boot Order (GLOSSARY.md): 1 is the first out, the Winner last. `null` while the Appearance is
  // still in the game, like `placement`.
  bootOrder: Schema.NullOr(PositiveInt),
  isFinalist: Schema.Boolean,
  isWinner: Schema.Boolean,
  isJuror: Schema.Boolean,
  isReturnee: Schema.Boolean,
  exits: Schema.Array(AppearanceExit),
  returns: Schema.Array(AppearanceReturn),
  tribeMemberships: Schema.Array(AppearanceTribeMembership),
}).annotate({ identifier: "AppearanceDetail" });

export interface AppearanceDetail extends Schema.Schema.Type<typeof AppearanceDetail> {}

export const AppearanceList = listResponse("AppearanceList", AppearanceDetail);

export interface AppearanceList extends Schema.Schema.Type<typeof AppearanceList> {}

// The Appearance lists (all, a Season's, a Castaway's) share one order: Season number, then Boot Order.
export const AppearancesCursor = listCursor("appearances", [PositiveInt, PositiveInt]);

export type AppearancesCursorKey = CursorKey<typeof AppearancesCursor>;

const EXIT_KINDS = ExitKind.literals.join(", ");

const appearanceFilters = {
  isWinner: Schema.optionalKey(
    booleanQueryParam("Only Appearances that won (`true`) or didn't win (`false`) their Season."),
  ),
  isFinalist: Schema.optionalKey(
    booleanQueryParam(
      "Only Appearances that were (`true`) or weren't (`false`) still in the game at the Final Tribal Council.",
    ),
  ),
  isJuror: Schema.optionalKey(
    booleanQueryParam("Only Appearances that cast (`true`) or didn't cast (`false`) a Jury Vote."),
  ),
  isReturnee: Schema.optionalKey(
    booleanQueryParam(
      "Only Appearances by a Castaway who had (`true`) or hadn't (`false`) played an earlier Season.",
    ),
  ),
  placement: Schema.optionalKey(
    positiveIntListQueryParam(
      "Only Appearances with these Placements, separated by commas (e.g. `1` or `2,3`).",
    ),
  ),
  exitKind: Schema.optionalKey(
    listQueryParam(ExitKind, {
      description: `Only Appearances with an Exit of these kinds, separated by commas (e.g. \`quit,medevac\`). Any of an Appearance's Exits can match, not only its last. Kinds: ${EXIT_KINDS}.`,
      message: `Must be one or more Exit kinds separated by commas: ${EXIT_KINDS}.`,
    }),
  ),
};

export const AppearancesApi = HttpApiGroup.make("appearances")
  .add(
    HttpApiEndpoint.get("list", "/appearances", {
      query: queryParams({
        ...listQueryParams(AppearancesCursor),
        season: Schema.optionalKey(seasonNumbersQueryParam("Appearances")),
        ...appearanceFilters,
      }),
      success: AppearanceList,
      error: [InvalidRequestProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("listByCastaway", "/castaways/:id/appearances", {
      params: { id: Schema.String },
      query: queryParams(listQueryParams(AppearancesCursor)),
      success: AppearanceList,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("listBySeason", "/seasons/:id/appearances", {
      params: { id: SeasonPathParam },
      query: queryParams({ ...listQueryParams(AppearancesCursor), ...appearanceFilters }),
      success: AppearanceList,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("get", "/appearances/:id", {
      params: { id: Schema.String },
      query: noQueryParams,
      success: AppearanceDetail,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
  )
  .prefix("/v1");
