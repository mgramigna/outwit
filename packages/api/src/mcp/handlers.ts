import { Effect } from "effect";
import type { SeasonDetail } from "../seasons/api.ts";
import { SeasonRepository } from "../seasons/repository.ts";
import { SurvivorTools } from "./tools.ts";

// More rows than there are Seasons, so the list never needs a second page.
const WHOLE_LIST = 1000;

const toSeasonFacts = (season: SeasonDetail) => ({
  number: season.number,
  title: season.title,
  location: season.location,
  premiereDate: season.premiereDate,
  finaleDate: season.finaleDate,
  days: season.dayCount,
  winner: season.winner?.billedName ?? null,
});

// A failed query is the server's fault and nothing a model can act on, so it becomes a defect: McpServer logs
// it and answers with a generic internal error.
export const SurvivorToolHandlers = SurvivorTools.toLayer(
  Effect.gen(function* () {
    const seasons = yield* SeasonRepository;

    return SurvivorTools.of({
      list_seasons: Effect.fn("SurvivorTools.list_seasons")(function* () {
        const all = yield* seasons.list({ limit: WHOLE_LIST, order: "asc" }).pipe(Effect.orDie);

        return { seasons: all.map(toSeasonFacts) };
      }),
    });
  }),
);
