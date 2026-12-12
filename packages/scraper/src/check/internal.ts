import type {
  AppearanceId,
  Castaway,
  DerivedSeasonDataset,
  ExitKind,
  TribalCouncil,
} from "@outwit/domain";
import { Effect, Schema } from "effect";
import {
  buildNormalizedPageIdByTitle,
  buildSeasonNameMaps,
  indexCastRowsByPageId,
  normalizeShortName,
  normalizeWikiTitle,
  resolveShortNameFromIndex,
  type SeasonNameIndex,
} from "../assemble/names.ts";
import { type CastawayFact, type SeasonIssue, SourceIssue } from "../assemble/schema.ts";
import type {
  CastRow,
  FinishBlock,
  PageSource,
  SeasonExtractedTables,
  SeasonInfobox,
} from "../extract/schema.ts";
import { emptyIdLedger, type IdLedger } from "../ledger.ts";
import {
  type Acknowledgement,
  AcknowledgementSubject,
  type AliasSupplement,
  formatAcknowledgementKey,
  formatAcknowledgementSubject,
  formatSupplementKey,
  type SurvivorPairingSupplement,
} from "../overrides/schema.ts";
import type { SurvivoRSeason } from "../survivor/schema.ts";
import { CheckFinding, type InternalCheckName, WikiFindingSource } from "./schema.ts";
import { checkAgainstSurvivoR } from "./survivor.ts";
import { expandVotesPerTarget } from "./votes.ts";

export const countVotesAgainst = (
  councils: ReadonlyArray<TribalCouncil>,
): ReadonlyMap<AppearanceId, number> => {
  const counts = new Map<AppearanceId, number>();

  for (const council of councils) {
    for (const entry of expandVotesPerTarget(council.votes)) {
      counts.set(entry.targetId, (counts.get(entry.targetId) ?? 0) + 1);
    }
  }

  return counts;
};

export interface CheckSeasonInput {
  readonly tables: SeasonExtractedTables;
  readonly seasonInfobox: SeasonInfobox;
  readonly derivedSeason: DerivedSeasonDataset;
  readonly castaways: ReadonlyArray<Castaway>;
  readonly pageIdByTitle: ReadonlyMap<string, number>;
  readonly aliasSupplements: ReadonlyArray<AliasSupplement>;
  readonly unconsumedAliasSupplements?: ReadonlyArray<AliasSupplement>;
  readonly acknowledgements: ReadonlyArray<Acknowledgement>;
  // survivoR's tables for this Season, normalised; absent counts as checked through Episode 0.
  readonly survivor?: SurvivoRSeason | undefined;
  readonly survivorPairings?: ReadonlyArray<SurvivorPairingSupplement> | undefined;
  readonly castawayFactsByPageId?: ReadonlyMap<number, CastawayFact> | undefined;
  readonly ledger?: IdLedger | undefined;
}

export interface CheckSeasonResult {
  readonly issues: ReadonlyArray<SeasonIssue>;
  readonly survivorCheckedThroughEpisode: number;
}

interface NormalizedFinishExit {
  readonly kind: string;
  readonly ordinal: number | null;
}

interface AnnotatedOursExit extends NormalizedFinishExit {
  readonly episodeNumber: number | null;
  readonly tribalCouncilId: string | null;
  // Sorted per-kind ordinals of every Exit in the same shared council/event (length 1 for a single boot).
  readonly sharedEventOrdinals: ReadonlyArray<number>;
}

const isJsonRecord = Schema.is(Schema.Record(Schema.String, Schema.Json));

const jsonEquals = (left: Schema.Json, right: Schema.Json): boolean => {
  if (left === right) {
    return true;
  }

  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) {
      return false;
    }

    for (let index = 0; index < left.length; index++) {
      if (!jsonEquals(left[index]!, right[index]!)) {
        return false;
      }
    }

    return true;
  }

  if (isJsonRecord(left) && isJsonRecord(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);

    if (leftKeys.length !== rightKeys.length) {
      return false;
    }

    for (const key of leftKeys) {
      if (!Object.prototype.hasOwnProperty.call(right, key)) {
        return false;
      }

      const leftVal = left[key];
      const rightVal = right[key];

      if (leftVal === undefined || rightVal === undefined || !jsonEquals(leftVal, rightVal)) {
        return false;
      }
    }

    return true;
  }

  return false;
};

const wikiOrigin = (source: PageSource, cell: string): WikiFindingSource =>
  WikiFindingSource.make({
    page: source.page,
    revId: source.revId,
    cell,
  });

const makeFinding = (input: {
  readonly check: InternalCheckName;
  readonly subject: AcknowledgementSubject;
  readonly fact: string;
  readonly ours: Schema.Json;
  readonly other: Schema.Json;
  readonly oursSource: WikiFindingSource;
  readonly otherSource: WikiFindingSource;
}): CheckFinding =>
  CheckFinding.make({
    check: input.check,
    subject: input.subject,
    fact: input.fact,
    ours: input.ours,
    other: input.other,
    oursSource: input.oursSource,
    otherSource: input.otherSource,
  });

const makeCheckIssue = (
  source: PageSource,
  errorKind: "missing_join" | "ambiguous_name" | "unresolved_name" | "unknown_castaway",
  cell: string,
  detail: string,
): SourceIssue =>
  SourceIssue.make({
    stage: "check",
    errorKind,
    page: source.page,
    revId: source.revId,
    cell,
    detail,
  });

const makeAckIssue = (
  source: PageSource,
  errorKind: "override_conflict" | "override_unmatched" | "override_stale",
  ack: Acknowledgement,
  detail: string,
): SourceIssue =>
  SourceIssue.make({
    stage: "override",
    errorKind,
    page: source.page,
    revId: source.revId,
    cell: formatAcknowledgementKey(ack),
    detail,
  });

const mapExitKindToCastFinishKind = (kind: ExitKind): string => {
  switch (kind) {
    case "voted_out":
    // The wiki counts past-votes tiebreakers in the "Nth Voted Out" Finish sequence (S2, S3).
    case "past_votes":
      return "voted_out";
    case "medevac":
      return "evacuated";
    case "quit":
      return "quit";
    case "removed":
      return "ejected";
    case "switched":
      return "switched";
    case "rock_draw":
    case "fire_making":
    case "tiebreaker_challenge":
    case "coin_flip":
    case "default":
    case "unpicked":
    case "duel":
    case "return_challenge":
      return "eliminated";
  }
};

const finishKindUsesOrdinal = (finishKind: string): boolean =>
  finishKind === "voted_out" || finishKind === "eliminated";

const extractCastExitBlocks = (
  blocks: ReadonlyArray<FinishBlock>,
): ReadonlyArray<ReadonlyArray<NormalizedFinishExit>> => {
  const result: Array<Array<NormalizedFinishExit>> = [];

  for (const block of blocks) {
    const exitEvents: Array<NormalizedFinishExit> = [];

    for (const event of block.events) {
      switch (event.kind) {
        case "voted_out":
          exitEvents.push({ kind: "voted_out", ordinal: event.ordinal });
          break;
        case "eliminated":
          exitEvents.push({ kind: "eliminated", ordinal: event.ordinal });
          break;
        case "evacuated":
          exitEvents.push({ kind: "evacuated", ordinal: null });
          break;
        case "quit":
          exitEvents.push({ kind: "quit", ordinal: null });
          break;
        case "ejected":
          exitEvents.push({ kind: "ejected", ordinal: null });
          break;
        case "switched":
          exitEvents.push({ kind: "switched", ordinal: null });
          break;
        case "sole_survivor":
        case "runner_up":
        case "jury_vote":
        case "returned":
        case "returnee":
        case "removed_from_jury":
        case "withdrew_from_jury":
          break;
      }
    }

    if (exitEvents.length > 0) {
      result.push(exitEvents);
    }
  }

  return result;
};

