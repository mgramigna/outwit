import type { Appearance } from "../appearance.ts";
import type { SeasonDataset } from "../dataset.ts";
import type { Episode } from "../episode.ts";
import type {
  AppearanceId,
  CastawayId,
  EpisodeId,
  PhaseId,
  TribalCouncilId,
  TribeId,
} from "../ids.ts";
import type { Exit, ExitKind, Return, TribalCouncil } from "../tribal-council.ts";
import type { Phase, Tribe, TribeMembership } from "../tribes.ts";
import type { DatasetViolation } from "../validate.ts";
import { deriveSeasonGameStates } from "../game-state.ts";
import {
  collectDuplicateViolations,
  formatViolationPath,
  recordOccurrence,
  validateContiguousRounds,
  validateContiguousSequence,
} from "./helpers.ts";

export interface DecodedSeasonFile {
  readonly path: string;
  readonly fileNumber: number | undefined;
  readonly season: SeasonDataset;
}

export interface SeasonValidationContext {
  readonly castawayIds: ReadonlySet<CastawayId>;
  readonly checkCastawayRefs: boolean;
}

interface IndexedPhase {
  readonly index: number;
  readonly phase: Phase;
}

type TimelineEvent =
  | { readonly type: "exit"; readonly index: number; readonly exit: Exit }
  | { readonly type: "return"; readonly index: number; readonly entry: Return };

type AppearanceTimelineState = "in_game" | "after_game_exit" | "out";

// Losing a duel or a return challenge only ever leaves RI/EoE; quitting can leave either (ADR 0006).
const SIDE_ONLY_EXIT_KINDS: ReadonlySet<ExitKind> = new Set(["duel", "return_challenge"]);
const SIDE_EXIT_KINDS: ReadonlySet<ExitKind> = new Set([...SIDE_ONLY_EXIT_KINDS, "quit"]);

function timelineEventOrder(event: TimelineEvent): number {
  return event.type === "exit" ? event.exit.order : event.entry.order;
}

function timelineEventEpisodeId(event: TimelineEvent): EpisodeId {
  return event.type === "exit" ? event.exit.episodeId : event.entry.episodeId;
}

function compareTimelineEvents(a: TimelineEvent, b: TimelineEvent): number {
  const orderDiff = timelineEventOrder(a) - timelineEventOrder(b);

  if (orderDiff !== 0) {
    return orderDiff;
  }

  if (a.type !== b.type) {
    return a.type === "exit" ? -1 : 1;
  }

  return a.index - b.index;
}

// Exits that settle a tied vote after it, by a draw or a challenge.
const TIE_SETTLING_EXIT_KINDS: ReadonlySet<ExitKind> = new Set([
  "rock_draw",
  "fire_making",
  "tiebreaker_challenge",
]);

// An Exit at a Tribal Council happens on that council's Day, so a council-linked Exit with no Day of
// its own still has a known Day for chronology.
function knownExitDay(exit: Exit, index: SeasonIndex): number | null {
  if (exit.day !== null || exit.tribalCouncilId === null) {
    return exit.day;
  }

  return index.councilById.get(exit.tribalCouncilId)?.day ?? null;
}

function nextTimelineState(
  state: AppearanceTimelineState,
  event: TimelineEvent,
): AppearanceTimelineState {
  if (event.type === "exit") {
    return state === "in_game" ? "after_game_exit" : "out";
  }

  return state === "after_game_exit" ? "in_game" : state;
}

interface SeasonIndex {
  readonly episodeById: ReadonlyMap<EpisodeId, Episode>;
  readonly tribeById: ReadonlyMap<TribeId, Tribe>;
  readonly phaseById: ReadonlyMap<PhaseId, Phase>;
  readonly appearanceById: ReadonlyMap<AppearanceId, Appearance>;
  readonly councilById: ReadonlyMap<TribalCouncilId, TribalCouncil>;
  readonly exitsByAppearanceId: ReadonlyMap<AppearanceId, ReadonlyArray<Exit>>;
  readonly timelineByAppearanceId: ReadonlyMap<AppearanceId, ReadonlyArray<TimelineEvent>>;
  readonly indexedPhasesByOrdinal: ReadonlyArray<IndexedPhase>;
  readonly tribesInPhase: ReadonlyMap<PhaseId, ReadonlySet<TribeId>>;
  readonly tribesWithMemberships: ReadonlySet<TribeId>;
  readonly councilsWithExits: ReadonlySet<TribalCouncilId>;
  // The lowest Exit order linked to each council: anyone out of the game right before it cannot participate.
  readonly firstExitOrderByCouncilId: ReadonlyMap<TribalCouncilId, number>;
}

function buildSeasonIndex(season: SeasonDataset): SeasonIndex {
  const episodeById = new Map<EpisodeId, Episode>();

  for (const episode of season.episodes) {
    if (!episodeById.has(episode.id)) {
      episodeById.set(episode.id, episode);
    }
  }

  const tribeById = new Map<TribeId, Tribe>();

  for (const tribe of season.tribes) {
    if (!tribeById.has(tribe.id)) {
      tribeById.set(tribe.id, tribe);
    }
  }

  const phaseById = new Map<PhaseId, Phase>();
  const indexedPhases: Array<IndexedPhase> = [];

  for (let index = 0; index < season.phases.length; index++) {
    const phase = season.phases[index];

    if (phase === undefined) {
      continue;
    }

    if (!phaseById.has(phase.id)) {
      phaseById.set(phase.id, phase);
    }

    indexedPhases.push({ index, phase });
  }

  const indexedPhasesByOrdinal = indexedPhases.toSorted(
    (a, b) => a.phase.ordinal - b.phase.ordinal || a.index - b.index,
  );

  const appearanceById = new Map<AppearanceId, Appearance>();

  for (const appearance of season.appearances) {
    if (!appearanceById.has(appearance.id)) {
      appearanceById.set(appearance.id, appearance);
    }
  }

  const councilById = new Map<TribalCouncilId, TribalCouncil>();

  for (const council of season.tribalCouncils) {
    if (!councilById.has(council.id)) {
      councilById.set(council.id, council);
    }
  }

  const exitsByAppearanceId = new Map<AppearanceId, Array<Exit>>();
  const timelineByAppearanceId = new Map<AppearanceId, Array<TimelineEvent>>();
  const councilsWithExits = new Set<TribalCouncilId>();
  const firstExitOrderByCouncilId = new Map<TribalCouncilId, number>();

  for (let i = 0; i < season.exits.length; i++) {
    const exit = season.exits[i];

    if (exit === undefined) {
      continue;
    }

    const existingExits = exitsByAppearanceId.get(exit.appearanceId);

    if (existingExits === undefined) {
      exitsByAppearanceId.set(exit.appearanceId, [exit]);
    } else {
      existingExits.push(exit);
    }

    const timeline = timelineByAppearanceId.get(exit.appearanceId);
    const event: TimelineEvent = { type: "exit", index: i, exit };

    if (timeline === undefined) {
      timelineByAppearanceId.set(exit.appearanceId, [event]);
    } else {
      timeline.push(event);
    }

    if (exit.tribalCouncilId !== null) {
      councilsWithExits.add(exit.tribalCouncilId);

      const firstOrder = firstExitOrderByCouncilId.get(exit.tribalCouncilId);

      if (firstOrder === undefined || exit.order < firstOrder) {
        firstExitOrderByCouncilId.set(exit.tribalCouncilId, exit.order);
      }
    }
  }

  for (let i = 0; i < season.returns.length; i++) {
    const entry = season.returns[i];

    if (entry === undefined) {
      continue;
    }

    const timeline = timelineByAppearanceId.get(entry.appearanceId);
    const event: TimelineEvent = { type: "return", index: i, entry };

    if (timeline === undefined) {
      timelineByAppearanceId.set(entry.appearanceId, [event]);
    } else {
      timeline.push(event);
    }
  }

  for (const events of timelineByAppearanceId.values()) {
    events.sort(compareTimelineEvents);
  }

  const tribesInPhase = new Map<PhaseId, Set<TribeId>>();
  const tribesWithMemberships = new Set<TribeId>();

  for (const membership of season.tribeMemberships) {
    tribesWithMemberships.add(membership.tribeId);

    let phaseTribes = tribesInPhase.get(membership.phaseId);

    if (phaseTribes === undefined) {
      phaseTribes = new Set<TribeId>();
      tribesInPhase.set(membership.phaseId, phaseTribes);
    }

    phaseTribes.add(membership.tribeId);
  }

  return {
    episodeById,
    tribeById,
    phaseById,
    appearanceById,
    councilById,
    exitsByAppearanceId,
    timelineByAppearanceId,
    indexedPhasesByOrdinal,
    tribesInPhase,
    tribesWithMemberships,
    councilsWithExits,
    firstExitOrderByCouncilId,
  };
}

