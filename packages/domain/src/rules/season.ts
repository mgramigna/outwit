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
import type { Exit, TribalCouncil } from "../tribal-council.ts";
import type { Phase, Tribe, TribeMembership } from "../tribes.ts";
import type { DatasetViolation } from "../validate.ts";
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

interface SeasonIndex {
  readonly episodeById: ReadonlyMap<EpisodeId, Episode>;
  readonly tribeById: ReadonlyMap<TribeId, Tribe>;
  readonly phaseById: ReadonlyMap<PhaseId, Phase>;
  readonly appearanceById: ReadonlyMap<AppearanceId, Appearance>;
  readonly councilById: ReadonlyMap<TribalCouncilId, TribalCouncil>;
  readonly firstExitByAppearanceId: ReadonlyMap<AppearanceId, Exit>;
  readonly exitsByAppearanceId: ReadonlyMap<AppearanceId, ReadonlyArray<Exit>>;
  readonly indexedPhasesByOrdinal: ReadonlyArray<IndexedPhase>;
  readonly tribesInPhase: ReadonlyMap<PhaseId, ReadonlySet<TribeId>>;
  readonly tribesWithMemberships: ReadonlySet<TribeId>;
  readonly councilsWithExits: ReadonlySet<TribalCouncilId>;
  // The lowest Exit order linked to each council: anyone with a lower Exit order left before it.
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

  const firstExitByAppearanceId = new Map<AppearanceId, Exit>();
  const exitsByAppearanceId = new Map<AppearanceId, Array<Exit>>();
  const councilsWithExits = new Set<TribalCouncilId>();
  const firstExitOrderByCouncilId = new Map<TribalCouncilId, number>();

