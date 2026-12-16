import { Order, Schema } from "effect";
import type { SeasonDataset } from "./dataset.ts";
import type { Episode } from "./episode.ts";
import { AppearanceId, EpisodeId, PhaseId, TribeId } from "./ids.ts";
import type { Phase } from "./tribes.ts";

// One Appearance in the game at the end of an Episode. `tribeId` is `null` when it has no Tribe
// Membership in effect then: a late join before its start Episode, Earn the Merge before joining the
// merged Tribe, or an unpicked castaway before any Tribe is formed.
export const DerivedGameStateEntry = Schema.Struct({
  appearanceId: AppearanceId,
  tribeId: Schema.NullOr(TribeId),
});

export interface DerivedGameStateEntry extends Schema.Schema.Type<typeof DerivedGameStateEntry> {}

// The Game State at the end of one Episode: the Phase in effect and who is in the game, on which Tribe.
// `inGame` is ordered by Tribe name (no Tribe last), then billed name, then Appearance id.
export const DerivedEpisodeGameState = Schema.Struct({
  episodeId: EpisodeId,
  phaseId: PhaseId,
  inGame: Schema.Array(DerivedGameStateEntry),
});

export interface DerivedEpisodeGameState extends Schema.Schema.Type<
  typeof DerivedEpisodeGameState
> {}

interface TimelineEvent {
  readonly type: "exit" | "return";
  readonly order: number;
  readonly episodeNumber: number;
}

// Shared `order` is unique on a valid Season; an Exit sorts before a Return on a tie, as the
// validator replays them.
const byTimelineOrder = Order.combine(
  Order.mapInput(Order.Number, (event: TimelineEvent) => event.order),
  Order.mapInput(Order.Boolean, (event: TimelineEvent) => event.type === "return"),
);

const byEpisodeNumberThenId = Order.combine(
  Order.mapInput(Order.Number, (episode: Episode) => episode.number),
  Order.mapInput(Order.String, (episode: Episode) => episode.id),
);

interface SortableEntry {
  readonly entry: DerivedGameStateEntry;
  readonly tribeName: string | null;
  readonly billedName: string;
}

const byTribeNameThenBilledNameThenId = Order.combineAll([
  Order.mapInput(Order.Boolean, (item: SortableEntry) => item.tribeName === null),
  Order.mapInput(Order.String, (item: SortableEntry) => item.tribeName ?? ""),
  Order.mapInput(Order.String, (item: SortableEntry) => item.billedName),
  Order.mapInput(Order.String, (item: SortableEntry) => item.entry.appearanceId),
]);

// An Exit or Return counts at the end of the Episode it belongs to, even when its Tribal Council
// convened in the Episode before (Season 12's final four), and within an Episode by shared `order`
// (ADR 0006), so S27 Laura B., out and back on Day 1, is in the game at the end of Episode 1.
function isInGameAtEndOf(events: ReadonlyArray<TimelineEvent>, episodeNumber: number): boolean {
  let inGame = true;

  for (const event of events) {
    if (event.episodeNumber > episodeNumber) {
      continue;
    }

    // A later Exit from Redemption Island or the Edge of Extinction keeps an Appearance out.
    inGame = event.type === "return";
  }

  return inGame;
}

// Derives the Game State at the end of every Episode of a Season (ADR 0004). A Recap Episode holds no
// game event, so its Game State repeats the Episode before it. An Episode no Phase has started by
// (only possible in an invalid Season) has no Game State.
export function deriveSeasonGameStates(
  season: SeasonDataset,
): ReadonlyArray<DerivedEpisodeGameState> {
  const episodeNumberById = new Map<EpisodeId, number>();

  for (const episode of season.episodes) {
    if (!episodeNumberById.has(episode.id)) {
      episodeNumberById.set(episode.id, episode.number);
    }
  }

  const tribeNameById = new Map<TribeId, string>();

  for (const tribe of season.tribes) {
    tribeNameById.set(tribe.id, tribe.name);
  }

  const eventsByAppearanceId = new Map<AppearanceId, Array<TimelineEvent>>();

  const addEvent = (
    appearanceId: AppearanceId,
    type: TimelineEvent["type"],
    order: number,
    episodeId: EpisodeId,
  ): void => {
    const episodeNumber = episodeNumberById.get(episodeId);

    if (episodeNumber === undefined) {
      return;
    }

    const events = eventsByAppearanceId.get(appearanceId) ?? [];
    events.push({ type, order, episodeNumber });
    eventsByAppearanceId.set(appearanceId, events);
  };

  for (const exit of season.exits) {
    addEvent(exit.appearanceId, "exit", exit.order, exit.episodeId);
  }

  for (const entry of season.returns) {
    addEvent(entry.appearanceId, "return", entry.order, entry.episodeId);
  }

  for (const events of eventsByAppearanceId.values()) {
    events.sort(byTimelineOrder);
  }

  const phases: Array<{ readonly phase: Phase; readonly startEpisodeNumber: number }> = [];

  for (const phase of season.phases) {
    const startEpisodeNumber = episodeNumberById.get(phase.startEpisodeId);

    if (startEpisodeNumber !== undefined) {
      phases.push({ phase, startEpisodeNumber });
    }
  }

  const gameStates: Array<DerivedEpisodeGameState> = [];

  for (const episode of season.episodes.toSorted(byEpisodeNumberThenId)) {
    let active: (typeof phases)[number] | undefined;

    for (const candidate of phases) {
      if (candidate.startEpisodeNumber > episode.number) {
        continue;
      }

      if (
        active === undefined ||
        candidate.startEpisodeNumber > active.startEpisodeNumber ||
        (candidate.startEpisodeNumber === active.startEpisodeNumber &&
          candidate.phase.ordinal > active.phase.ordinal)
      ) {
        active = candidate;
      }
    }

    if (active === undefined) {
      continue;
    }

    const activePhase = active;
    const entries: Array<SortableEntry> = [];

    for (const appearance of season.appearances) {
      if (!isInGameAtEndOf(eventsByAppearanceId.get(appearance.id) ?? [], episode.number)) {
        continue;
      }

      let tribeId: TribeId | null = null;
      let latestStart = -1;
      let latestIsMove = false;

      for (const membership of season.tribeMemberships) {
        if (
          membership.appearanceId !== appearance.id ||
          membership.phaseId !== activePhase.phase.id
        ) {
          continue;
        }

        const isMove = membership.startEpisodeId !== null;

        const start =
          membership.startEpisodeId === null
            ? activePhase.startEpisodeNumber
            : episodeNumberById.get(membership.startEpisodeId);

        if (start === undefined || start > episode.number) {
          continue;
        }

        // A membership with its own start Episode is a move (or late join) that wins over the
        // Phase-start membership when both start in the same Episode (S27's Day 1 switch).
        if (start > latestStart || (start === latestStart && isMove && !latestIsMove)) {
          tribeId = membership.tribeId;
          latestStart = start;
          latestIsMove = isMove;
        }
      }

      entries.push({
        entry: { appearanceId: appearance.id, tribeId },
        tribeName: tribeId === null ? null : (tribeNameById.get(tribeId) ?? null),
        billedName: appearance.billedName,
      });
    }

    gameStates.push({
      episodeId: episode.id,
      phaseId: activePhase.phase.id,
      inGame: entries.toSorted(byTribeNameThenBilledNameThenId).map((item) => item.entry),
    });
  }

  return gameStates;
}