export function collectSeasonIds(
  entry: DecodedSeasonFile,
  idsByValue: Map<string, Array<string>>,
): void {
  const { path, season } = entry;

  recordOccurrence(idsByValue, season.id, formatViolationPath(path, "id"));

  for (let index = 0; index < season.episodes.length; index++) {
    const episode = season.episodes[index];

    if (episode !== undefined) {
      recordOccurrence(idsByValue, episode.id, formatViolationPath(path, `episodes[${index}].id`));
    }
  }

  for (let index = 0; index < season.tribes.length; index++) {
    const tribe = season.tribes[index];

    if (tribe !== undefined) {
      recordOccurrence(idsByValue, tribe.id, formatViolationPath(path, `tribes[${index}].id`));
    }
  }

  for (let index = 0; index < season.phases.length; index++) {
    const phase = season.phases[index];

    if (phase !== undefined) {
      recordOccurrence(idsByValue, phase.id, formatViolationPath(path, `phases[${index}].id`));
    }
  }

  for (let index = 0; index < season.appearances.length; index++) {
    const appearance = season.appearances[index];

    if (appearance !== undefined) {
      recordOccurrence(
        idsByValue,
        appearance.id,
        formatViolationPath(path, `appearances[${index}].id`),
      );
    }
  }

  for (let index = 0; index < season.tribeMemberships.length; index++) {
    const membership = season.tribeMemberships[index];

    if (membership !== undefined) {
      recordOccurrence(
        idsByValue,
        membership.id,
        formatViolationPath(path, `tribeMemberships[${index}].id`),
      );
    }
  }

  for (let councilIndex = 0; councilIndex < season.tribalCouncils.length; councilIndex++) {
    const council = season.tribalCouncils[councilIndex];

    if (council === undefined) {
      continue;
    }

    recordOccurrence(
      idsByValue,
      council.id,
      formatViolationPath(path, `tribalCouncils[${councilIndex}].id`),
    );

    for (let voteIndex = 0; voteIndex < council.votes.length; voteIndex++) {
      const vote = council.votes[voteIndex];

      if (vote !== undefined) {
        recordOccurrence(
          idsByValue,
          vote.id,
          formatViolationPath(path, `tribalCouncils[${councilIndex}].votes[${voteIndex}].id`),
        );
      }
    }
  }

  for (let index = 0; index < season.exits.length; index++) {
    const exit = season.exits[index];

    if (exit !== undefined) {
      recordOccurrence(idsByValue, exit.id, formatViolationPath(path, `exits[${index}].id`));
    }
  }

  for (let index = 0; index < season.returns.length; index++) {
    const entry = season.returns[index];

    if (entry !== undefined) {
      recordOccurrence(idsByValue, entry.id, formatViolationPath(path, `returns[${index}].id`));
    }
  }

  if (season.finalTribalCouncil !== null) {
    const ftc = season.finalTribalCouncil;

    recordOccurrence(idsByValue, ftc.id, formatViolationPath(path, "finalTribalCouncil.id"));

    for (let index = 0; index < ftc.juryVotes.length; index++) {
      const juryVote = ftc.juryVotes[index];

      if (juryVote !== undefined) {
        recordOccurrence(
          idsByValue,
          juryVote.id,
          formatViolationPath(path, `finalTribalCouncil.juryVotes[${index}].id`),
        );
      }
    }
  }
}

function validateSeasonReferences(
  entry: DecodedSeasonFile,
  index: SeasonIndex,
  context: SeasonValidationContext,
  violations: Array<DatasetViolation>,
): void {
  const { path, season } = entry;

  if (context.checkCastawayRefs) {
    for (let i = 0; i < season.appearances.length; i++) {
      const appearance = season.appearances[i];

      if (appearance !== undefined && !context.castawayIds.has(appearance.castawayId)) {
        violations.push({
          path: formatViolationPath(path, `appearances[${i}].castawayId`),
          message: `Unknown Castaway ID "${appearance.castawayId}"`,
        });
      }
    }
  }

  for (let i = 0; i < season.phases.length; i++) {
    const phase = season.phases[i];

    if (phase !== undefined && !index.episodeById.has(phase.startEpisodeId)) {
      violations.push({
        path: formatViolationPath(path, `phases[${i}].startEpisodeId`),
        message: `Unknown Episode ID "${phase.startEpisodeId}" in Season ${season.number}`,
      });
    }
  }

  for (let i = 0; i < season.tribeMemberships.length; i++) {
    const membership = season.tribeMemberships[i];

    if (membership === undefined) {
      continue;
    }

    if (!index.appearanceById.has(membership.appearanceId)) {
      violations.push({
        path: formatViolationPath(path, `tribeMemberships[${i}].appearanceId`),
        message: `Unknown Appearance ID "${membership.appearanceId}" in Season ${season.number}`,
      });
    }

    if (!index.phaseById.has(membership.phaseId)) {
      violations.push({
        path: formatViolationPath(path, `tribeMemberships[${i}].phaseId`),
        message: `Unknown Phase ID "${membership.phaseId}" in Season ${season.number}`,
      });
    }

    if (!index.tribeById.has(membership.tribeId)) {
      violations.push({
        path: formatViolationPath(path, `tribeMemberships[${i}].tribeId`),
        message: `Unknown Tribe ID "${membership.tribeId}" in Season ${season.number}`,
      });
    }

    if (membership.startEpisodeId !== null && !index.episodeById.has(membership.startEpisodeId)) {
      violations.push({
        path: formatViolationPath(path, `tribeMemberships[${i}].startEpisodeId`),
        message: `Unknown Episode ID "${membership.startEpisodeId}" in Season ${season.number}`,
      });
    }
  }

  for (let i = 0; i < season.tribalCouncils.length; i++) {
    const council = season.tribalCouncils[i];

    if (council === undefined) {
      continue;
    }

    if (!index.episodeById.has(council.episodeId)) {
      violations.push({
        path: formatViolationPath(path, `tribalCouncils[${i}].episodeId`),
        message: `Unknown Episode ID "${council.episodeId}" in Season ${season.number}`,
      });
    }

    for (let j = 0; j < council.tribeIds.length; j++) {
      const tribeId = council.tribeIds[j];

      if (tribeId !== undefined && !index.tribeById.has(tribeId)) {
        violations.push({
          path: formatViolationPath(path, `tribalCouncils[${i}].tribeIds[${j}]`),
          message: `Unknown Tribe ID "${tribeId}" in Season ${season.number}`,
        });
      }
    }

    for (let j = 0; j < council.votes.length; j++) {
      const vote = council.votes[j];

      if (vote === undefined) {
        continue;
      }

      if (vote.voterId !== null && !index.appearanceById.has(vote.voterId)) {
        violations.push({
          path: formatViolationPath(path, `tribalCouncils[${i}].votes[${j}].voterId`),
          message: `Unknown Appearance ID "${vote.voterId}" in Season ${season.number}`,
        });
      }

      for (let k = 0; k < vote.targetIds.length; k++) {
        const targetId = vote.targetIds[k];

        if (targetId !== undefined && !index.appearanceById.has(targetId)) {
          violations.push({
            path: formatViolationPath(path, `tribalCouncils[${i}].votes[${j}].targetIds[${k}]`),
            message: `Unknown Appearance ID "${targetId}" in Season ${season.number}`,
          });
        }
      }
    }
  }

  for (let i = 0; i < season.exits.length; i++) {
    const exit = season.exits[i];

    if (exit === undefined) {
      continue;
    }

    if (!index.appearanceById.has(exit.appearanceId)) {
      violations.push({
        path: formatViolationPath(path, `exits[${i}].appearanceId`),
        message: `Unknown Appearance ID "${exit.appearanceId}" in Season ${season.number}`,
      });
    }

    if (!index.episodeById.has(exit.episodeId)) {
      violations.push({
        path: formatViolationPath(path, `exits[${i}].episodeId`),
        message: `Unknown Episode ID "${exit.episodeId}" in Season ${season.number}`,
      });
    }

    if (exit.tribalCouncilId !== null && !index.councilById.has(exit.tribalCouncilId)) {
      violations.push({
        path: formatViolationPath(path, `exits[${i}].tribalCouncilId`),
        message: `Unknown Tribal Council ID "${exit.tribalCouncilId}" in Season ${season.number}`,
      });
    }
  }

  for (let i = 0; i < season.returns.length; i++) {
    const entry = season.returns[i];

    if (entry === undefined) {
      continue;
    }

    if (!index.appearanceById.has(entry.appearanceId)) {
      violations.push({
        path: formatViolationPath(path, `returns[${i}].appearanceId`),
        message: `Unknown Appearance ID "${entry.appearanceId}" in Season ${season.number}`,
      });
    }

    if (!index.episodeById.has(entry.episodeId)) {
      violations.push({
        path: formatViolationPath(path, `returns[${i}].episodeId`),
        message: `Unknown Episode ID "${entry.episodeId}" in Season ${season.number}`,
      });
    }
  }

  if (season.finalTribalCouncil !== null) {
    const ftc = season.finalTribalCouncil;

    if (!index.episodeById.has(ftc.episodeId)) {
      violations.push({
        path: formatViolationPath(path, "finalTribalCouncil.episodeId"),
        message: `Unknown Episode ID "${ftc.episodeId}" in Season ${season.number}`,
      });
    }

    if (!index.appearanceById.has(ftc.winnerId)) {
      violations.push({
        path: formatViolationPath(path, "finalTribalCouncil.winnerId"),
        message: `Unknown Appearance ID "${ftc.winnerId}" in Season ${season.number}`,
      });
    }

    for (let j = 0; j < ftc.juryVotes.length; j++) {
      const juryVote = ftc.juryVotes[j];

      if (juryVote === undefined) {
        continue;
      }

      if (!index.appearanceById.has(juryVote.jurorId)) {
        violations.push({
          path: formatViolationPath(path, `finalTribalCouncil.juryVotes[${j}].jurorId`),
          message: `Unknown Appearance ID "${juryVote.jurorId}" in Season ${season.number}`,
        });
      }

      if (!index.appearanceById.has(juryVote.finalistId)) {
        violations.push({
          path: formatViolationPath(path, `finalTribalCouncil.juryVotes[${j}].finalistId`),
          message: `Unknown Appearance ID "${juryVote.finalistId}" in Season ${season.number}`,
        });
      }
    }
  }
}

