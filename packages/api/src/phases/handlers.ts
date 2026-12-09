import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchLimit, paginate, resolveLimit } from "../http/pagination.ts";
import { SeasonPathId } from "../http/path-ids.ts";
import { PhaseList, PhasesCursor } from "./api.ts";
import { PhaseRepository } from "./repository.ts";

export const PhasesHandlers = HttpApiBuilder.group(OutwitApi, "phases", (handlers) =>
  Effect.gen(function* () {
    const phases = yield* PhaseRepository;

    return handlers.handle("listBySeason", ({ params, query }) => {
      const limit = resolveLimit(query.limit);

      return SeasonPathId.find(params.id, (seasonId) =>
        phases.listBySeason({ seasonId, limit: fetchLimit(limit), after: query.cursor }),
      ).pipe(
        Effect.map((rows) =>
          PhaseList.make(
            paginate(rows, limit, PhasesCursor, (phase) => [phase.sequence, phase.id] as const),
          ),
        ),
      );
    });
  }),
);
