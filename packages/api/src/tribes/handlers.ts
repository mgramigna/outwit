import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchLimit, paginate, resolveLimit } from "../http/pagination.ts";
import { SeasonPathId, TribePathId } from "../http/path-ids.ts";
import { TribeList, TribesCursor } from "./api.ts";
import { TribeRepository } from "./repository.ts";

export const TribesHandlers = HttpApiBuilder.group(OutwitApi, "tribes", (handlers) =>
  Effect.gen(function* () {
    const tribes = yield* TribeRepository;

    return handlers
      .handle("listBySeason", ({ params, query }) => {
        const limit = resolveLimit(query.limit);

        return SeasonPathId.find(params.id, (seasonId) =>
          tribes.listBySeason({ seasonId, limit: fetchLimit(limit), after: query.cursor }),
        ).pipe(
          Effect.map((entries) => {
            const page = paginate(
              entries,
              limit,
              TribesCursor,
              (entry) => [entry.firstPhaseOrdinal, entry.tribe.name, entry.tribe.id] as const,
            );

            return TribeList.make({
              data: page.data.map((entry) => entry.tribe),
              nextCursor: page.nextCursor,
            });
          }),
        );
      })
      .handle("get", ({ params }) => TribePathId.find(params.id, tribes.findById));
  }),
);
