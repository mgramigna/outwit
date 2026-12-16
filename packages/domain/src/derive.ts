import { Order, Schema } from "effect";
import { Appearance } from "./appearance.ts";
import { Castaway } from "./castaway.ts";
import type { Dataset } from "./dataset.ts";
import { SeasonDataset } from "./dataset.ts";
import { DerivedEpisodeGameState, deriveSeasonGameStates } from "./game-state.ts";
import type { AppearanceId, CastawayId, PhaseId, TribeId } from "./ids.ts";
import { PositiveInt } from "./primitives.ts";
import { foldForSearch } from "./search.ts";
import type { Exit, Return } from "./tribal-council.ts";
import { Tribe } from "./tribes.ts";

// Derived facts computed at import and stored as columns (ADR 0004). Never authored.
//
// Appearance:
// - placement: Exited Appearances (not in the game at the end) fill places from last up in the order
//   of their last Exit from the game, ignoring later Exits from RI/EoE (ADR 0006): `castSize - rank`,
//   where `rank` is 0-based position among exited Appearances sorted by last game-Exit order. Finalists
//   (in the game at the end in a Season with a Final Tribal Council) are placed by Jury Vote count:
//   `1 + number of Finalists with strictly more Jury Votes`, so the Winner is 1 and equal counts share
//   a Placement. In the game with no Final Tribal Council (airing Season) → `null`.
// - bootOrder: 1…castSize, unique per Season. Exited Appearances first, by last game-Exit order; then
//   Finalists by Placement descending (worst first), Winner last, ties by billedName then id; or, in a
//   Season with no Final Tribal Council, the Appearances still in the game by billedName then id.
// - isFinalist: the Season has a Final Tribal Council and the Appearance is in the game at the end
//   (no Exit, or none after its last Return).
// - isWinner: it is the Final Tribal Council's Winner.
// - isJuror: it cast a Jury Vote (a tie-breaking Finalist included).
// - isReturnee: the Castaway has an Appearance in a Season with a lower number.
//
// Season:
// - episodeGameStates: the Game State at the end of each Episode, by Episode number (see
//   `deriveSeasonGameStates`).
//
// Tribe:
// - firstPhaseOrdinal: the lowest ordinal of a Phase in which the Tribe has a Tribe Membership.
//
// Castaway and Season:
// - searchName, searchTitle: the name and title folded for search. A numbered-only Season has no
//   title to search → `null`.
export const DerivedCastaway = Castaway.pipe(
  Schema.fieldsAssign({
    searchName: Schema.String,
  }),
);

export interface DerivedCastaway extends Schema.Schema.Type<typeof DerivedCastaway> {}

export const DerivedAppearance = Appearance.pipe(
  Schema.fieldsAssign({
    placement: Schema.NullOr(PositiveInt),
    bootOrder: PositiveInt,
    isFinalist: Schema.Boolean,
    isWinner: Schema.Boolean,
    isJuror: Schema.Boolean,
    isReturnee: Schema.Boolean,
  }),
);

export interface DerivedAppearance extends Schema.Schema.Type<typeof DerivedAppearance> {}

export const DerivedTribe = Tribe.pipe(
  Schema.fieldsAssign({
    firstPhaseOrdinal: PositiveInt,
  }),
);

export interface DerivedTribe extends Schema.Schema.Type<typeof DerivedTribe> {}

export const DerivedSeasonDataset = SeasonDataset.pipe(
  Schema.fieldsAssign({
    searchTitle: Schema.NullOr(Schema.String),
    tribes: Schema.Array(DerivedTribe),
    appearances: Schema.Array(DerivedAppearance),
    episodeGameStates: Schema.Array(DerivedEpisodeGameState),
  }),
);

export interface DerivedSeasonDataset extends Schema.Schema.Type<typeof DerivedSeasonDataset> {}

export const DerivedDataset = Schema.Struct({
  castaways: Schema.Array(DerivedCastaway),
  seasons: Schema.Array(DerivedSeasonDataset),
});

export interface DerivedDataset extends Schema.Schema.Type<typeof DerivedDataset> {}

