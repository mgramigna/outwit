import { Effect, type Equivalence, Schema } from "effect";
import {
  extractCastNameCandidates,
  normalizeShortName,
  normalizeWikiTitle,
} from "../assemble/names.ts";
import { CastawayFact, SourceIssue } from "../assemble/schema.ts";
import {
  CastRow,
  CastTribeCell,
  EpisodeDeparture,
  EpisodeRow,
  FinishBlock,
  type PageSource,
  SeasonExtractedTables,
  SeasonInfobox,
  VoteCell,
  VoteColumn,
  VotedOutCell,
  VoterRow,
  VoteTable,
} from "../extract/schema.ts";
import { isTribalCouncilColumn } from "../extract/votetable.ts";
import {
  type AliasSupplement,
  CastTribeCellValue,
  type CorrectionOverride,
  type CorrectionPatch,
  formatCorrectionKey,
} from "./schema.ts";

export interface ApplyCorrectionsInput {
  readonly tables: SeasonExtractedTables;
  readonly seasonInfobox: SeasonInfobox;
  readonly pageIdByTitle: ReadonlyMap<string, number>;
  readonly castawaysByPageId: ReadonlyMap<number, CastawayFact>;
  readonly corrections: ReadonlyArray<CorrectionOverride>;
  // Alias Supplements are consulted read-only here only to locate VoterRows by voterWikiPageId;
  // consumption and staleness of Supplements are enforced in assembleSeason.
  readonly aliasSupplements: ReadonlyArray<AliasSupplement>;
}

export interface AppliedCorrections {
  readonly tables: SeasonExtractedTables;
  readonly seasonInfobox: SeasonInfobox;
  readonly castawaysByPageId: ReadonlyMap<number, CastawayFact>;
}

export interface ApplyVoteTablePatchResult {
  readonly voteTable: VoteTable;
  readonly issues: ReadonlyArray<SourceIssue>;
}

export interface ApplyVoteCellCorrectionsInput {
  readonly cast: ReadonlyArray<CastRow>;
  readonly voteTable: VoteTable;
  readonly votetableSource: PageSource;
  readonly pageIdByTitle: ReadonlyMap<string, number>;
  readonly castawaysByPageId: ReadonlyMap<number, CastawayFact>;
  readonly corrections: ReadonlyArray<CorrectionOverride>;
  readonly aliasSupplements: ReadonlyArray<AliasSupplement>;
}

const eqStrict = <T extends string | number | boolean | null>(left: T, right: T): boolean =>
  left === right;

const eqCastTribeCellValue = Schema.toEquivalence(CastTribeCellValue);
const eqFinishBlocks = Schema.toEquivalence(Schema.Array(FinishBlock));
const eqNullableFinishBlocks = Schema.toEquivalence(Schema.NullOr(Schema.Array(FinishBlock)));
const eqEpisodeDepartures = Schema.toEquivalence(Schema.Array(EpisodeDeparture));
const eqVotedOutCell = Schema.toEquivalence(VotedOutCell);
const eqVoteCell = Schema.toEquivalence(VoteCell);

const makeOverrideIssue = (
  source: PageSource,
  errorKind: string,
  key: string,
  detail: string,
): SourceIssue =>
  SourceIssue.make({
    stage: "override",
    errorKind,
    page: source.page,
    revId: source.revId,
    cell: key,
    detail,
  });

// Canonical logical-field key so two Corrections writing the same field (including ballotOrdinal
// omitted vs explicit 1 on a vote-table cell) are always rejected as conflicting.
const formatCanonicalCorrectionTarget = (patch: CorrectionPatch): string => {
  switch (patch.table) {
    case "cast":
      return patch.field === "tribe"
        ? `cast:${patch.wikiPageId}:tribe:${patch.phaseLabel}`
        : `cast:${patch.wikiPageId}:${patch.field}`;

    case "epguide":
      return `epguide:${patch.episode}:${patch.field}`;

    case "votetable":
      switch (patch.field) {
        case "cell":
          return `votetable:${patch.episode}:${patch.ordinal}:voter=${patch.voterWikiPageId}:ballot=${patch.ballotOrdinal ?? 1}:cell`;

        case "juryCell":
          return `votetable:jury:voter=${patch.voterWikiPageId}:juryCell`;

        default:
          return `votetable:${patch.episode}:${patch.ordinal}:${patch.field}`;
      }

    case "infobox":
      return `infobox:${patch.field}`;

    case "castaway":
      return `castaway:${patch.wikiPageId}:${patch.field}`;
  }
};

const claimCorrectionTarget = (
  seenTargets: Set<string>,
  source: PageSource,
  override: CorrectionOverride,
  key: string,
  issues: Array<SourceIssue>,
): boolean => {
  const target = formatCanonicalCorrectionTarget(override.patch);

  if (seenTargets.has(target)) {
    issues.push(
      makeOverrideIssue(
        source,
        "override_conflict",
        key,
        `Duplicate Correction targeting the same field (written against rev ${override.revision})`,
      ),
    );

    return false;
  }

  seenTargets.add(target);

  return true;
};

