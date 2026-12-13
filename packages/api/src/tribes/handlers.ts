import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchPage } from "../http/pagination.ts";
import { SeasonPathId, TribePathId } from "../http/path-ids.ts";
import { TribeList, TribesCursor } from "./api.ts";
import { TribeRepository } from "./repository.ts";

export const TribesHandlers = HttpApiBuilder.group(OutwitApi, "tribes", (handlers) =>
  Effect.gen(function* () {
    const tribes = yield* TribeRepository;
    const seasonPathId = yield* SeasonPathId;

    return handlers
      .handle("listBySeason", ({ params, query }) =>
        seasonPathId.decode(params.id).pipe(
          Effect.flatMap((seasonId) =>
            fetchPage(
              TribesCursor,
              { ...query, seasonId },
              (window) =>
                seasonPathId.orNotFound(params.id, tribes.listBySeason({ ...window, seasonId })),
              (entry) => [entry.firstPhaseOrdinal, entry.tribe.name, entry.tribe.id] as const,
            ),
          ),
          Effect.map((page) =>
            TribeList.make({
              data: page.data.map((entry) => entry.tribe),
              nextCursor: page.nextCursor,
            }),
          ),
        ),
      )
      .handle("get", ({ params }) => TribePathId.find(params.id, tribes.findById));
  }),
);
