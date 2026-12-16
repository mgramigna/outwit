import { CastawayId, foldForSearch } from "@outwit/domain";
import { Array as Arr, Effect, Option, Schema } from "effect";
import { type AppearanceDetail, AppearancesCursor } from "../appearances/api.ts";
import { AppearanceRepository } from "../appearances/repository.ts";
import type { CastawayDetail } from "../castaways/api.ts";
import { CastawayRepository } from "../castaways/repository.ts";
import {
  FinalTribalCouncilLookup,
  FinalTribalCouncilRepository,
} from "../final-tribal-councils/repository.ts";
import { fetchPage } from "../http/pagination.ts";
import type { PhaseDetail } from "../phases/api.ts";
import { PhaseRepository } from "../phases/repository.ts";
import { RankingRepository } from "../rankings/repository.ts";
import type { SeasonDetail } from "../seasons/api.ts";
import { SeasonRepository } from "../seasons/repository.ts";
import type { AppearanceSummary } from "../summaries.ts";
import { TribalCouncilRepository } from "../tribal-councils/repository.ts";
import {
  DEFAULT_RANKING_RESULTS,
  DEFAULT_RESULTS,
  MAX_RESULTS,
  SurvivorTools,
  ToolInputError,
} from "./tools.ts";

// More rows than any one Season or Castaway has, so these lists never need a second page.
const WHOLE_LIST = 1000;

const MAX_CANDIDATES = 10;

const decodeCastawayId = Schema.decodeOption(CastawayId);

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
  castawayId: appearance.castaway.id,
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

const describeCandidate = ({ appearances, name }: CastawayDetail) =>
  `${name} (${appearances.map(({ season }) => `S${season.number}`).join(", ")})`;

