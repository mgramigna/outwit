import {
  Appearance,
  AppearanceId,
  type CalendarDate,
  Castaway,
  CastawayId,
  deriveDataset,
  Episode,
  EpisodeId,
  Exit,
  ExitId,
  type ExitKind,
  FinalTribalCouncil,
  FinalTribalCouncilId,
  type IdPrefix,
  JuryVote,
  JuryVoteId,
  Phase,
  PhaseId,
  SeasonDataset,
  SeasonId,
  TribalCouncil,
  TribalCouncilId,
  Tribe,
  TribeId,
  TribeMembership,
  TribeMembershipId,
  validateDataset,
  Vote,
  VoteId,
} from "@outwit/domain";
import { Effect, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { parseCalendarDateResult } from "../extract/dates.ts";
import type {
  CastRow,
  PageSource,
  SeasonExtractedTables,
  SeasonInfobox,
  VoteCell,
  VoteColumn,
} from "../extract/schema.ts";
import { isTribalCouncilColumn } from "../extract/votetable.ts";
import { emptyIdLedger, type IdLedger } from "../ledger.ts";
import { applyCorrections } from "../overrides/apply.ts";
import {
  type AliasSupplement,
  type CorrectionOverride,
  emptySeasonOverrides,
  type ExitKindSupplement,
  formatSupplementKey,
  type NullFieldName,
  type NullFieldSupplement,
  type SeasonOverrides,
} from "../overrides/schema.ts";
import { matchSeasonIds } from "./ids.ts";
import { extractCastNameCandidates, normalizeShortName, normalizeWikiTitle } from "./names.ts";
import {
  AssembledSeason,
  type CastawayFact,
  type SeasonIssue,
  SeasonNotice,
  SeasonPipelineResult,
  SourceIssue,
  violationToIssue,
} from "./schema.ts";

export { normalizeWikiTitle };

export interface AssembleSeasonInput {
  readonly tables: SeasonExtractedTables;
  readonly seasonInfobox: SeasonInfobox;
  readonly pageIdByTitle: ReadonlyMap<string, number>;
  readonly castawaysByPageId: ReadonlyMap<number, CastawayFact>;
  readonly tribeColors: ReadonlyMap<string, string>;
  // Per-Season committed overrides (Corrections, Supplements, Acknowledgements; ADR 0008).
  readonly overrides?: SeasonOverrides | undefined;
  // Committed dataset snapshot used as the ID ledger for re-scrapes (ADR 0007).
  readonly ledger?: IdLedger | undefined;
  // Optional Castaway records already minted for earlier Seasons in the same build run,
  // so Returnees share one CastawayId across newly-published Seasons.
  readonly existingCastawaysByPageId?: ReadonlyMap<number, Castaway> | undefined;
}

const UNSUPPORTED_PHASE_RE =
  /swap|switch|shuffl|expand|dissolv|absorb|disband|mutiny|outcast|re-entry/i;

const mapVoteTableStatusToExitKind = (status: string): ExitKind | null => {
  switch (status.trim().toLowerCase()) {
    case "evacuated":
      return "medevac";
    case "quit":
      return "quit";
    case "ejected":
      return "removed";
    default:
      // "Eliminated" (and any non-specific status) does not identify an Exit kind.
      return null;
  }
};

// Strips the "Survivor: " / "Survivor <n>: " prefix (#52); bare "Survivor <n>" has null title.
export const deriveSeasonTitle = (pageTitle: string): string | null => {
  const trimmed = pageTitle.replace(/\s+/g, " ").trim();

  if (trimmed === "" || /^Survivor\s+\d+$/i.test(trimmed)) {
    return null;
  }

  const prefixed = /^Survivor(?:\s+\d+)?\s*:\s*(.+)$/i.exec(trimmed);

  if (prefixed !== null) {
    const subtitle = prefixed[1]!.trim();

    return subtitle === "" ? null : subtitle;
  }

  return trimmed;
};

const makeIssue = (
  source: PageSource,
  errorKind: string,
  cell: string,
  detail: string,
): SourceIssue =>
  SourceIssue.make({
    stage: "assemble",
    errorKind,
    page: source.page,
    revId: source.revId,
    cell,
    detail,
  });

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

const mintId = <S extends Schema.Codec<string, string>>(
  random: SecureRandom.SecureRandom["Service"],
  prefix: IdPrefix,
  schema: S,
): Effect.Effect<S["Type"]> =>
  random.ulid.pipe(
    Effect.flatMap((ulid) => Schema.decodeEffect(schema)(`${prefix}_${ulid}`).pipe(Effect.orDie)),
  );

const registerAlias = (
  aliasMap: Map<string, Set<AppearanceId>>,
  rawAlias: string,
  appearanceId: AppearanceId,
): void => {
  const key = normalizeShortName(rawAlias);

  if (key === "") {
    return;
  }

  let targets = aliasMap.get(key);

  if (targets === undefined) {
    targets = new Set<AppearanceId>();
    aliasMap.set(key, targets);
  }

  targets.add(appearanceId);
};

interface CastEntry {
  readonly castRow: CastRow;
  readonly castaway: Castaway;
  readonly appearanceId: AppearanceId;
}

interface PhaseGroup {
  readonly label: string;
  readonly firstEpisode: number;
  readonly columns: ReadonlyArray<{ readonly colIndex: number; readonly column: VoteColumn }>;
}

interface MappedExitFinish {
  readonly kind: ExitKind | null;
  readonly day: number | null;
}

const mapFinishToExitKind = (
  castRow: CastRow,
  wikiPageId: number,
  episodeNumber: number,
  seasonSource: PageSource,
  votetableSource: PageSource,
  voteTableExitKind: ExitKind | null,
  voteTableStatusCell: string | null,
  exitKindOverrideByKey: ReadonlyMap<string, ExitKindSupplement>,
  consumedExitKindKeys: Set<string>,
  flaggedExitKindKeys: Set<string>,
  issues: Array<SourceIssue>,
): MappedExitFinish => {
  const cell = `cast row ${castRow.row} (${castRow.page}) Finish`;

  if (castRow.finish.length !== 1) {
    issues.push(
      makeIssue(
        seasonSource,
        "unsupported_mechanic",
        cell,
        `Expected 1 Finish block in a plain Season, found ${castRow.finish.length}`,
      ),
    );

    return { kind: null, day: null };
  }

  const block = castRow.finish[0]!;
  const exitKinds: Array<ExitKind> = [];
  let hasAmbiguousEliminated = false;

  for (const event of block.events) {
    switch (event.kind) {
      case "voted_out":
        exitKinds.push("voted_out");
        break;
      case "evacuated":
        exitKinds.push("medevac");
        break;
      case "quit":
        exitKinds.push("quit");
        break;
      case "ejected":
        exitKinds.push("removed");
        break;
      case "eliminated":
        hasAmbiguousEliminated = true;
        break;
      case "sole_survivor":
      case "runner_up":
      case "jury_vote":
        break;
    }
  }

  const overrideKey = `${wikiPageId}:${episodeNumber}`;
  const exitKindOverride = exitKindOverrideByKey.get(overrideKey);

  if (hasAmbiguousEliminated && exitKinds.length === 0) {
    if (voteTableExitKind !== null) {
      if (exitKindOverride !== undefined) {
        flaggedExitKindKeys.add(overrideKey);

        const key = formatSupplementKey(exitKindOverride);

        if (exitKindOverride.exitKind === voteTableExitKind) {
          issues.push(
            makeOverrideIssue(
              votetableSource,
              "override_redundant",
              key,
              `exitKind Supplement is redundant (written against rev ${exitKindOverride.revision}): vote table already supplies exitKind "${voteTableExitKind}"`,
            ),
          );
        } else {
          issues.push(
            makeOverrideIssue(
              votetableSource,
              "override_conflict",
              key,
              `exitKind Supplement conflicts with vote table (written against rev ${exitKindOverride.revision}): vote table supplies "${voteTableExitKind}", supplement specifies "${exitKindOverride.exitKind}"`,
            ),
          );
        }
      }

      return { kind: voteTableExitKind, day: block.day };
    }

    if (exitKindOverride !== undefined) {
      consumedExitKindKeys.add(overrideKey);

      return { kind: exitKindOverride.exitKind, day: block.day };
    }

    issues.push(
      makeIssue(
        seasonSource,
        "ambiguous_exit_kind",
        cell,
        `Ambiguous "Eliminated" Finish ("${block.raw}") requires a structural rule or exitKind override`,
      ),
    );

    return { kind: null, day: block.day };
  }

  if (exitKinds.length !== 1 || hasAmbiguousEliminated) {
    issues.push(
      makeIssue(
        seasonSource,
        "inconsistent_data",
        cell,
        `Expected exactly 1 departure kind in Finish "${block.raw}" for an exited castaway, found ${exitKinds.length}`,
      ),
    );

    return { kind: null, day: block.day };
  }

  const derivedKind = exitKinds[0]!;

  if (voteTableExitKind !== null && voteTableExitKind !== derivedKind) {
    issues.push(
      makeIssue(
        votetableSource,
        "inconsistent_data",
        voteTableStatusCell ?? cell,
        `Vote-table status implies exitKind "${voteTableExitKind}" while cast Finish "${block.raw}" implies "${derivedKind}"`,
      ),
    );
  }

  if (exitKindOverride !== undefined) {
    flaggedExitKindKeys.add(overrideKey);

    const key = formatSupplementKey(exitKindOverride);

    if (exitKindOverride.exitKind === derivedKind) {
      issues.push(
        makeOverrideIssue(
          seasonSource,
          "override_redundant",
          key,
          `exitKind Supplement is redundant (written against rev ${exitKindOverride.revision}): tables already supply exitKind "${derivedKind}"`,
        ),
      );
    } else {
      issues.push(
        makeOverrideIssue(
          seasonSource,
          "override_conflict",
          key,
          `exitKind Supplement conflicts with tables (written against rev ${exitKindOverride.revision}): tables supply "${derivedKind}", supplement specifies "${exitKindOverride.exitKind}"`,
        ),
      );
    }
  }

  return { kind: derivedKind, day: block.day };
};

export const assembleSeason = Effect.fn("Assemble.assembleSeason")(function* (
  input: AssembleSeasonInput,
): Effect.fn.Return<AssembledSeason, ReadonlyArray<SourceIssue>, SecureRandom.SecureRandom> {
  const random = yield* SecureRandom.SecureRandom;
  const { tables, seasonInfobox, castawaysByPageId, tribeColors } = input;
  const { season: seasonSource, epguide: epguideSource, votetable: votetableSource } = tables.pages;
  const issues: Array<SourceIssue> = [];
  const notices: Array<SeasonNotice> = [];

  // Partition Supplements by kind; Corrections run before assemble and Acknowledgements belong to #68.
  const aliasSupplements: Array<AliasSupplement> = [];
  const exitKindOverrideByKey = new Map<string, ExitKindSupplement>();
  const nullFieldOverrideByKey = new Map<string, NullFieldSupplement>();

  for (const override of input.overrides?.overrides ?? []) {
    switch (override.kind) {
      case "correction":
        break;

      case "alias":
        aliasSupplements.push(override);
        break;

      case "exitKind": {
        const key = `${override.wikiPageId}:${override.episode}`;

        if (exitKindOverrideByKey.has(key)) {
          issues.push(
            makeOverrideIssue(
              seasonSource,
              "override_conflict",
              formatSupplementKey(override),
              `Duplicate exitKind Supplement for wikiPageId ${override.wikiPageId} in Episode ${override.episode} (written against rev ${override.revision})`,
            ),
          );
        } else {
          exitKindOverrideByKey.set(key, override);
        }

        break;
      }

      case "nullField": {
        const key = `${override.wikiPageId}:${override.field}`;

        if (nullFieldOverrideByKey.has(key)) {
          issues.push(
            makeOverrideIssue(
              seasonSource,
              "override_conflict",
              formatSupplementKey(override),
              `Duplicate nullField Supplement for wikiPageId ${override.wikiPageId} field "${override.field}" (written against rev ${override.revision})`,
            ),
          );
        } else {
          nullFieldOverrideByKey.set(key, override);
        }

        break;
      }
    }
  }

  const consumedNullFieldKeys = new Set<string>();
  const flaggedNullFieldKeys = new Set<string>();
  const consumedExitKindKeys = new Set<string>();
  const flaggedExitKindKeys = new Set<string>();

  const applyNullField = <T>(
    wikiPageId: number,
    field: NullFieldName,
    sourceValue: T | null,
    source: PageSource,
  ): T | null => {
    const mapKey = `${wikiPageId}:${field}`;
    const supplement = nullFieldOverrideByKey.get(mapKey);

    if (supplement === undefined) {
      return sourceValue;
    }

    if (sourceValue === null) {
      flaggedNullFieldKeys.add(mapKey);
      issues.push(
        makeOverrideIssue(
          source,
          "override_redundant",
          formatSupplementKey(supplement),
          `nullField Supplement is redundant (written against rev ${supplement.revision}): source already has null for "${field}"`,
        ),
      );

      return null;
    }

    consumedNullFieldKeys.add(mapKey);

    return null;
  };

  // Normalize link lookup keys and also index canonical Castaway titles directly.
  const normalizedPageIdByTitle = new Map<string, number>();

  for (const [title, pageId] of input.pageIdByTitle) {
    normalizedPageIdByTitle.set(normalizeWikiTitle(title), pageId);
  }

  for (const fact of castawaysByPageId.values()) {
    const normalized = normalizeWikiTitle(fact.name);

    if (!normalizedPageIdByTitle.has(normalized)) {
      normalizedPageIdByTitle.set(normalized, fact.wikiPageId);
    }
  }

  // 1. Castaways & Cast table validation.
  const castEntries: Array<CastEntry> = [];
  const castEntryByPageId = new Map<number, CastEntry>();
  const castEntryByAppearanceId = new Map<AppearanceId, CastEntry>();

  if (tables.cast.length === 0) {
    issues.push(makeIssue(seasonSource, "missing_data", "cast table", "Cast table has no rows"));
  }

  for (const castRow of tables.cast) {
    const rowCell = `cast row ${castRow.row} (${castRow.page})`;

    if (castRow.finish.length !== 1) {
      issues.push(
        makeIssue(
          seasonSource,
          "unsupported_mechanic",
          `${rowCell} Finish`,
          `Plain Seasons require 1 Finish block per castaway; found ${castRow.finish.length}`,
        ),
      );
    }

    if (castRow.returnStatus !== null) {
      issues.push(
        makeIssue(
          seasonSource,
          "unsupported_mechanic",
          `${rowCell} Return Status`,
          "Redemption Island / Edge of Extinction return status is not supported in plain Seasons",
        ),
      );
    }

    const wikiPageId = normalizedPageIdByTitle.get(normalizeWikiTitle(castRow.page));

    if (wikiPageId === undefined) {
      issues.push(
        makeIssue(
          seasonSource,
          "unknown_castaway",
          rowCell,
          `Castaway link "${castRow.page}" could not be resolved to a wiki page ID`,
        ),
      );

      continue;
    }

    const fact = castawaysByPageId.get(wikiPageId);

    if (fact === undefined) {
      issues.push(
        makeIssue(
          seasonSource,
          "unknown_castaway",
          rowCell,
          `Resolved wikiPageId ${wikiPageId} for "${castRow.page}" is missing from shared castaway facts`,
        ),
      );

      continue;
    }

    if (castEntryByPageId.has(wikiPageId)) {
      issues.push(
        makeIssue(
          seasonSource,
          "inconsistent_data",
          rowCell,
          `Duplicate castaway "${fact.name}" (wikiPageId ${wikiPageId}) in cast table`,
        ),
      );

      continue;
    }

    const birthDate = applyNullField(wikiPageId, "birthDate", fact.birthDate, {
      page: fact.name,
      revId: fact.revId,
    });

    const castaway = Castaway.make({
      id: yield* mintId(random, "cst", CastawayId),
      name: fact.name,
      birthDate,
      wikiPageId: fact.wikiPageId,
    });

    const appearanceId = yield* mintId(random, "apr", AppearanceId);

    const entry: CastEntry = {
      castRow,
      castaway,
      appearanceId,
    };

    castEntries.push(entry);
    castEntryByPageId.set(wikiPageId, entry);
    castEntryByAppearanceId.set(appearanceId, entry);
  }

  // 2. Episodes from Template:S<n>epguide.
  const episodes: Array<Episode> = [];
  const episodeByNumber = new Map<number, Episode>();

  if (tables.episodes.length === 0) {
    issues.push(
      makeIssue(epguideSource, "missing_data", "episode guide", "Episode guide has no rows"),
    );
  }

  for (const episodeRow of tables.episodes) {
    const epCell = `ep ${episodeRow.number}`;

    if (episodeRow.kind !== "regular") {
      issues.push(
        makeIssue(
          epguideSource,
          "unsupported_mechanic",
          epCell,
          `Episode ${episodeRow.number} has kind "${episodeRow.kind}"; recap Episodes are not supported in plain Seasons`,
        ),
      );

      continue;
    }

    if (episodeRow.sideDepartures.length > 0) {
      issues.push(
        makeIssue(
          epguideSource,
          "unsupported_mechanic",
          epCell,
          `Episode ${episodeRow.number} has side departures (RI/EoE), which are not supported in plain Seasons`,
        ),
      );
    }

    if (episodeByNumber.has(episodeRow.number)) {
      issues.push(
        makeIssue(
          epguideSource,
          "inconsistent_data",
          epCell,
          `Duplicate Episode number ${episodeRow.number} in episode guide`,
        ),
      );

      continue;
    }

    let airDate: CalendarDate | null = null;

    if (episodeRow.airDate !== null) {
      const parsedAirDate = parseCalendarDateResult(episodeRow.airDate);

      if (Result.isFailure(parsedAirDate)) {
        issues.push(
          makeIssue(
            epguideSource,
            "invalid_value",
            `${epCell} Air Date`,
            `Could not parse Air Date "${episodeRow.airDate}": ${parsedAirDate.failure}`,
          ),
        );
      } else {
        airDate = parsedAirDate.success;
      }
    }

    const episode = Episode.make({
      id: yield* mintId(random, "epi", EpisodeId),
      number: episodeRow.number,
      kind: "regular",
      title: episodeRow.title,
      airDate,
    });

    episodes.push(episode);
    episodeByNumber.set(episode.number, episode);
  }

  // 3. Tribes from Cast table (slug -> name + Tribecolor).
  const tribeNameBySlug = new Map<string, string>();

  const tribeOrderByPhase = new Map<string, Array<string>>([
    ["Original", []],
    ["Merged", []],
  ]);

  for (const entry of castEntries) {
    const { castRow } = entry;
    const seenPhases = new Set<string>();

    for (const tribeCell of castRow.tribes) {
      const cell = `cast row ${castRow.row} (${castRow.page}) ${tribeCell.phaseLabel}`;

      if (tribeCell.phaseLabel !== "Original" && tribeCell.phaseLabel !== "Merged") {
        issues.push(
          makeIssue(
            seasonSource,
            "unsupported_mechanic",
            cell,
            `Phase column "${tribeCell.phaseLabel}" is not supported in plain Seasons (only Original and Merged)`,
          ),
        );

        continue;
      }

      if (seenPhases.has(tribeCell.phaseLabel)) {
        issues.push(
          makeIssue(
            seasonSource,
            "inconsistent_data",
            cell,
            `Duplicate "${tribeCell.phaseLabel}" tribe cell for "${castRow.page}"`,
          ),
        );

        continue;
      }

      seenPhases.add(tribeCell.phaseLabel);

      if (tribeCell.status === "out") {
        continue;
      }

      if (tribeCell.status !== null) {
        issues.push(
          makeIssue(
            seasonSource,
            "unsupported_mechanic",
            cell,
            `Tribe status "${tribeCell.status}" is not supported in plain Seasons`,
          ),
        );

        continue;
      }

      if (tribeCell.slug === null || tribeCell.name === null) {
        issues.push(
          makeIssue(
            seasonSource,
            "missing_data",
            cell,
            `Missing tribe slug or name in "${tribeCell.phaseLabel}" column`,
          ),
        );

        continue;
      }

      const slug = tribeCell.slug.trim().toLowerCase();
      const existingName = tribeNameBySlug.get(slug);

      if (existingName !== undefined && existingName !== tribeCell.name) {
        issues.push(
          makeIssue(
            seasonSource,
            "inconsistent_data",
            cell,
            `Conflicting tribe names for slug "${slug}": "${existingName}" vs "${tribeCell.name}"`,
          ),
        );

        continue;
      }

      if (existingName === undefined) {
        tribeNameBySlug.set(slug, tribeCell.name);
        tribeOrderByPhase.get(tribeCell.phaseLabel)?.push(slug);
      }
    }
  }

  const orderedSlugs = [
    ...(tribeOrderByPhase.get("Original") ?? []),
    ...(tribeOrderByPhase.get("Merged") ?? []),
  ];

  const tribes: Array<Tribe> = [];
  const tribeBySlug = new Map<string, Tribe>();
  const tribeSlugsByName = new Map<string, string>();

  for (const slug of orderedSlugs) {
    const name = tribeNameBySlug.get(slug);

    if (name === undefined) {
      continue;
    }

    const otherSlug = tribeSlugsByName.get(name);

    if (otherSlug !== undefined && otherSlug !== slug) {
      issues.push(
        makeIssue(
          seasonSource,
          "inconsistent_data",
          `tribe "${name}"`,
          `Tribe name "${name}" is used by two distinct tribebox slugs ("${otherSlug}" and "${slug}")`,
        ),
      );
    } else {
      tribeSlugsByName.set(name, slug);
    }

    const tribe = Tribe.make({
      id: yield* mintId(random, "trb", TribeId),
      name,
      color: tribeColors.get(slug) ?? null,
    });

    tribes.push(tribe);
    tribeBySlug.set(slug, tribe);
  }

  // 4. Vote table structural checks & Phase boundaries.
  const { columns, voters } = tables.voteTable;

  if (columns.length === 0) {
    issues.push(
      makeIssue(votetableSource, "missing_data", "vote table", "Vote table has no columns"),
    );
  }

  if (voters.length === 0) {
    issues.push(
      makeIssue(votetableSource, "missing_data", "vote table", "Vote table has no voter rows"),
    );
  }

  const gameColumns: Array<{ readonly colIndex: number; readonly column: VoteColumn }> = [];
  const juryColumns: Array<{ readonly colIndex: number; readonly column: VoteColumn }> = [];
  const seenNonJuryTallyIds = new Set<string>();

  for (let colIndex = 0; colIndex < columns.length; colIndex++) {
    const column = columns[colIndex]!;
    const colCell = `col ${column.col} (ep ${column.episode})`;

    if (column.votedOut.marker) {
      issues.push(
        makeIssue(
          votetableSource,
          "unsupported_mechanic",
          `${colCell} Voted Out`,
          `Round marker "${column.votedOut.text}" (ties/revotes) is not supported in plain Seasons`,
        ),
      );

      continue;
    }

    if (column.isJury) {
      juryColumns.push({ colIndex, column });
      continue;
    }

    if (seenNonJuryTallyIds.has(column.tallyId)) {
      issues.push(
        makeIssue(
          votetableSource,
          "unsupported_mechanic",
          `${colCell} Vote`,
          `Multi-column non-jury tally "${column.tally}" (${column.tallyId}) is not supported in plain Seasons`,
        ),
      );

      continue;
    }

    seenNonJuryTallyIds.add(column.tallyId);
    gameColumns.push({ colIndex, column });
  }

  // Group consecutive non-jury columns by their phase header label.
  const phaseGroups: Array<PhaseGroup> = [];

  for (const item of gameColumns) {
    const label = item.column.phaseLabel.replace(/\s+/g, " ").trim();
    const colCell = `col ${item.column.col} (ep ${item.column.episode}) phase`;

    if (label === "") {
      issues.push(
        makeIssue(votetableSource, "missing_data", colCell, "Missing phase header label"),
      );

      continue;
    }

    if (UNSUPPORTED_PHASE_RE.test(label)) {
      issues.push(
        makeIssue(
          votetableSource,
          "unsupported_mechanic",
          colCell,
          `Phase header "${label}" (swap/dissolve/outcasts) is not supported in plain Seasons`,
        ),
      );

      continue;
    }

    const lastGroup = phaseGroups.at(-1);

    if (lastGroup !== undefined && lastGroup.label === label) {
      phaseGroups[phaseGroups.length - 1] = {
        ...lastGroup,
        columns: [...lastGroup.columns, item],
      };
    } else {
      phaseGroups.push({
        label,
        firstEpisode: item.column.episode,
        columns: [item],
      });
    }
  }

  const phases: Array<Phase> = [];
  let originalPhase: Phase | null = null;
  let mergedPhase: Phase | null = null;

  if (phaseGroups.length !== 2) {
    issues.push(
      makeIssue(
        votetableSource,
        "unsupported_mechanic",
        "phase header",
        `Plain Seasons require exactly 2 non-jury phases (Original and Merged); found ${phaseGroups.length} (${phaseGroups.map((group) => `"${group.label}"`).join(", ")})`,
      ),
    );
  } else {
    const originalGroup = phaseGroups[0]!;
    const mergedGroup = phaseGroups[1]!;

    if (/merge/i.test(originalGroup.label)) {
      issues.push(
        makeIssue(
          votetableSource,
          "unsupported_mechanic",
          "phase header",
          `Expected Original Tribes as the first phase header, found "${originalGroup.label}"`,
        ),
      );
    }

    if (!/merge/i.test(mergedGroup.label)) {
      issues.push(
        makeIssue(
          votetableSource,
          "unsupported_mechanic",
          "phase header",
          `Expected Merged Tribe as the second phase header, found "${mergedGroup.label}"`,
        ),
      );
    }

    const originalStartEpisode = episodeByNumber.get(originalGroup.firstEpisode);

    if (originalStartEpisode === undefined) {
      issues.push(
        makeIssue(
          votetableSource,
          "inconsistent_data",
          `phase "${originalGroup.label}"`,
          `Original phase start Episode ${originalGroup.firstEpisode} does not exist in episode guide`,
        ),
      );
    } else {
      originalPhase = Phase.make({
        id: yield* mintId(random, "phs", PhaseId),
        ordinal: 1,
        kind: "original",
        startEpisodeId: originalStartEpisode.id,
      });

      phases.push(originalPhase);
    }

    const mergedStartEpisode = episodeByNumber.get(mergedGroup.firstEpisode);

    if (mergedStartEpisode === undefined) {
      issues.push(
        makeIssue(
          votetableSource,
          "inconsistent_data",
          `phase "${mergedGroup.label}"`,
          `Merged phase start Episode ${mergedGroup.firstEpisode} does not exist in episode guide`,
        ),
      );
    } else {
      mergedPhase = Phase.make({
        id: yield* mintId(random, "phs", PhaseId),
        ordinal: 2,
        kind: "merged",
        startEpisodeId: mergedStartEpisode.id,
      });

      phases.push(mergedPhase);
    }
  }

  // 5. Name resolution (ADR 0007):
  //    Step 1: link target (already resolved for cast rows and linked Voted Out cells)
  //    Step 2: Season-local alias map built from linked names
  //    Step 3: unique first name (or first name plus last initial) from the cast-table name
  //    Step 4: committed alias override
  const aliasMap = new Map<string, Set<AppearanceId>>();
  const firstNameMap = new Map<string, Set<AppearanceId>>();
  const votedOutShortNameByAppearance = new Map<AppearanceId, string>();
  const votedOutAppearanceByColIndex = new Map<number, AppearanceId>();

  for (const entry of castEntries) {
    registerAlias(aliasMap, entry.castRow.page, entry.appearanceId);
    registerAlias(aliasMap, normalizeWikiTitle(entry.castRow.page), entry.appearanceId);
    registerAlias(aliasMap, entry.castRow.name, entry.appearanceId);
    registerAlias(aliasMap, entry.castaway.name, entry.appearanceId);

    for (const candidate of extractCastNameCandidates(entry.castRow.name)) {
      registerAlias(firstNameMap, candidate, entry.appearanceId);
    }
  }

  for (const voterRow of voters) {
    if (voterRow.page === null) {
      continue;
    }

    const wikiPageId = normalizedPageIdByTitle.get(normalizeWikiTitle(voterRow.page));

    if (wikiPageId === undefined) {
      continue;
    }

    const entry = castEntryByPageId.get(wikiPageId);

    if (entry !== undefined) {
      registerAlias(aliasMap, voterRow.name, entry.appearanceId);
    }
  }

  for (let colIndex = 0; colIndex < columns.length; colIndex++) {
    const column = columns[colIndex]!;

    if (column.votedOut.marker || column.votedOut.page === null) {
      continue;
    }

    const colCell = `col ${column.col} (ep ${column.episode}) Voted Out`;
    const wikiPageId = normalizedPageIdByTitle.get(normalizeWikiTitle(column.votedOut.page));

    if (wikiPageId === undefined) {
      issues.push(
        makeIssue(
          votetableSource,
          "unknown_castaway",
          colCell,
          `Voted Out link "${column.votedOut.page}" could not be resolved to a wiki page ID`,
        ),
      );

      continue;
    }

    const entry = castEntryByPageId.get(wikiPageId);

    if (entry === undefined) {
      issues.push(
        makeIssue(
          votetableSource,
          "unknown_castaway",
          colCell,
          `Voted Out link "${column.votedOut.page}" (wikiPageId ${wikiPageId}) does not match any castaway in this Season`,
        ),
      );

      continue;
    }

    votedOutAppearanceByColIndex.set(colIndex, entry.appearanceId);
    registerAlias(aliasMap, column.votedOut.text, entry.appearanceId);

    if (!votedOutShortNameByAppearance.has(entry.appearanceId)) {
      votedOutShortNameByAppearance.set(entry.appearanceId, column.votedOut.text);
    }
  }

  // Validate alias Supplements against Steps 2 & 3 so redundant or conflicting entries fail.
  const aliasOverrideByShortName = new Map<
    string,
    { readonly supplement: AliasSupplement; readonly appearanceId: AppearanceId }
  >();

  const consumedAliasKeys = new Set<string>();

  for (const supplement of aliasSupplements) {
    const shortKey = normalizeShortName(supplement.shortName);
    const supKey = formatSupplementKey(supplement);

    if (aliasOverrideByShortName.has(shortKey)) {
      issues.push(
        makeOverrideIssue(
          votetableSource,
          "override_conflict",
          supKey,
          `Duplicate alias Supplement for short name "${supplement.shortName}" (written against rev ${supplement.revision})`,
        ),
      );

      continue;
    }

    const targetEntry = castEntryByPageId.get(supplement.wikiPageId);

    if (targetEntry === undefined) {
      issues.push(
        makeOverrideIssue(
          votetableSource,
          "override_unmatched",
          supKey,
          `alias Supplement references wikiPageId ${supplement.wikiPageId}, which is not in this Season's cast (written against rev ${supplement.revision})`,
        ),
      );

      continue;
    }

    const step2Matches = aliasMap.get(shortKey);

    if (step2Matches !== undefined && step2Matches.size > 0) {
      if (step2Matches.size === 1) {
        const matchedId = Array.from(step2Matches)[0]!;
        const matchedEntry = castEntryByAppearanceId.get(matchedId);

        if (matchedId === targetEntry.appearanceId) {
          issues.push(
            makeOverrideIssue(
              votetableSource,
              "override_redundant",
              supKey,
              `alias Supplement is redundant (written against rev ${supplement.revision}): Season-local alias map already resolves "${supplement.shortName}" to "${targetEntry.castaway.name}"`,
            ),
          );
        } else {
          issues.push(
            makeOverrideIssue(
              votetableSource,
              "override_conflict",
              supKey,
              `alias Supplement conflicts with Season-local alias map (written against rev ${supplement.revision}): tables resolve "${supplement.shortName}" to "${matchedEntry?.castaway.name ?? matchedId}", supplement maps to "${targetEntry.castaway.name}"`,
            ),
          );
        }
      } else {
        const names = Array.from(step2Matches)
          .map((id) => castEntryByAppearanceId.get(id)?.castaway.name ?? id)
          .join(", ");

        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_conflict",
            supKey,
            `alias Supplement conflicts with Season-local alias map (written against rev ${supplement.revision}): linked names for "${supplement.shortName}" already match multiple castaways (${names})`,
          ),
        );
      }

      continue;
    }

    const step3Matches = firstNameMap.get(shortKey);

    if (step3Matches !== undefined && step3Matches.size === 1) {
      const matchedId = Array.from(step3Matches)[0]!;
      const matchedEntry = castEntryByAppearanceId.get(matchedId);

      if (matchedId === targetEntry.appearanceId) {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_redundant",
            supKey,
            `alias Supplement is redundant (written against rev ${supplement.revision}): cast-table name already uniquely resolves "${supplement.shortName}" to "${targetEntry.castaway.name}"`,
          ),
        );
      } else {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_conflict",
            supKey,
            `alias Supplement conflicts with cast-table name (written against rev ${supplement.revision}): unique first-name match resolves "${supplement.shortName}" to "${matchedEntry?.castaway.name ?? matchedId}", supplement maps to "${targetEntry.castaway.name}"`,
          ),
        );
      }

      continue;
    }

    aliasOverrideByShortName.set(shortKey, {
      supplement,
      appearanceId: targetEntry.appearanceId,
    });
  }

  const resolveLinkedName = (page: string, cell: string): AppearanceId | null => {
    const wikiPageId = normalizedPageIdByTitle.get(normalizeWikiTitle(page));

    if (wikiPageId === undefined) {
      issues.push(
        makeIssue(
          votetableSource,
          "unknown_castaway",
          cell,
          `Link "${page}" could not be resolved to a wiki page ID`,
        ),
      );

      return null;
    }

    const entry = castEntryByPageId.get(wikiPageId);

    if (entry === undefined) {
      issues.push(
        makeIssue(
          votetableSource,
          "unknown_castaway",
          cell,
          `Link "${page}" (wikiPageId ${wikiPageId}) does not match any castaway in this Season`,
        ),
      );

      return null;
    }

    return entry.appearanceId;
  };

  const resolveShortName = (rawName: string, cell: string): AppearanceId | null => {
    const key = normalizeShortName(rawName);
    const aliasMatches = aliasMap.get(key);

    if (aliasMatches !== undefined && aliasMatches.size > 0) {
      if (aliasMatches.size === 1) {
        return Array.from(aliasMatches)[0]!;
      }

      const names = Array.from(aliasMatches)
        .map((id) => castEntryByAppearanceId.get(id)?.castaway.name ?? id)
        .join(", ");

      issues.push(
        makeIssue(
          votetableSource,
          "ambiguous_name",
          cell,
          `Short name "${rawName}" ambiguously matches multiple castaways: ${names}`,
        ),
      );

      return null;
    }

    const firstNameMatches = firstNameMap.get(key);

    if (firstNameMatches !== undefined && firstNameMatches.size === 1) {
      return Array.from(firstNameMatches)[0]!;
    }

    const overrideEntry = aliasOverrideByShortName.get(key);

    if (overrideEntry !== undefined) {
      consumedAliasKeys.add(key);

      return overrideEntry.appearanceId;
    }

    if (firstNameMatches !== undefined && firstNameMatches.size > 1) {
      const names = Array.from(firstNameMatches)
        .map((id) => castEntryByAppearanceId.get(id)?.castaway.name ?? id)
        .join(", ");

      issues.push(
        makeIssue(
          votetableSource,
          "ambiguous_name",
          cell,
          `Short name "${rawName}" ambiguously matches multiple castaways by cast-table name: ${names}`,
        ),
      );

      return null;
    }

    issues.push(
      makeIssue(
        votetableSource,
        "unresolved_name",
        cell,
        `Short name "${rawName}" could not be resolved by link target, Season-local alias map, unique first name, or alias override`,
      ),
    );

    return null;
  };

  const resolveCellName = (
    rawName: string,
    page: string | null,
    cell: string,
  ): AppearanceId | null =>
    page !== null ? resolveLinkedName(page, cell) : resolveShortName(rawName, cell);

  // Resolve each VoterRow to an Appearance and validate single-row / single-slot plain shape.
  const resolvedVoters: Array<{
    readonly rowNumber: number;
    readonly name: string;
    readonly appearanceId: AppearanceId | null;
    readonly cells: ReadonlyArray<VoteCell | null>;
  }> = [];

  const voterShortNameByAppearance = new Map<AppearanceId, string>();
  const seenVoterAppearances = new Set<AppearanceId>();

  for (const voterRow of voters) {
    const rowNumber = voterRow.rows[0]!;
    const rowCell = `row ${rowNumber} (${voterRow.name})`;

    if (voterRow.rows.length > 1) {
      issues.push(
        makeIssue(
          votetableSource,
          "unsupported_mechanic",
          rowCell,
          `Two-row voter "${voterRow.name}" is not supported in plain Seasons`,
        ),
      );
    }

    if (voterRow.cells.length !== columns.length) {
      issues.push(
        makeIssue(
          votetableSource,
          "inconsistent_data",
          rowCell,
          `Voter "${voterRow.name}" has ${voterRow.cells.length} column slot(s), expected ${columns.length}`,
        ),
      );
    }

    const appearanceId = resolveCellName(voterRow.name, voterRow.page, rowCell);

    if (appearanceId !== null) {
      if (seenVoterAppearances.has(appearanceId)) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            rowCell,
            `Duplicate voter row for "${voterRow.name}"`,
          ),
        );
      } else {
        seenVoterAppearances.add(appearanceId);
        voterShortNameByAppearance.set(appearanceId, voterRow.name);
      }
    }

    const singleCells: Array<VoteCell | null> = [];

    for (let colIndex = 0; colIndex < columns.length; colIndex++) {
      const column = columns[colIndex]!;
      const slot = voterRow.cells[colIndex];
      const cellLabel = `${rowCell} col ${column.col} (ep ${column.episode})`;

      if (slot === undefined || slot.length === 0) {
        issues.push(makeIssue(votetableSource, "missing_data", cellLabel, "Missing vote cell"));
        singleCells.push(null);
        continue;
      }

      if (slot.length > 1) {
        issues.push(
          makeIssue(
            votetableSource,
            "unsupported_mechanic",
            cellLabel,
            `Multi-ballot slot (${slot.length} cells) is not supported in plain Seasons`,
          ),
        );

        singleCells.push(null);
        continue;
      }

      const cell = slot[0]!;

      if (cell.kind === "vote" && cell.target.includes("&")) {
        issues.push(
          makeIssue(
            votetableSource,
            "unsupported_mechanic",
            cellLabel,
            `Double Duo ballot "${cell.target}" is not supported in plain Seasons`,
          ),
        );

        singleCells.push(null);
        continue;
      }

      singleCells.push(cell);
    }

    resolvedVoters.push({
      rowNumber,
      name: voterRow.name,
      appearanceId,
      cells: singleCells,
    });
  }

  // 6. Appearances (with Billed facts; billedName falls back to page title with a report notice).
  const appearances: Array<Appearance> = [];

  for (const entry of castEntries) {
    const shortName =
      voterShortNameByAppearance.get(entry.appearanceId) ??
      votedOutShortNameByAppearance.get(entry.appearanceId);

    let billedName: string;

    if (shortName !== undefined) {
      billedName = shortName;
    } else {
      billedName = entry.castaway.name;
      notices.push(
        SeasonNotice.make({
          kind: "billed_name_fallback",
          page: votetableSource.page,
          revId: votetableSource.revId,
          detail: `Appearance for "${entry.castaway.name}" had no short name in the vote table; fell back to page title`,
        }),
      );
    }

    const age = applyNullField(entry.castaway.wikiPageId, "age", entry.castRow.age, seasonSource);

    const hometown = applyNullField(
      entry.castaway.wikiPageId,
      "hometown",
      entry.castRow.hometown,
      seasonSource,
    );

    const occupation = applyNullField(
      entry.castaway.wikiPageId,
      "occupation",
      entry.castRow.occupation,
      seasonSource,
    );

    appearances.push(
      Appearance.make({
        id: entry.appearanceId,
        castawayId: entry.castaway.id,
        billedName,
        age,
        hometown,
        occupation,
      }),
    );
  }

  // 7. Tribe Memberships.
  const tribeMemberships: Array<TribeMembership> = [];

  for (const entry of castEntries) {
    for (const tribeCell of entry.castRow.tribes) {
      if (tribeCell.status !== null || tribeCell.slug === null) {
        continue;
      }

      let phase: Phase | null = null;

      if (tribeCell.phaseLabel === "Original") {
        phase = originalPhase;
      } else if (tribeCell.phaseLabel === "Merged") {
        phase = mergedPhase;
      }

      const tribe = tribeBySlug.get(tribeCell.slug.trim().toLowerCase());

      if (phase === null || tribe === undefined) {
        continue;
      }

      tribeMemberships.push(
        TribeMembership.make({
          id: yield* mintId(random, "mbr", TribeMembershipId),
          appearanceId: entry.appearanceId,
          phaseId: phase.id,
          tribeId: tribe.id,
          startEpisodeId: null,
        }),
      );
    }
  }

  // 8. Tribal Councils, Votes, and Exits from non-jury vote-table columns.
  const tribalCouncils: Array<TribalCouncil> = [];
  const exits: Array<Exit> = [];
  const exitedAppearances = new Set<AppearanceId>();
  let exitOrder = 0;
  let councilNumber = 0;

  for (const { colIndex, column } of gameColumns) {
    const colCell = `col ${column.col} (ep ${column.episode})`;

    const exitedAppearanceId =
      votedOutAppearanceByColIndex.get(colIndex) ??
      (column.votedOut.page === null
        ? resolveShortName(column.votedOut.text, `${colCell} Voted Out`)
        : null);

    const episode = episodeByNumber.get(column.episode);

    if (episode === undefined) {
      issues.push(
        makeIssue(
          votetableSource,
          "inconsistent_data",
          `${colCell} Episode`,
          `Vote table references Episode ${column.episode}, which does not exist in episode guide`,
        ),
      );
    }

    if (exitedAppearanceId === null) {
      continue;
    }

    if (exitedAppearances.has(exitedAppearanceId)) {
      const name = castEntryByAppearanceId.get(exitedAppearanceId)?.castaway.name ?? "";

      issues.push(
        makeIssue(
          votetableSource,
          "unsupported_mechanic",
          `${colCell} Voted Out`,
          `Castaway "${name}" appears in multiple departure columns; returns / multiple Exits are not supported in plain Seasons`,
        ),
      );

      continue;
    }

    exitedAppearances.add(exitedAppearanceId);

    const exitedEntry = castEntryByAppearanceId.get(exitedAppearanceId);

    if (exitedEntry === undefined || episode === undefined) {
      continue;
    }

    const exitedVoter = resolvedVoters.find((voter) => voter.appearanceId === exitedAppearanceId);
    const exitedVoteCell = exitedVoter?.cells[colIndex] ?? null;

    const voteTableExitKind =
      exitedVoteCell?.kind === "status"
        ? mapVoteTableStatusToExitKind(exitedVoteCell.status)
        : null;

    const voteTableStatusCell =
      exitedVoter !== undefined
        ? `row ${exitedVoter.rowNumber} (${exitedVoter.name}) ${colCell}`
        : null;

    const { kind: exitKind, day: exitDay } = mapFinishToExitKind(
      exitedEntry.castRow,
      exitedEntry.castaway.wikiPageId,
      episode.number,
      seasonSource,
      votetableSource,
      voteTableExitKind,
      voteTableStatusCell,
      exitKindOverrideByKey,
      consumedExitKindKeys,
      flaggedExitKindKeys,
      issues,
    );

    const voteEntries: Array<{
      readonly voterAppearanceId: AppearanceId;
      readonly targetName: string;
      readonly targetPage: string | null;
      readonly nullified: boolean;
      readonly groupKey: string;
      readonly cellLabel: string;
    }> = [];

    for (const voter of resolvedVoters) {
      const cell = voter.cells[colIndex];
      const cellLabel = `row ${voter.rowNumber} (${voter.name}) ${colCell}`;

      if (cell === null || cell === undefined) {
        continue;
      }

      if (cell.kind === "jury_finalist") {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            cellLabel,
            "Unexpected Jury Vote header cell in a non-jury column",
          ),
        );

        continue;
      }

      if (cell.kind === "vote") {
        if (voter.appearanceId === null) {
          continue;
        }

        voteEntries.push({
          voterAppearanceId: voter.appearanceId,
          targetName: cell.target,
          targetPage: cell.page,
          nullified: cell.nullified,
          groupKey: cell.groupKey,
          cellLabel,
        });
      }
    }

    exitOrder += 1;

    if (!isTribalCouncilColumn(column)) {
      if (voteEntries.length > 0) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            `${colCell} Vote`,
            `Column has tally "${column.tally}" but contains ${voteEntries.length} ballot(s)`,
          ),
        );
      }

      if (exitKind !== null) {
        exits.push(
          Exit.make({
            id: yield* mintId(random, "ext", ExitId),
            appearanceId: exitedAppearanceId,
            order: exitOrder,
            kind: exitKind,
            episodeId: episode.id,
            day: exitDay,
            tribalCouncilId: null,
          }),
        );
      }

      continue;
    }

    if (voteEntries.length === 0) {
      issues.push(
        makeIssue(
          votetableSource,
          "inconsistent_data",
          `${colCell} Vote`,
          `Council column has tally "${column.tally}" but contains zero ballots`,
        ),
      );
    }

    const attendingSlugSet = new Set<string>();

    if (column.votedOut.key !== null) {
      const key = column.votedOut.key.trim().toLowerCase();

      if (tribeBySlug.has(key)) {
        attendingSlugSet.add(key);
      } else if (key !== "status" && key !== "none") {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            `${colCell} Voted Out`,
            `Voted Out tribe key "${key}" does not match any Tribe in the cast table`,
          ),
        );
      }
    }

    const votes: Array<Vote> = [];

    for (const voteEntry of voteEntries) {
      const groupKey = voteEntry.groupKey.trim().toLowerCase();

      if (tribeBySlug.has(groupKey)) {
        attendingSlugSet.add(groupKey);
      } else if (groupKey !== "none") {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            voteEntry.cellLabel,
            `Vote cell tribe key "${groupKey}" does not match any Tribe in the cast table`,
          ),
        );
      }

      const targetId = resolveCellName(
        voteEntry.targetName,
        voteEntry.targetPage,
        voteEntry.cellLabel,
      );

      if (targetId === null) {
        continue;
      }

      votes.push(
        Vote.make({
          id: yield* mintId(random, "vot", VoteId),
          round: 1,
          voterId: voteEntry.voterAppearanceId,
          targetIds: [targetId],
          nullified: voteEntry.nullified,
        }),
      );
    }

    const tribeIds: Array<TribeId> = [];

    for (const slug of orderedSlugs) {
      if (attendingSlugSet.has(slug)) {
        const tribe = tribeBySlug.get(slug);

        if (tribe !== undefined) {
          tribeIds.push(tribe.id);
        }
      }
    }

    if (tribeIds.length === 0) {
      issues.push(
        makeIssue(
          votetableSource,
          "missing_data",
          colCell,
          "Could not determine attending Tribe(s) for Tribal Council",
        ),
      );
    }

    councilNumber += 1;
    const councilId = yield* mintId(random, "tc", TribalCouncilId);

    tribalCouncils.push(
      TribalCouncil.make({
        id: councilId,
        number: councilNumber,
        episodeId: episode.id,
        day: exitDay,
        tribeIds,
        votes,
      }),
    );

    if (exitKind !== null) {
      exits.push(
        Exit.make({
          id: yield* mintId(random, "ext", ExitId),
          appearanceId: exitedAppearanceId,
          order: exitOrder,
          kind: exitKind,
          episodeId: episode.id,
          day: exitDay,
          tribalCouncilId: councilId,
        }),
      );
    }
  }

  // 9. Final Tribal Council and Jury Votes.
  let finalTribalCouncil: FinalTribalCouncil | null = null;

  if (juryColumns.length === 0) {
    issues.push(
      makeIssue(
        votetableSource,
        "unsupported_mechanic",
        "jury vote",
        "Vote table has no Jury Vote block; airing Seasons without a Final Tribal Council are not supported in plain Seasons",
      ),
    );
  } else {
    const juryEpisodes = new Set(juryColumns.map(({ column }) => column.episode));

    if (juryEpisodes.size !== 1) {
      issues.push(
        makeIssue(
          votetableSource,
          "inconsistent_data",
          "jury vote",
          `Jury Vote columns span multiple Episodes (${Array.from(juryEpisodes).join(", ")})`,
        ),
      );
    }

    const ftcEpisodeNumber = juryColumns[0]!.column.episode;
    const ftcEpisode = episodeByNumber.get(ftcEpisodeNumber);

    if (ftcEpisode === undefined) {
      issues.push(
        makeIssue(
          votetableSource,
          "inconsistent_data",
          `jury vote (ep ${ftcEpisodeNumber})`,
          `Final Tribal Council Episode ${ftcEpisodeNumber} does not exist in episode guide`,
        ),
      );
    }

    const winnerEntries = castEntries.filter((entry) =>
      entry.castRow.finish[0]?.events.some((event) => event.kind === "sole_survivor"),
    );

    if (winnerEntries.length !== 1) {
      issues.push(
        makeIssue(
          seasonSource,
          "inconsistent_data",
          "cast Finish",
          `Expected exactly 1 Sole Survivor in cast table, found ${winnerEntries.length}`,
        ),
      );
    }

    const juryVotes: Array<JuryVote> = [];

    for (const voter of resolvedVoters) {
      const jurorCells = juryColumns.map(({ colIndex, column }) => ({
        cell: voter.cells[colIndex],
        cellLabel: `row ${voter.rowNumber} (${voter.name}) col ${column.col} (jury)`,
      }));

      const nonNullCells = jurorCells.filter(
        (entry): entry is { readonly cell: VoteCell; readonly cellLabel: string } =>
          entry.cell !== null && entry.cell !== undefined,
      );

      if (nonNullCells.length === 0) {
        continue;
      }

      if (nonNullCells.every(({ cell }) => cell.kind === "jury_finalist")) {
        continue;
      }

      if (nonNullCells.every(({ cell }) => cell.kind === "out" || cell.kind === "absent")) {
        continue;
      }

      const voteCells = nonNullCells.filter(({ cell }) => cell.kind === "vote");

      const unexpectedCells = nonNullCells.filter(
        ({ cell }) => cell.kind !== "vote" && cell.kind !== "absent" && cell.kind !== "out",
      );

      if (voteCells.length === 0 || unexpectedCells.length > 0) {
        const firstBad = unexpectedCells[0] ?? nonNullCells[0]!;

        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            firstBad.cellLabel,
            `Unexpected cell kind "${firstBad.cell.kind}" in Jury Vote block for "${voter.name}"`,
          ),
        );

        continue;
      }

      // A Juror's ballot spans all Finalist columns via colspan; collapse to one JuryVote after
      // verifying every spanned cell agrees on the same target and link, and is never nullified.
      const distinctTargets = new Set<string>();
      const distinctPages = new Set<string | null>();
      let firstVoteCell: Extract<VoteCell, { readonly kind: "vote" }> | null = null;
      let hasNullifiedJuryVote = false;

      for (const { cell } of voteCells) {
        if (cell.kind === "vote") {
          if (firstVoteCell === null) {
            firstVoteCell = cell;
          }

          distinctTargets.add(cell.target.replace(/\s+/g, " ").trim());
          distinctPages.add(cell.page === null ? null : normalizeWikiTitle(cell.page));

          if (cell.nullified) {
            hasNullifiedJuryVote = true;
          }
        }
      }

      if (hasNullifiedJuryVote) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            voteCells[0]!.cellLabel,
            `Jury Vote for "${voter.name}" cannot be nullified`,
          ),
        );

        continue;
      }

      if (distinctTargets.size !== 1 || distinctPages.size !== 1 || firstVoteCell === null) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            voteCells[0]!.cellLabel,
            `Conflicting Jury Vote targets for "${voter.name}": ${Array.from(distinctTargets).join(", ")}`,
          ),
        );

        continue;
      }

      if (voter.appearanceId === null) {
        continue;
      }

      const finalistId = resolveCellName(
        firstVoteCell.target,
        firstVoteCell.page,
        voteCells[0]!.cellLabel,
      );

      if (finalistId === null) {
        continue;
      }

      juryVotes.push(
        JuryVote.make({
          id: yield* mintId(random, "jvt", JuryVoteId),
          jurorId: voter.appearanceId,
          finalistId,
        }),
      );
    }

    if (ftcEpisode !== undefined && winnerEntries.length === 1) {
      finalTribalCouncil = FinalTribalCouncil.make({
        id: yield* mintId(random, "ftc", FinalTribalCouncilId),
        episodeId: ftcEpisode.id,
        day: seasonInfobox.dayCount,
        winnerId: winnerEntries[0]!.appearanceId,
        juryVotes,
      });
    }
  }

  // Verify every Supplement was consumed (ADR 0008); unused entries fail their Season.
  for (const [shortKey, entry] of aliasOverrideByShortName) {
    if (!consumedAliasKeys.has(shortKey)) {
      issues.push(
        makeOverrideIssue(
          votetableSource,
          "override_unused",
          formatSupplementKey(entry.supplement),
          `alias Supplement for "${entry.supplement.shortName}" was never consumed during assembly (written against rev ${entry.supplement.revision})`,
        ),
      );
    }
  }

  for (const [key, supplement] of exitKindOverrideByKey) {
    if (consumedExitKindKeys.has(key) || flaggedExitKindKeys.has(key)) {
      continue;
    }

    const unmatched =
      !castEntryByPageId.has(supplement.wikiPageId) || !episodeByNumber.has(supplement.episode);

    issues.push(
      makeOverrideIssue(
        seasonSource,
        unmatched ? "override_unmatched" : "override_unused",
        formatSupplementKey(supplement),
        unmatched
          ? `exitKind Supplement matched no Castaway (wikiPageId ${supplement.wikiPageId}) or Episode ${supplement.episode} in this Season (written against rev ${supplement.revision})`
          : `exitKind Supplement for wikiPageId ${supplement.wikiPageId} in Episode ${supplement.episode} was never consumed during assembly (written against rev ${supplement.revision})`,
      ),
    );
  }

  for (const [key, supplement] of nullFieldOverrideByKey) {
    if (consumedNullFieldKeys.has(key) || flaggedNullFieldKeys.has(key)) {
      continue;
    }

    issues.push(
      makeOverrideIssue(
        seasonSource,
        "override_unmatched",
        formatSupplementKey(supplement),
        `nullField Supplement references wikiPageId ${supplement.wikiPageId}, which is not in this Season's cast (written against rev ${supplement.revision})`,
      ),
    );
  }

  if (issues.length > 0) {
    return yield* Effect.fail(issues);
  }

  const season = SeasonDataset.make({
    id: yield* mintId(random, "szn", SeasonId),
    number: tables.season,
    title: deriveSeasonTitle(seasonSource.page),
    location: seasonInfobox.location,
    filmingStart: seasonInfobox.filmingStart,
    filmingEnd: seasonInfobox.filmingEnd,
    premiereDate: seasonInfobox.premiereDate,
    finaleDate: seasonInfobox.finaleDate,
    dayCount: seasonInfobox.dayCount,
    episodes,
    tribes,
    phases,
    appearances,
    tribeMemberships,
    tribalCouncils,
    exits,
    returns: [],
    finalTribalCouncil,
  });

  const castaways = castEntries.map((entry) => entry.castaway);

  return AssembledSeason.make({
    castaways,
    season,
    notices,
  });
});

