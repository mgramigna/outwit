import { Episode, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";
import { noQueryParams, queryParams, SeasonPathParam } from "../http/params.ts";
import { type CursorKey, listCursor, listQueryParams, listResponse } from "../http/pagination.ts";
import {
  InternalProblemSchema,
  InvalidRequestProblemSchema,
  NotFoundProblemSchema,
} from "../http/problems.ts";
import {
  AppearanceExit,
  AppearanceReturn,
  AppearanceSummary,
  EpisodeSummary,
  ExitSummary,
  PhaseSummary,
  ReturnSummary,
  SeasonSummary,
  TribalCouncilSummary,
  TribeSummary,
} from "../summaries.ts";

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

const SPOILER_SAFETY =
  "Nothing in it reveals what happens after this Episode: no Placement, Boot Order, Winner, Finalist, Juror or returnee flags, and no Exit or Return from a later Episode.";

const gameStateExits = Schema.Array(AppearanceExit).annotate({
  description:
    "The Appearance's Exits in this Episode or earlier, by `order` ascending. Later Exits are left out.",
});

const gameStateReturns = Schema.Array(AppearanceReturn).annotate({
  description:
    "The Appearance's Returns in this Episode or earlier, by `order` ascending. Later Returns are left out.",
});

export const GameStateInGameEntry = Schema.Struct({
  appearance: AppearanceSummary,
  tribe: Schema.NullOr(TribeSummary).annotate({
    description:
      "The Tribe the Appearance is on at the end of the Episode. `null` when it is in the game with no Tribe Membership in effect in the current Phase: before a late join, or at Earn the Merge before joining the merged Tribe.",
  }),
  exits: gameStateExits.annotate({
    description:
      "The Appearance's Exits in this Episode or earlier, by `order` ascending. Empty unless it left the game and Returned by this Episode.",
  }),
  returns: gameStateReturns,
}).annotate({ identifier: "GameStateInGameEntry" });

export interface GameStateInGameEntry extends Schema.Schema.Type<typeof GameStateInGameEntry> {}

export const GameStateOutOfGameEntry = Schema.Struct({
  appearance: AppearanceSummary,
  exits: gameStateExits,
  returns: gameStateReturns,
}).annotate({ identifier: "GameStateOutOfGameEntry" });

export interface GameStateOutOfGameEntry extends Schema.Schema.Type<
  typeof GameStateOutOfGameEntry
> {}

export const EpisodeGameState = Schema.Struct({
  episode: EpisodeSummary,
  season: SeasonSummary,
  phase: PhaseSummary,
  inGame: Schema.Array(GameStateInGameEntry).annotate({
    description:
      "Every Appearance still in the game at the end of the Episode, ordered by Tribe name (no Tribe last), then billed name, then Appearance ID. Never by Boot Order, which would reveal who goes next.",
  }),
  outOfGame: Schema.Array(GameStateOutOfGameEntry).annotate({
    description:
      "Every Appearance out of the game at the end of the Episode, including those on Redemption Island or the Edge of Extinction, ordered by the `order` of its latest Exit so far, then Appearance ID.",
  }),
}).annotate({
  identifier: "EpisodeGameState",
  description: `The Game State at the end of an Episode: the Phase in effect then, who is in the game and on which Tribe, and who is out. ${SPOILER_SAFETY}`,
});

export interface EpisodeGameState extends Schema.Schema.Type<typeof EpisodeGameState> {}

export const EpisodesCursor = listCursor("episodes", [PositiveInt]);

export type EpisodesCursorKey = CursorKey<typeof EpisodesCursor>;

export const EpisodesApi = HttpApiGroup.make("episodes")
  .add(
    HttpApiEndpoint.get("listBySeason", "/seasons/:id/episodes", {
      params: { id: SeasonPathParam },
      query: queryParams(listQueryParams(EpisodesCursor)),
      success: EpisodeList,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("get", "/episodes/:id", {
      params: { id: Schema.String },
      query: noQueryParams,
      success: EpisodeDetail,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }),
    HttpApiEndpoint.get("gameState", "/episodes/:id/game-state", {
      params: { id: Schema.String },
      query: noQueryParams,
      success: EpisodeGameState,
      error: [InvalidRequestProblemSchema, NotFoundProblemSchema, InternalProblemSchema],
    }).annotateMerge(
      OpenApi.annotations({
        description: `Get the Game State at the end of an Episode, for following a Season without spoilers. ${SPOILER_SAFETY} A Recap Episode repeats the Game State of the Episode before it.`,
      }),
    ),
  )
  .prefix("/v1");
