import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchLimit, paginate, resolveLimit } from "../http/pagination.ts";
import { AppearancePathId, CastawayPathId, SeasonPathId } from "../http/path-ids.ts";
import { AppearanceList, CastawayAppearancesCursor, SeasonAppearancesCursor } from "./api.ts";
import { AppearanceRepository } from "./repository.ts";

export const AppearancesHandlers = HttpApiBuilder.group(OutwitApi, "appearances", (handlers) =>
  Effect.gen(function* () {
    const appearances = yield* AppearanceRepository;

    return handlers
      .handle("listByCastaway", ({ params, query }) => {
        const limit = resolveLimit(query.limit);

        return CastawayPathId.find(params.id, (castawayId) =>
          appearances.listByCastaway({ castawayId, limit: fetchLimit(limit), after: query.cursor }),
        ).pipe(
          Effect.map((rows) =>
            AppearanceList.make(
              paginate(
                rows,
                limit,
                CastawayAppearancesCursor,
                (appearance) => [appearance.season.number, appearance.id] as const,
              ),
            ),
          ),
        );
      })
      .handle("listBySeason", ({ params, query }) => {
        const limit = resolveLimit(query.limit);

        return SeasonPathId.find(params.id, (seasonId) =>
          appearances.listBySeason({ seasonId, limit: fetchLimit(limit), after: query.cursor }),
        ).pipe(
          Effect.map((items) => {
            const page = paginate(
              items,
              limit,
              SeasonAppearancesCursor,
              (item) => [item.sortKey, item.appearance.id] as const,
            );

            return AppearanceList.make({
              data: page.data.map((item) => item.appearance),
              nextCursor: page.nextCursor,
            });
          }),
        );
      })
      .handle("get", ({ params }) => AppearancePathId.find(params.id, appearances.findById));
  }),
);