const numberArraysEqual = (left: ReadonlyArray<number>, right: ReadonlyArray<number>): boolean => {
  if (left.length !== right.length) {
    return false;
  }

  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) {
      return false;
    }
  }

  return true;
};

const exitBlocksMatch = (
  ours: ReadonlyArray<AnnotatedOursExit>,
  otherBlocks: ReadonlyArray<ReadonlyArray<NormalizedFinishExit>>,
  totalCountByFinishKind: ReadonlyMap<string, number>,
): boolean => {
  if (ours.length !== otherBlocks.length) {
    return false;
  }

  for (let index = 0; index < ours.length; index++) {
    const oursExit = ours[index]!;
    const otherEvents = otherBlocks[index]!;

    if (otherEvents.length === 1) {
      const otherEvent = otherEvents[0]!;

      if (otherEvent.kind !== oursExit.kind) {
        return false;
      }

      if (oursExit.ordinal === null) {
        if (otherEvent.ordinal !== null) {
          return false;
        }
      } else if (otherEvent.ordinal === null) {
        // The wiki prints bare "Eliminated" without an ordinal even when a Season has multiple
        // non-vote eliminations (e.g. Season 10: Jonathan, Wanda, Bobby Jon, Jenn).
        if (
          oursExit.kind !== "eliminated" &&
          (totalCountByFinishKind.get(oursExit.kind) ?? 0) !== 1
        ) {
          return false;
        }
      } else if (otherEvent.ordinal !== oursExit.ordinal) {
        return false;
      }

      continue;
    }

    // Shared multi-exit cells (e.g. "2nd & 3rd Voted Out") are only valid when the Exit actually
    // belongs to a shared departure event (same council, same kind) and the cell's full sorted
    // ordinal set matches that shared event's ordinals exactly.
    if (oursExit.ordinal === null || oursExit.sharedEventOrdinals.length <= 1) {
      return false;
    }

    const otherOrdinals: Array<number> = [];

    for (const event of otherEvents) {
      if (event.kind !== oursExit.kind || event.ordinal === null) {
        return false;
      }

      otherOrdinals.push(event.ordinal);
    }

    const sortedOtherOrdinals = otherOrdinals.toSorted((left, right) => left - right);

    if (!numberArraysEqual(sortedOtherOrdinals, oursExit.sharedEventOrdinals)) {
      return false;
    }
  }

  return true;
};

// Encode the full ordinal set used in comparison (e.g. [3] for a solo boot vs [3, 4] for a shared
// double-boot event) so an Acknowledgement written against a solo boot becomes stale if the event
// changes to a shared departure (ADR 0008).
const oursExitsToJson = (exits: ReadonlyArray<AnnotatedOursExit>): Schema.Json =>
  exits.map((entry) => ({
    kind: entry.kind,
    ordinals: [...entry.sharedEventOrdinals],
  }));

const castExitBlocksToJson = (
  blocks: ReadonlyArray<ReadonlyArray<NormalizedFinishExit>>,
): Schema.Json =>
  blocks.map((block) => {
    const first = block[0]!;
    const allSameKind = block.every((event) => event.kind === first.kind);

    if (allSameKind && (block.length === 1 || block.every((event) => event.ordinal !== null))) {
      const ordinals = block
        .flatMap((event) => (event.ordinal === null ? [] : [event.ordinal]))
        .toSorted((left, right) => left - right);

      return {
        kind: first.kind,
        ordinals,
      };
    }

    return block.map((event) => ({
      kind: event.kind,
      ordinals: event.ordinal === null ? [] : [event.ordinal],
    }));
  });

// One event in the cast table's Redemption Island / Edge of Extinction Status column, or one of ours
// there. `ordinals` is the printed ordinal for the cast side; ours lists the ordinals of every side
// event of its kind in the same duel or return challenge, since the source orders none of them.
interface SideStatusEvent {
  readonly kind: "returnee" | "eliminated" | "quit" | "switched";
  readonly ordinals: ReadonlyArray<number>;
}

const extractCastStatusEvents = (
  blocks: ReadonlyArray<FinishBlock>,
): ReadonlyArray<SideStatusEvent> =>
  blocks.flatMap((block) =>
    block.events.flatMap((event): ReadonlyArray<SideStatusEvent> => {
      switch (event.kind) {
        case "returnee":
        case "eliminated":
          return [{ kind: event.kind, ordinals: event.ordinal === null ? [] : [event.ordinal] }];
        case "quit":
        case "switched":
          return [{ kind: event.kind, ordinals: [] }];
        default:
          return [];
      }
    }),
  );

const sideStatusEventsMatch = (
  ours: ReadonlyArray<SideStatusEvent>,
  other: ReadonlyArray<SideStatusEvent>,
): boolean =>
  ours.length === other.length &&
  ours.every((oursEvent, index) => {
    const otherEvent = other[index]!;

    return (
      oursEvent.kind === otherEvent.kind &&
      otherEvent.ordinals.every((ordinal) => oursEvent.ordinals.includes(ordinal))
    );
  });

const placementToFinalistFinishLabel = (placement: number | null): string | number | null => {
  switch (placement) {
    case null:
      return null;
    case 1:
      return "sole_survivor";
    case 2:
      return "runner_up";
    case 3:
      return "second_runner_up";
    default:
      return placement;
  }
};

const extractCastFinalistFinishLabel = (castRow: CastRow): string | null => {
  const labels: Array<string> = [];

  for (const block of castRow.finish) {
    for (const event of block.events) {
      if (event.kind === "sole_survivor") {
        labels.push("sole_survivor");
      } else if (event.kind === "runner_up") {
        labels.push(event.place === 2 ? "runner_up" : "second_runner_up");
      }
    }
  }

  if (labels.length === 0) {
    return null;
  }

  return labels.length === 1 ? labels[0]! : labels.join("+");
};

const canonicalFindingKey = (check: string, subject: AcknowledgementSubject): string =>
  `${check}::${formatAcknowledgementSubject(subject)}`;