  for (const exit of season.exits) {
    if (!firstExitByAppearanceId.has(exit.appearanceId)) {
      firstExitByAppearanceId.set(exit.appearanceId, exit);
    }

    const existing = exitsByAppearanceId.get(exit.appearanceId);

    if (existing === undefined) {
      exitsByAppearanceId.set(exit.appearanceId, [exit]);
    } else {
      existing.push(exit);
    }

    if (exit.tribalCouncilId !== null) {
      councilsWithExits.add(exit.tribalCouncilId);

      const firstOrder = firstExitOrderByCouncilId.get(exit.tribalCouncilId);

      if (firstOrder === undefined || exit.order < firstOrder) {
        firstExitOrderByCouncilId.set(exit.tribalCouncilId, exit.order);
      }
    }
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
    firstExitByAppearanceId,
    exitsByAppearanceId,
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

  const exitsByAppearance = new Map<AppearanceId, Array<string>>();

  for (let i = 0; i < season.exits.length; i++) {
    const exit = season.exits[i];

    if (exit !== undefined) {
      recordOccurrence(
        exitsByAppearance,
        exit.appearanceId,
        formatViolationPath(path, `exits[${i}].appearanceId`),
      );
    }
  }

  collectDuplicateViolations(
    exitsByAppearance,
    (appearanceId, otherPaths) =>
      `Duplicate Exit for Appearance "${appearanceId}" in Season ${season.number} (also used at ${otherPaths.join(", ")})`,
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

    const exitedPhase1WithoutCouncil = (appearanceId: AppearanceId): boolean =>
      (index.exitsByAppearanceId.get(appearanceId) ?? []).some((exit) => {
        const exitEpisode = index.episodeById.get(exit.episodeId);

        return (
          exit.tribalCouncilId === null &&
          exitEpisode !== undefined &&
          findPhaseForEpisode(index, exitEpisode.number)?.id === firstPhaseItem.phase.id
        );
      });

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

    // No membership starts after its Appearance's Exit.
    const exit = index.firstExitByAppearanceId.get(membership.appearanceId);

    if (exit === undefined) {
      continue;
    }

    const effectiveStartEpisodeId = membership.startEpisodeId ?? phase?.startEpisodeId;

    const startEpisode =
      effectiveStartEpisodeId !== undefined
        ? index.episodeById.get(effectiveStartEpisodeId)
        : undefined;

    const exitEpisode = index.episodeById.get(exit.episodeId);

    if (
      startEpisode !== undefined &&
      exitEpisode !== undefined &&
      startEpisode.number > exitEpisode.number
    ) {
      const field =
        membership.startEpisodeId !== null
          ? `tribeMemberships[${i}].startEpisodeId`
          : `tribeMemberships[${i}].phaseId`;

      violations.push({
        path: formatViolationPath(path, field),
        message: `Tribe Membership "${membership.id}" for Appearance "${membership.appearanceId}" starts at Episode ${startEpisode.number}, after its Exit in Episode ${exitEpisode.number}`,
      });
    }
  }
}

// The Tribe an Appearance is on at an Episode within a Phase: its latest membership in that Phase that has
// started by then. A membership with a null startEpisodeId starts with its Phase.
function tribeAtEpisode(
  memberships: ReadonlyArray<TribeMembership>,
  phase: Phase,
  episodeNumber: number,
  index: SeasonIndex,
): TribeId | undefined {
  const phaseStart = index.episodeById.get(phase.startEpisodeId);
  let tribeId: TribeId | undefined;
  let latestStart = -1;

  for (const membership of memberships) {
    if (membership.phaseId !== phase.id) {
      continue;
    }

    const start =
      membership.startEpisodeId === null
        ? phaseStart
        : index.episodeById.get(membership.startEpisodeId);

    if (start !== undefined && start.number <= episodeNumber && start.number >= latestStart) {
      tribeId = membership.tribeId;
      latestStart = start.number;
    }
  }

  return tribeId;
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

function hasExitedBeforeCouncil(
  appearanceId: AppearanceId,
  council: TribalCouncil,
  councilEpisode: Episode,
  index: SeasonIndex,
): boolean {
  const exits = index.exitsByAppearanceId.get(appearanceId);

  if (exits === undefined) {
    return false;
  }

  const firstCouncilExitOrder = index.firstExitOrderByCouncilId.get(council.id);

  for (const exit of exits) {
    // Exit orders run across the Season, so an earlier order left before this council, even
    // in the same Episode and without a council of its own (a camp medevac or quit).
    if (firstCouncilExitOrder !== undefined && exit.order < firstCouncilExitOrder) {
      return true;
    }

    const exitEpisode = index.episodeById.get(exit.episodeId);

    if (exitEpisode === undefined) {
      continue;
    }

    if (exitEpisode.number < councilEpisode.number) {
      return true;
    }

    if (exitEpisode.number === councilEpisode.number && exit.tribalCouncilId !== null) {
      const exitCouncil = index.councilById.get(exit.tribalCouncilId);

      if (exitCouncil !== undefined && exitCouncil.number < council.number) {
        return true;
      }
    }
  }

  return false;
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

    // Votes: voter (nullable) and every target have not left before this council, and every target is on
    // an attending Tribe. A split council seats part of a Tribe, so attending is checked per Tribe only.
    if (councilEpisode !== undefined) {
      for (let j = 0; j < council.votes.length; j++) {
        const vote = council.votes[j];

        if (vote === undefined) {
          continue;
        }

        if (
          vote.voterId !== null &&
          index.appearanceById.has(vote.voterId) &&
          hasExitedBeforeCouncil(vote.voterId, council, councilEpisode, index)
        ) {
          violations.push({
            path: formatViolationPath(path, `tribalCouncils[${i}].votes[${j}].voterId`),
            message: `Voter "${vote.voterId}" already exited before Tribal Council ${council.number} (Episode ${councilEpisode.number})`,
          });
        }

        for (let k = 0; k < vote.targetIds.length; k++) {
          const targetId = vote.targetIds[k];

          if (
            targetId !== undefined &&
            index.appearanceById.has(targetId) &&
            hasExitedBeforeCouncil(targetId, council, councilEpisode, index)
          ) {
            violations.push({
              path: formatViolationPath(path, `tribalCouncils[${i}].votes[${j}].targetIds[${k}]`),
              message: `Target "${targetId}" already exited before Tribal Council ${council.number} (Episode ${councilEpisode.number})`,
            });
          }

          const targetTribeId =
            targetId === undefined || activePhase === undefined
              ? undefined
              : tribeAtEpisode(
                  membershipsByAppearanceId.get(targetId) ?? [],
                  activePhase,
                  councilEpisode.number,
                  index,
                );

          if (targetTribeId !== undefined && !council.tribeIds.includes(targetTribeId)) {
            violations.push({
              path: formatViolationPath(path, `tribalCouncils[${i}].votes[${j}].targetIds[${k}]`),
              message: `Target "${targetId}" is on Tribe "${targetTribeId}", which did not attend Tribal Council ${council.number} (Episode ${councilEpisode.number})`,
            });
          }
        }
      }
    }
  }
}

interface IndexedExit {
  readonly index: number;
  readonly exit: Exit;
}

function validateExits(
  entry: DecodedSeasonFile,
  index: SeasonIndex,
  violations: Array<DatasetViolation>,
): void {
  const { path, season } = entry;

  validateContiguousSequence(
    {
      items: season.exits,
      getNumber: (exit) => exit.order,
      getItemPath: (i) => formatViolationPath(path, `exits[${i}].order`),
      containerPath: formatViolationPath(path, "exits"),
      label: "Exit order",
    },
    violations,
  );

  // Linked council must be in the Exit's Episode.
  const indexedExits: Array<IndexedExit> = [];

  for (let i = 0; i < season.exits.length; i++) {
    const exit = season.exits[i];

    if (exit === undefined) {
      continue;
    }

    indexedExits.push({ index: i, exit });

    if (exit.tribalCouncilId !== null) {
      const council = index.councilById.get(exit.tribalCouncilId);

      if (council !== undefined && council.episodeId !== exit.episodeId) {
        violations.push({
          path: formatViolationPath(path, `exits[${i}].tribalCouncilId`),
          message: `Exit "${exit.id}" is in Episode "${exit.episodeId}" but linked Tribal Council ${council.number} ("${council.id}") is in Episode "${council.episodeId}"`,
        });
      }
    }
  }

  // Exit order agrees with Episode order (higher order never in an earlier Episode).
  const exitsByOrder = indexedExits.toSorted(
    (a, b) => a.exit.order - b.exit.order || a.index - b.index,
  );

  let maxOrderSoFar: number | undefined;
  let maxEpisodeNumberSoFar: number | undefined;
  let currentGroupOrder: number | undefined;
  let currentGroupMaxEpisodeNumber: number | undefined;

  for (const item of exitsByOrder) {
    if (currentGroupOrder !== item.exit.order) {
      if (
        currentGroupOrder !== undefined &&
        currentGroupMaxEpisodeNumber !== undefined &&
        (maxEpisodeNumberSoFar === undefined ||
          currentGroupMaxEpisodeNumber > maxEpisodeNumberSoFar)
      ) {
        maxOrderSoFar = currentGroupOrder;
        maxEpisodeNumberSoFar = currentGroupMaxEpisodeNumber;
      }

      currentGroupOrder = item.exit.order;
      currentGroupMaxEpisodeNumber = undefined;
    }

    const exitEpisode = index.episodeById.get(item.exit.episodeId);

    if (exitEpisode === undefined) {
      continue;
    }

    if (
      maxOrderSoFar !== undefined &&
      maxEpisodeNumberSoFar !== undefined &&
      exitEpisode.number < maxEpisodeNumberSoFar
    ) {
      violations.push({
        path: formatViolationPath(path, `exits[${item.index}].episodeId`),
        message: `Exit order ${item.exit.order} ("${item.exit.id}") is in Episode ${exitEpisode.number}, earlier than Exit order ${maxOrderSoFar} in Episode ${maxEpisodeNumberSoFar}`,
      });
    }

    if (
      currentGroupMaxEpisodeNumber === undefined ||
      exitEpisode.number > currentGroupMaxEpisodeNumber
    ) {
      currentGroupMaxEpisodeNumber = exitEpisode.number;
    }
  }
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

  const finalistIds = new Set<AppearanceId>();

  for (const appearance of season.appearances) {
    if (!index.firstExitByAppearanceId.has(appearance.id)) {
      finalistIds.add(appearance.id);
    }
  }

  if (index.appearanceById.has(ftc.winnerId) && !finalistIds.has(ftc.winnerId)) {
    violations.push({
      path: formatViolationPath(path, "finalTribalCouncil.winnerId"),
      message: `Winner "${ftc.winnerId}" has an Exit and is not a Finalist`,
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
        message: `Jury Vote target "${juryVote.finalistId}" has an Exit and is not a Finalist`,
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
  validateExits(entry, index, violations);
  validateFinalTribalCouncil(entry, index, violations);
}