// A failed query is the server's fault and nothing a model can act on, so it becomes a defect: McpServer logs
// it and answers with a generic internal error.
export const SurvivorToolHandlers = SurvivorTools.toLayer(
  Effect.gen(function* () {
    const seasons = yield* SeasonRepository;
    const castaways = yield* CastawayRepository;
    const appearances = yield* AppearanceRepository;
    const phases = yield* PhaseRepository;
    const councils = yield* TribalCouncilRepository;
    const finals = yield* FinalTribalCouncilRepository;
    const rankings = yield* RankingRepository;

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

    const findCastaway = Effect.fn("SurvivorTools.findCastaway")(function* (ref: string) {
      const notFound = () =>
        new ToolInputError({
          message: `No Castaway matches "${ref}". Names are real names rather than nicknames; try the surname alone.`,
        });

      const id = decodeCastawayId(ref);

      if (Option.isSome(id)) {
        return yield* castaways
          .findById(id.value)
          .pipe(Effect.orDie, Effect.flatMap(Effect.fromOption), Effect.mapError(notFound));
      }

      const name = foldForSearch(ref).trim();

      if (name === "") {
        return yield* notFound();
      }

      const matches = yield* castaways
        .list({ limit: WHOLE_LIST, order: "asc", name })
        .pipe(Effect.orDie);

      const exact = matches.filter((match) => foldForSearch(match.name) === name);
      const [only, ...others] = exact.length > 0 ? exact : matches;

      if (only === undefined) {
        return yield* notFound();
      }

      if (others.length > 0) {
        const candidates = [only, ...others];
        const shown = candidates.slice(0, MAX_CANDIDATES).map(describeCandidate).join("; ");
        const hidden = candidates.length - MAX_CANDIDATES;

        return yield* new ToolInputError({
          message: `"${ref}" matches ${candidates.length} Castaways: ${shown}${hidden > 0 ? `; and ${hidden} more` : ""}. Call again with a full name.`,
        });
      }

      return only;
    });

    const appearanceIdsOf = (ref: string | undefined) =>
      ref === undefined
        ? Effect.undefined
        : Effect.map(findCastaway(ref), (castaway) => castaway.appearances.map(({ id }) => id));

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

      get_castaway: Effect.fn("SurvivorTools.get_castaway")(function* ({ castaway: ref }) {
        const castaway = yield* findCastaway(ref);

        const items = yield* appearances
          .listByCastaway({ castawayId: castaway.id, limit: WHOLE_LIST, order: "asc" })
          .pipe(Effect.orDie);

        return {
          castaway: castaway.name,
          castawayId: castaway.id,
          birthDate: castaway.birthDate,
          appearances: Option.getOrElse(items, () => []).map(({ appearance }) => ({
            ...toAppearanceFacts(appearance),
            tribes: appearance.tribeMemberships.map(({ phase, tribe }) => ({
              phase: phase.kind,
              tribe: tribe.name,
            })),
          })),
        };
      }),

      get_votes: Effect.fn("SurvivorTools.get_votes")(function* ({
        episode,
        season,
        target,
        voter,
      }) {
        if (season === undefined && voter === undefined && target === undefined) {
          return yield* new ToolInputError({ message: "Give a season, a voter or a target." });
        }

        if (season === undefined && episode !== undefined) {
          return yield* new ToolInputError({ message: "An episode needs a season." });
        }

        const [voterIds, targetIds] = yield* Effect.all(
          [appearanceIdsOf(voter), appearanceIdsOf(target)],
          { concurrency: "unbounded" },
        );

        // Without this a Season we don't have would read as a Season with no Votes.
        if (season !== undefined) {
          yield* findSeason(season);
        }

        const found = yield* councils
          .list({
            limit: MAX_RESULTS + 1,
            order: "asc",
            season: season === undefined ? undefined : [season],
            episode: episode === undefined ? undefined : [episode],
            voter: voterIds,
            target: targetIds,
          })
          .pipe(Effect.orDie);

        const includes = (
          ids: ReadonlyArray<string> | undefined,
          people: ReadonlyArray<AppearanceSummary>,
        ) => ids === undefined || people.some(({ id }) => ids.includes(id));

        const shown = found.slice(0, MAX_RESULTS).map((council) => ({
          season: council.season.number,
          episode: council.episode.number,
          episodeTitle: council.episode.title,
          day: council.day,
          tribes: council.tribes.map(({ name }) => name),
          votes: council.votes
            .filter(
              (vote) =>
                includes(voterIds, vote.voter === null ? [] : [vote.voter]) &&
                includes(targetIds, vote.targets),
            )
            .map((vote) => ({
              round: vote.round,
              voter: vote.voter?.billedName ?? null,
              targets: vote.targets.map(({ billedName }) => billedName),
              nullified: vote.nullified,
            })),
          left: council.exits.map(({ appearance, kind }) => ({
            castaway: appearance.billedName,
            kind,
          })),
        }));

        return {
          matchingVotes: shown.reduce((total, council) => total + council.votes.length, 0),
          truncated: found.length > MAX_RESULTS,
          councils: shown,
        };
      }),

      search_appearances: Effect.fn("SurvivorTools.search_appearances")(function* ({
        cursor,
        exitKinds,
        limit = DEFAULT_RESULTS,
        placements,
        seasons: numbers,
        ...flags
      }) {
        const filters = { ...flags, season: numbers, placement: placements, exitKind: exitKinds };

        const page = yield* fetchPage(
          AppearancesCursor,
          { ...filters, limit, cursor },
          (window) => appearances.list({ ...filters, ...window }).pipe(Effect.orDie),
          (item) => item.key,
        ).pipe(
          Effect.mapError(
            () =>
              new ToolInputError({
                message: "That cursor came from a call with other filters. Start again without it.",
              }),
          ),
        );

        return {
          appearances: page.data.map((item) => toAppearanceFacts(item.appearance)),
          nextCursor: page.nextCursor,
        };
      }),

      rank_castaways: Effect.fn("SurvivorTools.rank_castaways")(function* ({
        limit = DEFAULT_RANKING_RESULTS,
        scope = "career",
        seasons: numbers,
        stat,
      }) {
        const rows = yield* rankings
          .list({ stat, scope, season: numbers, limit: limit + 1, order: "asc" })
          .pipe(Effect.orDie);

        return {
          ranking: rows.slice(0, limit).map(({ entry }) => ({
            rank: entry.rank,
            castaway: entry.castaway.name,
            castawayId: entry.castaway.id,
            total: entry.total,
            seasons: entry.appearances.map(({ season }) => season.number),
          })),
          tieCutOff:
            rows[limit] !== undefined && rows[limit].entry.rank === rows[limit - 1]?.entry.rank,
        };
      }),
    });
  }),
);