function validateSeasonNaturalKeys(
  entry: DecodedSeasonFile,
  violations: Array<DatasetViolation>,
): void {
  const { path, season } = entry;

  const appearancesByCastaway = new Map<CastawayId, Array<string>>();

  for (let i = 0; i < season.appearances.length; i++) {
    const appearance = season.appearances[i];

    if (appearance !== undefined) {
      recordOccurrence(
        appearancesByCastaway,
        appearance.castawayId,
        formatViolationPath(path, `appearances[${i}].castawayId`),
      );
    }
  }

  collectDuplicateViolations(
    appearancesByCastaway,
    (castawayId, otherPaths) =>
      `Duplicate Appearance for Castaway "${castawayId}" in Season ${season.number} (also used at ${otherPaths.join(", ")})`,
    violations,
  );

  const tribesByName = new Map<string, Array<string>>();

  for (let i = 0; i < season.tribes.length; i++) {
    const tribe = season.tribes[i];

    if (tribe !== undefined) {
      recordOccurrence(tribesByName, tribe.name, formatViolationPath(path, `tribes[${i}].name`));
    }
  }

  collectDuplicateViolations(
    tribesByName,
    (name, otherPaths) =>
      `Duplicate Tribe name "${name}" in Season ${season.number} (also used at ${otherPaths.join(", ")})`,
    violations,
  );

  for (let i = 0; i < season.tribalCouncils.length; i++) {
    const council = season.tribalCouncils[i];

    if (council === undefined) {
      continue;
    }

    const tribesOnCouncil = new Map<TribeId, Array<string>>();

    for (let j = 0; j < council.tribeIds.length; j++) {
      const tribeId = council.tribeIds[j];

      if (tribeId !== undefined) {
        recordOccurrence(
          tribesOnCouncil,
          tribeId,
          formatViolationPath(path, `tribalCouncils[${i}].tribeIds[${j}]`),
        );
      }
    }

    collectDuplicateViolations(
      tribesOnCouncil,
      (tribeId, otherPaths) =>
        `Duplicate Tribe ID "${tribeId}" on Tribal Council ${council.number} (also used at ${otherPaths.join(", ")})`,
      violations,
    );
  }

  if (season.finalTribalCouncil !== null) {
    const juryVotesByJuror = new Map<AppearanceId, Array<string>>();
    const { juryVotes } = season.finalTribalCouncil;

    for (let j = 0; j < juryVotes.length; j++) {
      const juryVote = juryVotes[j];

      if (juryVote !== undefined) {
        recordOccurrence(
          juryVotesByJuror,
          juryVote.jurorId,
          formatViolationPath(path, `finalTribalCouncil.juryVotes[${j}].jurorId`),
        );
      }
    }

    collectDuplicateViolations(
      juryVotesByJuror,
      (jurorId, otherPaths) =>
        `Duplicate Jury Vote for Juror "${jurorId}" in Season ${season.number} (also used at ${otherPaths.join(", ")})`,
      violations,
    );
  }
}

function validateEpisodes(
  entry: DecodedSeasonFile,
  index: SeasonIndex,
  violations: Array<DatasetViolation>,
): void {
  const { path, season } = entry;

  validateContiguousSequence(
    {
      items: season.episodes,
      getNumber: (episode) => episode.number,
      getItemPath: (itemIndex) => formatViolationPath(path, `episodes[${itemIndex}].number`),
      containerPath: formatViolationPath(path, "episodes"),
      label: "Episode number",
    },
    violations,
  );

  // Recap Episodes play no Days and carry no game events (#50, #58).
  const episodeReferences: Array<{ readonly field: string; readonly episodeId: EpisodeId }> = [
    ...season.phases.map((phase, i) => ({
      field: `phases[${i}].startEpisodeId`,
      episodeId: phase.startEpisodeId,
    })),
    ...season.tribeMemberships.flatMap((membership, i) =>
      membership.startEpisodeId === null
        ? []
        : [
            {
              field: `tribeMemberships[${i}].startEpisodeId`,
              episodeId: membership.startEpisodeId,
            },
          ],
    ),
    ...season.tribalCouncils.map((council, i) => ({
      field: `tribalCouncils[${i}].episodeId`,
      episodeId: council.episodeId,
    })),
    ...season.exits.map((exit, i) => ({
      field: `exits[${i}].episodeId`,
      episodeId: exit.episodeId,
    })),
    ...season.returns.map((entry, i) => ({
      field: `returns[${i}].episodeId`,
      episodeId: entry.episodeId,
    })),
    ...(season.finalTribalCouncil === null
      ? []
      : [
          { field: "finalTribalCouncil.episodeId", episodeId: season.finalTribalCouncil.episodeId },
        ]),
  ];

  for (const { field, episodeId } of episodeReferences) {
    const episode = index.episodeById.get(episodeId);

    if (episode?.kind === "recap") {
      violations.push({
        path: formatViolationPath(path, field),
        message: `Cannot reference recap Episode ${episode.number} ("${episode.id}"), which has no game events`,
      });
    }
  }
}

