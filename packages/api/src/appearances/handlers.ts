import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchPage, type Page } from "../http/pagination.ts";
import { AppearancePathId, CastawayPathId, SeasonPathId } from "../http/path-ids.ts";
import { orInternalProblem } from "../http/problems.ts";
import { AppearanceList, AppearancesCursor } from "./api.ts";
import { type AppearanceListItem, AppearanceRepository } from "./repository.ts";

const keyOf = (item: AppearanceListItem) => item.key;

const toAppearanceList = (page: Page<AppearanceListItem>) =>
  AppearanceList.make({
    data: page.data.map((item) => item.appearance),
    nextCursor: page.nextCursor,
  });

export const AppearancesHandlers = HttpApiBuilder.group(OutwitApi, "appearances", (handlers) =>
  Effect.gen(function* () {
    const appearances = yield* AppearanceRepository;
    const seasonPathId = yield* SeasonPathId;

    return handlers
      .handle("list", ({ query }) =>
        fetchPage(
          AppearancesCursor,
          query,
          (window) => orInternalProblem(appearances.list({ ...query, ...window })),
          keyOf,
        ).pipe(Effect.map(toAppearanceList)),
      )
      .handle("listByCastaway", ({ params, query }) =>
        CastawayPathId.decode(params.id).pipe(
          Effect.flatMap((castawayId) =>
            fetchPage(
              AppearancesCursor,
              { ...query, castawayId },
              (window) =>
                CastawayPathId.orNotFound(
                  params.id,
                  appearances.listByCastaway({ ...window, castawayId }),
                ),
              keyOf,
            ),
          ),
          Effect.map(toAppearanceList),
        ),
      )
      .handle("listBySeason", ({ params, query }) =>
        seasonPathId.decode(params.id).pipe(
          Effect.flatMap((seasonId) =>
            fetchPage(
              AppearancesCursor,
              { ...query, seasonId },
              (window) =>
                seasonPathId.orNotFound(
                  params.id,
                  appearances.listBySeason({ ...query, ...window, seasonId }),
                ),
              keyOf,
            ),
          ),
          Effect.map(toAppearanceList),
        ),
      )
      .handle("get", ({ params }) => AppearancePathId.find(params.id, appearances.findById));
  }),
);