interface Identified {
  readonly id: string;
}

const byId = Order.mapInput(Order.String, (item: Identified) => item.id);

const byBilledNameThenId = Order.combine(
  Order.mapInput(Order.String, (appearance: Appearance) => appearance.billedName),
  byId,
);

type AppearanceTimelineEvent =
  | { readonly type: "exit"; readonly exit: Exit }
  | { readonly type: "return"; readonly entry: Return };

function eventOrder(event: AppearanceTimelineEvent): number {
  return event.type === "exit" ? event.exit.order : event.entry.order;
}

// Replays each Appearance's Exits and Returns in chronological order to find who is out of the game
// at the end and which Exit was their last Exit from the game (ignoring later RI/EoE Exits, ADR 0006).
function lastGameExitByAppearance(
  exits: ReadonlyArray<Exit>,
  returns: ReadonlyArray<Return>,
): ReadonlyMap<AppearanceId, Exit> {
  const timelineByAppearance = new Map<AppearanceId, Array<AppearanceTimelineEvent>>();

  for (const exit of exits) {
    const existing = timelineByAppearance.get(exit.appearanceId);
    const event: AppearanceTimelineEvent = { type: "exit", exit };

    if (existing === undefined) {
      timelineByAppearance.set(exit.appearanceId, [event]);
    } else {
      existing.push(event);
    }
  }

  for (const entry of returns) {
    const existing = timelineByAppearance.get(entry.appearanceId);
    const event: AppearanceTimelineEvent = { type: "return", entry };

    if (existing === undefined) {
      timelineByAppearance.set(entry.appearanceId, [event]);
    } else {
      existing.push(event);
    }
  }

  const result = new Map<AppearanceId, Exit>();

  for (const [appearanceId, events] of timelineByAppearance) {
    events.sort((a, b) => eventOrder(a) - eventOrder(b));

    let inGame = true;
    let lastGameExit: Exit | undefined;

    for (const event of events) {
      if (event.type === "exit") {
        if (inGame) {
          lastGameExit = event.exit;
          inGame = false;
        }
      } else if (!inGame) {
        inGame = true;
      }
    }

    if (!inGame && lastGameExit !== undefined) {
      result.set(appearanceId, lastGameExit);
    }
  }

  return result;
}

