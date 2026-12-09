import { Order, Schema } from "effect";
import { Appearance } from "./appearance.ts";
import { Castaway } from "./castaway.ts";
import type { Dataset } from "./dataset.ts";
import { SeasonDataset } from "./dataset.ts";
import type { AppearanceId, CastawayId, PhaseId, TribeId } from "./ids.ts";
import { PositiveInt } from "./primitives.ts";
import type { Exit } from "./tribal-council.ts";
import { Tribe } from "./tribes.ts";

// Derived facts computed at import and stored as columns (ADR 0004). Never authored.
//
// Appearance:
// - placement: Exits fill places from last up (`castSize - exit.order + 1`). Finalists (no Exit, Season has a
//   Final Tribal Council) are placed by Jury Vote count: `1 + number of Finalists with strictly more Jury
//   Votes`, so the Winner is 1 and equal counts share a Placement. No Exit and no Final Tribal Council
//   (still in the game in an airing Season) → `null`.
// - bootOrder: 1…castSize, unique per Season. Exited Appearances first, by Exit order; then Finalists by
//   Placement descending (worst first), Winner last, ties by billedName then id; or, in a Season with no
//   Final Tribal Council, the Appearances still in the game by billedName then id.
// - isFinalist: the Season has a Final Tribal Council and the Appearance has no Exit.
// - isWinner: it is the Final Tribal Council's Winner.
// - isJuror: it cast a Jury Vote (a tie-breaking Finalist included).
// - isReturnee: the Castaway has an Appearance in a Season with a lower number.
//
// Tribe:
// - firstPhaseOrdinal: the lowest ordinal of a Phase in which the Tribe has a Tribe Membership.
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
    tribes: Schema.Array(DerivedTribe),
    appearances: Schema.Array(DerivedAppearance),
  }),
);

export interface DerivedSeasonDataset extends Schema.Schema.Type<typeof DerivedSeasonDataset> {}

export const DerivedDataset = Schema.Struct({
  castaways: Schema.Array(Castaway),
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
  const exitByAppearanceId = new Map<AppearanceId, Exit>();

  for (const exit of season.exits) {
    exitByAppearanceId.set(exit.appearanceId, exit);
  }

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

  const finalistIds: Array<AppearanceId> = [];

  if (ftc !== null) {
    for (const appearance of season.appearances) {
      if (!exitByAppearanceId.has(appearance.id)) {
        finalistIds.push(appearance.id);
      }
    }
  }

  const placementByAppearanceId = new Map<AppearanceId, number | null>();

  for (const appearance of season.appearances) {
    const exit = exitByAppearanceId.get(appearance.id);

    if (exit !== undefined) {
      placementByAppearanceId.set(appearance.id, castSize - exit.order + 1);
      continue;
    }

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

  const exitedAppearances: Array<Appearance> = [];
  const remainingAppearances: Array<Appearance> = [];

  for (const appearance of season.appearances) {
    if (exitByAppearanceId.has(appearance.id)) {
      exitedAppearances.push(appearance);
    } else {
      remainingAppearances.push(appearance);
    }
  }

  const orderedExited = exitedAppearances.toSorted(
    Order.combine(
      Order.mapInput(
        Order.Number,
        (appearance: Appearance) => exitByAppearanceId.get(appearance.id)?.order ?? 0,
      ),
      byId,
    ),
  );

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
    isFinalist: ftc !== null && !exitByAppearanceId.has(appearance.id),
    isWinner: ftc !== null && ftc.winnerId === appearance.id,
    isJuror: jurorIds.has(appearance.id),
    isReturnee: seenCastaways.has(appearance.castawayId),
  }));

  return {
    ...season,
    tribes,
    appearances,
  };
}

export function deriveDataset(dataset: Dataset): DerivedDataset {
  const castaways = dataset.castaways.toSorted(
    Order.combine(
      Order.mapInput(Order.String, (castaway: Castaway) => castaway.name),
      byId,
    ),
  );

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