function validatePhases(
  entry: DecodedSeasonFile,
  index: SeasonIndex,
  violations: Array<DatasetViolation>,
): void {
  const { path, season } = entry;

  validateContiguousSequence(
    {
      items: season.phases,
      getNumber: (phase) => phase.ordinal,
      getItemPath: (i) => formatViolationPath(path, `phases[${i}].ordinal`),
      containerPath: formatViolationPath(path, "phases"),
      label: "Phase ordinal",
    },
    violations,
  );

  const originalPaths: Array<string> = [];
  const mergedPhases: Array<IndexedPhase> = [];
  let maxOrdinal = 0;

  for (let i = 0; i < season.phases.length; i++) {
    const phase = season.phases[i];

    if (phase === undefined) {
      continue;
    }

    if (phase.ordinal > maxOrdinal) {
      maxOrdinal = phase.ordinal;
    }

    if (phase.kind === "original") {
      originalPaths.push(formatViolationPath(path, `phases[${i}].kind`));
    } else if (phase.kind === "merged") {
      mergedPhases.push({ index: i, phase });
    }

    if (phase.ordinal === 1) {
      if (phase.kind !== "original") {
        violations.push({
          path: formatViolationPath(path, `phases[${i}].kind`),
          message: `Phase with ordinal 1 must have kind "original" (got "${phase.kind}")`,
        });
      }

      const startEpisode = index.episodeById.get(phase.startEpisodeId);

      if (startEpisode !== undefined && startEpisode.number !== 1) {
        violations.push({
          path: formatViolationPath(path, `phases[${i}].startEpisodeId`),
          message: `Original Phase (ordinal 1) must start at Episode 1 (got Episode ${startEpisode.number}, "${phase.startEpisodeId}")`,
        });
      }
    }
  }

  if (originalPaths.length === 0) {
    violations.push({
      path: formatViolationPath(path, "phases"),
      message: `Season ${season.number} must have an "original" Phase`,
    });
  } else if (originalPaths.length > 1) {
    for (let i = 0; i < originalPaths.length; i++) {
      const currentPath = originalPaths[i];

      if (currentPath === undefined) {
        continue;
      }

      const otherPaths = originalPaths.filter((_, otherIndex) => otherIndex !== i);

      violations.push({
        path: currentPath,
        message: `Season ${season.number} must have exactly one "original" Phase (also found at ${otherPaths.join(", ")})`,
      });
    }
  }

  // Start Episodes must strictly increase with Phase ordinal.
  let previousOrdinal: number | undefined;
  let previousMaxEpisodeNumber: number | undefined;
  let currentGroupOrdinal: number | undefined;
  let currentGroupMaxEpisodeNumber: number | undefined;

  for (const item of index.indexedPhasesByOrdinal) {
    const startEpisode = index.episodeById.get(item.phase.startEpisodeId);

    if (currentGroupOrdinal !== item.phase.ordinal) {
      if (currentGroupOrdinal !== undefined && currentGroupMaxEpisodeNumber !== undefined) {
        previousOrdinal = currentGroupOrdinal;
        previousMaxEpisodeNumber = currentGroupMaxEpisodeNumber;
      }

      currentGroupOrdinal = item.phase.ordinal;
      currentGroupMaxEpisodeNumber = undefined;
    }

    if (startEpisode === undefined) {
      continue;
    }

    if (
      previousOrdinal !== undefined &&
      previousMaxEpisodeNumber !== undefined &&
      startEpisode.number <= previousMaxEpisodeNumber
    ) {
      violations.push({
        path: formatViolationPath(path, `phases[${item.index}].startEpisodeId`),
        message: `Phase ${item.phase.ordinal} start Episode (${startEpisode.number}, "${item.phase.startEpisodeId}") must be after Phase ${previousOrdinal} start Episode (${previousMaxEpisodeNumber})`,
      });
    }

    if (
      currentGroupMaxEpisodeNumber === undefined ||
      startEpisode.number > currentGroupMaxEpisodeNumber
    ) {
      currentGroupMaxEpisodeNumber = startEpisode.number;
    }
  }

  if (mergedPhases.length > 1) {
    const mergedPaths = mergedPhases.map((item) =>
      formatViolationPath(path, `phases[${item.index}].kind`),
    );

    for (let i = 0; i < mergedPaths.length; i++) {
      const currentPath = mergedPaths[i];

      if (currentPath === undefined) {
        continue;
      }

      const otherPaths = mergedPaths.filter((_, otherIndex) => otherIndex !== i);

      violations.push({
        path: currentPath,
        message: `Season ${season.number} can have at most one "merged" Phase (also found at ${otherPaths.join(", ")})`,
      });
    }
  }

  for (const item of mergedPhases) {
    if (item.phase.ordinal !== maxOrdinal) {
      violations.push({
        path: formatViolationPath(path, `phases[${item.index}].kind`),
        message: `"merged" Phase (ordinal ${item.phase.ordinal}) must be the last Phase (max ordinal is ${maxOrdinal})`,
      });
    }

    const phaseTribes = index.tribesInPhase.get(item.phase.id);
    const tribeCount = phaseTribes?.size ?? 0;

    if (tribeCount !== 1) {
      const tribeList =
        phaseTribes !== undefined && tribeCount > 0 ? `: ${[...phaseTribes].join(", ")}` : "";

      violations.push({
        path: formatViolationPath(path, `phases[${item.index}]`),
        message: `"merged" Phase "${item.phase.id}" memberships must use exactly one Tribe (found ${tribeCount}${tribeList})`,
      });
    }
  }
}

function findNextPhase(
  indexedPhasesByOrdinal: ReadonlyArray<IndexedPhase>,
  ordinal: number,
): Phase | undefined {
  for (const item of indexedPhasesByOrdinal) {
    if (item.phase.ordinal > ordinal) {
      return item.phase;
    }
  }

  return undefined;
}