function deriveSeason(
  season: Dataset["seasons"][number],
  seenCastaways: ReadonlySet<CastawayId>,
): DerivedSeasonDataset {
  const phaseOrdinalById = new Map<PhaseId, number>();

  for (const phase of season.phases) {
    phaseOrdinalById.set(phase.id, phase.ordinal);
  }

  const firstPhaseOrdinalByTribeId = new Map<TribeId, number>();

  for (const membership of season.tribeMemberships) {
    const ordinal = phaseOrdinalById.get(membership.phaseId);

    if (ordinal === undefined) {
      continue;
    }

    const current = firstPhaseOrdinalByTribeId.get(membership.tribeId);

    if (current === undefined || ordinal < current) {
      firstPhaseOrdinalByTribeId.set(membership.tribeId, ordinal);
    }
  }

  const tribes: Array<DerivedTribe> = season.tribes.map((tribe) => ({
    ...tribe,
    firstPhaseOrdinal: firstPhaseOrdinalByTribeId.get(tribe.id) ?? 1,
  }));

  const castSize = season.appearances.length;
  const lastExitByAppearanceId = lastGameExitByAppearance(season.exits, season.returns);

  const ftc = season.finalTribalCouncil;
  const jurorIds = new Set<AppearanceId>();
  const juryVotesByFinalist = new Map<AppearanceId, number>();

  if (ftc !== null) {
    for (const juryVote of ftc.juryVotes) {
      jurorIds.add(juryVote.jurorId);
      juryVotesByFinalist.set(
        juryVote.finalistId,
        (juryVotesByFinalist.get(juryVote.finalistId) ?? 0) + 1,
      );
    }
  }

  const exitedAppearances: Array<Appearance> = [];
  const remainingAppearances: Array<Appearance> = [];

  for (const appearance of season.appearances) {
    if (lastExitByAppearanceId.has(appearance.id)) {
      exitedAppearances.push(appearance);
    } else {
      remainingAppearances.push(appearance);
    }
  }

  const orderedExited = exitedAppearances.toSorted(
    Order.combine(
      Order.mapInput(
        Order.Number,
        (appearance: Appearance) => lastExitByAppearanceId.get(appearance.id)?.order ?? 0,
      ),
      byId,
    ),
  );

  const finalistIds: ReadonlyArray<AppearanceId> =
    ftc === null ? [] : remainingAppearances.map((appearance) => appearance.id);

  const placementByAppearanceId = new Map<AppearanceId, number | null>();

  for (let index = 0; index < orderedExited.length; index++) {
    const appearance = orderedExited[index];

    if (appearance !== undefined) {
      placementByAppearanceId.set(appearance.id, castSize - index);
    }
  }

  for (const appearance of remainingAppearances) {
    if (ftc === null) {
      placementByAppearanceId.set(appearance.id, null);
      continue;
    }

    const myVotes = juryVotesByFinalist.get(appearance.id) ?? 0;
    let strictlyMoreVotes = 0;

    for (const finalistId of finalistIds) {
      if ((juryVotesByFinalist.get(finalistId) ?? 0) > myVotes) {
        strictlyMoreVotes += 1;
      }
    }

    placementByAppearanceId.set(appearance.id, 1 + strictlyMoreVotes);
  }

  // With a Final Tribal Council: the Winner sorts last, then higher placements before lower ones.
  const orderedRemaining = remainingAppearances.toSorted(
    ftc === null
      ? byBilledNameThenId
      : Order.combineAll([
          Order.mapInput(Order.Boolean, (appearance: Appearance) => appearance.id === ftc.winnerId),
          Order.flip(
            Order.mapInput(
              Order.Number,
              (appearance: Appearance) => placementByAppearanceId.get(appearance.id) ?? 0,
            ),
          ),
          byBilledNameThenId,
        ]),
  );

  const bootOrderByAppearanceId = new Map<AppearanceId, number>();
  const orderedAll = [...orderedExited, ...orderedRemaining];

  for (let index = 0; index < orderedAll.length; index++) {
    const appearance = orderedAll[index];

    if (appearance !== undefined) {
      bootOrderByAppearanceId.set(appearance.id, index + 1);
    }
  }

  const appearances: Array<DerivedAppearance> = season.appearances.map((appearance) => ({
    ...appearance,
    placement: placementByAppearanceId.get(appearance.id) ?? null,
    bootOrder: bootOrderByAppearanceId.get(appearance.id) ?? 1,
    isFinalist: ftc !== null && !lastExitByAppearanceId.has(appearance.id),
    isWinner: ftc !== null && ftc.winnerId === appearance.id,
    isJuror: jurorIds.has(appearance.id),
    isReturnee: seenCastaways.has(appearance.castawayId),
  }));

  return {
    ...season,
    searchTitle: season.title === null ? null : foldForSearch(season.title),
    tribes,
    appearances,
    episodeGameStates: deriveSeasonGameStates(season),
  };
}

export function deriveDataset(dataset: Dataset): DerivedDataset {
  const castaways: Array<DerivedCastaway> = dataset.castaways
    .toSorted(
      Order.combine(
        Order.mapInput(Order.String, (castaway: Castaway) => castaway.name),
        byId,
      ),
    )
    .map((castaway) => ({ ...castaway, searchName: foldForSearch(castaway.name) }));

  const sortedSeasons = dataset.seasons.toSorted(
    Order.mapInput(Order.Number, (season: SeasonDataset) => season.number),
  );

  const seenCastaways = new Set<CastawayId>();
  const seasons: Array<DerivedSeasonDataset> = [];

  for (const season of sortedSeasons) {
    seasons.push(deriveSeason(season, seenCastaways));

    for (const appearance of season.appearances) {
      seenCastaways.add(appearance.castawayId);
    }
  }

  return {
    castaways,
    seasons,
  };
}