const checkCorrectionMatch = <T>(
  source: PageSource,
  override: CorrectionOverride,
  key: string,
  actual: T,
  expected: T,
  replacement: T,
  isEqual: Equivalence.Equivalence<T>,
  issues: Array<SourceIssue>,
): boolean => {
  if (isEqual(actual, replacement)) {
    issues.push(
      makeOverrideIssue(
        source,
        "override_redundant",
        key,
        `Correction is redundant (written against rev ${override.revision}): source already shows replacement ${JSON.stringify(replacement)}`,
      ),
    );

    return false;
  }

  if (!isEqual(actual, expected)) {
    issues.push(
      makeOverrideIssue(
        source,
        "override_stale",
        key,
        `Correction is stale (written against rev ${override.revision}): expected ${JSON.stringify(expected)}, but source shows ${JSON.stringify(actual)}`,
      ),
    );

    return false;
  }

  return true;
};

const addToSetMap = <K, V>(map: Map<K, Set<V>>, key: K, value: V): void => {
  let bucket = map.get(key);

  if (bucket === undefined) {
    bucket = new Set<V>();
    map.set(key, bucket);
  }

  bucket.add(value);
};

const withCastRow = (
  row: CastRow,
  update: Partial<{
    readonly age: CastRow["age"];
    readonly hometown: CastRow["hometown"];
    readonly occupation: CastRow["occupation"];
    readonly isReturnee: CastRow["isReturnee"];
    readonly tribes: CastRow["tribes"];
    readonly finish: CastRow["finish"];
    readonly returnStatus: CastRow["returnStatus"];
    readonly votesAgainst: CastRow["votesAgainst"];
  }>,
): CastRow =>
  CastRow.make({
    row: row.row,
    page: row.page,
    name: row.name,
    age: update.age !== undefined ? update.age : row.age,
    hometown: update.hometown !== undefined ? update.hometown : row.hometown,
    occupation: update.occupation !== undefined ? update.occupation : row.occupation,
    isReturnee: update.isReturnee !== undefined ? update.isReturnee : row.isReturnee,
    tribes: update.tribes !== undefined ? update.tribes : row.tribes,
    finish: update.finish !== undefined ? update.finish : row.finish,
    returnStatus: update.returnStatus !== undefined ? update.returnStatus : row.returnStatus,
    votesAgainst: update.votesAgainst !== undefined ? update.votesAgainst : row.votesAgainst,
  });

const withEpisodeRow = (
  row: EpisodeRow,
  update: Partial<{
    readonly title: EpisodeRow["title"];
    readonly airDate: EpisodeRow["airDate"];
    readonly kind: EpisodeRow["kind"];
    readonly departures: EpisodeRow["departures"];
    readonly sideDepartures: EpisodeRow["sideDepartures"];
  }>,
): EpisodeRow =>
  EpisodeRow.make({
    number: row.number,
    title: update.title !== undefined ? update.title : row.title,
    airDate: update.airDate !== undefined ? update.airDate : row.airDate,
    kind: update.kind !== undefined ? update.kind : row.kind,
    departures: update.departures !== undefined ? update.departures : row.departures,
    sideDepartures:
      update.sideDepartures !== undefined ? update.sideDepartures : row.sideDepartures,
    endsOnCliffhanger: row.endsOnCliffhanger ?? false,
  });

const withVoteColumn = (
  column: VoteColumn,
  update: Partial<{
    readonly phaseLabel: VoteColumn["phaseLabel"];
    readonly episode: VoteColumn["episode"];
    readonly votedOut: VoteColumn["votedOut"];
    readonly tally: VoteColumn["tally"];
  }>,
): VoteColumn =>
  VoteColumn.make({
    col: column.col,
    phaseLabel: update.phaseLabel !== undefined ? update.phaseLabel : column.phaseLabel,
    episode: update.episode !== undefined ? update.episode : column.episode,
    votedOut: update.votedOut !== undefined ? update.votedOut : column.votedOut,
    tally: update.tally !== undefined ? update.tally : column.tally,
    tallyId: column.tallyId,
    isJury: column.isJury,
  });

const withSeasonInfobox = (
  infobox: SeasonInfobox,
  update: Partial<{
    readonly location: SeasonInfobox["location"];
    readonly filmingStart: SeasonInfobox["filmingStart"];
    readonly filmingEnd: SeasonInfobox["filmingEnd"];
    readonly premiereDate: SeasonInfobox["premiereDate"];
    readonly finaleDate: SeasonInfobox["finaleDate"];
    readonly dayCount: SeasonInfobox["dayCount"];
    readonly survivors: SeasonInfobox["survivors"];
    readonly episodes: SeasonInfobox["episodes"];
  }>,
): SeasonInfobox =>
  SeasonInfobox.make({
    location: update.location !== undefined ? update.location : infobox.location,
    filmingStart: update.filmingStart !== undefined ? update.filmingStart : infobox.filmingStart,
    filmingEnd: update.filmingEnd !== undefined ? update.filmingEnd : infobox.filmingEnd,
    premiereDate: update.premiereDate !== undefined ? update.premiereDate : infobox.premiereDate,
    finaleDate: update.finaleDate !== undefined ? update.finaleDate : infobox.finaleDate,
    dayCount: update.dayCount !== undefined ? update.dayCount : infobox.dayCount,
    survivors: update.survivors !== undefined ? update.survivors : infobox.survivors,
    episodes: update.episodes !== undefined ? update.episodes : infobox.episodes,
  });

