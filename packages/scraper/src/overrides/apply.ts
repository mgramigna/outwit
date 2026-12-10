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
import {
  type AliasSupplement,
  CastTribeCellValue,
  type CorrectionOverride,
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
  }>,
): SeasonInfobox =>
  SeasonInfobox.make({
    location: update.location !== undefined ? update.location : infobox.location,
    filmingStart: update.filmingStart !== undefined ? update.filmingStart : infobox.filmingStart,
    filmingEnd: update.filmingEnd !== undefined ? update.filmingEnd : infobox.filmingEnd,
    premiereDate: update.premiereDate !== undefined ? update.premiereDate : infobox.premiereDate,
    finaleDate: update.finaleDate !== undefined ? update.finaleDate : infobox.finaleDate,
    dayCount: update.dayCount !== undefined ? update.dayCount : infobox.dayCount,
  });

// Patches extracted rows before assemble (ADR 0008). Every Correction fails the Season if its
// source keys match nothing, if the source already shows the replacement, or if the source no
// longer shows the expected value.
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

  const castRows: Array<CastRow> = [...tables.cast];
  const episodeRows: Array<EpisodeRow> = [...tables.episodes];
  const voteColumns: Array<VoteColumn> = [...tables.voteTable.columns];
  const voterRows: Array<VoterRow> = [...tables.voteTable.voters];
  let seasonInfobox: SeasonInfobox = input.seasonInfobox;
  const castawaysMap = new Map<number, CastawayFact>(input.castawaysByPageId);

  const normalizedPageIdByTitle = new Map<string, number>();

  for (const [title, pageId] of input.pageIdByTitle) {
    normalizedPageIdByTitle.set(normalizeWikiTitle(title), pageId);
  }

  for (const fact of castawaysMap.values()) {
    const normalized = normalizeWikiTitle(fact.name);

    if (!normalizedPageIdByTitle.has(normalized)) {
      normalizedPageIdByTitle.set(normalized, fact.wikiPageId);
    }
  }

  // Index rows by their original extracted source keys so one Correction cannot shift keys out
  // from under another Correction targeting the same row or column.
  const castRowIndexByPageId = new Map<number, number>();

  for (let i = 0; i < castRows.length; i++) {
    const castRow = castRows[i]!;
    const pageId = normalizedPageIdByTitle.get(normalizeWikiTitle(castRow.page));

    if (pageId !== undefined && !castRowIndexByPageId.has(pageId)) {
      castRowIndexByPageId.set(pageId, i);
    }
  }

  const episodeRowIndexByNumber = new Map<number, number>();

  for (let i = 0; i < episodeRows.length; i++) {
    const epRow = episodeRows[i]!;

    if (!episodeRowIndexByNumber.has(epRow.number)) {
      episodeRowIndexByNumber.set(epRow.number, i);
    }
  }

  const councilColIndexByKey = new Map<string, number>();
  const councilCountsByEpisode = new Map<number, number>();
  const juryColIndices: Array<number> = [];

  for (let colIdx = 0; colIdx < voteColumns.length; colIdx++) {
    const column = voteColumns[colIdx]!;

    if (column.isJury) {
      juryColIndices.push(colIdx);
      continue;
    }

    const ordinal = (councilCountsByEpisode.get(column.episode) ?? 0) + 1;

    councilCountsByEpisode.set(column.episode, ordinal);
    councilColIndexByKey.set(`${column.episode}:${ordinal}`, colIdx);
  }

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

        const castRow = castRows[rowIndex]!;

        switch (patch.field) {
          case "age":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                castRow.age,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              castRows[rowIndex] = withCastRow(castRow, { age: patch.value });
            }

            break;

          case "hometown":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                castRow.hometown,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              castRows[rowIndex] = withCastRow(castRow, { hometown: patch.value });
            }

            break;

          case "occupation":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                castRow.occupation,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              castRows[rowIndex] = withCastRow(castRow, { occupation: patch.value });
            }

            break;

          case "isReturnee":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                castRow.isReturnee,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              castRows[rowIndex] = withCastRow(castRow, { isReturnee: patch.value });
            }

            break;

          case "votesAgainst":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                castRow.votesAgainst,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              castRows[rowIndex] = withCastRow(castRow, { votesAgainst: patch.value });
            }

            break;

          case "finish":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                castRow.finish,
                patch.expected,
                patch.value,
                eqFinishBlocks,
                issues,
              )
            ) {
              castRows[rowIndex] = withCastRow(castRow, { finish: patch.value });
            }

            break;

          case "returnStatus":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                castRow.returnStatus,
                patch.expected,
                patch.value,
                eqNullableFinishBlocks,
                issues,
              )
            ) {
              castRows[rowIndex] = withCastRow(castRow, { returnStatus: patch.value });
            }

            break;

          case "tribe": {
            const tribeIndex = castRow.tribes.findIndex(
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

            const existingCell = castRow.tribes[tribeIndex]!;

            const actualValue = CastTribeCellValue.make({
              slug: existingCell.slug,
              name: existingCell.name,
              status: existingCell.status,
            });

            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                actualValue,
                patch.expected,
                patch.value,
                eqCastTribeCellValue,
                issues,
              )
            ) {
              const updatedTribes = castRow.tribes.map((cell, idx) =>
                idx === tribeIndex
                  ? CastTribeCell.make({
                      phaseLabel: cell.phaseLabel,
                      slug: patch.value.slug,
                      name: patch.value.name,
                      status: patch.value.status,
                    })
                  : cell,
              );

              castRows[rowIndex] = withCastRow(castRow, { tribes: updatedTribes });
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

        const episodeRow = episodeRows[epIndex]!;

        switch (patch.field) {
          case "title":
            if (
              checkCorrectionMatch(
                epguideSource,
                override,
                key,
                episodeRow.title,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              episodeRows[epIndex] = withEpisodeRow(episodeRow, { title: patch.value });
            }

            break;

          case "airDate":
            if (
              checkCorrectionMatch(
                epguideSource,
                override,
                key,
                episodeRow.airDate,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              episodeRows[epIndex] = withEpisodeRow(episodeRow, { airDate: patch.value });
            }

            break;

          case "kind":
            if (
              checkCorrectionMatch(
                epguideSource,
                override,
                key,
                episodeRow.kind,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              episodeRows[epIndex] = withEpisodeRow(episodeRow, { kind: patch.value });
            }

            break;

          case "departures":
            if (
              checkCorrectionMatch(
                epguideSource,
                override,
                key,
                episodeRow.departures,
                patch.expected,
                patch.value,
                eqEpisodeDepartures,
                issues,
              )
            ) {
              episodeRows[epIndex] = withEpisodeRow(episodeRow, { departures: patch.value });
            }

            break;

          case "sideDepartures":
            if (
              checkCorrectionMatch(
                epguideSource,
                override,
                key,
                episodeRow.sideDepartures,
                patch.expected,
                patch.value,
                eqEpisodeDepartures,
                issues,
              )
            ) {
              episodeRows[epIndex] = withEpisodeRow(episodeRow, { sideDepartures: patch.value });
            }

            break;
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
              `Correction matched no non-jury vote-table column for Episode ${patch.episode}, ordinal ${patch.ordinal} (written against rev ${override.revision})`,
            ),
          );

          continue;
        }

        const column = voteColumns[colIndex]!;

        switch (patch.field) {
          case "phaseLabel":
            if (
              checkCorrectionMatch(
                votetableSource,
                override,
                key,
                column.phaseLabel,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              voteColumns[colIndex] = withVoteColumn(column, { phaseLabel: patch.value });
            }

            break;

          case "episode":
            if (
              checkCorrectionMatch(
                votetableSource,
                override,
                key,
                column.episode,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              voteColumns[colIndex] = withVoteColumn(column, { episode: patch.value });
            }

            break;

          case "votedOut":
            if (
              checkCorrectionMatch(
                votetableSource,
                override,
                key,
                column.votedOut,
                patch.expected,
                patch.value,
                eqVotedOutCell,
                issues,
              )
            ) {
              voteColumns[colIndex] = withVoteColumn(column, { votedOut: patch.value });
            }

            break;

          case "tally":
            if (
              checkCorrectionMatch(
                votetableSource,
                override,
                key,
                column.tally,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              voteColumns[colIndex] = withVoteColumn(column, { tally: patch.value });
            }

            break;
        }

        break;
      }

      case "infobox": {
        switch (patch.field) {
          case "location":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                seasonInfobox.location,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { location: patch.value });
            }

            break;

          case "filmingStart":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                seasonInfobox.filmingStart,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { filmingStart: patch.value });
            }

            break;

          case "filmingEnd":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                seasonInfobox.filmingEnd,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { filmingEnd: patch.value });
            }

            break;

          case "premiereDate":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                seasonInfobox.premiereDate,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { premiereDate: patch.value });
            }

            break;

          case "finaleDate":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                seasonInfobox.finaleDate,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { finaleDate: patch.value });
            }

            break;

          case "dayCount":
            if (
              checkCorrectionMatch(
                seasonSource,
                override,
                key,
                seasonInfobox.dayCount,
                patch.expected,
                patch.value,
                eqStrict,
                issues,
              )
            ) {
              seasonInfobox = withSeasonInfobox(seasonInfobox, { dayCount: patch.value });
            }

            break;
        }

        break;
      }

      case "castaway": {
        const fact = castawaysMap.get(patch.wikiPageId);

        if (fact === undefined || !castRowIndexByPageId.has(patch.wikiPageId)) {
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

        const castawaySource: PageSource = { page: fact.name, revId: fact.revId };

        if (
          checkCorrectionMatch(
            castawaySource,
            override,
            key,
            fact.birthDate,
            patch.expected,
            patch.value,
            eqStrict,
            issues,
          )
        ) {
          castawaysMap.set(
            patch.wikiPageId,
            CastawayFact.make({
              wikiPageId: fact.wikiPageId,
              name: fact.name,
              birthDate: patch.value,
              revId: fact.revId,
            }),
          );
        }

        break;
      }
    }
  }

  if (voterCellCorrections.length > 0) {
    // Build read-only name resolution maps to locate VoterRows by voterWikiPageId.
    const aliasByShortName = new Map<string, Set<number>>();
    const firstNameByCandidate = new Map<string, Set<number>>();

    for (const castRow of castRows) {
      const pageId = normalizedPageIdByTitle.get(normalizeWikiTitle(castRow.page));

      if (pageId === undefined) {
        continue;
      }

      const fact = castawaysMap.get(pageId);

      addToSetMap(aliasByShortName, normalizeShortName(castRow.page), pageId);
      addToSetMap(aliasByShortName, normalizeWikiTitle(castRow.page), pageId);

      if (fact !== undefined) {
        addToSetMap(aliasByShortName, normalizeShortName(fact.name), pageId);
      }

      for (const candidate of extractCastNameCandidates(castRow.page)) {
        addToSetMap(firstNameByCandidate, candidate, pageId);
      }
    }

    for (const column of voteColumns) {
      if (column.votedOut.marker || column.votedOut.page === null) {
        continue;
      }

      const pageId = normalizedPageIdByTitle.get(normalizeWikiTitle(column.votedOut.page));

      if (pageId !== undefined && castRowIndexByPageId.has(pageId)) {
        addToSetMap(aliasByShortName, normalizeShortName(column.votedOut.text), pageId);
      }
    }

    const aliasOverrideByShortName = new Map<string, number>();

    for (const supplement of aliasSupplements) {
      const normalized = normalizeShortName(supplement.shortName);

      if (castRowIndexByPageId.has(supplement.wikiPageId)) {
        aliasOverrideByShortName.set(normalized, supplement.wikiPageId);
      }
    }

    const resolveVoterPageId = (rawName: string): number | null => {
      const key = normalizeShortName(rawName);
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

    for (let i = 0; i < voterRows.length; i++) {
      const pageId = resolveVoterPageId(voterRows[i]!.name);

      if (pageId !== null && !voterRowIndexByPageId.has(pageId)) {
        voterRowIndexByPageId.set(pageId, i);
      }
    }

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
              `Correction matched no non-jury vote-table column for Episode ${patch.episode}, ordinal ${patch.ordinal} (written against rev ${override.revision})`,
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

        const voterRow = voterRows[voterIndex]!;
        const slot = voterRow.cells[colIndex];
        const ballotIndex = (patch.ballotOrdinal ?? 1) - 1;
        const actualCell = slot?.[ballotIndex];

        if (slot === undefined || actualCell === undefined) {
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

        if (
          checkCorrectionMatch(
            votetableSource,
            override,
            key,
            actualCell,
            patch.expected,
            patch.value,
            eqVoteCell,
            issues,
          )
        ) {
          const updatedSlot: ReadonlyArray<VoteCell> = slot.map((cell, idx) =>
            idx === ballotIndex ? patch.value : cell,
          );

          const updatedCells = voterRow.cells.map((existingSlot, idx) =>
            idx === colIndex ? updatedSlot : existingSlot,
          );

          voterRows[voterIndex] = VoterRow.make({
            name: voterRow.name,
            rows: voterRow.rows,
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

        const voterRow = voterRows[voterIndex]!;
        const juryCells: Array<VoteCell> = [];
        let missingJuryCell = false;

        for (const colIndex of juryColIndices) {
          const slot = voterRow.cells[colIndex];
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

        if (juryCells.every((cell) => eqVoteCell(cell, patch.value))) {
          issues.push(
            makeOverrideIssue(
              votetableSource,
              "override_redundant",
              key,
              `Correction is redundant (written against rev ${override.revision}): source already shows replacement ${JSON.stringify(patch.value)}`,
            ),
          );

          continue;
        }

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

          continue;
        }

        const juryColSet = new Set(juryColIndices);

        const updatedCells = voterRow.cells.map((existingSlot, idx) =>
          juryColSet.has(idx) ? [patch.value] : existingSlot,
        );

        voterRows[voterIndex] = VoterRow.make({
          name: voterRow.name,
          rows: voterRow.rows,
          cells: updatedCells,
        });
      }
    }
  }

  if (issues.length > 0) {
    return yield* Effect.fail(issues);
  }

  const patchedTables = SeasonExtractedTables.make({
    season: tables.season,
    pages: tables.pages,
    cast: castRows,
    episodes: episodeRows,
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