const buildSubjectExistsChecker = (
  input: CheckSeasonInput,
  castawayByPageId: ReadonlyMap<number, Castaway>,
): ((subject: AcknowledgementSubject) => boolean) => {
  const episodeNumberById = new Map(
    input.derivedSeason.episodes.map((episode) => [episode.id, episode.number] as const),
  );

  const episodeNumbers = new Set(input.derivedSeason.episodes.map((episode) => episode.number));
  const councilCountByEpisode = new Map<number, number>();

  for (const council of input.derivedSeason.tribalCouncils) {
    const epNumber = episodeNumberById.get(council.episodeId);

    if (epNumber !== undefined) {
      councilCountByEpisode.set(epNumber, (councilCountByEpisode.get(epNumber) ?? 0) + 1);
    }
  }

  const phaseLabels = new Set<string>();

  for (const castRow of input.tables.cast) {
    for (const tribeCell of castRow.tribes) {
      phaseLabels.add(tribeCell.phaseLabel);
    }
  }

  for (const column of input.tables.voteTable.columns) {
    const trimmed = column.phaseLabel.trim();

    if (trimmed !== "") {
      phaseLabels.add(trimmed);
    }
  }

  const tribeLabels = new Set<string>();

  for (const tribe of input.derivedSeason.tribes) {
    tribeLabels.add(tribe.name);
  }

  for (const castRow of input.tables.cast) {
    for (const tribeCell of castRow.tribes) {
      if (tribeCell.slug !== null) {
        tribeLabels.add(tribeCell.slug);
      }

      if (tribeCell.name !== null) {
        tribeLabels.add(tribeCell.name);
      }
    }
  }

  return (subject: AcknowledgementSubject): boolean => {
    switch (subject.kind) {
      case "season":
        return true;

      case "castaway":
        return castawayByPageId.has(subject.wikiPageId);

      case "episode":
        return episodeNumbers.has(subject.episode);

      case "tribalCouncil": {
        const count = councilCountByEpisode.get(subject.episode) ?? 0;

        return subject.ordinal >= 1 && subject.ordinal <= count;
      }

      case "phase":
        return phaseLabels.has(subject.phaseLabel);

      case "tribe":
        return tribeLabels.has(subject.tribeLabel);

      case "membership":
        return castawayByPageId.has(subject.wikiPageId) && phaseLabels.has(subject.phaseLabel);
    }
  };
};

const formatVoteTableExitCell = (
  voteTable: SeasonExtractedTables["voteTable"],
  nameIndex: SeasonNameIndex<number>,
  normalizedPageIdByTitle: ReadonlyMap<string, number>,
  castawayByPageId: ReadonlyMap<number, Castaway>,
): ReadonlyMap<number, ReadonlyArray<string>> => {
  const voterRowByPageId = new Map<
    number,
    {
      readonly rows: SeasonExtractedTables["voteTable"]["voters"][number]["rows"];
      readonly name: string;
      readonly cells: SeasonExtractedTables["voteTable"]["voters"][number]["cells"];
    }
  >();

  for (const voter of voteTable.voters) {
    let pageId: number | null = null;

    if (voter.page !== null) {
      const resolved = normalizedPageIdByTitle.get(normalizeWikiTitle(voter.page));

      if (resolved !== undefined && castawayByPageId.has(resolved)) {
        pageId = resolved;
      }
    } else {
      const resolution = resolveShortNameFromIndex(nameIndex, voter.name);

      if (resolution.kind === "resolved") {
        pageId = resolution.target;
      }
    }

    if (pageId !== null && !voterRowByPageId.has(pageId)) {
      voterRowByPageId.set(pageId, {
        rows: voter.rows,
        name: voter.name,
        cells: voter.cells,
      });
    }
  }

  const cellsByPageId = new Map<number, Array<string>>();

  for (let colIndex = 0; colIndex < voteTable.columns.length; colIndex++) {
    const column = voteTable.columns[colIndex]!;

    if (column.isJury || column.votedOut.marker) {
      continue;
    }

    let pageId: number | null = null;

    if (column.votedOut.page !== null) {
      const resolved = normalizedPageIdByTitle.get(normalizeWikiTitle(column.votedOut.page));

      if (resolved !== undefined && castawayByPageId.has(resolved)) {
        pageId = resolved;
      }
    } else {
      const resolution = resolveShortNameFromIndex(nameIndex, column.votedOut.text);

      if (resolution.kind === "resolved") {
        pageId = resolution.target;
      }
    }

    if (pageId === null) {
      continue;
    }

    let label = `col ${column.col} (ep ${column.episode}) Voted Out`;
    const voter = voterRowByPageId.get(pageId);

    if (voter !== undefined) {
      const slot = voter.cells[colIndex] ?? [];
      const statusCellLabels: Array<string> = [];

      for (let slotIndex = 0; slotIndex < slot.length; slotIndex++) {
        const cell = slot[slotIndex]!;

        if (cell.kind === "status") {
          const cellRow = voter.rows[slotIndex] ?? voter.rows[0]!;

          statusCellLabels.push(
            `row ${cellRow} (${voter.name}) col ${column.col} (ep ${column.episode})`,
          );
        }
      }

      if (statusCellLabels.length > 0) {
        label = `${label} / ${statusCellLabels.join(", ")}`;
      }
    }

    const bucket = cellsByPageId.get(pageId);

    if (bucket === undefined) {
      cellsByPageId.set(pageId, [label]);
    } else {
      bucket.push(label);
    }
  }

  return cellsByPageId;
};

const collectBallotCellsByPageId = (
  voteTable: SeasonExtractedTables["voteTable"],
  nameIndex: SeasonNameIndex<number>,
  normalizedPageIdByTitle: ReadonlyMap<string, number>,
  castawayByPageId: ReadonlyMap<number, Castaway>,
): ReadonlyMap<number, ReadonlyArray<string>> => {
  const cellsByPageId = new Map<number, Array<string>>();

  for (let colIndex = 0; colIndex < voteTable.columns.length; colIndex++) {
    const column = voteTable.columns[colIndex]!;

    if (column.isJury) {
      continue;
    }

    for (const voter of voteTable.voters) {
      const slot = voter.cells[colIndex] ?? [];

      for (let slotIndex = 0; slotIndex < slot.length; slotIndex++) {
        const cell = slot[slotIndex]!;

        if (cell.kind !== "vote") {
          continue;
        }

        for (const target of cell.targets) {
          let targetPageId: number | null = null;

          if (target.page !== null) {
            const resolved = normalizedPageIdByTitle.get(normalizeWikiTitle(target.page));

            if (resolved !== undefined && castawayByPageId.has(resolved)) {
              targetPageId = resolved;
            }
          } else {
            const resolution = resolveShortNameFromIndex(nameIndex, target.name);

            if (resolution.kind === "resolved") {
              targetPageId = resolution.target;
            }
          }

          if (targetPageId === null) {
            continue;
          }

          const cellRow = voter.rows[slotIndex] ?? voter.rows[0]!;
          const location = `row ${cellRow} (${voter.name}) col ${column.col} (ep ${column.episode})`;
          const bucket = cellsByPageId.get(targetPageId);

          if (bucket === undefined) {
            cellsByPageId.set(targetPageId, [location]);
          } else {
            bucket.push(location);
          }
        }
      }
    }
  }

  return cellsByPageId;
};