interface VoteTableColumnIndex {
  readonly councilColIndexByKey: ReadonlyMap<string, number>;
  readonly juryColIndices: ReadonlyArray<number>;
}

const indexVoteTableColumns = (columns: ReadonlyArray<VoteColumn>): VoteTableColumnIndex => {
  const councilColIndexByKey = new Map<string, number>();
  const councilCountsByEpisode = new Map<number, number>();
  const juryColIndices: Array<number> = [];
  let hasPendingMarker = false;
  let lastCouncilTallyId: string | null = null;

  for (let colIdx = 0; colIdx < columns.length; colIdx++) {
    const column = columns[colIdx]!;

    if (column.isJury) {
      juryColIndices.push(colIdx);
      hasPendingMarker = false;
      lastCouncilTallyId = null;
      continue;
    }

    if (column.votedOut.marker) {
      hasPendingMarker = true;
      lastCouncilTallyId = null;
      continue;
    }

    // Multiple Voted Out columns sharing one Vote-row cell belong to the same council.
    if (lastCouncilTallyId !== null && column.tallyId === lastCouncilTallyId) {
      continue;
    }

    // A terminal column preceded by a Tie/Deadlock/Null marker belongs to a Tribal Council
    // even when the final resolution column itself has No vote / Tiebreaker / Lottery.
    const isCouncil = hasPendingMarker || isTribalCouncilColumn(column);

    hasPendingMarker = false;

    if (!isCouncil) {
      lastCouncilTallyId = null;
      continue;
    }

    const ordinal = (councilCountsByEpisode.get(column.episode) ?? 0) + 1;

    councilCountsByEpisode.set(column.episode, ordinal);
    councilColIndexByKey.set(`${column.episode}:${ordinal}`, colIdx);
    lastCouncilTallyId = column.tallyId;
  }

  return { councilColIndexByKey, juryColIndices };
};

const buildNormalizedPageIdMap = (
  pageIdByTitle: ReadonlyMap<string, number>,
  castawaysByPageId: ReadonlyMap<number, CastawayFact>,
): ReadonlyMap<string, number> => {
  const normalizedPageIdByTitle = new Map<string, number>();

  for (const [title, pageId] of pageIdByTitle) {
    normalizedPageIdByTitle.set(normalizeWikiTitle(title), pageId);
  }

  for (const fact of castawaysByPageId.values()) {
    const normalized = normalizeWikiTitle(fact.name);

    if (!normalizedPageIdByTitle.has(normalized)) {
      normalizedPageIdByTitle.set(normalized, fact.wikiPageId);
    }
  }

  return normalizedPageIdByTitle;
};

const buildCastRowIndexByPageId = (
  castRows: ReadonlyArray<CastRow>,
  normalizedPageIdByTitle: ReadonlyMap<string, number>,
): ReadonlyMap<number, number> => {
  const castRowIndexByPageId = new Map<number, number>();

  for (let i = 0; i < castRows.length; i++) {
    const castRow = castRows[i]!;
    const pageId = normalizedPageIdByTitle.get(normalizeWikiTitle(castRow.page));

    if (pageId !== undefined && !castRowIndexByPageId.has(pageId)) {
      castRowIndexByPageId.set(pageId, i);
    }
  }

  return castRowIndexByPageId;
};