function validateTribeMemberships(
  entry: DecodedSeasonFile,
  index: SeasonIndex,
  violations: Array<DatasetViolation>,
): void {
  const { path, season } = entry;

  // Every Appearance has a membership in the first Phase (ordinal 1), except one that leaves in
  // Phase 1 with no Tribal Council and never joins a Tribe (e.g. Season 10's unpicked castaways, #49).
  const firstPhaseItem = index.indexedPhasesByOrdinal.find((item) => item.phase.ordinal === 1);

  if (firstPhaseItem !== undefined) {
    const appearancesWithAnyMembership = new Set<AppearanceId>();
    const appearancesInFirstPhase = new Set<AppearanceId>();

    for (const membership of season.tribeMemberships) {
      appearancesWithAnyMembership.add(membership.appearanceId);

      if (membership.phaseId === firstPhaseItem.phase.id) {
        appearancesInFirstPhase.add(membership.appearanceId);
      }
    }

    const exitedPhase1WithoutCouncil = (appearanceId: AppearanceId): boolean => {
      const timeline = index.timelineByAppearanceId.get(appearanceId);

      if (timeline === undefined || timeline.some((event) => event.type === "return")) {
        return false;
      }

      // Only the Exit from the game counts: a later Exit from RI/EoE says nothing about the Tribe it played on.
      const gameExit = timeline[0];

      if (gameExit?.type !== "exit") {
        return false;
      }

      const exitEpisode = index.episodeById.get(gameExit.exit.episodeId);

      return (
        gameExit.exit.tribalCouncilId === null &&
        exitEpisode !== undefined &&
        findPhaseForEpisode(index, exitEpisode.number)?.id === firstPhaseItem.phase.id
      );
    };

    for (let i = 0; i < season.appearances.length; i++) {
      const appearance = season.appearances[i];

      if (appearance === undefined || appearancesInFirstPhase.has(appearance.id)) {
        continue;
      }

      if (
        !appearancesWithAnyMembership.has(appearance.id) &&
        exitedPhase1WithoutCouncil(appearance.id)
      ) {
        continue;
      }

      violations.push({
        path: formatViolationPath(path, `appearances[${i}].id`),
        message: `Appearance "${appearance.id}" (${appearance.billedName}) has no Tribe Membership in Phase 1 ("${firstPhaseItem.phase.id}")`,
      });
    }
  }

  // Every Tribe has at least one membership (needed for firstPhaseOrdinal).
  for (let i = 0; i < season.tribes.length; i++) {
    const tribe = season.tribes[i];

    if (tribe !== undefined && !index.tribesWithMemberships.has(tribe.id)) {
      violations.push({
        path: formatViolationPath(path, `tribes[${i}].id`),
        message: `Tribe "${tribe.name}" ("${tribe.id}") has no Tribe Memberships`,
      });
    }
  }

  for (let i = 0; i < season.tribeMemberships.length; i++) {
    const membership = season.tribeMemberships[i];

    if (membership === undefined) {
      continue;
    }

    const phase = index.phaseById.get(membership.phaseId);

    // A membership starting after its Phase began (startEpisodeId non-null: a move or late join) must start inside that Phase.
    if (membership.startEpisodeId !== null && phase !== undefined) {
      const moveEpisode = index.episodeById.get(membership.startEpisodeId);

      if (moveEpisode !== undefined) {
        const phaseStartEpisode = index.episodeById.get(phase.startEpisodeId);

        if (phaseStartEpisode !== undefined && moveEpisode.number < phaseStartEpisode.number) {
          violations.push({
            path: formatViolationPath(path, `tribeMemberships[${i}].startEpisodeId`),
            message: `Tribe Membership "${membership.id}" starts at Episode ${moveEpisode.number} ("${membership.startEpisodeId}"), before Phase ${phase.ordinal} start Episode ${phaseStartEpisode.number}`,
          });
        }

        const nextPhase = findNextPhase(index.indexedPhasesByOrdinal, phase.ordinal);

        if (nextPhase !== undefined) {
          const nextPhaseStartEpisode = index.episodeById.get(nextPhase.startEpisodeId);

          if (
            nextPhaseStartEpisode !== undefined &&
            moveEpisode.number >= nextPhaseStartEpisode.number
          ) {
            violations.push({
              path: formatViolationPath(path, `tribeMemberships[${i}].startEpisodeId`),
              message: `Tribe Membership "${membership.id}" starts at Episode ${moveEpisode.number} ("${membership.startEpisodeId}"), which must be before Phase ${nextPhase.ordinal} start Episode ${nextPhaseStartEpisode.number}`,
            });
          }
        }
      }
    }

    // No membership starts while its Appearance is out of the game (ADR 0006). A membership
    // starting in a Return's Episode counts as starting after the Return, since memberships have no order.
    const timeline = index.timelineByAppearanceId.get(membership.appearanceId);

    if (timeline === undefined) {
      continue;
    }

    const effectiveStartEpisodeId = membership.startEpisodeId ?? phase?.startEpisodeId;

    const startEpisode =
      effectiveStartEpisodeId !== undefined
        ? index.episodeById.get(effectiveStartEpisodeId)
        : undefined;

    if (startEpisode === undefined) {
      continue;
    }

    let state: AppearanceTimelineState = "in_game";
    let lastGameExitEpisode: Episode | undefined;

    for (const event of timeline) {
      const eventEpisode = index.episodeById.get(timelineEventEpisodeId(event));

      if (eventEpisode === undefined || eventEpisode.number >= startEpisode.number) {
        continue;
      }

      if (event.type === "exit" && state === "in_game") {
        lastGameExitEpisode = eventEpisode;
      }

      state = nextTimelineState(state, event);
    }

    const returnsInStartEpisode =
      state === "after_game_exit" &&
      timeline.some((event) => {
        if (event.type !== "return") {
          return false;
        }

        const eventEpisode = index.episodeById.get(event.entry.episodeId);

        return eventEpisode !== undefined && eventEpisode.number === startEpisode.number;
      });

    if (state !== "in_game" && !returnsInStartEpisode) {
      const field =
        membership.startEpisodeId !== null
          ? `tribeMemberships[${i}].startEpisodeId`
          : `tribeMemberships[${i}].phaseId`;

      const detail =
        lastGameExitEpisode !== undefined
          ? `after its Exit in Episode ${lastGameExitEpisode.number} while out of the game`
          : "while out of the game";

      violations.push({
        path: formatViolationPath(path, field),
        message: `Tribe Membership "${membership.id}" for Appearance "${membership.appearanceId}" starts at Episode ${startEpisode.number}, ${detail}`,
      });
    }
  }
}

// The Tribes an Appearance belonged to during an Episode within a Phase: its latest membership
// starting before that Episode (preferring mid-phase moves over phase-start memberships on ties)
// plus any membership starting in that Episode (covering same-Episode moves or Returns, e.g. S27 Day 1).
function tribesAtEpisode(
  memberships: ReadonlyArray<TribeMembership>,
  phase: Phase,
  episodeNumber: number,
  index: SeasonIndex,
): ReadonlySet<TribeId> {
  const phaseStart = index.episodeById.get(phase.startEpisodeId);
  const tribes = new Set<TribeId>();
  let beforeTribeId: TribeId | undefined;
  let latestBeforeStart = -1;
  let latestBeforeIsExplicit = false;

  for (const membership of memberships) {
    if (membership.phaseId !== phase.id) {
      continue;
    }

    const isExplicit = membership.startEpisodeId !== null;

    const start = isExplicit ? index.episodeById.get(membership.startEpisodeId) : phaseStart;

    if (start === undefined || start.number > episodeNumber) {
      continue;
    }

    if (start.number === episodeNumber) {
      tribes.add(membership.tribeId);
      continue;
    }

    if (
      start.number > latestBeforeStart ||
      (start.number === latestBeforeStart && (isExplicit || !latestBeforeIsExplicit))
    ) {
      beforeTribeId = membership.tribeId;
      latestBeforeStart = start.number;
      latestBeforeIsExplicit = isExplicit;
    }
  }

  if (beforeTribeId !== undefined) {
    tribes.add(beforeTribeId);
  }

  return tribes;
}

// A move starting in the Episode of a Return counts as starting after it (ADR 0006). When the
// council's place relative to that Return is known by order, the move counts only after it, so neither
// the Tribe a returnee left nor the one they join can target them on the wrong side of the switch. A
// Phase-start membership is where the Appearance was before the Return (S27's Episode 1 switch), or,
// with no move, where it went (S7's vote-back into the merge).
function tribesAtCouncil(
  appearanceId: AppearanceId,
  memberships: ReadonlyArray<TribeMembership>,
  phase: Phase,
  council: TribalCouncil,
  councilEpisode: Episode,
  index: SeasonIndex,
): ReadonlySet<TribeId> {
  const firstCouncilExitOrder = index.firstExitOrderByCouncilId.get(council.id);

  const returnsInEpisode = (index.timelineByAppearanceId.get(appearanceId) ?? []).filter(
    (event) => event.type === "return" && event.entry.episodeId === council.episodeId,
  );

  if (firstCouncilExitOrder === undefined || returnsInEpisode.length === 0) {
    return tribesAtEpisode(memberships, phase, councilEpisode.number, index);
  }

  const isMoveInCouncilEpisode = (membership: TribeMembership): boolean =>
    membership.phaseId === phase.id &&
    membership.startEpisodeId !== null &&
    index.episodeById.get(membership.startEpisodeId)?.number === councilEpisode.number;

  const moves = memberships.filter(isMoveInCouncilEpisode);

  const isAfterReturn = returnsInEpisode.some(
    (event) => timelineEventOrder(event) < firstCouncilExitOrder,
  );

  if (isAfterReturn && moves.length > 0) {
    return new Set(moves.map((membership) => membership.tribeId));
  }

  return tribesAtEpisode(
    memberships.filter((membership) => !isMoveInCouncilEpisode(membership)),
    phase,
    councilEpisode.number,
    index,
  );
}

function findPhaseForEpisode(index: SeasonIndex, episodeNumber: number): Phase | undefined {
  let matchedPhase: Phase | undefined;
  let matchedStartEpisodeNumber = -1;

  for (const item of index.indexedPhasesByOrdinal) {
    const startEpisode = index.episodeById.get(item.phase.startEpisodeId);

    if (startEpisode === undefined) {
      continue;
    }

    if (startEpisode.number <= episodeNumber && startEpisode.number >= matchedStartEpisodeNumber) {
      matchedPhase = item.phase;
      matchedStartEpisodeNumber = startEpisode.number;
    }
  }

  return matchedPhase;
}