// Pure check stage (#46, #68): compares the validated, derived Season against every other wiki
// table that states the same fact, applies Acknowledgements with ADR 0008 staleness checks, and
// returns every remaining blocking issue (unacknowledged findings + check/override issues).
const runCheckSeason = (input: CheckSeasonInput): CheckSeasonResult => {
  const { tables, seasonInfobox, derivedSeason, castaways, pageIdByTitle } = input;
  const { season: seasonSource, epguide: epguideSource, votetable: votetableSource } = tables.pages;

  const checkIssues: Array<SourceIssue> = [];
  const castawayById = new Map(castaways.map((castaway) => [castaway.id, castaway] as const));
  const castawayByPageId = new Map<number, Castaway>();
  const castawayByAppearanceId = new Map<string, Castaway>();

  for (const appearance of derivedSeason.appearances) {
    const castaway = castawayById.get(appearance.castawayId);

    if (castaway === undefined) {
      checkIssues.push(
        makeCheckIssue(
          seasonSource,
          "missing_join",
          `appearance ${appearance.billedName}`,
          `Appearance "${appearance.billedName}" (${appearance.id}) references unknown Castaway ${appearance.castawayId}`,
        ),
      );

      continue;
    }

    castawayByPageId.set(castaway.wikiPageId, castaway);
    castawayByAppearanceId.set(appearance.id, castaway);
  }

  // Reuse assemble's normalized title -> wikiPageId mapping so space/underscore variants and
  // canonical castaway titles resolve identically in assemble and check.
  const normalizedPageIdByTitle = buildNormalizedPageIdByTitle(pageIdByTitle, castaways);
  const castRowIndex = indexCastRowsByPageId(tables.cast, normalizedPageIdByTitle);
  const { castRowByPageId } = castRowIndex;

  for (const missingRow of castRowIndex.missingPageRows) {
    checkIssues.push(
      makeCheckIssue(
        seasonSource,
        "missing_join",
        `cast row ${missingRow.row} (${missingRow.page})`,
        `Cast row "${missingRow.page}" could not be joined to a wikiPageId during check`,
      ),
    );
  }

  for (const duplicate of castRowIndex.duplicatePageRows) {
    checkIssues.push(
      makeCheckIssue(
        seasonSource,
        "missing_join",
        `cast row ${duplicate.castRow.row} (${duplicate.castRow.page})`,
        `Duplicate cast row for wikiPageId ${duplicate.wikiPageId} ("${duplicate.castRow.page}") during check`,
      ),
    );
  }

  const joinedCastEntries: Array<{
    readonly target: number;
    readonly wikiPageId: number;
    readonly castRow: CastRow;
    readonly castawayName: string;
  }> = [];

  for (const appearance of derivedSeason.appearances) {
    const castaway = castawayByAppearanceId.get(appearance.id);

    if (castaway === undefined) {
      continue;
    }

    const castRow = castRowByPageId.get(castaway.wikiPageId);

    if (castRow === undefined) {
      checkIssues.push(
        makeCheckIssue(
          seasonSource,
          "missing_join",
          `castaway ${castaway.name} (wikiPageId ${castaway.wikiPageId})`,
          `Appearance "${appearance.billedName}" (${castaway.name}, wikiPageId ${castaway.wikiPageId}) matched no cast-table row during check`,
        ),
      );

      continue;
    }

    joinedCastEntries.push({
      target: castaway.wikiPageId,
      wikiPageId: castaway.wikiPageId,
      castRow,
      castawayName: castaway.name,
    });
  }

  // Reuse assemble's exact Steps 2 -> 3 -> 4 short-name index so Step 2 ambiguity stops
  // immediately instead of falling through to Step 3 or 4 (ADR 0007 / spec story 35).
  const { aliasMap, firstNameMap } = buildSeasonNameMaps({
    castEntries: joinedCastEntries,
    voteTable: tables.voteTable,
    normalizedPageIdByTitle,
  });

  const aliasOverrideMap = new Map<string, number>();

  for (const alias of input.aliasSupplements) {
    if (castawayByPageId.has(alias.wikiPageId)) {
      aliasOverrideMap.set(normalizeShortName(alias.shortName), alias.wikiPageId);
    }
  }

  const nameIndex: SeasonNameIndex<number> = {
    aliasMap,
    firstNameMap,
    aliasOverrideMap,
  };

  const voteTableExitCellsByPageId = formatVoteTableExitCell(
    tables.voteTable,
    nameIndex,
    normalizedPageIdByTitle,
    castawayByPageId,
  );

  const ballotCellsByPageId = collectBallotCellsByPageId(
    tables.voteTable,
    nameIndex,
    normalizedPageIdByTitle,
    castawayByPageId,
  );

  const findings: Array<CheckFinding> = [];

  // 1. Cast-table Finish (ordinal per kind, plus the kind) against the Exits.
  const episodeNumberById = new Map(
    derivedSeason.episodes.map((episode) => [episode.id, episode.number] as const),
  );

  const sortedExits = derivedSeason.exits.toSorted((left, right) => left.order - right.order);
  const runningOrdinalByFinishKind = new Map<string, number>();

  // An Exit is from the game when its Appearance was in the game; otherwise it leaves Redemption
  // Island or the Edge of Extinction (ADR 0006). The cast Finish lists only Exits from the game.
  const sideExitIds = new Set<string>();
  const inGameByAppearanceId = new Map<string, boolean>();

  for (const item of [
    ...derivedSeason.exits.map((exit) => ({ order: exit.order, exit, entry: null })),
    ...derivedSeason.returns.map((entry) => ({ order: entry.order, exit: null, entry })),
  ].toSorted((left, right) => left.order - right.order)) {
    if (item.entry !== null) {
      inGameByAppearanceId.set(item.entry.appearanceId, true);
      continue;
    }

    if (item.exit !== null) {
      if (inGameByAppearanceId.get(item.exit.appearanceId) === false) {
        sideExitIds.add(item.exit.id);
      }

      inGameByAppearanceId.set(item.exit.appearanceId, false);
    }
  }

  const gameExits = sortedExits.filter((exit) => !sideExitIds.has(exit.id));

  const exitEntries: Array<{
    readonly appearanceId: string;
    readonly finishKind: string;
    readonly ordinal: number | null;
    readonly episodeNumber: number | null;
    readonly tribalCouncilId: string | null;
  }> = [];

  const sharedCouncilOrdinalsByKey = new Map<string, Array<number>>();

  for (const exit of gameExits) {
    const finishKind = mapExitKindToCastFinishKind(exit.kind);
    const nextCount = (runningOrdinalByFinishKind.get(finishKind) ?? 0) + 1;

    runningOrdinalByFinishKind.set(finishKind, nextCount);

    const ordinal = finishKindUsesOrdinal(finishKind) ? nextCount : null;
    const episodeNumber = episodeNumberById.get(exit.episodeId) ?? null;

    exitEntries.push({
      appearanceId: exit.appearanceId,
      finishKind,
      ordinal,
      episodeNumber,
      tribalCouncilId: exit.tribalCouncilId,
    });

    if (exit.tribalCouncilId !== null && ordinal !== null) {
      const groupKey = `${exit.tribalCouncilId}::${finishKind}`;
      const bucket = sharedCouncilOrdinalsByKey.get(groupKey);

      if (bucket === undefined) {
        sharedCouncilOrdinalsByKey.set(groupKey, [ordinal]);
      } else {
        bucket.push(ordinal);
      }
    }
  }

  const oursExitsByAppearanceId = new Map<string, Array<AnnotatedOursExit>>();

  for (const entry of exitEntries) {
    const sharedEventOrdinals =
      entry.tribalCouncilId !== null && entry.ordinal !== null
        ? (
            sharedCouncilOrdinalsByKey.get(`${entry.tribalCouncilId}::${entry.finishKind}`) ?? [
              entry.ordinal,
            ]
          ).toSorted((left, right) => left - right)
        : entry.ordinal !== null
          ? [entry.ordinal]
          : [];

    const annotated: AnnotatedOursExit = {
      kind: entry.finishKind,
      ordinal: entry.ordinal,
      episodeNumber: entry.episodeNumber,
      tribalCouncilId: entry.tribalCouncilId,
      sharedEventOrdinals,
    };

    const bucket = oursExitsByAppearanceId.get(entry.appearanceId);

    if (bucket === undefined) {
      oursExitsByAppearanceId.set(entry.appearanceId, [annotated]);
    } else {
      bucket.push(annotated);
    }
  }

  for (const appearance of derivedSeason.appearances) {
    const castaway = castawayByAppearanceId.get(appearance.id);

    if (castaway === undefined) {
      continue;
    }

    const castRow = castRowByPageId.get(castaway.wikiPageId);

    if (castRow === undefined) {
      continue;
    }

    const oursExits = oursExitsByAppearanceId.get(appearance.id) ?? [];
    const otherExitBlocks = extractCastExitBlocks(castRow.finish);

    if (!exitBlocksMatch(oursExits, otherExitBlocks, runningOrdinalByFinishKind)) {
      const voteCells = voteTableExitCellsByPageId.get(castaway.wikiPageId);

      const oursCell =
        voteCells !== undefined && voteCells.length > 0
          ? voteCells.join("; ")
          : `vote table (no Voted Out column for ${castaway.name})`;

      findings.push(
        makeFinding({
          check: "cast_finish_vs_exits",
          subject: AcknowledgementSubject.cases.castaway.make({
            wikiPageId: castaway.wikiPageId,
          }),
          fact: `Cast-table Finish vs Exits for ${castaway.name}`,
          ours: oursExitsToJson(oursExits),
          other: castExitBlocksToJson(otherExitBlocks),
          oursSource: wikiOrigin(votetableSource, oursCell),
          otherSource: wikiOrigin(seasonSource, `cast row ${castRow.row} (${castRow.page}) Finish`),
        }),
      );
    }
  }

  // 1b. The cast table's Redemption Island / Edge of Extinction Status column against the side Exits
  // and Returns, which come from the episode guide's side columns. "Nth Eliminated" and "Nth
  // Returnee" count side Exits and duel / return-challenge Returns; a `switched` Return reads as a
  // Return, so the wiki's "Switched" for S27 Laura B. stays a finding to acknowledge (#45).
  const sideReturns = derivedSeason.returns.filter((entry) => entry.kind !== "voted_back");
  const hasStatusColumn = tables.cast.some((castRow) => castRow.returnStatus !== null);

  if (hasStatusColumn || sideExitIds.size > 0 || sideReturns.length > 0) {
    const sideEventsByAppearanceId = new Map<string, Array<SideStatusEvent & { order: number }>>();

    const sideEventGroupKey = (episodeId: string, day: number | null): string =>
      `${episodeId}:${day ?? "?"}`;

    const sideEliminationOrdinals = new Map<string, Array<number>>();
    let sideEliminationCount = 0;
    let returneeCount = 0;

    for (const exit of sortedExits) {
      if (!sideExitIds.has(exit.id)) {
        continue;
      }

      const isQuit = exit.kind === "quit";
      let ordinals: Array<number> = [];

      if (!isQuit) {
        sideEliminationCount += 1;

        const groupKey = sideEventGroupKey(exit.episodeId, exit.day);
        const group = sideEliminationOrdinals.get(groupKey) ?? [];

        group.push(sideEliminationCount);
        sideEliminationOrdinals.set(groupKey, group);
        ordinals = group;
      }

      const bucket = sideEventsByAppearanceId.get(exit.appearanceId) ?? [];

      bucket.push({ kind: isQuit ? "quit" : "eliminated", ordinals, order: exit.order });
      sideEventsByAppearanceId.set(exit.appearanceId, bucket);
    }

    for (const entry of sideReturns.toSorted((left, right) => left.order - right.order)) {
      const counted = entry.kind === "duel" || entry.kind === "return_challenge";

      if (counted) {
        returneeCount += 1;
      }

      const bucket = sideEventsByAppearanceId.get(entry.appearanceId) ?? [];

      bucket.push({
        kind: "returnee",
        ordinals: counted ? [returneeCount] : [],
        order: entry.order,
      });
      sideEventsByAppearanceId.set(entry.appearanceId, bucket);
    }

    for (const appearance of derivedSeason.appearances) {
      const castaway = castawayByAppearanceId.get(appearance.id);
      const castRow = castaway === undefined ? undefined : castRowByPageId.get(castaway.wikiPageId);

      if (castaway === undefined || castRow === undefined) {
        continue;
      }

      const ours = (sideEventsByAppearanceId.get(appearance.id) ?? [])
        .toSorted((left, right) => left.order - right.order)
        .map(({ kind, ordinals }) => ({ kind, ordinals: ordinals.toSorted((a, b) => a - b) }));

      const other = extractCastStatusEvents(castRow.returnStatus ?? []);

      if (!sideStatusEventsMatch(ours, other)) {
        findings.push(
          makeFinding({
            check: "cast_status_vs_side_events",
            subject: AcknowledgementSubject.cases.castaway.make({
              wikiPageId: castaway.wikiPageId,
            }),
            fact: `Cast-table Redemption Island / Edge of Extinction Status vs side Exits and Returns for ${castaway.name}`,
            ours: ours.map((event) => ({ kind: event.kind, ordinals: [...event.ordinals] })),
            other: other.map((event) => ({ kind: event.kind, ordinals: [...event.ordinals] })),
            oursSource: wikiOrigin(epguideSource, "Redemption Island / Edge of Extinction columns"),
            otherSource: wikiOrigin(
              seasonSource,
              `cast row ${castRow.row} (${castRow.page}) Return Status`,
            ),
          }),
        );
      }
    }
  }

  // 2. Episode-guide departures against vote-table departures, per Episode. Side Exits and Returns
  // come from the episode guide's side columns, so only the vote table's departures (and S7's
  // vote-back Returns) are compared with its departure column.
  const exitsByEpisodeNumber = new Map<number, Array<string>>();

  for (const exit of gameExits) {
    const epNumber = episodeNumberById.get(exit.episodeId);
    const castaway = castawayByAppearanceId.get(exit.appearanceId);

    if (epNumber === undefined || castaway === undefined) {
      checkIssues.push(
        makeCheckIssue(
          votetableSource,
          "missing_join",
          `exit ${exit.id} (order ${exit.order})`,
          `Exit ${exit.id} could not be joined to its Episode or Castaway during check`,
        ),
      );

      continue;
    }

    const bucket = exitsByEpisodeNumber.get(epNumber);

    if (bucket === undefined) {
      exitsByEpisodeNumber.set(epNumber, [castaway.name]);
    } else {
      bucket.push(castaway.name);
    }
  }

  // An episode-guide "Returned" row (S7's vote-back) names Returns, not departures; both sides mark
  // a Return with this suffix so it is compared with the vote table's Returns in that Episode.
  const RETURN_SUFFIX = " (returned)";

  for (const entry of derivedSeason.returns.filter((item) => item.kind === "voted_back")) {
    const epNumber = episodeNumberById.get(entry.episodeId);
    const castaway = castawayByAppearanceId.get(entry.appearanceId);

    if (epNumber === undefined || castaway === undefined) {
      checkIssues.push(
        makeCheckIssue(
          votetableSource,
          "missing_join",
          `return ${entry.id} (order ${entry.order})`,
          `Return ${entry.id} could not be joined to its Episode or Castaway during check`,
        ),
      );

      continue;
    }

    const bucket = exitsByEpisodeNumber.get(epNumber);
    const label = `${castaway.name}${RETURN_SUFFIX}`;

    if (bucket === undefined) {
      exitsByEpisodeNumber.set(epNumber, [label]);
    } else {
      bucket.push(label);
    }
  }

  const voteColsByEpisode = new Map<number, Array<number>>();

  for (const column of tables.voteTable.columns) {
    if (column.isJury || column.votedOut.marker) {
      continue;
    }

    const bucket = voteColsByEpisode.get(column.episode);

    if (bucket === undefined) {
      voteColsByEpisode.set(column.episode, [column.col]);
    } else {
      bucket.push(column.col);
    }
  }

  const sortedEpisodeRows = tables.episodes.toSorted((left, right) => left.number - right.number);
  const consumedAliasKeysInCheck = new Set<string>();

  for (const episodeRow of sortedEpisodeRows) {
    const epCell = `episode ${episodeRow.number} Eliminated`;
    const oursDepartures = (exitsByEpisodeNumber.get(episodeRow.number) ?? []).toSorted();
    const otherNames: Array<string> = [];
    let hasResolutionError = false;

    for (const departure of episodeRow.departures) {
      // The guide also lists the loss of a jury seat in Eliminated. It isn't another
      // Exit from the game (ADR 0003), even when the row gives it a tally.
      const events = departure.finish.flatMap((block) => block.events);

      if (
        events.length > 0 &&
        events.every(
          (event) => event.kind === "removed_from_jury" || event.kind === "withdrew_from_jury",
        )
      ) {
        continue;
      }

      const suffix = events.some((event) => event.kind === "returned") ? RETURN_SUFFIX : "";

      for (let nameIdx = 0; nameIdx < departure.names.length; nameIdx++) {
        const rawName = departure.names[nameIdx]!;
        const linkedPage = departure.pages[nameIdx] ?? null;

        if (linkedPage !== null) {
          // Step 1 (ADR 0007 / spec story 35): link target takes precedence over display text.
          const resolvedPageId = normalizedPageIdByTitle.get(normalizeWikiTitle(linkedPage));

          if (resolvedPageId === undefined || !castawayByPageId.has(resolvedPageId)) {
            hasResolutionError = true;
            checkIssues.push(
              makeCheckIssue(
                epguideSource,
                "unknown_castaway",
                epCell,
                `Episode-guide departure "${rawName}" links to "${linkedPage}", which does not match any Castaway in Season ${derivedSeason.number}`,
              ),
            );
            continue;
          }

          otherNames.push(`${castawayByPageId.get(resolvedPageId)!.name}${suffix}`);
          continue;
        }

        const trimmed = normalizeShortName(rawName);
        const resolution = resolveShortNameFromIndex(nameIndex, trimmed);

        switch (resolution.kind) {
          case "resolved": {
            if (resolution.step === "override") {
              consumedAliasKeysInCheck.add(trimmed);
            }

            const resolvedCastaway = castawayByPageId.get(resolution.target);

            otherNames.push(`${resolvedCastaway?.name ?? trimmed}${suffix}`);
            break;
          }

          case "ambiguous": {
            hasResolutionError = true;

            const names = resolution.matches
              .map((pageId) => castawayByPageId.get(pageId)?.name ?? `wikiPageId=${pageId}`)
              .join(", ");

            checkIssues.push(
              makeCheckIssue(
                epguideSource,
                "ambiguous_name",
                epCell,
                resolution.step === "alias"
                  ? `Episode-guide departure name "${rawName}" ambiguously matches multiple castaways: ${names}`
                  : `Episode-guide departure name "${rawName}" ambiguously matches multiple castaways by cast-table name: ${names}`,
              ),
            );
            break;
          }

          case "unresolved":
            hasResolutionError = true;
            checkIssues.push(
              makeCheckIssue(
                epguideSource,
                "unresolved_name",
                epCell,
                `Episode-guide departure name "${rawName}" matched no castaway in Season ${derivedSeason.number} (add an alias Supplement or Correction if needed)`,
              ),
            );
            break;
        }
      }
    }

    if (hasResolutionError) {
      continue;
    }

    const otherDepartures = otherNames.toSorted();

    if (!jsonEquals(oursDepartures, otherDepartures)) {
      const epCols = voteColsByEpisode.get(episodeRow.number);

      const oursCell =
        epCols !== undefined && epCols.length > 0
          ? epCols.map((col) => `col ${col} (ep ${episodeRow.number}) Voted Out`).join("; ")
          : `episode ${episodeRow.number} Voted Out`;

      findings.push(
        makeFinding({
          check: "epguide_vs_votetable_departures",
          subject: AcknowledgementSubject.cases.episode.make({ episode: episodeRow.number }),
          fact: `Departures in Episode ${episodeRow.number} (vote table vs episode guide)`,
          ours: oursDepartures,
          other: otherDepartures,
          oursSource: wikiOrigin(votetableSource, oursCell),
          otherSource: wikiOrigin(epguideSource, epCell),
        }),
      );
    }
  }

  // 3. The wiki's Votes Against counts every ballot naming the target, even when an idol
  // nullified it for the Tribal Council tally.
  const votesByAppearanceId = countVotesAgainst(derivedSeason.tribalCouncils);

  for (const appearance of derivedSeason.appearances) {
    const castaway = castawayByAppearanceId.get(appearance.id);

    if (castaway === undefined) {
      continue;
    }

    const castRow = castRowByPageId.get(castaway.wikiPageId);

    // `null`: the airing Season left the cell blank for an Appearance still in the game.
    if (castRow === undefined || castRow.votesAgainst === null) {
      continue;
    }

    const oursVotes = votesByAppearanceId.get(appearance.id) ?? 0;

    if (oursVotes !== castRow.votesAgainst) {
      const ballotCells = ballotCellsByPageId.get(castaway.wikiPageId);

      const oursCell =
        ballotCells !== undefined && ballotCells.length > 0
          ? ballotCells.join("; ")
          : "no ballots in vote table";

      findings.push(
        makeFinding({
          check: "votes_against_vs_votes",
          subject: AcknowledgementSubject.cases.castaway.make({
            wikiPageId: castaway.wikiPageId,
          }),
          fact: `Votes Against for ${castaway.name}`,
          ours: oursVotes,
          other: castRow.votesAgainst,
          oursSource: wikiOrigin(votetableSource, oursCell),
          otherSource: wikiOrigin(
            seasonSource,
            `cast row ${castRow.row} (${castRow.page}) Votes Against`,
          ),
        }),
      );
    }
  }

  // Assemble builds no Final Tribal Council only for an airing Season (its vote table has no Jury
  // Vote block, #77). The checks below that need the finished Season skip it, each saying why.
  const isAiring = derivedSeason.finalTribalCouncil === null;

  // 4. Winner and runner-up from Finish against the Jury Vote tally.
  // Convention (ADR 0003 / #46): Winner authority comes from cast-table Finish Sole Survivor.
  // Against the Jury Vote tally, a tie for the lead where the Finish Winner is among the leaders
  // is not a mismatch for the Winner (and the tied co-leader's Runner-Up Finish is consistent with
  // losing a tiebreaker); any Finish Winner strictly beaten in the tally, or any runner-up whose
  // Finish place disagrees with the Jury Vote tally placement, emits a finding.
  // Skipped while airing: there is no tally yet, and assemble fails any Finish naming a Finalist.
  if (derivedSeason.finalTribalCouncil !== null) {
    const ftc = derivedSeason.finalTribalCouncil;
    const finalists = derivedSeason.appearances.filter((appearance) => appearance.isFinalist);
    const juryVotesByFinalist = new Map<string, number>();

    for (const juryVote of ftc.juryVotes) {
      juryVotesByFinalist.set(
        juryVote.finalistId,
        (juryVotesByFinalist.get(juryVote.finalistId) ?? 0) + 1,
      );
    }

    let maxJuryVotes = -1;

    for (const finalist of finalists) {
      const count = juryVotesByFinalist.get(finalist.id) ?? 0;

      if (count > maxJuryVotes) {
        maxJuryVotes = count;
      }
    }

    const tallyLeaders = new Set(
      finalists
        .filter((finalist) => (juryVotesByFinalist.get(finalist.id) ?? 0) === maxJuryVotes)
        .map((finalist) => finalist.id),
    );

    const winnerAmongLeaders = tallyLeaders.has(ftc.winnerId);
    const juryCols = tables.voteTable.columns.filter((column) => column.isJury);

    const juryCell =
      juryCols.length > 0
        ? juryCols.length === 1
          ? `col ${juryCols[0]!.col} (ep ${juryCols[0]!.episode}) Jury Vote`
          : `col ${juryCols[0]!.col}..${juryCols[juryCols.length - 1]!.col} (ep ${juryCols[0]!.episode}) Jury Vote`
        : "Jury Vote";

    for (const appearance of derivedSeason.appearances) {
      const castaway = castawayByAppearanceId.get(appearance.id);

      if (castaway === undefined) {
        continue;
      }

      const castRow = castRowByPageId.get(castaway.wikiPageId);

      if (castRow === undefined) {
        continue;
      }

      const otherFinalistFinish = extractCastFinalistFinishLabel(castRow);

      let tallyExpectedFinish: string | number | null = null;

      if (appearance.isFinalist) {
        const myVotes = juryVotesByFinalist.get(appearance.id) ?? 0;
        let strictlyMore = 0;

        for (const rival of finalists) {
          if ((juryVotesByFinalist.get(rival.id) ?? 0) > myVotes) {
            strictlyMore += 1;
          }
        }

        if (tallyLeaders.size > 1 && winnerAmongLeaders && tallyLeaders.has(appearance.id)) {
          tallyExpectedFinish = appearance.id === ftc.winnerId ? "sole_survivor" : "runner_up";
        } else {
          tallyExpectedFinish = placementToFinalistFinishLabel(1 + strictlyMore);
        }
      }

      if (tallyExpectedFinish === null && otherFinalistFinish === null) {
        continue;
      }

      if (tallyExpectedFinish !== otherFinalistFinish) {
        findings.push(
          makeFinding({
            check: "finish_vs_jury_votes",
            subject: AcknowledgementSubject.cases.castaway.make({
              wikiPageId: castaway.wikiPageId,
            }),
            fact: `Finalist placement from Jury Vote tally vs cast Finish for ${castaway.name}`,
            ours: tallyExpectedFinish,
            other: otherFinalistFinish,
            oursSource: wikiOrigin(votetableSource, `${juryCell} (${castaway.name})`),
            otherSource: wikiOrigin(
              seasonSource,
              `cast row ${castRow.row} (${castRow.page}) Finish`,
            ),
          }),
        );
      }
    }
  }

  // 5. premiereDate / finaleDate against the first and last Episode air dates.
  const sortedEpisodes = derivedSeason.episodes.toSorted(
    (left, right) => left.number - right.number,
  );

  const firstEpisode = sortedEpisodes[0];
  const lastEpisode = sortedEpisodes[sortedEpisodes.length - 1];

  if (
    derivedSeason.premiereDate !== null &&
    firstEpisode !== undefined &&
    firstEpisode.airDate !== null &&
    derivedSeason.premiereDate !== firstEpisode.airDate
  ) {
    findings.push(
      makeFinding({
        check: "premiere_date_vs_first_episode",
        subject: AcknowledgementSubject.cases.season.make({}),
        fact: "Season premiereDate vs first Episode airDate",
        ours: derivedSeason.premiereDate,
        other: firstEpisode.airDate,
        oursSource: wikiOrigin(seasonSource, "infobox seasonrun (premiere)"),
        otherSource: wikiOrigin(epguideSource, `episode ${firstEpisode.number} Air Date`),
      }),
    );
  }

  // Skipped while airing: the finale hasn't aired, so assemble publishes finaleDate as null and the
  // episode guide's unaired Episodes are dropped.
  if (
    !isAiring &&
    derivedSeason.finaleDate !== null &&
    lastEpisode !== undefined &&
    lastEpisode.airDate !== null &&
    derivedSeason.finaleDate !== lastEpisode.airDate
  ) {
    findings.push(
      makeFinding({
        check: "finale_date_vs_last_episode",
        subject: AcknowledgementSubject.cases.season.make({}),
        fact: "Season finaleDate vs last Episode airDate",
        ours: derivedSeason.finaleDate,
        other: lastEpisode.airDate,
        oursSource: wikiOrigin(seasonSource, "infobox seasonrun (finale)"),
        otherSource: wikiOrigin(epguideSource, `episode ${lastEpisode.number} Air Date`),
      }),
    );
  }

  // 6. dayCount against the last Finish Day.
  let lastFinishDay: number | null = null;
  let lastFinishDayRow: CastRow | null = null;

  for (const castRow of tables.cast) {
    for (const block of castRow.finish) {
      if (block.day !== null && (lastFinishDay === null || block.day >= lastFinishDay)) {
        lastFinishDay = block.day;
        lastFinishDayRow = castRow;
      }
    }
  }

  // The wiki prints no Day in a Finalist's Finish cell ("Sole Survivor", "Runner-Up"), so the last
  // printed Day is usually the final boot's, a Day before Final Tribal Council. Equality is only
  // owed when a Finalist's Finish does state its Day; otherwise no Finish may pass dayCount. An
  // airing Season has no Finalist, so only that bound applies against the infobox's stated length.
  const finalistFinishStatesDay = derivedSeason.appearances.some((appearance) => {
    if (!appearance.isFinalist) {
      return false;
    }

    const castaway = castawayByAppearanceId.get(appearance.id);
    const castRow = castaway === undefined ? undefined : castRowByPageId.get(castaway.wikiPageId);
    const finalBlock = castRow?.finish[castRow.finish.length - 1];

    return finalBlock !== undefined && finalBlock.day !== null;
  });

  if (derivedSeason.dayCount !== null && lastFinishDay !== null && lastFinishDayRow !== null) {
    const dayCountMismatched =
      derivedSeason.finalTribalCouncil !== null && finalistFinishStatesDay
        ? derivedSeason.dayCount !== lastFinishDay
        : lastFinishDay > derivedSeason.dayCount;

    if (dayCountMismatched) {
      findings.push(
        makeFinding({
          check: "day_count_vs_last_finish_day",
          subject: AcknowledgementSubject.cases.season.make({}),
          fact: "Season dayCount vs last cast-table Finish Day",
          ours: derivedSeason.dayCount,
          other: lastFinishDay,
          oursSource: wikiOrigin(seasonSource, "infobox days"),
          otherSource: wikiOrigin(
            seasonSource,
            `cast row ${lastFinishDayRow.row} (${lastFinishDayRow.page}) Finish`,
          ),
        }),
      );
    }
  }

  // 7. Final Tribal Council Day against the Finalists' Finish Day. Skipped while airing: no Final
  // Tribal Council, so no Day.
  if (derivedSeason.finalTribalCouncil !== null && derivedSeason.finalTribalCouncil.day !== null) {
    const ftcDay = derivedSeason.finalTribalCouncil.day;

    for (const appearance of derivedSeason.appearances) {
      if (!appearance.isFinalist) {
        continue;
      }

      const castaway = castawayByAppearanceId.get(appearance.id);

      if (castaway === undefined) {
        continue;
      }

      const castRow = castRowByPageId.get(castaway.wikiPageId);

      if (castRow === undefined) {
        continue;
      }

      const finalBlock = castRow.finish[castRow.finish.length - 1];

      if (finalBlock === undefined || finalBlock.day === null) {
        continue;
      }

      if (ftcDay !== finalBlock.day) {
        findings.push(
          makeFinding({
            check: "ftc_day_vs_finalist_finish_day",
            subject: AcknowledgementSubject.cases.castaway.make({
              wikiPageId: castaway.wikiPageId,
            }),
            fact: `Final Tribal Council Day vs Finish Day for Finalist ${castaway.name}`,
            ours: ftcDay,
            other: finalBlock.day,
            oursSource: wikiOrigin(seasonSource, "Final Tribal Council day (infobox days)"),
            otherSource: wikiOrigin(
              seasonSource,
              `cast row ${castRow.row} (${castRow.page}) Finish`,
            ),
          }),
        );
      }
    }
  }

  // 8. Infobox survivors against the cast-row count.
  if (
    seasonInfobox.survivors !== null &&
    derivedSeason.appearances.length !== seasonInfobox.survivors
  ) {
    findings.push(
      makeFinding({
        check: "infobox_survivors_vs_cast_count",
        subject: AcknowledgementSubject.cases.season.make({}),
        fact: "Cast-table row count vs infobox survivors",
        ours: derivedSeason.appearances.length,
        other: seasonInfobox.survivors,
        oursSource: wikiOrigin(seasonSource, "cast table rows"),
        otherSource: wikiOrigin(seasonSource, "infobox survivors"),
      }),
    );
  }

  // 9. Infobox episodes against the Episode count. The infobox counts a Reunion broadcast, which
  // the episode guide extract drops because a Reunion is not an Episode. Skipped while airing: the
  // Episode list is still growing (its unaired rows are dropped), and the infobox may already state
  // the planned count.
  const countedBroadcasts = derivedSeason.episodes.length + tables.postGameBroadcasts;

  if (
    !isAiring &&
    seasonInfobox.episodes !== null &&
    countedBroadcasts !== seasonInfobox.episodes
  ) {
    findings.push(
      makeFinding({
        check: "infobox_episodes_vs_episode_count",
        subject: AcknowledgementSubject.cases.season.make({}),
        fact:
          tables.postGameBroadcasts > 0
            ? "Episode count plus post-game broadcasts vs infobox episodes"
            : "Episode count vs infobox episodes",
        ours: countedBroadcasts,
        other: seasonInfobox.episodes,
        oursSource: wikiOrigin(epguideSource, "episode guide rows"),
        otherSource: wikiOrigin(seasonSource, "infobox episodes"),
      }),
    );
  }

  // 10. The survivoR cross-check (#46, #69). Its findings take Acknowledgements like any other.
  const survivorResult = checkAgainstSurvivoR({
    survivor: input.survivor,
    derivedSeason,
    pages: tables.pages,
    castawayByAppearanceId,
    castawayFactsByPageId: input.castawayFactsByPageId ?? new Map(),
    pairings: input.survivorPairings ?? [],
    ledger: input.ledger ?? emptyIdLedger,
  });

  findings.push(...survivorResult.findings);

  // Apply Acknowledgements (ADR 0008): exact match silences a finding; changed value, missing
  // mismatch, missing subject, or duplicate key fails as stale/unmatched/conflict.
  const findingByKey = new Map<string, CheckFinding>();

  for (const finding of findings) {
    findingByKey.set(canonicalFindingKey(finding.check, finding.subject), finding);
  }

  const subjectExists = buildSubjectExistsChecker(input, castawayByPageId);
  const seenAckKeys = new Set<string>();
  const suppressedKeys = new Set<string>();
  const ackIssues: Array<SourceIssue> = [];

  for (const ack of input.acknowledgements) {
    const key = canonicalFindingKey(ack.check, ack.subject);

    if (seenAckKeys.has(key)) {
      ackIssues.push(
        makeAckIssue(
          seasonSource,
          "override_conflict",
          ack,
          `Duplicate Acknowledgement targeting the same check and subject (written against rev ${ack.revision})`,
        ),
      );

      continue;
    }

    seenAckKeys.add(key);

    if (!subjectExists(ack.subject)) {
      ackIssues.push(
        makeAckIssue(
          seasonSource,
          "override_unmatched",
          ack,
          `Acknowledgement subject ${formatAcknowledgementSubject(ack.subject)} no longer exists in Season ${derivedSeason.number} (written against rev ${ack.revision})`,
        ),
      );

      continue;
    }

    const finding = findingByKey.get(key);

    if (finding === undefined) {
      ackIssues.push(
        makeAckIssue(
          seasonSource,
          "override_stale",
          ack,
          `Acknowledgement is stale (written against rev ${ack.revision}): mismatch no longer exists (recorded ours=${JSON.stringify(ack.ours)}, other=${JSON.stringify(ack.other)})`,
        ),
      );

      continue;
    }

    if (jsonEquals(ack.ours, finding.ours) && jsonEquals(ack.other, finding.other)) {
      suppressedKeys.add(key);
    } else {
      ackIssues.push(
        makeAckIssue(
          seasonSource,
          "override_stale",
          ack,
          `Acknowledgement is stale (written against rev ${ack.revision}): recorded ours=${JSON.stringify(ack.ours)}, other=${JSON.stringify(ack.other)}, but current finding shows ours=${JSON.stringify(finding.ours)}, other=${JSON.stringify(finding.other)}`,
        ),
      );
    }
  }

  const remainingFindings = findings.filter(
    (finding) => !suppressedKeys.has(canonicalFindingKey(finding.check, finding.subject)),
  );

  for (const supplement of input.unconsumedAliasSupplements ?? []) {
    const shortKey = normalizeShortName(supplement.shortName);

    if (!consumedAliasKeysInCheck.has(shortKey)) {
      ackIssues.push(
        SourceIssue.make({
          stage: "override",
          errorKind: "override_unused",
          page: votetableSource.page,
          revId: votetableSource.revId,
          cell: formatSupplementKey(supplement),
          detail: `alias Supplement for "${supplement.shortName}" was never consumed during assembly or check (written against rev ${supplement.revision})`,
        }),
      );
    }
  }

  return {
    issues: [
      ...checkIssues,
      ...remainingFindings,
      ...survivorResult.survivorIssues,
      ...ackIssues,
      ...survivorResult.overrideIssues,
    ],
    survivorCheckedThroughEpisode: survivorResult.checkedThroughEpisode,
  };
};

export const checkSeason = Effect.fn("Check.checkSeason")(function* (
  input: CheckSeasonInput,
): Effect.fn.Return<CheckSeasonResult> {
  return yield* Effect.sync(() => runCheckSeason(input));
});