const applyVoteCellCorrectionsInternal = (input: {
  readonly castRows: ReadonlyArray<CastRow>;
  readonly currentVoteColumns: ReadonlyArray<VoteColumn>;
  readonly originalVoterRows: ReadonlyArray<VoterRow>;
  readonly workingVoterRows: Array<VoterRow>;
  readonly votetableSource: PageSource;
  readonly normalizedPageIdByTitle: ReadonlyMap<string, number>;
  readonly castRowIndexByPageId: ReadonlyMap<number, number>;
  readonly castawaysByPageId: ReadonlyMap<number, CastawayFact>;
  readonly columnIndex: VoteTableColumnIndex;
  readonly voterCellCorrections: ReadonlyArray<CorrectionOverride>;
  readonly aliasSupplements: ReadonlyArray<AliasSupplement>;
  readonly seenTargets: Set<string>;
  readonly issues: Array<SourceIssue>;
}): void => {
  const {
    castRows,
    currentVoteColumns,
    originalVoterRows,
    workingVoterRows,
    votetableSource,
    normalizedPageIdByTitle,
    castRowIndexByPageId,
    castawaysByPageId,
    columnIndex,
    voterCellCorrections,
    aliasSupplements,
    seenTargets,
    issues,
  } = input;

  if (voterCellCorrections.length === 0) {
    return;
  }

  // Build read-only name resolution maps matching ADR 0007 to locate VoterRows by voterWikiPageId.
  const aliasByShortName = new Map<string, Set<number>>();
  const firstNameByCandidate = new Map<string, Set<number>>();

  for (const castRow of castRows) {
    const pageId = normalizedPageIdByTitle.get(normalizeWikiTitle(castRow.page));

    if (pageId === undefined) {
      continue;
    }

    const fact = castawaysByPageId.get(pageId);

    addToSetMap(aliasByShortName, normalizeShortName(castRow.page), pageId);
    addToSetMap(aliasByShortName, normalizeWikiTitle(castRow.page), pageId);
    addToSetMap(aliasByShortName, normalizeShortName(castRow.name), pageId);

    if (fact !== undefined) {
      addToSetMap(aliasByShortName, normalizeShortName(fact.name), pageId);
    }

    for (const candidate of extractCastNameCandidates(castRow.name)) {
      addToSetMap(firstNameByCandidate, candidate, pageId);
    }
  }

  for (const column of currentVoteColumns) {
    if (column.votedOut.marker || column.votedOut.page === null) {
      continue;
    }

    const pageId = normalizedPageIdByTitle.get(normalizeWikiTitle(column.votedOut.page));

    if (pageId !== undefined && castRowIndexByPageId.has(pageId)) {
      addToSetMap(aliasByShortName, normalizeShortName(column.votedOut.text), pageId);
    }
  }

  for (const voterRow of originalVoterRows) {
    if (voterRow.page === null) {
      continue;
    }

    const pageId = normalizedPageIdByTitle.get(normalizeWikiTitle(voterRow.page));

    if (pageId !== undefined && castRowIndexByPageId.has(pageId)) {
      addToSetMap(aliasByShortName, normalizeShortName(voterRow.name), pageId);
    }
  }

  const aliasOverrideByShortName = new Map<string, number>();

  for (const supplement of aliasSupplements) {
    const normalized = normalizeShortName(supplement.shortName);

    if (castRowIndexByPageId.has(supplement.wikiPageId)) {
      aliasOverrideByShortName.set(normalized, supplement.wikiPageId);
    }
  }

  const resolveVoterPageId = (voterRow: VoterRow): number | null => {
    if (voterRow.page !== null) {
      const linkedPageId = normalizedPageIdByTitle.get(normalizeWikiTitle(voterRow.page));

      return linkedPageId !== undefined && castRowIndexByPageId.has(linkedPageId)
        ? linkedPageId
        : null;
    }

    const key = normalizeShortName(voterRow.name);
    const aliasMatches = aliasByShortName.get(key);

    if (aliasMatches !== undefined && aliasMatches.size > 0) {
      return aliasMatches.size === 1 ? Array.from(aliasMatches)[0]! : null;
    }

    const firstNameMatches = firstNameByCandidate.get(key);

    if (firstNameMatches !== undefined && firstNameMatches.size === 1) {
      return Array.from(firstNameMatches)[0]!;
    }

    return aliasOverrideByShortName.get(key) ?? null;
  };

  const voterRowIndexByPageId = new Map<number, number>();

  for (let i = 0; i < originalVoterRows.length; i++) {
    const pageId = resolveVoterPageId(originalVoterRows[i]!);

    if (pageId !== null && !voterRowIndexByPageId.has(pageId)) {
      voterRowIndexByPageId.set(pageId, i);
    }
  }

  const { councilColIndexByKey, juryColIndices } = columnIndex;

  for (const override of voterCellCorrections) {
    const { patch } = override;

    if (patch.table !== "votetable") {
      continue;
    }

    const key = formatCorrectionKey(patch);

    if (patch.field === "cell") {
      const colIndex = councilColIndexByKey.get(`${patch.episode}:${patch.ordinal}`);

      if (colIndex === undefined) {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_unmatched",
            key,
            `Correction matched no Tribal Council column for Episode ${patch.episode}, ordinal ${patch.ordinal} (written against rev ${override.revision})`,
          ),
        );

        continue;
      }

      const voterIndex = voterRowIndexByPageId.get(patch.voterWikiPageId);

      if (voterIndex === undefined) {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_unmatched",
            key,
            `Correction matched no voter row for wikiPageId ${patch.voterWikiPageId} (written against rev ${override.revision})`,
          ),
        );

        continue;
      }

      const originalVoterRow = originalVoterRows[voterIndex]!;
      const originalSlot = originalVoterRow.cells[colIndex];
      const ballotIndex = (patch.ballotOrdinal ?? 1) - 1;
      const actualCell = originalSlot?.[ballotIndex];

      if (originalSlot === undefined || actualCell === undefined) {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_unmatched",
            key,
            `Correction matched no ballot slot ${ballotIndex + 1} for voter wikiPageId ${patch.voterWikiPageId} at Episode ${patch.episode}, ordinal ${patch.ordinal} (written against rev ${override.revision})`,
          ),
        );

        continue;
      }

      const targetClaimed = claimCorrectionTarget(
        seenTargets,
        votetableSource,
        override,
        key,
        issues,
      );

      const matched = checkCorrectionMatch(
        votetableSource,
        override,
        key,
        actualCell,
        patch.expected,
        patch.value,
        eqVoteCell,
        issues,
      );

      if (targetClaimed && matched) {
        const workingVoterRow = workingVoterRows[voterIndex]!;
        const workingSlot = workingVoterRow.cells[colIndex]!;

        const updatedSlot: ReadonlyArray<VoteCell> = workingSlot.map((cell, idx) =>
          idx === ballotIndex ? patch.value : cell,
        );

        const updatedCells = workingVoterRow.cells.map((existingSlot, idx) =>
          idx === colIndex ? updatedSlot : existingSlot,
        );

        workingVoterRows[voterIndex] = VoterRow.make({
          name: workingVoterRow.name,
          page: workingVoterRow.page,
          rows: workingVoterRow.rows,
          cells: updatedCells,
        });
      }
    } else if (patch.field === "juryCell") {
      if (juryColIndices.length === 0) {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_unmatched",
            key,
            `Correction matched no Jury Vote columns in vote table (written against rev ${override.revision})`,
          ),
        );

        continue;
      }

      const voterIndex = voterRowIndexByPageId.get(patch.voterWikiPageId);

      if (voterIndex === undefined) {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_unmatched",
            key,
            `Correction matched no voter row for wikiPageId ${patch.voterWikiPageId} (written against rev ${override.revision})`,
          ),
        );

        continue;
      }

      const originalVoterRow = originalVoterRows[voterIndex]!;
      const juryCells: Array<VoteCell> = [];
      let missingJuryCell = false;

      for (const colIndex of juryColIndices) {
        const slot = originalVoterRow.cells[colIndex];
        const cell = slot?.[0];

        if (slot === undefined || slot.length !== 1 || cell === undefined) {
          missingJuryCell = true;
          break;
        }

        juryCells.push(cell);
      }

      if (missingJuryCell || juryCells.length === 0) {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_unmatched",
            key,
            `Correction matched no Jury Vote cell for voter wikiPageId ${patch.voterWikiPageId} (written against rev ${override.revision})`,
          ),
        );

        continue;
      }

      const targetClaimed = claimCorrectionTarget(
        seenTargets,
        votetableSource,
        override,
        key,
        issues,
      );

      let matched = true;

      if (juryCells.every((cell) => eqVoteCell(cell, patch.value))) {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_redundant",
            key,
            `Correction is redundant (written against rev ${override.revision}): source already shows replacement ${JSON.stringify(patch.value)}`,
          ),
        );

        matched = false;
      } else {
        const mismatchingCell = juryCells.find((cell) => !eqVoteCell(cell, patch.expected));

        if (mismatchingCell !== undefined) {
          issues.push(
            makeOverrideIssue(
              votetableSource,
              "override_stale",
              key,
              `Correction is stale (written against rev ${override.revision}): expected ${JSON.stringify(patch.expected)}, but source shows ${JSON.stringify(mismatchingCell)}`,
            ),
          );

          matched = false;
        }
      }

      if (targetClaimed && matched) {
        const workingVoterRow = workingVoterRows[voterIndex]!;
        const juryColSet = new Set(juryColIndices);

        const updatedCells = workingVoterRow.cells.map((existingSlot, idx) =>
          juryColSet.has(idx) ? [patch.value] : existingSlot,
        );

        workingVoterRows[voterIndex] = VoterRow.make({
          name: workingVoterRow.name,
          page: workingVoterRow.page,
          rows: workingVoterRow.rows,
          cells: updatedCells,
        });
      }
    }
  }
};