function isInGameAtCouncil(
  appearanceId: AppearanceId,
  council: TribalCouncil,
  councilEpisode: Episode,
  index: SeasonIndex,
): boolean {
  const timeline = index.timelineByAppearanceId.get(appearanceId);

  if (timeline === undefined) {
    return true;
  }

  const firstCouncilExitOrder = index.firstExitOrderByCouncilId.get(council.id);
  let state: AppearanceTimelineState = "in_game";

  for (const event of timeline) {
    // Exits and Returns share one chronological order across the Season, so an event with a lower
    // order than this council's first Exit happened strictly before the council (ADR 0006).
    if (firstCouncilExitOrder !== undefined) {
      if (timelineEventOrder(event) < firstCouncilExitOrder) {
        state = nextTimelineState(state, event);
      }

      continue;
    }

    const eventEpisode = index.episodeById.get(timelineEventEpisodeId(event));

    if (eventEpisode === undefined) {
      continue;
    }

    if (eventEpisode.number < councilEpisode.number) {
      state = nextTimelineState(state, event);
      continue;
    }

    if (
      eventEpisode.number === councilEpisode.number &&
      event.type === "exit" &&
      event.exit.tribalCouncilId !== null
    ) {
      const exitCouncil = index.councilById.get(event.exit.tribalCouncilId);

      if (exitCouncil !== undefined && exitCouncil.number < council.number) {
        state = nextTimelineState(state, event);
      }
    }
  }

  return state === "in_game";
}

function isInGameAtEnd(appearanceId: AppearanceId, index: SeasonIndex): boolean {
  const timeline = index.timelineByAppearanceId.get(appearanceId);

  if (timeline === undefined) {
    return true;
  }

  let state: AppearanceTimelineState = "in_game";

  for (const event of timeline) {
    state = nextTimelineState(state, event);
  }

  return state === "in_game";
}

function validateTribalCouncilsAndVotes(
  entry: DecodedSeasonFile,
  index: SeasonIndex,
  violations: Array<DatasetViolation>,
): void {
  const { path, season } = entry;

  const membershipsByAppearanceId = new Map<AppearanceId, Array<TribeMembership>>();

  for (const membership of season.tribeMemberships) {
    const memberships = membershipsByAppearanceId.get(membership.appearanceId) ?? [];

    memberships.push(membership);
    membershipsByAppearanceId.set(membership.appearanceId, memberships);
  }

  validateContiguousSequence(
    {
      items: season.tribalCouncils,
      getNumber: (council) => council.number,
      getItemPath: (i) => formatViolationPath(path, `tribalCouncils[${i}].number`),
      containerPath: formatViolationPath(path, "tribalCouncils"),
      label: "Tribal Council number",
    },
    violations,
  );

  // Councils are numbered chronologically, so each one's linked Exits come after the previous one's.
  // Eligibility at a council is judged by its Exit order, which must not contradict its number.
  const lastExitOrderByCouncilId = new Map<TribalCouncilId, number>();

  for (const exit of season.exits) {
    if (exit.tribalCouncilId !== null) {
      lastExitOrderByCouncilId.set(
        exit.tribalCouncilId,
        Math.max(lastExitOrderByCouncilId.get(exit.tribalCouncilId) ?? 0, exit.order),
      );
    }
  }

  let previousCouncil: { readonly number: number; readonly lastExitOrder: number } | undefined;

  for (const { council, i } of season.tribalCouncils
    .map((council, i) => ({ council, i }))
    .toSorted((a, b) => a.council.number - b.council.number)) {
    const firstExitOrder = index.firstExitOrderByCouncilId.get(council.id);
    const lastExitOrder = lastExitOrderByCouncilId.get(council.id);

    if (firstExitOrder === undefined || lastExitOrder === undefined) {
      continue;
    }

    if (previousCouncil !== undefined && firstExitOrder <= previousCouncil.lastExitOrder) {
      violations.push({
        path: formatViolationPath(path, `tribalCouncils[${i}].number`),
        message: `Tribal Council ${council.number} has an Exit at order ${firstExitOrder}, not after Tribal Council ${previousCouncil.number}'s Exit at order ${previousCouncil.lastExitOrder}`,
      });
    }

    previousCouncil = { number: council.number, lastExitOrder };
  }

  for (let i = 0; i < season.tribalCouncils.length; i++) {
    const council = season.tribalCouncils[i];

    if (council === undefined) {
      continue;
    }

    if (council.tribeIds.length === 0) {
      violations.push({
        path: formatViolationPath(path, `tribalCouncils[${i}].tribeIds`),
        message: `Tribal Council ${council.number} ("${council.id}") must have at least one Tribe`,
      });
    }

    if (!index.councilsWithExits.has(council.id)) {
      violations.push({
        path: formatViolationPath(path, `tribalCouncils[${i}].id`),
        message: `Tribal Council ${council.number} ("${council.id}") has no linked Exit`,
      });
    }

    const councilEpisode = index.episodeById.get(council.episodeId);

    const activePhase =
      councilEpisode === undefined ? undefined : findPhaseForEpisode(index, councilEpisode.number);

    if (councilEpisode !== undefined) {
      if (activePhase !== undefined) {
        const activePhaseTribes = index.tribesInPhase.get(activePhase.id);

        for (let j = 0; j < council.tribeIds.length; j++) {
          const tribeId = council.tribeIds[j];

          if (tribeId === undefined || !index.tribeById.has(tribeId)) {
            continue;
          }

          if (activePhaseTribes === undefined || !activePhaseTribes.has(tribeId)) {
            violations.push({
              path: formatViolationPath(path, `tribalCouncils[${i}].tribeIds[${j}]`),
              message: `Tribe "${tribeId}" attending Tribal Council ${council.number} (Episode ${councilEpisode.number}) has no members in Phase ${activePhase.ordinal} ("${activePhase.id}")`,
            });
          }
        }
      }
    }

    // Votes: rounds per council run 1…n without gaps.
    validateContiguousRounds(
      council.votes.map((vote) => vote.round),
      formatViolationPath(path, `tribalCouncils[${i}].votes`),
      `Tribal Council ${council.number} vote rounds`,
      violations,
    );

    // Votes: voter (nullable) and every target must be in the game at this council, and every target
    // must be on an attending Tribe. A split council seats part of a Tribe, so attending is checked per Tribe only.
    if (councilEpisode !== undefined) {
      for (let j = 0; j < council.votes.length; j++) {
        const vote = council.votes[j];

        if (vote === undefined) {
          continue;
        }

        if (
          vote.voterId !== null &&
          index.appearanceById.has(vote.voterId) &&
          !isInGameAtCouncil(vote.voterId, council, councilEpisode, index)
        ) {
          violations.push({
            path: formatViolationPath(path, `tribalCouncils[${i}].votes[${j}].voterId`),
            message: `Voter "${vote.voterId}" is not in the game at Tribal Council ${council.number} (Episode ${councilEpisode.number})`,
          });
        }

        for (let k = 0; k < vote.targetIds.length; k++) {
          const targetId = vote.targetIds[k];

          if (
            targetId !== undefined &&
            index.appearanceById.has(targetId) &&
            !isInGameAtCouncil(targetId, council, councilEpisode, index)
          ) {
            violations.push({
              path: formatViolationPath(path, `tribalCouncils[${i}].votes[${j}].targetIds[${k}]`),
              message: `Target "${targetId}" is not in the game at Tribal Council ${council.number} (Episode ${councilEpisode.number})`,
            });
          }

          const targetTribeIds =
            targetId === undefined || activePhase === undefined
              ? undefined
              : tribesAtCouncil(
                  targetId,
                  membershipsByAppearanceId.get(targetId) ?? [],
                  activePhase,
                  council,
                  councilEpisode,
                  index,
                );

          if (
            targetTribeIds !== undefined &&
            targetTribeIds.size > 0 &&
            ![...targetTribeIds].some((tribeId) => council.tribeIds.includes(tribeId))
          ) {
            const tribeList = [...targetTribeIds].map((id) => `"${id}"`).join(", ");

            violations.push({
              path: formatViolationPath(path, `tribalCouncils[${i}].votes[${j}].targetIds[${k}]`),
              message: `Target "${targetId}" is on Tribe ${tribeList}, which did not attend Tribal Council ${council.number} (Episode ${councilEpisode.number})`,
            });
          }
        }
      }
    }
  }
}