// Seam 2: pure Season pipeline — typed rows + castaway facts + overrides + ID ledger in,
// validated/derived Season or every override/assembly/ID-match/validation failure out. No I/O, no HTML.
export const runSeasonPipeline = Effect.fn("Assemble.runSeasonPipeline")(function* (
  input: AssembleSeasonInput,
): Effect.fn.Return<SeasonPipelineResult, never, SecureRandom.SecureRandom> {
  const seasonOverrides = input.overrides ?? emptySeasonOverrides;
  const corrections: Array<CorrectionOverride> = [];
  const aliasSupplements: Array<AliasSupplement> = [];

  for (const override of seasonOverrides.overrides) {
    if (override.kind === "correction") {
      corrections.push(override);
    } else if (override.kind === "alias") {
      aliasSupplements.push(override);
    }
  }

  const corrected = yield* applyCorrections({
    tables: input.tables,
    seasonInfobox: input.seasonInfobox,
    pageIdByTitle: input.pageIdByTitle,
    castawaysByPageId: input.castawaysByPageId,
    corrections,
    aliasSupplements,
  }).pipe(Effect.result);

  if (Result.isFailure(corrected)) {
    const [firstIssue, ...restIssues] = corrected.failure;

    if (firstIssue === undefined) {
      return yield* Effect.die("applyCorrections failed with an empty issue list");
    }

    return SeasonPipelineResult.cases.blocked.make({
      seasonNumber: input.tables.season,
      issues: [firstIssue, ...restIssues],
    });
  }

  const assembled = yield* assembleSeason({
    ...input,
    tables: corrected.success.tables,
    seasonInfobox: corrected.success.seasonInfobox,
    castawaysByPageId: corrected.success.castawaysByPageId,
    overrides: seasonOverrides,
  }).pipe(Effect.result);

  if (Result.isFailure(assembled)) {
    const [firstIssue, ...restIssues] = assembled.failure;

    if (firstIssue === undefined) {
      return yield* Effect.die("assembleSeason failed with an empty issue list");
    }

    return SeasonPipelineResult.cases.blocked.make({
      seasonNumber: input.tables.season,
      issues: [firstIssue, ...restIssues],
    });
  }

  const matched = yield* matchSeasonIds({
    assembled: assembled.success,
    seasonSource: input.tables.pages.season,
    ledger: input.ledger ?? emptyIdLedger,
    runCastawaysByPageId: input.existingCastawaysByPageId,
  }).pipe(Effect.result);

  if (Result.isFailure(matched)) {
    const [firstIssue, ...restIssues] = matched.failure;

    if (firstIssue === undefined) {
      return yield* Effect.die("matchSeasonIds failed with an empty issue list");
    }

    return SeasonPipelineResult.cases.blocked.make({
      seasonNumber: input.tables.season,
      issues: [firstIssue, ...restIssues],
    });
  }

  const { castaways, season, notices } = matched.success;

  const validated = validateDataset([
    { path: "castaways.json", content: { castaways } },
    { path: `seasons/${season.number}.json`, content: season },
  ]);

  if (Result.isFailure(validated)) {
    const validationIssues: Array<SeasonIssue> = validated.failure.violations.map(violationToIssue);
    const [firstIssue, ...restIssues] = validationIssues;

    if (firstIssue === undefined) {
      return yield* Effect.die("validateDataset failed with an empty violation list");
    }

    return SeasonPipelineResult.cases.blocked.make({
      seasonNumber: input.tables.season,
      issues: [firstIssue, ...restIssues],
    });
  }

  const derived = deriveDataset(validated.success);
  const validatedSeason = validated.success.seasons[0];
  const derivedSeason = derived.seasons[0];

  if (validatedSeason === undefined || derivedSeason === undefined) {
    return yield* Effect.die("validateDataset/deriveDataset omitted the assembled Season");
  }

  return SeasonPipelineResult.cases.published.make({
    season: validatedSeason,
    castaways: validated.success.castaways,
    derivedSeason,
    notices,
  });
});