// Applies votetable `votedOut` Corrections before link resolution in `buildDataset`, so a valid
// Correction repairs a broken Voted Out link while a stale Correction's key is still reported.
export const applyVotedOutCorrections = (
  voteTable: VoteTable,
  votetableSource: PageSource,
  corrections: ReadonlyArray<CorrectionOverride>,
): ApplyVoteTablePatchResult => {
  if (corrections.length === 0) {
    return { voteTable, issues: [] };
  }

  const originalColumns = voteTable.columns;
  const workingColumns: Array<VoteColumn> = [...originalColumns];
  const { councilColIndexByKey } = indexVoteTableColumns(originalColumns);
  const seenTargets = new Set<string>();
  const issues: Array<SourceIssue> = [];

  for (const override of corrections) {
    const { patch } = override;

    if (patch.table !== "votetable" || patch.field !== "votedOut") {
      continue;
    }

    const key = formatCorrectionKey(patch);
    const colIndex = councilColIndexByKey.get(`${patch.episode}:${patch.ordinal}`);

    if (colIndex === undefined) {
      issues.push(
        makeOverrideIssue(
          votetableSource,
          "override_unmatched",
          key,
          `Correction matched no Tribal Council column for Episode ${patch.episode}, ordinal ${patch.ordinal} (written against rev ${override.revision})`,
        ),
      );

      continue;
    }

    const originalColumn = originalColumns[colIndex]!;

    const targetClaimed = claimCorrectionTarget(
      seenTargets,
      votetableSource,
      override,
      key,
      issues,
    );

    const matched = checkCorrectionMatch(
      votetableSource,
      override,
      key,
      originalColumn.votedOut,
      patch.expected,
      patch.value,
      eqVotedOutCell,
      issues,
    );

    if (targetClaimed && matched) {
      workingColumns[colIndex] = withVoteColumn(workingColumns[colIndex]!, {
        votedOut: patch.value,
      });
    }
  }

  return {
    voteTable: VoteTable.make({
      columns: workingColumns,
      voters: voteTable.voters,
    }),
    issues,
  };
};

