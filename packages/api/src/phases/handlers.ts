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
    const seasonPathId = yield* SeasonPathId;

    return handlers.handle("listBySeason", ({ params, query }) =>
      seasonPathId.decode(params.id).pipe(
        Effect.flatMap((seasonId) =>
          fetchPage(
            PhasesCursor,
            { ...query, seasonId },
            (window) =>
              seasonPathId.orNotFound(params.id, phases.listBySeason({ ...window, seasonId })),
            (phase) => [phase.sequence, phase.id] as const,
          ),
        ),
        Effect.map((page) => PhaseList.make(page)),
      ),
    );
  }),
);
