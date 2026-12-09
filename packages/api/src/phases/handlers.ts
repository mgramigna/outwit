import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchPage } from "../http/pagination.ts";
import { SeasonPathId } from "../http/path-ids.ts";
import { PhaseList, PhasesCursor } from "./api.ts";
import { PhaseRepository } from "./repository.ts";

export const PhasesHandlers = HttpApiBuilder.group(OutwitApi, "phases", (handlers) =>
  Effect.gen(function* () {
    const phases = yield* PhaseRepository;

    return handlers.handle("listBySeason", ({ params, query }) =>
      fetchPage(
        PhasesCursor,
        query.limit,
        (limit) =>
          SeasonPathId.find(params.id, (seasonId) =>
            phases.listBySeason({ seasonId, limit, after: query.cursor }),
          ),
        (phase) => [phase.sequence, phase.id] as const,
      ).pipe(Effect.map((page) => PhaseList.make(page))),
    );
  }),
);