// Applies votetable `cell` / `juryCell` Corrections before ballot link resolution in `buildDataset`,
// so a valid Correction can repair a broken ballot link while a stale key is still reported.
export const applyVoteCellCorrections = (
  input: ApplyVoteCellCorrectionsInput,
): ApplyVoteTablePatchResult => {
  if (input.corrections.length === 0) {
    return { voteTable: input.voteTable, issues: [] };
  }

  const workingVoterRows: Array<VoterRow> = [...input.voteTable.voters];

  const normalizedPageIdByTitle = buildNormalizedPageIdMap(
    input.pageIdByTitle,
    input.castawaysByPageId,
  );

  const castRowIndexByPageId = buildCastRowIndexByPageId(input.cast, normalizedPageIdByTitle);
  const columnIndex = indexVoteTableColumns(input.voteTable.columns);
  const seenTargets = new Set<string>();
  const issues: Array<SourceIssue> = [];

  applyVoteCellCorrectionsInternal({
    castRows: input.cast,
    currentVoteColumns: input.voteTable.columns,
    originalVoterRows: input.voteTable.voters,
    workingVoterRows,
    votetableSource: input.votetableSource,
    normalizedPageIdByTitle,
    castRowIndexByPageId,
    castawaysByPageId: input.castawaysByPageId,
    columnIndex,
    voterCellCorrections: input.corrections,
    aliasSupplements: input.aliasSupplements,
    seenTargets,
    issues,
  });

  return {
    voteTable: VoteTable.make({
      columns: input.voteTable.columns,
      voters: workingVoterRows,
    }),
    issues,
  };
};