function validateExitsAndReturns(
  entry: DecodedSeasonFile,
  index: SeasonIndex,
  violations: Array<DatasetViolation>,
): void {
  const { path, season } = entry;
  const timeline: Array<TimelineEvent> = [];
  const councilAppearanceKeys = new Set<string>();

  for (let i = 0; i < season.exits.length; i++) {
    const exit = season.exits[i];

    if (exit === undefined) {
      continue;
    }

    timeline.push({ type: "exit", index: i, exit });

    if (exit.tribalCouncilId !== null) {
      const council = index.councilById.get(exit.tribalCouncilId);

      const councilEpisode =
        council === undefined ? undefined : index.episodeById.get(council.episodeId);

      const exitEpisode = index.episodeById.get(exit.episodeId);

      // An Episode can end on a council's tie and leave its Exit to the next one (Season 12's final
      // four: the vote in Episode 14, the fire-making in Episode 15).
      const settlesTieInNextEpisode =
        TIE_SETTLING_EXIT_KINDS.has(exit.kind) &&
        councilEpisode !== undefined &&
        exitEpisode !== undefined &&
        exitEpisode.number === councilEpisode.number + 1;

      if (
        council !== undefined &&
        council.episodeId !== exit.episodeId &&
        !settlesTieInNextEpisode
      ) {
        violations.push({
          path: formatViolationPath(path, `exits[${i}].tribalCouncilId`),
          message: `Exit "${exit.id}" is in Episode "${exit.episodeId}" but linked Tribal Council ${council.number} ("${council.id}") is in Episode "${council.episodeId}"`,
        });
      }

      if (
        council !== undefined &&
        council.day !== null &&
        exit.day !== null &&
        council.day !== exit.day
      ) {
        violations.push({
          path: formatViolationPath(path, `exits[${i}].day`),
          message: `Exit "${exit.id}" is on Day ${exit.day} but linked Tribal Council ${council.number} ("${council.id}") is on Day ${council.day}`,
        });
      }

      const councilAppearanceKey = `${exit.tribalCouncilId}/${exit.appearanceId}`;

      if (councilAppearanceKeys.has(councilAppearanceKey)) {
        violations.push({
          path: formatViolationPath(path, `exits[${i}].tribalCouncilId`),
          message: `Appearance "${exit.appearanceId}" already has an Exit at Tribal Council "${exit.tribalCouncilId}"; one council can't send the same Appearance out twice`,
        });
      }

      councilAppearanceKeys.add(councilAppearanceKey);
    }
  }

  for (let i = 0; i < season.returns.length; i++) {
    const returnEntry = season.returns[i];

    if (returnEntry !== undefined) {
      timeline.push({ type: "return", index: i, entry: returnEntry });
    }
  }

  // Exits and Returns share one chronological order across the Season, unique and contiguous (ADR 0006).
  validateContiguousSequence(
    {
      items: timeline,
      getNumber: timelineEventOrder,
      getItemPath: (i) => {
        const item = timeline[i];

        if (item === undefined) {
          return path;
        }

        return formatViolationPath(
          path,
          item.type === "exit" ? `exits[${item.index}].order` : `returns[${item.index}].order`,
        );
      },
      containerPath: path,
      label: "Exit/Return order",
    },
    violations,
  );

  // Shared chronological order agrees with Episode order (higher order never in an earlier Episode).
  const timelineByOrder = timeline.toSorted(compareTimelineEvents);

  // It agrees with known Days too. Unknown Days and equal Days (S27 Laura B. out and back on Day 1)
  // are fine; a known Day going backwards would let someone vote before they came back.
  let latestKnownDay: { readonly day: number; readonly order: number } | undefined;

  for (const item of timelineByOrder) {
    const itemDay = item.type === "exit" ? knownExitDay(item.exit, index) : item.entry.day;
    const itemOrder = timelineEventOrder(item);

    if (itemDay === null) {
      continue;
    }

    if (latestKnownDay !== undefined && itemDay < latestKnownDay.day) {
      const field =
        item.type === "exit" ? `exits[${item.index}].day` : `returns[${item.index}].day`;

      violations.push({
        path: formatViolationPath(path, field),
        message: `${item.type === "exit" ? "Exit" : "Return"} order ${itemOrder} is on Day ${itemDay}, before Day ${latestKnownDay.day} of the earlier order ${latestKnownDay.order}`,
      });
    }

    if (latestKnownDay === undefined || itemDay > latestKnownDay.day) {
      latestKnownDay = { day: itemDay, order: itemOrder };
    }
  }

  let maxOrderSoFar: number | undefined;
  let maxOrderLabelSoFar: string | undefined;
  let maxEpisodeNumberSoFar: number | undefined;
  let currentGroupOrder: number | undefined;
  let currentGroupLabel: string | undefined;
  let currentGroupMaxEpisodeNumber: number | undefined;

  for (const item of timelineByOrder) {
    const itemOrder = timelineEventOrder(item);
    const itemLabel = item.type === "exit" ? "Exit" : "Return";

    if (currentGroupOrder !== itemOrder) {
      if (
        currentGroupOrder !== undefined &&
        currentGroupLabel !== undefined &&
        currentGroupMaxEpisodeNumber !== undefined &&
        (maxEpisodeNumberSoFar === undefined ||
          currentGroupMaxEpisodeNumber > maxEpisodeNumberSoFar)
      ) {
        maxOrderSoFar = currentGroupOrder;
        maxOrderLabelSoFar = currentGroupLabel;
        maxEpisodeNumberSoFar = currentGroupMaxEpisodeNumber;
      }

      currentGroupOrder = itemOrder;
      currentGroupLabel = itemLabel;
      currentGroupMaxEpisodeNumber = undefined;
    }

    const itemEpisode = index.episodeById.get(timelineEventEpisodeId(item));

    if (itemEpisode === undefined) {
      continue;
    }

    if (
      maxOrderSoFar !== undefined &&
      maxOrderLabelSoFar !== undefined &&
      maxEpisodeNumberSoFar !== undefined &&
      itemEpisode.number < maxEpisodeNumberSoFar
    ) {
      const itemId = item.type === "exit" ? item.exit.id : item.entry.id;

      const field =
        item.type === "exit"
          ? `exits[${item.index}].episodeId`
          : `returns[${item.index}].episodeId`;

      violations.push({
        path: formatViolationPath(path, field),
        message: `${itemLabel} order ${itemOrder} ("${itemId}") is in Episode ${itemEpisode.number}, earlier than ${maxOrderLabelSoFar} order ${maxOrderSoFar} in Episode ${maxEpisodeNumberSoFar}`,
      });
    }

    if (
      currentGroupMaxEpisodeNumber === undefined ||
      itemEpisode.number > currentGroupMaxEpisodeNumber
    ) {
      currentGroupMaxEpisodeNumber = itemEpisode.number;
      currentGroupLabel = itemLabel;
    }
  }

  // Per-Appearance sequence: in the game -> Exit -> (Return -> in the game | Exit from RI/EoE -> out).
  // A Tribal Council's Exit must be an Exit from the game (ADR 0006).
  for (const [appearanceId, events] of index.timelineByAppearanceId) {
    let state: AppearanceTimelineState = "in_game";

    for (const event of events) {
      if (event.type === "exit") {
        if (state === "in_game") {
          if (SIDE_ONLY_EXIT_KINDS.has(event.exit.kind)) {
            violations.push({
              path: formatViolationPath(path, `exits[${event.index}].kind`),
              message: `Exit "${event.exit.id}" (order ${event.exit.order}) for Appearance "${appearanceId}" is an Exit from the game and cannot be "${event.exit.kind}", which only leaves Redemption Island / Edge of Extinction`,
            });
          }

          state = "after_game_exit";
          continue;
        }

        if (!SIDE_EXIT_KINDS.has(event.exit.kind)) {
          violations.push({
            path: formatViolationPath(path, `exits[${event.index}].kind`),
            message: `Exit "${event.exit.id}" (order ${event.exit.order}) for Appearance "${appearanceId}" leaves Redemption Island / Edge of Extinction and must be one of ${[...SIDE_EXIT_KINDS].map((kind) => `"${kind}"`).join(", ")}, not "${event.exit.kind}"`,
          });
        }

        if (event.exit.tribalCouncilId !== null) {
          violations.push({
            path: formatViolationPath(path, `exits[${event.index}].tribalCouncilId`),
            message: `Exit "${event.exit.id}" (order ${event.exit.order}) for Appearance "${appearanceId}" is not an Exit from the game and cannot be linked to Tribal Council "${event.exit.tribalCouncilId}"`,
          });
        }

        if (state === "after_game_exit") {
          state = "out";
        } else {
          violations.push({
            path: formatViolationPath(path, `exits[${event.index}]`),
            message: `Exit "${event.exit.id}" (order ${event.exit.order}) for Appearance "${appearanceId}" cannot follow an Exit from Redemption Island / Edge of Extinction`,
          });
        }

        continue;
      }

      if (state === "in_game") {
        violations.push({
          path: formatViolationPath(path, `returns[${event.index}]`),
          message: `Return "${event.entry.id}" (order ${event.entry.order}) for Appearance "${appearanceId}" requires a prior Exit (Appearance is already in the game)`,
        });
      } else if (state === "after_game_exit") {
        state = "in_game";
      } else {
        violations.push({
          path: formatViolationPath(path, `returns[${event.index}]`),
          message: `Return "${event.entry.id}" (order ${event.entry.order}) for Appearance "${appearanceId}" cannot follow an Exit from Redemption Island / Edge of Extinction`,
        });
      }
    }
  }
}

