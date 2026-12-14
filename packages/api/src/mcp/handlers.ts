import { Array as Arr, Effect, Option } from "effect";
import type { AppearanceDetail } from "../appearances/api.ts";
import { AppearanceRepository } from "../appearances/repository.ts";
import {
  FinalTribalCouncilLookup,
  FinalTribalCouncilRepository,
} from "../final-tribal-councils/repository.ts";
import type { PhaseDetail } from "../phases/api.ts";
import { PhaseRepository } from "../phases/repository.ts";
import type { SeasonDetail } from "../seasons/api.ts";
import { SeasonRepository } from "../seasons/repository.ts";
import { SurvivorTools, ToolInputError } from "./tools.ts";

// More rows than any one Season has, so these lists never need a second page.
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

const toAppearanceFacts = (appearance: AppearanceDetail) => ({
  season: appearance.season.number,
  castaway: appearance.castaway.name,
  billedName: appearance.billedName,
  placement: appearance.placement,
  age: appearance.age,
  hometown: appearance.hometown,
  occupation: appearance.occupation,
  isFinalist: appearance.isFinalist,
  isJuror: appearance.isJuror,
  isReturnee: appearance.isReturnee,
  exits: appearance.exits.map(({ day, episode, kind }) => ({
    kind,
    episode: episode.number,
    day,
  })),
  returns: appearance.returns.map(({ day, episode, kind }) => ({
    kind,
    episode: episode.number,
    day,
  })),
});

const toPhaseFacts = (phase: PhaseDetail) => ({
  kind: phase.kind,
  startEpisode: phase.startEpisode.number,
  tribes: Object.values(Arr.groupBy(phase.tribeMemberships, ({ tribe }) => tribe.id)).map(
    (memberships) => ({
      name: memberships[0].tribe.name,
      members: memberships.map(({ appearance, startEpisode }) =>
        startEpisode === null
          ? appearance.billedName
          : `${appearance.billedName} (from episode ${startEpisode.number})`,
      ),
    }),
  ),
});

// A failed query is the server's fault and nothing a model can act on, so it becomes a defect: McpServer logs
// it and answers with a generic internal error.
export const SurvivorToolHandlers = SurvivorTools.toLayer(
  Effect.gen(function* () {
    const seasons = yield* SeasonRepository;
    const appearances = yield* AppearanceRepository;
    const phases = yield* PhaseRepository;
    const finals = yield* FinalTribalCouncilRepository;

    const findSeason = Effect.fn("SurvivorTools.findSeason")(function* (
      number: number | undefined,
    ) {
      const [season] = yield* seasons
        .list({
          limit: 1,
          order: "desc",
          number: number === undefined ? undefined : [number],
        })
        .pipe(Effect.orDie);

      return (
        season ??
        (yield* new ToolInputError({
          message: `There is no Season ${number ?? ""} in the dataset. list_seasons shows every Season.`,
        }))
      );
    });

    return SurvivorTools.of({
      list_seasons: Effect.fn("SurvivorTools.list_seasons")(function* () {
        const all = yield* seasons.list({ limit: WHOLE_LIST, order: "asc" }).pipe(Effect.orDie);

        return { seasons: all.map(toSeasonFacts) };
      }),

      get_season: Effect.fn("SurvivorTools.get_season")(function* ({ season: number }) {
        const season = yield* findSeason(number);
        const window = { seasonId: season.id, limit: WHOLE_LIST } as const;

        const [cast, seasonPhases, final] = yield* Effect.all(
          [
            // Descending Boot Order: the Winner first.
            appearances.listBySeason({ ...window, order: "desc" }),
            phases.listBySeason({ ...window, order: "asc" }),
            finals.findBySeasonId(season.id),
          ],
          { concurrency: "unbounded" },
        ).pipe(Effect.orDie);

        return {
          season: toSeasonFacts(season),
          cast: Option.getOrElse(cast, () => []).map((item) => toAppearanceFacts(item.appearance)),
          phases: Option.getOrElse(seasonPhases, () => []).map(toPhaseFacts),
          juryVotes: FinalTribalCouncilLookup.$match(final, {
            SeasonNotFound: () => [],
            NoFinalTribalCouncil: () => [],
            Found: ({ finalTribalCouncil }) =>
              finalTribalCouncil.juryVotes.map(({ finalist, juror }) => ({
                juror: juror.billedName,
                votedFor: finalist.billedName,
              })),
          }),
        };
      }),
    });
  }),
);