// Patches extracted rows before assemble (ADR 0008). Every Correction validates `expected` against
// the original extracted value, rejects duplicate writes to the same logical field, and fails the
// Season if its source keys match nothing, if the source already shows the replacement, or if the
// source no longer shows the expected value.
export const applyCorrections = Effect.fn("Overrides.applyCorrections")(function* (
  input: ApplyCorrectionsInput,
): Effect.fn.Return<AppliedCorrections, ReadonlyArray<SourceIssue>> {
  const { tables, corrections, aliasSupplements } = input;

  if (corrections.length === 0) {
    return {
      tables,
      seasonInfobox: input.seasonInfobox,
      castawaysByPageId: input.castawaysByPageId,
    };
  }

  const { season: seasonSource, epguide: epguideSource, votetable: votetableSource } = tables.pages;
  const issues: Array<SourceIssue> = [];
  const seenTargets = new Set<string>();

  const originalCastRows = tables.cast;
  const originalEpisodeRows = tables.episodes;
  const originalVoteColumns = tables.voteTable.columns;
  const originalVoterRows = tables.voteTable.voters;
  const originalSeasonInfobox = input.seasonInfobox;
  const originalCastawaysByPageId = input.castawaysByPageId;

  const castRows: Array<CastRow> = [...originalCastRows];
  const episodeRows: Array<EpisodeRow> = [...originalEpisodeRows];
  const voteColumns: Array<VoteColumn> = [...originalVoteColumns];
  const voterRows: Array<VoterRow> = [...originalVoterRows];
  let seasonInfobox: SeasonInfobox = originalSeasonInfobox;
  const castawaysMap = new Map<number, CastawayFact>(originalCastawaysByPageId);

  const normalizedPageIdByTitle = buildNormalizedPageIdMap(
    input.pageIdByTitle,
    originalCastawaysByPageId,
  );

  // Index rows by their original extracted source keys so one Correction cannot shift keys out
  // from under another Correction targeting the same row or column.
  const castRowIndexByPageId = buildCastRowIndexByPageId(originalCastRows, normalizedPageIdByTitle);

  const episodeRowIndexByNumber = new Map<number, number>();

  for (let i = 0; i < originalEpisodeRows.length; i++) {
    const epRow = originalEpisodeRows[i]!;

    if (!episodeRowIndexByNumber.has(epRow.number)) {
      episodeRowIndexByNumber.set(epRow.number, i);
    }
  }

  const columnIndex = indexVoteTableColumns(originalVoteColumns);
  const { councilColIndexByKey } = columnIndex;

  // Apply row/header corrections first so a votedOut link/text correction takes effect before
  // locating voter rows for vote-table cell corrections.
  const nonVoterCellCorrections: Array<CorrectionOverride> = [];
  const voterCellCorrections: Array<CorrectionOverride> = [];

  for (const correction of corrections) {
    if (
      correction.patch.table === "votetable" &&
      (correction.patch.field === "cell" || correction.patch.field === "juryCell")
    ) {
      voterCellCorrections.push(correction);
    } else {
      nonVoterCellCorrections.push(correction);
    }
  }

  for (const override of nonVoterCellCorrections) {
    const { patch } = override;
    const key = formatCorrectionKey(patch);

    switch (patch.table) {
      case "cast": {
        const rowIndex = castRowIndexByPageId.get(patch.wikiPageId);

        if (rowIndex === undefined) {
          issues.push(
            makeOverrideIssue(
              seasonSource,
              "override_unmatched",
              key,
              `Correction matched no cast row for wikiPageId ${patch.wikiPageId} (written against rev ${override.revision})`,
            ),
          );

          continue;
        }

        const originalCastRow = originalCastRows[rowIndex]!;
        const workingCastRow = castRows[rowIndex]!;

        switch (patch.field) {
          case "age": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalCastRow.age,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              castRows[rowIndex] = withCastRow(workingCastRow, { age: patch.value });
            }

            break;
          }

          case "hometown": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalCastRow.hometown,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              castRows[rowIndex] = withCastRow(workingCastRow, { hometown: patch.value });
            }

            break;
          }

          case "occupation": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalCastRow.occupation,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              castRows[rowIndex] = withCastRow(workingCastRow, { occupation: patch.value });
            }

            break;
          }

          case "isReturnee": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalCastRow.isReturnee,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              castRows[rowIndex] = withCastRow(workingCastRow, { isReturnee: patch.value });
            }

            break;
          }

          case "votesAgainst": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalCastRow.votesAgainst,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              castRows[rowIndex] = withCastRow(workingCastRow, { votesAgainst: patch.value });
            }

            break;
          }

          case "finish": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalCastRow.finish,
              patch.expected,
              patch.value,
              eqFinishBlocks,
              issues,
            );

            if (targetClaimed && matched) {
              castRows[rowIndex] = withCastRow(workingCastRow, { finish: patch.value });
            }

            break;
          }

          case "returnStatus": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalCastRow.returnStatus,
              patch.expected,
              patch.value,
              eqNullableFinishBlocks,
              issues,
            );

            if (targetClaimed && matched) {
              castRows[rowIndex] = withCastRow(workingCastRow, { returnStatus: patch.value });
            }

            break;
          }

          case "tribe": {
            const tribeIndex = originalCastRow.tribes.findIndex(
              (cell) => cell.phaseLabel === patch.phaseLabel,
            );

            if (tribeIndex === -1) {
              issues.push(
                makeOverrideIssue(
                  seasonSource,
                  "override_unmatched",
                  key,
                  `Correction matched no tribe cell with phaseLabel "${patch.phaseLabel}" for wikiPageId ${patch.wikiPageId} (written against rev ${override.revision})`,
                ),
              );

              continue;
            }

            const originalCell = originalCastRow.tribes[tribeIndex]!;

            const actualValue = CastTribeCellValue.make({
              slug: originalCell.slug,
              name: originalCell.name,
              status: originalCell.status,
            });

            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              actualValue,
              patch.expected,
              patch.value,
              eqCastTribeCellValue,
              issues,
            );

            if (targetClaimed && matched) {
              const updatedTribes = workingCastRow.tribes.map((cell, idx) =>
                idx === tribeIndex
                  ? CastTribeCell.make({
                      phaseLabel: cell.phaseLabel,
                      slug: patch.value.slug,
                      name: patch.value.name,
                      status: patch.value.status,
                    })
                  : cell,
              );

              castRows[rowIndex] = withCastRow(workingCastRow, { tribes: updatedTribes });
            }

            break;
          }
        }

        break;
      }

      case "epguide": {
        const epIndex = episodeRowIndexByNumber.get(patch.episode);

        if (epIndex === undefined) {
          issues.push(
            makeOverrideIssue(
              epguideSource,
              "override_unmatched",
              key,
              `Correction matched no Episode ${patch.episode} in episode guide (written against rev ${override.revision})`,
            ),
          );

          continue;
        }

        const originalEpRow = originalEpisodeRows[epIndex]!;
        const workingEpRow = episodeRows[epIndex]!;

        switch (patch.field) {
          case "title": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              epguideSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              epguideSource,
              override,
              key,
              originalEpRow.title,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              episodeRows[epIndex] = withEpisodeRow(workingEpRow, { title: patch.value });
            }

            break;
          }

          case "airDate": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              epguideSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              epguideSource,
              override,
              key,
              originalEpRow.airDate,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              episodeRows[epIndex] = withEpisodeRow(workingEpRow, { airDate: patch.value });
            }

            break;
          }

          case "kind": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              epguideSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              epguideSource,
              override,
              key,
              originalEpRow.kind,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              episodeRows[epIndex] = withEpisodeRow(workingEpRow, { kind: patch.value });
            }

            break;
          }

          case "departures": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              epguideSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              epguideSource,
              override,
              key,
              originalEpRow.departures,
              patch.expected,
              patch.value,
              eqEpisodeDepartures,
              issues,
            );

            if (targetClaimed && matched) {
              episodeRows[epIndex] = withEpisodeRow(workingEpRow, { departures: patch.value });
            }

            break;
          }

          case "sideDepartures": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              epguideSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              epguideSource,
              override,
              key,
              originalEpRow.sideDepartures,
              patch.expected,
              patch.value,
              eqEpisodeDepartures,
              issues,
            );

            if (targetClaimed && matched) {
              episodeRows[epIndex] = withEpisodeRow(workingEpRow, { sideDepartures: patch.value });
            }

            break;
          }
        }

        break;
      }

      case "votetable": {
        if (patch.field === "cell" || patch.field === "juryCell") {
          break;
        }

        const colIndex = councilColIndexByKey.get(`${patch.episode}:${patch.ordinal}`);

        if (colIndex === undefined) {
          issues.push(
            makeOverrideIssue(
              votetableSource,
              "override_unmatched",
              key,
              `Correction matched no Tribal Council column for Episode ${patch.episode}, ordinal ${patch.ordinal} (written against rev ${override.revision})`,
            ),
          );

          continue;
        }

        const originalColumn = originalVoteColumns[colIndex]!;
        const workingColumn = voteColumns[colIndex]!;

        switch (patch.field) {
          case "phaseLabel": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              votetableSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              votetableSource,
              override,
              key,
              originalColumn.phaseLabel,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              voteColumns[colIndex] = withVoteColumn(workingColumn, { phaseLabel: patch.value });
            }

            break;
          }

          case "episode": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              votetableSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              votetableSource,
              override,
              key,
              originalColumn.episode,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              voteColumns[colIndex] = withVoteColumn(workingColumn, { episode: patch.value });
            }

            break;
          }

          case "votedOut": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              votetableSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              votetableSource,
              override,
              key,
              originalColumn.votedOut,
              patch.expected,
              patch.value,
              eqVotedOutCell,
              issues,
            );

            if (targetClaimed && matched) {
              voteColumns[colIndex] = withVoteColumn(workingColumn, { votedOut: patch.value });
            }

            break;
          }

          case "tally": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              votetableSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              votetableSource,
              override,
              key,
              originalColumn.tally,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              voteColumns[colIndex] = withVoteColumn(workingColumn, { tally: patch.value });
            }

            break;
          }
        }

        break;
      }

      case "infobox": {
        switch (patch.field) {
          case "location": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalSeasonInfobox.location,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { location: patch.value });
            }

            break;
          }

          case "filmingStart": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalSeasonInfobox.filmingStart,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { filmingStart: patch.value });
            }

            break;
          }

          case "filmingEnd": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalSeasonInfobox.filmingEnd,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { filmingEnd: patch.value });
            }

            break;
          }

          case "premiereDate": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalSeasonInfobox.premiereDate,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { premiereDate: patch.value });
            }

            break;
          }

          case "finaleDate": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalSeasonInfobox.finaleDate,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { finaleDate: patch.value });
            }

            break;
          }

          case "dayCount": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalSeasonInfobox.dayCount,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { dayCount: patch.value });
            }

            break;
          }

          case "survivors": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalSeasonInfobox.survivors,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { survivors: patch.value });
            }

            break;
          }

          case "episodes": {
            const targetClaimed = claimCorrectionTarget(
              seenTargets,
              seasonSource,
              override,
              key,
              issues,
            );

            const matched = checkCorrectionMatch(
              seasonSource,
              override,
              key,
              originalSeasonInfobox.episodes,
              patch.expected,
              patch.value,
              eqStrict,
              issues,
            );

            if (targetClaimed && matched) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { episodes: patch.value });
            }

            break;
          }
        }

        break;
      }

      case "castaway": {
        const originalFact = originalCastawaysByPageId.get(patch.wikiPageId);

        if (originalFact === undefined || !castRowIndexByPageId.has(patch.wikiPageId)) {
          issues.push(
            makeOverrideIssue(
              seasonSource,
              "override_unmatched",
              key,
              `Correction matched no Castaway with wikiPageId ${patch.wikiPageId} in this Season (written against rev ${override.revision})`,
            ),
          );

          continue;
        }

        const castawaySource: PageSource = { page: originalFact.name, revId: originalFact.revId };

        const targetClaimed = claimCorrectionTarget(
          seenTargets,
          castawaySource,
          override,
          key,
          issues,
        );

        const matched = checkCorrectionMatch(
          castawaySource,
          override,
          key,
          originalFact.birthDate,
          patch.expected,
          patch.value,
          eqStrict,
          issues,
        );

        if (targetClaimed && matched) {
          castawaysMap.set(
            patch.wikiPageId,
            CastawayFact.make({
              wikiPageId: originalFact.wikiPageId,
              name: originalFact.name,
              birthDate: patch.value,
              revId: originalFact.revId,
            }),
          );
        }

        break;
      }
    }
  }

  applyVoteCellCorrectionsInternal({
    castRows,
    currentVoteColumns: voteColumns,
    originalVoterRows,
    workingVoterRows: voterRows,
    votetableSource,
    normalizedPageIdByTitle,
    castRowIndexByPageId,
    castawaysByPageId: castawaysMap,
    columnIndex,
    voterCellCorrections,
    aliasSupplements,
    seenTargets,
    issues,
  });

  if (issues.length > 0) {
    return yield* Effect.fail(issues);
  }

  const patchedTables = SeasonExtractedTables.make({
    season: tables.season,
    pages: tables.pages,
    cast: castRows,
    episodes: episodeRows,
    postGameBroadcasts: tables.postGameBroadcasts,
    unairedEpisodes: tables.unairedEpisodes,
    voteTable: VoteTable.make({
      columns: voteColumns,
      voters: voterRows,
    }),
  });

  return {
    tables: patchedTables,
    seasonInfobox,
    castawaysByPageId: castawaysMap,
  };
});