// The Game State at the end of the last Episode must hold exactly the Finalists: the derivation and the
// validator replay the same Exits and Returns, so a mismatch means one of them has drifted.
function validateFinalGameState(
  entry: DecodedSeasonFile,
  index: SeasonIndex,
  finalistIds: ReadonlySet<AppearanceId>,
  violations: Array<DatasetViolation>,
): void {
  const { path, season } = entry;

  // The derivation skips an Exit or Return in an unknown Episode, which is reported elsewhere.
  const hasUnknownEpisode = [...season.exits, ...season.returns].some(
    (event) => !index.episodeById.has(event.episodeId),
  );

  if (hasUnknownEpisode) {
    return;
  }

  const lastGameState = deriveSeasonGameStates(season).at(-1);

  const lastEpisode = season.episodes.reduce<Episode | undefined>(
    (latest, episode) =>
      latest === undefined || episode.number > latest.number ? episode : latest,
    undefined,
  );

  if (lastGameState === undefined || lastEpisode === undefined) {
    return;
  }

  if (lastGameState.episodeId !== lastEpisode.id) {
    return;
  }

  const inGameIds = new Set(lastGameState.inGame.map((item) => item.appearanceId));
  const notFinalists = [...inGameIds].filter((appearanceId) => !finalistIds.has(appearanceId));
  const notInGame = [...finalistIds].filter((appearanceId) => !inGameIds.has(appearanceId));

  if (notFinalists.length === 0 && notInGame.length === 0) {
    return;
  }

  const details = [
    ...(notFinalists.length === 0
      ? []
      : [`in the game but not a Finalist: ${notFinalists.map((id) => `"${id}"`).join(", ")}`]),
    ...(notInGame.length === 0
      ? []
      : [`a Finalist but not in the game: ${notInGame.map((id) => `"${id}"`).join(", ")}`]),
  ];

  violations.push({
    path: formatViolationPath(path, "finalTribalCouncil"),
    message: `The Game State at the end of the last Episode (${lastEpisode.number}) must hold exactly the Finalists (${details.join("; ")})`,
  });
}

function validateFinalTribalCouncil(
  entry: DecodedSeasonFile,
  index: SeasonIndex,
  violations: Array<DatasetViolation>,
): void {
  const { path, season } = entry;
  const ftc = season.finalTribalCouncil;

  if (ftc === null) {
    return;
  }

  // The Final Tribal Council closes the Season, so "in the game at the end" is only meaningful if no
  // Exit or Return comes after it: by Episode, or by a known Day (Days count across the whole Season).
  const ftcEpisode = index.episodeById.get(ftc.episodeId);

  if (ftcEpisode !== undefined) {
    const events = [
      ...season.exits.map((exit, i) => ({
        field: `exits[${i}]`,
        label: `Exit "${exit.id}"`,
        ...exit,
        day: knownExitDay(exit, index),
      })),
      ...season.returns.map((entry, i) => ({
        field: `returns[${i}]`,
        label: `Return "${entry.id}"`,
        ...entry,
      })),
    ];

    for (const event of events) {
      const eventEpisode = index.episodeById.get(event.episodeId);

      if (eventEpisode === undefined) {
        continue;
      }

      if (eventEpisode.number > ftcEpisode.number) {
        violations.push({
          path: formatViolationPath(path, `${event.field}.episodeId`),
          message: `${event.label} is in Episode ${eventEpisode.number}, after the Final Tribal Council in Episode ${ftcEpisode.number}`,
        });
      } else if (event.day !== null && ftc.day !== null && event.day > ftc.day) {
        violations.push({
          path: formatViolationPath(path, `${event.field}.day`),
          message: `${event.label} is on Day ${event.day}, after the Final Tribal Council on Day ${ftc.day}`,
        });
      }
    }
  }

  // Finalists are the Appearances still in the game at the Final Tribal Council (no Exit, or none
  // after their last Return). Every other Appearance ends with an Exit (ADR 0006).
  const finalistIds = new Set<AppearanceId>();

  for (const appearance of season.appearances) {
    if (isInGameAtEnd(appearance.id, index)) {
      finalistIds.add(appearance.id);
    }
  }

  validateFinalGameState(entry, index, finalistIds, violations);

  if (index.appearanceById.has(ftc.winnerId) && !finalistIds.has(ftc.winnerId)) {
    violations.push({
      path: formatViolationPath(path, "finalTribalCouncil.winnerId"),
      message: `Winner "${ftc.winnerId}" is not in the game at the Final Tribal Council and is not a Finalist`,
    });
  }

  const votesByFinalist = new Map<AppearanceId, number>();

  for (let j = 0; j < ftc.juryVotes.length; j++) {
    const juryVote = ftc.juryVotes[j];

    if (juryVote === undefined) {
      continue;
    }

    if (index.appearanceById.has(juryVote.finalistId) && !finalistIds.has(juryVote.finalistId)) {
      violations.push({
        path: formatViolationPath(path, `finalTribalCouncil.juryVotes[${j}].finalistId`),
        message: `Jury Vote target "${juryVote.finalistId}" is not in the game at the Final Tribal Council and is not a Finalist`,
      });
    }

    votesByFinalist.set(juryVote.finalistId, (votesByFinalist.get(juryVote.finalistId) ?? 0) + 1);
  }

  if (index.appearanceById.has(ftc.winnerId)) {
    const winnerVotes = votesByFinalist.get(ftc.winnerId) ?? 0;
    const rivalFinalists: Array<string> = [];

    for (const finalistId of finalistIds) {
      if (finalistId === ftc.winnerId) {
        continue;
      }

      const finalistVotes = votesByFinalist.get(finalistId) ?? 0;

      if (finalistVotes >= winnerVotes) {
        rivalFinalists.push(`"${finalistId}" (${finalistVotes})`);
      }
    }

    if (rivalFinalists.length > 0) {
      violations.push({
        path: formatViolationPath(path, "finalTribalCouncil.winnerId"),
        message: `Winner "${ftc.winnerId}" (${winnerVotes} Jury Votes) must have strictly more Jury Votes than every other Finalist (tied or beaten by ${rivalFinalists.join(", ")})`,
      });
    }
  }
}

export function validateSeason(
  entry: DecodedSeasonFile,
  context: SeasonValidationContext,
  violations: Array<DatasetViolation>,
): void {
  const index = buildSeasonIndex(entry.season);

  validateSeasonReferences(entry, index, context, violations);
  validateSeasonNaturalKeys(entry, violations);
  validateEpisodes(entry, index, violations);
  validatePhases(entry, index, violations);
  validateTribeMemberships(entry, index, violations);
  validateTribalCouncilsAndVotes(entry, index, violations);
  validateExitsAndReturns(entry, index, violations);
  validateFinalTribalCouncil(entry, index, violations);
}
