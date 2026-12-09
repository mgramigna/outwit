import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchPage } from "../http/pagination.ts";
import { AppearancePathId, CastawayPathId, SeasonPathId } from "../http/path-ids.ts";
import { AppearanceList, CastawayAppearancesCursor, SeasonAppearancesCursor } from "./api.ts";
import { AppearanceRepository } from "./repository.ts";

export const AppearancesHandlers = HttpApiBuilder.group(OutwitApi, "appearances", (handlers) =>
  Effect.gen(function* () {
    const appearances = yield* AppearanceRepository;

    return handlers
      .handle("listByCastaway", ({ params, query }) =>
        fetchPage(
          CastawayAppearancesCursor,
          query.limit,
          (limit) =>
            CastawayPathId.find(params.id, (castawayId) =>
              appearances.listByCastaway({ castawayId, limit, after: query.cursor }),
            ),
          (appearance) => [appearance.season.number, appearance.id] as const,
        ).pipe(Effect.map((page) => AppearanceList.make(page))),
      )
      .handle("listBySeason", ({ params, query }) =>
        fetchPage(
          SeasonAppearancesCursor,
          query.limit,
          (limit) =>
            SeasonPathId.find(params.id, (seasonId) =>
              appearances.listBySeason({ seasonId, limit, after: query.cursor }),
            ),
          (item) => [item.sortKey, item.appearance.id] as const,
        ).pipe(
          Effect.map((page) =>
            AppearanceList.make({
              data: page.data.map((item) => item.appearance),
              nextCursor: page.nextCursor,
            }),
          ),
        ),
      )
      .handle("get", ({ params }) => AppearancePathId.find(params.id, appearances.findById));
  }),
);
