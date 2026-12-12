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
  Return,
  ReturnId,
  type ReturnKind,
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
import { checkSeason } from "../check/internal.ts";
import { parseCalendarDateResult } from "../extract/dates.ts";
import type {
  CastRow,
  FinishBlock,
  PageSource,
  SeasonExtractedTables,
  SeasonInfobox,
  VoteCell,
  VoteColumn,
  VoteTargets,
} from "../extract/schema.ts";
import { isNoVoteColumn, isZeroBallotTally } from "../extract/votetable.ts";
import { emptyIdLedger, type IdLedger } from "../ledger.ts";
import { applyCorrections } from "../overrides/apply.ts";
import {
  type AliasSupplement,
  type CorrectionOverride,
  emptySeasonOverrides,
  type ExitKindSupplement,
  formatSupplementKey,
  type MidPhaseMoveSupplement,
  type NotAPhaseSupplement,
  type NullFieldName,
  type NullFieldSupplement,
  type SeasonOverrides,
  type SurvivorPairingSupplement,
  type VoteBackSupplement,
} from "../overrides/schema.ts";
import type { SurvivoRSeason } from "../survivor/schema.ts";
import { matchSeasonIds } from "./ids.ts";
import {
  buildNormalizedPageIdByTitle,
  buildSeasonNameMaps,
  normalizeShortName,
  normalizeWikiTitle,
  resolveShortNameFromIndex,
} from "./names.ts";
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
  // survivoR's tables for this Season at the manifest's SHA, normalised (#69). Absent means survivoR
  // has none of the Season: it is checked through Episode 0.
  readonly survivor?: SurvivoRSeason | undefined;
}

const UNSUPPORTED_PHASE_RE = /outcast|re-entry/i;
const ROUND_MARKER_RE = /^(?:tie|deadlock|null)$/i;

// A label the tables themselves name as a Phase, so a notAPhase Supplement on it conflicts.
const NAMED_PHASE_RE =
  /^(?:original|merged?|tribe\s+selection)\b|swap|switch|shuffl|expand|dissolv|absorb|disband|mutiny|mergatory|earn the merge/i;

// A vote-table status cell stating a comeback itself, which makes a voteBack Supplement redundant.
const RETURNED_STATUS_RE = /^(?:returned|voted\s+back)$/i;

const normalizePhaseLabel = (label: string): string =>
  label.replace(/\s+/g, " ").trim().toLowerCase();

// The cast table and the vote table print one stretch as "Post-Swap Tribe" and "Post-Swap Tribes".
const normalizeMoveLabel = (label: string): string =>
  normalizePhaseLabel(label).replace(/\s+tribes?$/, "");

// A cast-table tribe cell for an Appearance on Redemption Island or the Edge of Extinction then.
const SIDE_PLACE_TRIBE_STATUSES = new Set(["redemption", "extinction"]);

const voteBackKey = (episode: number, column: string): string =>
  `${episode}:${column.replace(/\s+/g, " ").trim().toLowerCase()}`;

const PLAIN_TALLY_RE = /^\d+(?:-\d+)+$/;
const DEADLOCK_RESOLUTION_TALLY_RE = /^(?:no\s+vote|tiebreaker|lottery|fire-?making)$/i;

type PhaseColumnRole = "original" | "swap" | "merged" | "mutiny" | "unsupported";

type RealPhaseRole = "original" | "swap" | "merged";

const classifyCastPhaseLabel = (label: string): PhaseColumnRole => {
  const trimmed = label.trim();

  if (UNSUPPORTED_PHASE_RE.test(trimmed)) {
    return "unsupported";
  }

  // Pre-tribe selection (Season 10's "Tribe Selection") belongs to Phase 1, not a separate Phase (#49, #74).
  if (/^(?:original|tribe\s+selection)\b/i.test(trimmed)) {
    return "original";
  }

  if (/^merged?\b/i.test(trimmed)) {
    return "merged";
  }

  if (/mutiny/i.test(trimmed)) {
    return "mutiny";
  }

  return "swap";
};

const classifyVotePhaseLabel = (label: string, isFirstGroup: boolean): PhaseColumnRole => {
  const trimmed = label.trim();

  if (UNSUPPORTED_PHASE_RE.test(trimmed)) {
    return "unsupported";
  }

  if (/mutiny/i.test(trimmed)) {
    return "mutiny";
  }

  // Mergatory / Earn the Merge is part of the merged Phase, never a separate Phase (#51, #71).
  if (/mergatory|earn the merge|merge/i.test(trimmed)) {
    return "merged";
  }

  // Pre-tribe selection (Season 10's "Tribe Selection") belongs to Phase 1, not a separate Phase (#49, #74).
  if (/^(?:original|tribe\s+selection)\b/i.test(trimmed)) {
    return "original";
  }

  if (/swap|switch|shuffl|expand|dissolv|absorb|disband/i.test(trimmed)) {
    return "swap";
  }

  return isFirstGroup ? "original" : "swap";
};

const mapVoteTableStatusToExitKind = (status: string): ExitKind | null => {
  switch (status.trim().toLowerCase()) {
    case "evacuated":
      return "medevac";
    case "quit":
      return "quit";
    case "ejected":
      return "removed";
    case "voted out":
      return "voted_out";
    case "fire-making":
    case "fire making":
      return "fire_making";
    case "draw":
      return "rock_draw";
    case "switched":
      return "switched";
    default:
      // "Eliminated", "Tiebreaker", "Exiled", "Deadlock", etc. do not uniquely identify an Exit kind.
      return null;
  }
};

const mapVoteTableTallyToExitKind = (tally: string): ExitKind | null => {
  const normalized = tally.trim().replace(/\s+/g, " ").toLowerCase();

  if (normalized === "fire-making" || normalized === "fire making") {
    return "fire_making";
  }

  if (normalized === "lottery") {
    return "rock_draw";
  }

  if (normalized === "past votes") {
    return "past_votes";
  }

  if (normalized === "default") {
    return "default";
  }

  // "No vote", "Tiebreaker", "Consensus", and numeric tallies do not uniquely name an Exit kind.
  return null;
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

interface CastEntry {
  readonly castRow: CastRow;
  readonly castaway: Castaway;
  readonly appearanceId: AppearanceId;
}

interface IndexedVoteColumn {
  readonly colIndex: number;
  readonly column: VoteColumn;
}

interface PhaseGroup {
  readonly label: string;
  readonly role: "original" | "swap" | "merged" | "mutiny";
  readonly firstEpisode: number;
  readonly columns: ReadonlyArray<IndexedVoteColumn>;
}

interface CastPhaseColumnInfo {
  readonly phaseLabel: string;
  readonly role: "original" | "swap" | "merged" | "mutiny";
  readonly parentPhaseLabel: string | null;
}

interface RoundColumnGroup {
  readonly tallyId: string;
  readonly episode: number;
  readonly marker: boolean;
  readonly columns: ReadonlyArray<IndexedVoteColumn>;
}

interface DepartureEvent {
  readonly episode: number;
  // The Episode the council convened in. It is the one before `episode` when that Episode ended on a
  // tie settled in the next (S12's final four: the 2-2 vote in Episode 14, the fire-making in 15).
  readonly councilEpisode: number;
  readonly rounds: ReadonlyArray<RoundColumnGroup>;
}

interface MappedExitFinish {
  readonly kind: ExitKind | null;
  readonly day: number | null;
}

const mapFinishToExitKind = (
  castRow: CastRow,
  // 0 for an Appearance's first Exit, 1 for its Exit after a Return, and so on.
  exitIndex: number,
  wikiPageId: number,
  episodeNumber: number,
  seasonSource: PageSource,
  votetableSource: PageSource,
  voteTableExitKind: ExitKind | null,
  structuralExitKind: ExitKind | null,
  exitKindOverrideByKey: ReadonlyMap<string, ExitKindSupplement>,
  consumedExitKindKeys: Set<string>,
  flaggedExitKindKeys: Set<string>,
  issues: Array<SourceIssue>,
): MappedExitFinish => {
  const cell = `cast row ${castRow.row} (${castRow.page}) Finish`;

  const block = castRow.finish[exitIndex];

  if (block === undefined) {
    issues.push(
      makeIssue(
        seasonSource,
        "inconsistent_data",
        cell,
        `Finish has ${castRow.finish.length} block(s) but the vote table shows departure #${exitIndex + 1}`,
      ),
    );

    return { kind: null, day: null };
  }

  const overrideKey = `${wikiPageId}:${episodeNumber}`;
  const exitKindOverride = exitKindOverrideByKey.get(overrideKey);

  // When the vote table (ballots or explicit status cell) or a structural rule determines the Exit
  // kind, that source is authoritative so any disagreeing cast-table Finish surfaces as a
  // cast_finish_vs_exits finding in check rather than silently adopting Finish.
  const voteOrStructuralKind = voteTableExitKind ?? structuralExitKind;

  if (voteOrStructuralKind !== null) {
    const origin = voteTableExitKind !== null ? "vote table" : "structural rule";

    if (exitKindOverride !== undefined) {
      flaggedExitKindKeys.add(overrideKey);

      const key = formatSupplementKey(exitKindOverride);

      if (exitKindOverride.exitKind === voteOrStructuralKind) {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_redundant",
            key,
            `exitKind Supplement is redundant (written against rev ${exitKindOverride.revision}): ${origin} already supplies exitKind "${voteOrStructuralKind}"`,
          ),
        );
      } else {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_conflict",
            key,
            `exitKind Supplement conflicts with ${origin} (written against rev ${exitKindOverride.revision}): ${origin} supplies "${voteOrStructuralKind}", supplement specifies "${exitKindOverride.exitKind}"`,
          ),
        );
      }
    }

    return { kind: voteOrStructuralKind, day: block.day };
  }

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
      case "switched":
        exitKinds.push("switched");
        break;
      case "eliminated":
        hasAmbiguousEliminated = true;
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

  const distinctExitKinds = Array.from(new Set(exitKinds));

  if (hasAmbiguousEliminated && distinctExitKinds.length === 0) {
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

  if (distinctExitKinds.length !== 1 || hasAmbiguousEliminated) {
    issues.push(
      makeIssue(
        seasonSource,
        "inconsistent_data",
        cell,
        `Expected exactly 1 departure kind in Finish "${block.raw}" for an exited castaway, found ${distinctExitKinds.length}`,
      ),
    );

    return { kind: null, day: block.day };
  }

  const derivedKind = distinctExitKinds[0]!;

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

interface AssembleSeasonCoreResult {
  readonly assembled: AssembledSeason;
  readonly unconsumedAliasSupplements: ReadonlyArray<AliasSupplement>;
}

const assembleSeasonCore = Effect.fn("Assemble.assembleSeasonCore")(function* (
  input: AssembleSeasonInput,
  deferUnusedAliasCheck: boolean,
): Effect.fn.Return<
  AssembleSeasonCoreResult,
  ReadonlyArray<SourceIssue>,
  SecureRandom.SecureRandom
> {
  const random = yield* SecureRandom.SecureRandom;
  const { tables, seasonInfobox, castawaysByPageId, tribeColors } = input;
  const { season: seasonSource, epguide: epguideSource, votetable: votetableSource } = tables.pages;
  const issues: Array<SourceIssue> = [];
  const notices: Array<SeasonNotice> = [];

  // Partition Supplements by kind; Corrections run before assemble and Acknowledgements belong to #68.
  const aliasSupplements: Array<AliasSupplement> = [];
  const exitKindOverrideByKey = new Map<string, ExitKindSupplement>();
  const nullFieldOverrideByKey = new Map<string, NullFieldSupplement>();
  const voteBackOverrideByKey = new Map<string, VoteBackSupplement>();
  const notAPhaseOverrideByLabel = new Map<string, NotAPhaseSupplement>();
  const midPhaseMoveOverrideByLabel = new Map<string, MidPhaseMoveSupplement>();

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

      case "voteBack": {
        const key = voteBackKey(override.episode, override.column);

        if (voteBackOverrideByKey.has(key)) {
          issues.push(
            makeOverrideIssue(
              votetableSource,
              "override_conflict",
              formatSupplementKey(override),
              `Duplicate voteBack Supplement for "${override.column}" in Episode ${override.episode} (written against rev ${override.revision})`,
            ),
          );
        } else {
          voteBackOverrideByKey.set(key, override);
        }

        break;
      }

      case "notAPhase": {
        const key = normalizePhaseLabel(override.phaseLabel);

        if (notAPhaseOverrideByLabel.has(key)) {
          issues.push(
            makeOverrideIssue(
              seasonSource,
              "override_conflict",
              formatSupplementKey(override),
              `Duplicate notAPhase Supplement for "${override.phaseLabel}" (written against rev ${override.revision})`,
            ),
          );
        } else {
          notAPhaseOverrideByLabel.set(key, override);
        }

        break;
      }

      case "midPhaseMove": {
        const key = normalizeMoveLabel(override.phaseLabel);

        if (midPhaseMoveOverrideByLabel.has(key)) {
          issues.push(
            makeOverrideIssue(
              seasonSource,
              "override_conflict",
              formatSupplementKey(override),
              `Duplicate midPhaseMove Supplement for "${override.phaseLabel}" (written against rev ${override.revision})`,
            ),
          );
        } else {
          midPhaseMoveOverrideByLabel.set(key, override);
        }

        break;
      }

      // Consumed, and checked for staleness, by the survivoR cross-check in the check stage.
      case "survivorPairing":
        break;
    }
  }

  // Where each notAPhase label shows up, to tell a consumed Supplement from a redundant or unused one.
  const notAPhaseUsage = new Map<string, { castTribeCells: number; voteColumns: number }>();

  const recordNotAPhaseUse = (label: string, use: "castTribeCells" | "voteColumns"): void => {
    const key = normalizePhaseLabel(label);
    const usage = notAPhaseUsage.get(key) ?? { castTribeCells: 0, voteColumns: 0 };

    usage[use] += 1;
    notAPhaseUsage.set(key, usage);
  };

  // midPhaseMove Supplements whose label a table printed, and those already failed as stale.
  const seenMidPhaseMoveKeys = new Set<string>();
  const flaggedMidPhaseMoveKeys = new Set<string>();

  // A phase label's role once midPhaseMove Supplements apply: the Supplement turns a label the tables
  // read as a Phase into a mid-Phase move. It is redundant when the label already reads as one
  // (a mutiny), and conflicts when the label names the Original or Merged Phase.
  const applyMidPhaseMove = (label: string, role: PhaseColumnRole): PhaseColumnRole => {
    const key = normalizeMoveLabel(label);
    const supplement = midPhaseMoveOverrideByLabel.get(key);

    if (supplement === undefined) {
      return role;
    }

    seenMidPhaseMoveKeys.add(key);

    if (role === "swap" || role === "unsupported") {
      return "mutiny";
    }

    if (!flaggedMidPhaseMoveKeys.has(key)) {
      flaggedMidPhaseMoveKeys.add(key);
      issues.push(
        makeOverrideIssue(
          seasonSource,
          role === "mutiny" ? "override_redundant" : "override_conflict",
          formatSupplementKey(supplement),
          role === "mutiny"
            ? `midPhaseMove Supplement is redundant (written against rev ${supplement.revision}): "${label}" already reads as a move within its Phase`
            : `midPhaseMove Supplement conflicts with the tables (written against rev ${supplement.revision}): "${label}" names the ${role} Phase`,
        ),
      );
    }

    return role;
  };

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
  const normalizedPageIdByTitle = buildNormalizedPageIdByTitle(
    input.pageIdByTitle,
    castawaysByPageId.values(),
  );

  // 1. Castaways & Cast table validation.
  const castEntries: Array<CastEntry> = [];
  const castEntryByPageId = new Map<number, CastEntry>();
  const castEntryByAppearanceId = new Map<AppearanceId, CastEntry>();

  if (tables.cast.length === 0) {
    issues.push(makeIssue(seasonSource, "missing_data", "cast table", "Cast table has no rows"));
  }

  for (const castRow of tables.cast) {
    const rowCell = `cast row ${castRow.row} (${castRow.page})`;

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

    if (episodeRow.kind === "recap" && episodeRow.departures.length > 0) {
      issues.push(
        makeIssue(
          epguideSource,
          "inconsistent_data",
          epCell,
          `Recap Episode ${episodeRow.number} cannot have departures in episode guide`,
        ),
      );
    }

    if (episodeRow.kind === "recap" && episodeRow.sideDepartures.length > 0) {
      issues.push(
        makeIssue(
          epguideSource,
          "inconsistent_data",
          epCell,
          `Recap Episode ${episodeRow.number} cannot have side departures in episode guide`,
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
      kind: episodeRow.kind,
      title: episodeRow.title,
      airDate,
    });

    episodes.push(episode);
    episodeByNumber.set(episode.number, episode);
  }

  // 3. Cast phase columns and Tribes (slug -> name + Tribecolor).
  const castPhaseCols: Array<CastPhaseColumnInfo> = [];
  const castPhaseInfoByLabel = new Map<string, CastPhaseColumnInfo>();
  const tribeNameBySlug = new Map<string, string>();
  const tribeOrderByPhase = new Map<string, Array<string>>();
  const mergedTribeSlugs = new Set<string>();
  const preMergeTribeSlugs = new Set<string>();
  const tribeSlugsByPhase = new Map<string, Set<string>>();

  for (const entry of castEntries) {
    const { castRow } = entry;
    const seenPhases = new Set<string>();
    let lastNonMutinyLabel: string | null = null;

    for (const tribeCell of castRow.tribes) {
      const cell = `cast row ${castRow.row} (${castRow.page}) ${tribeCell.phaseLabel}`;

      if (notAPhaseOverrideByLabel.has(normalizePhaseLabel(tribeCell.phaseLabel))) {
        if (tribeCell.status === null && tribeCell.slug !== null) {
          recordNotAPhaseUse(tribeCell.phaseLabel, "castTribeCells");
        }

        continue;
      }

      const role = applyMidPhaseMove(
        tribeCell.phaseLabel,
        classifyCastPhaseLabel(tribeCell.phaseLabel),
      );

      if (role === "unsupported") {
        issues.push(
          makeIssue(
            seasonSource,
            "unsupported_mechanic",
            cell,
            `Phase column "${tribeCell.phaseLabel}" is out-of-game time (Outcasts / Post-Re-Entry) and needs a notAPhase Supplement`,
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

      let info = castPhaseInfoByLabel.get(tribeCell.phaseLabel);

      if (info === undefined) {
        if (role === "mutiny" && lastNonMutinyLabel === null) {
          issues.push(
            makeIssue(
              seasonSource,
              "inconsistent_data",
              cell,
              `Mutiny column "${tribeCell.phaseLabel}" must follow a Phase column`,
            ),
          );

          continue;
        }

        info = {
          phaseLabel: tribeCell.phaseLabel,
          role,
          parentPhaseLabel: role === "mutiny" ? lastNonMutinyLabel : null,
        };
        castPhaseCols.push(info);
        castPhaseInfoByLabel.set(tribeCell.phaseLabel, info);
        tribeOrderByPhase.set(tribeCell.phaseLabel, []);
        tribeSlugsByPhase.set(tribeCell.phaseLabel, new Set());
      }

      if (role !== "mutiny") {
        lastNonMutinyLabel = tribeCell.phaseLabel;
      }

      if (tribeCell.status === "out" || SIDE_PLACE_TRIBE_STATUSES.has(tribeCell.status ?? "")) {
        continue;
      }

      if (tribeCell.status !== null) {
        issues.push(
          makeIssue(
            seasonSource,
            "unsupported_mechanic",
            cell,
            `Tribe status "${tribeCell.status}" in cast table is not supported yet`,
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

      tribeSlugsByPhase.get(tribeCell.phaseLabel)?.add(slug);

      if (info.role === "merged") {
        mergedTribeSlugs.add(slug);
      } else {
        preMergeTribeSlugs.add(slug);
      }

      if (existingName === undefined) {
        tribeNameBySlug.set(slug, tribeCell.name);
        tribeOrderByPhase.get(tribeCell.phaseLabel)?.push(slug);
      }
    }
  }

  const originalCastCols = castPhaseCols.filter((col) => col.role === "original");
  const labelledSwapCastCols = castPhaseCols.filter((col) => col.role === "swap");
  const labelledMergedCastCols = castPhaseCols.filter((col) => col.role === "merged");

  // A Season that ends with everyone on one existing Tribe has a Merge under another name: Season
  // 10's "Absorbed Tribe" is Koror taking in Ulong's last member (GLOSSARY: Merge, ADR 0002).
  const lastSwapCastCol = labelledSwapCastCols.at(-1);

  const absorbedTribeSlugs =
    labelledMergedCastCols.length === 0 && lastSwapCastCol !== undefined
      ? tribeSlugsByPhase.get(lastSwapCastCol.phaseLabel)
      : undefined;

  const endsInAbsorption = absorbedTribeSlugs?.size === 1;

  if (endsInAbsorption) {
    for (const slug of absorbedTribeSlugs) {
      mergedTribeSlugs.add(slug);
    }
  }

  const swapCastCols = endsInAbsorption ? labelledSwapCastCols.slice(0, -1) : labelledSwapCastCols;

  const mergedCastCols: ReadonlyArray<CastPhaseColumnInfo> =
    endsInAbsorption && lastSwapCastCol !== undefined
      ? [{ ...lastSwapCastCol, role: "merged" }]
      : labelledMergedCastCols;

  const mutinyCastCols = castPhaseCols.filter((col) => col.role === "mutiny");

  if (originalCastCols.length !== 1) {
    issues.push(
      makeIssue(
        seasonSource,
        "inconsistent_data",
        "cast table phases",
        `Expected exactly 1 Original tribe column in cast table, found ${originalCastCols.length}`,
      ),
    );
  }

  if (mergedCastCols.length > 1) {
    issues.push(
      makeIssue(
        seasonSource,
        "inconsistent_data",
        "cast table phases",
        `Expected at most 1 Merged tribe column in cast table, found ${mergedCastCols.length}`,
      ),
    );
  }

  const orderedCastPhaseCols: ReadonlyArray<CastPhaseColumnInfo> = [
    ...originalCastCols,
    ...swapCastCols,
    ...mergedCastCols,
  ];

  const orderedSlugs: Array<string> = [];
  const seenOrderedSlugs = new Set<string>();

  for (const col of [...orderedCastPhaseCols, ...mutinyCastCols]) {
    for (const slug of tribeOrderByPhase.get(col.phaseLabel) ?? []) {
      if (!seenOrderedSlugs.has(slug)) {
        seenOrderedSlugs.add(slug);
        orderedSlugs.push(slug);
      }
    }
  }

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

  const mergedTribe: Tribe | null =
    mergedTribeSlugs.size === 1
      ? (tribeBySlug.get(Array.from(mergedTribeSlugs)[0]!) ?? null)
      : null;

  // 4. Vote table structural checks & Phase boundaries (Swaps, Mutinies, Mergatory).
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

  const gameColumns: Array<IndexedVoteColumn> = [];
  const juryColumns: Array<IndexedVoteColumn> = [];

  for (let colIndex = 0; colIndex < columns.length; colIndex++) {
    const column = columns[colIndex]!;

    if (column.isJury) {
      juryColumns.push({ colIndex, column });
    } else {
      gameColumns.push({ colIndex, column });
    }
  }

  // Detect columns whose tribe keys belong strictly to the merged Tribe (used when a vote
  // table's phase header row stops short and omits trailing Merged Tribe cells).
  const isStrictlyMergedColumn = (colIndex: number, column: VoteColumn): boolean => {
    const colSlugs = new Set<string>();

    if (column.votedOut.key !== null) {
      const key = column.votedOut.key.trim().toLowerCase();

      if (tribeBySlug.has(key)) {
        colSlugs.add(key);
      }
    }

    for (const voterRow of voters) {
      const slot = voterRow.cells[colIndex];

      if (slot === undefined) {
        continue;
      }

      for (const cell of slot) {
        if (cell.kind === "vote") {
          const key = cell.groupKey.trim().toLowerCase();

          if (tribeBySlug.has(key)) {
            colSlugs.add(key);
          }
        }
      }
    }

    return (
      colSlugs.size > 0 &&
      Array.from(colSlugs).every(
        (slug) => mergedTribeSlugs.has(slug) && !preMergeTribeSlugs.has(slug),
      )
    );
  };

  // Group consecutive non-jury columns into Phase groups (folding Mergatory into Merged).
  const phaseGroups: Array<PhaseGroup> = [];

  for (const item of gameColumns) {
    const rawLabel = item.column.phaseLabel.replace(/\s+/g, " ").trim();
    const colCell = `col ${item.column.col} (ep ${item.column.episode}) phase`;
    const lastGroup = phaseGroups.at(-1);

    let effectiveLabel: string;
    let role: "original" | "swap" | "merged" | "mutiny";

    if (rawLabel !== "" && notAPhaseOverrideByLabel.has(normalizePhaseLabel(rawLabel))) {
      recordNotAPhaseUse(rawLabel, "voteColumns");

      if (lastGroup === undefined) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            colCell,
            `notAPhase header "${rawLabel}" comes before any Phase, so its columns belong to no Phase`,
          ),
        );

        continue;
      }

      effectiveLabel = lastGroup.label;
      role = lastGroup.role;
    } else if (rawLabel !== "") {
      const isFirstPhaseGroup =
        phaseGroups.length === 0 || (phaseGroups.length === 1 && lastGroup?.label === rawLabel);

      const classified = applyMidPhaseMove(
        rawLabel,
        classifyVotePhaseLabel(rawLabel, isFirstPhaseGroup),
      );

      if (classified === "unsupported") {
        issues.push(
          makeIssue(
            votetableSource,
            "unsupported_mechanic",
            colCell,
            `Phase header "${rawLabel}" is out-of-game time (Outcasts / Post-Re-Entry) and needs a notAPhase Supplement`,
          ),
        );

        continue;
      }

      effectiveLabel = rawLabel;
      role = classified;
    } else if (isStrictlyMergedColumn(item.colIndex, item.column)) {
      effectiveLabel = "Merged";
      role = "merged";
    } else if (lastGroup !== undefined) {
      effectiveLabel = lastGroup.label;
      role = lastGroup.role;
    } else {
      issues.push(
        makeIssue(votetableSource, "missing_data", colCell, "Missing phase header label"),
      );

      continue;
    }

    if (
      lastGroup !== undefined &&
      ((role === "original" && lastGroup.role === "original") ||
        (role === "merged" && lastGroup.role === "merged") ||
        (lastGroup.role === role && lastGroup.label === effectiveLabel))
    ) {
      phaseGroups[phaseGroups.length - 1] = {
        ...lastGroup,
        columns: [...lastGroup.columns, item],
      };
    } else {
      phaseGroups.push({
        label: effectiveLabel,
        role,
        firstEpisode: item.column.episode,
        columns: [item],
      });
    }
  }

  // Separate real Phases from mid-phase Mutiny groups (ADR 0002: mutinies stay in the preceding Phase).
  const realVoteGroups: Array<Omit<PhaseGroup, "role"> & { readonly role: RealPhaseRole }> = [];

  const mutinyStartEpisodesByParentPhaseIdx = new Map<number, Array<number>>();

  for (const group of phaseGroups) {
    if (group.role === "mutiny") {
      if (realVoteGroups.length === 0) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            `phase "${group.label}"`,
            `Mutiny header "${group.label}" appeared before any Phase header`,
          ),
        );

        continue;
      }

      const parentIdx = realVoteGroups.length - 1;
      const existing = mutinyStartEpisodesByParentPhaseIdx.get(parentIdx);

      if (existing === undefined) {
        mutinyStartEpisodesByParentPhaseIdx.set(parentIdx, [group.firstEpisode]);
      } else {
        existing.push(group.firstEpisode);
      }

      continue;
    }

    realVoteGroups.push({
      label: group.label,
      role: group.role,
      firstEpisode: group.firstEpisode,
      columns: group.columns,
    });
  }

  const lastVoteGroup = realVoteGroups.at(-1);

  if (endsInAbsorption && lastVoteGroup?.role === "swap") {
    realVoteGroups[realVoteGroups.length - 1] = { ...lastVoteGroup, role: "merged" };
  }

  const phases: Array<Phase> = [];
  const phaseByCastLabel = new Map<string, Phase>();
  const phaseIndexByCastLabel = new Map<string, number>();
  const phaseStartEpisodeNumberByPhaseId = new Map<PhaseId, number>();

  const cliffhangerEpisodes = new Set(
    tables.episodes.flatMap((row) => (row.endsOnCliffhanger === true ? [row.number] : [])),
  );

  const rolesMatch =
    realVoteGroups.length === orderedCastPhaseCols.length &&
    realVoteGroups.every((group, idx) => group.role === orderedCastPhaseCols[idx]?.role);

  if (realVoteGroups.length === 0 || !rolesMatch) {
    const castSummary = orderedCastPhaseCols
      .map((col) => `${col.phaseLabel} (${col.role})`)
      .join(" › ");

    const voteSummary = realVoteGroups.map((group) => `${group.label} (${group.role})`).join(" › ");

    issues.push(
      makeIssue(
        votetableSource,
        "inconsistent_data",
        "phase header",
        `Cast table phases [${castSummary}] do not match vote table phases [${voteSummary}]`,
      ),
    );
  } else {
    for (let idx = 0; idx < realVoteGroups.length; idx++) {
      const voteGroup = realVoteGroups[idx]!;
      const castCol = orderedCastPhaseCols[idx]!;

      // A Phase is dated by its first council. When that council is the outcome the Episode before
      // left open, the Phase began there: S41 and S42 dropped their buffs in Episode 6 and held the
      // Earn the Merge council in Episode 7.
      const previousEpisode = voteGroup.firstEpisode - 1;

      const beganOnCliffhanger =
        cliffhangerEpisodes.has(previousEpisode) &&
        tables.voteTable.columns.every((column) => column.episode !== previousEpisode);

      const startEpisode = episodeByNumber.get(
        beganOnCliffhanger ? previousEpisode : voteGroup.firstEpisode,
      );

      if (startEpisode === undefined) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            `phase "${voteGroup.label}"`,
            `Phase "${voteGroup.label}" start Episode ${voteGroup.firstEpisode} does not exist in episode guide`,
          ),
        );

        continue;
      }

      const phase = Phase.make({
        id: yield* mintId(random, "phs", PhaseId),
        ordinal: idx + 1,
        kind: voteGroup.role,
        startEpisodeId: startEpisode.id,
      });

      phases.push(phase);
      phaseByCastLabel.set(castCol.phaseLabel, phase);
      phaseIndexByCastLabel.set(castCol.phaseLabel, idx);
      phaseStartEpisodeNumberByPhaseId.set(phase.id, startEpisode.number);
    }
  }

  // 5. Name resolution (ADR 0007):
  //    Step 1: link target (already resolved for cast rows and linked Voted Out cells)
  //    Step 2: Season-local alias map built from linked names
  //    Step 3: unique first name (or first name plus last initial) from the cast-table name
  //    Step 4: committed alias override
  const { aliasMap, firstNameMap } = buildSeasonNameMaps({
    castEntries: castEntries.map((entry) => ({
      target: entry.appearanceId,
      wikiPageId: entry.castaway.wikiPageId,
      castRow: entry.castRow,
      castawayName: entry.castaway.name,
    })),
    voteTable: tables.voteTable,
    normalizedPageIdByTitle,
  });

  const votedOutShortNameByAppearance = new Map<AppearanceId, string>();
  const votedOutAppearanceByColIndex = new Map<number, AppearanceId>();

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

  const aliasOverrideTargetByShortName = new Map<string, AppearanceId>(
    Array.from(aliasOverrideByShortName, ([shortKey, entry]) => [shortKey, entry.appearanceId]),
  );

  const seasonNameIndex = {
    aliasMap,
    firstNameMap,
    aliasOverrideMap: aliasOverrideTargetByShortName,
  };

  const resolveShortName = (rawName: string, cell: string): AppearanceId | null => {
    const resolution = resolveShortNameFromIndex(seasonNameIndex, rawName);

    switch (resolution.kind) {
      case "resolved":
        if (resolution.step === "override") {
          consumedAliasKeys.add(normalizeShortName(rawName));
        }

        return resolution.target;

      case "ambiguous": {
        const names = resolution.matches
          .map((id) => castEntryByAppearanceId.get(id)?.castaway.name ?? id)
          .join(", ");

        issues.push(
          makeIssue(
            votetableSource,
            "ambiguous_name",
            cell,
            resolution.step === "alias"
              ? `Short name "${rawName}" ambiguously matches multiple castaways: ${names}`
              : `Short name "${rawName}" ambiguously matches multiple castaways by cast-table name: ${names}`,
          ),
        );

        return null;
      }

      case "unresolved":
        issues.push(
          makeIssue(
            votetableSource,
            "unresolved_name",
            cell,
            `Short name "${rawName}" could not be resolved by link target, Season-local alias map, unique first name, or alias override`,
          ),
        );

        return null;
    }
  };

  const resolveCellName = (
    rawName: string,
    page: string | null,
    cell: string,
  ): AppearanceId | null =>
    page !== null ? resolveLinkedName(page, cell) : resolveShortName(rawName, cell);

  // Resolve each VoterRow to an Appearance, preserving multi-ballot slots from two-row voters
  // and empty slots from horizontally-spanned double-boot columns.
  const resolvedVoters: Array<{
    readonly rowNumber: number;
    readonly name: string;
    readonly appearanceId: AppearanceId | null;
    readonly cells: ReadonlyArray<ReadonlyArray<VoteCell>>;
  }> = [];

  const voterShortNameByAppearance = new Map<AppearanceId, string>();
  const seenVoterAppearances = new Set<AppearanceId>();

  for (const voterRow of voters) {
    const rowNumber = voterRow.rows[0]!;
    const rowCell = `row ${rowNumber} (${voterRow.name})`;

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

    const cleanedSlots: Array<ReadonlyArray<VoteCell>> = [];

    for (let colIndex = 0; colIndex < columns.length; colIndex++) {
      const column = columns[colIndex]!;
      const slot = voterRow.cells[colIndex];
      const cellLabel = `${rowCell} col ${column.col} (ep ${column.episode})`;

      if (slot === undefined) {
        issues.push(makeIssue(votetableSource, "missing_data", cellLabel, "Missing vote cell"));
        cleanedSlots.push([]);
        continue;
      }

      cleanedSlots.push(slot);
    }

    resolvedVoters.push({
      rowNumber,
      name: voterRow.name,
      appearanceId,
      cells: cleanedSlots,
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

  // 7. Tribe Memberships (Phase starts, mid-phase mutinies, and late joins from Exile).
  const resolvedVoterByAppearanceId = new Map(
    resolvedVoters.flatMap((voter) =>
      voter.appearanceId === null ? [] : ([[voter.appearanceId, voter]] as const),
    ),
  );

  const findPhaseForEpisodeNumber = (episodeNumber: number): Phase | null => {
    let matched: Phase | null = null;
    let matchedStart = -1;

    for (const phase of phases) {
      const start = phaseStartEpisodeNumberByPhaseId.get(phase.id);

      if (start !== undefined && start <= episodeNumber && start >= matchedStart) {
        matched = phase;
        matchedStart = start;
      }
    }

    return matched;
  };

  // Two Phases can share an Episode (S37's quit before the Swap). Only columns
  // in this Phase can show whether the Appearance started it on Exile.
  const detectLateJoinStartEpisode = (
    appearanceId: AppearanceId,
    phaseIndex: number,
  ): EpisodeId | null => {
    const voter = resolvedVoterByAppearanceId.get(appearanceId);

    if (voter === undefined) {
      return null;
    }

    const group = realVoteGroups[phaseIndex]!;
    const first = group.columns[0]!.colIndex;
    const end = realVoteGroups[phaseIndex + 1]?.columns[0]?.colIndex ?? columns.length;

    for (const { colIndex, column } of gameColumns) {
      if (colIndex < first || colIndex >= end) {
        continue;
      }

      const slot = voter.cells[colIndex];

      if (
        votedOutAppearanceByColIndex.get(colIndex) !== appearanceId &&
        slot !== undefined &&
        slot.length > 0 &&
        slot.every(
          (cell) => cell.kind === "status" && cell.status.trim().toLowerCase() === "exiled",
        )
      ) {
        continue;
      }

      return column.episode === group.firstEpisode
        ? null
        : (episodeByNumber.get(column.episode)?.id ?? null);
    }

    return null;
  };

  // Resolve the start Episode for each mid-phase mutiny column in the cast table.
  const mutinyStartEpisodeByCastLabel = new Map<string, Episode>();
  const consumedMutinyIndexByParent = new Map<number, number>();

  for (const mutinyCol of mutinyCastCols) {
    if (mutinyCol.parentPhaseLabel === null) {
      continue;
    }

    const parentPhase = phaseByCastLabel.get(mutinyCol.parentPhaseLabel);
    const parentPhaseIdx = phaseIndexByCastLabel.get(mutinyCol.parentPhaseLabel);

    if (parentPhase === undefined || parentPhaseIdx === undefined) {
      continue;
    }

    const phaseStartEp = phaseStartEpisodeNumberByPhaseId.get(parentPhase.id) ?? 1;
    const nextPhase = phases[parentPhaseIdx + 1];

    const nextPhaseStartEp =
      nextPhase === undefined
        ? Number.POSITIVE_INFINITY
        : (phaseStartEpisodeNumberByPhaseId.get(nextPhase.id) ?? Number.POSITIVE_INFINITY);

    const voteMutinyEpisodes = mutinyStartEpisodesByParentPhaseIdx.get(parentPhaseIdx) ?? [];
    const cursor = consumedMutinyIndexByParent.get(parentPhaseIdx) ?? 0;
    let startEpNumber: number | undefined = voteMutinyEpisodes[cursor];

    if (startEpNumber !== undefined) {
      consumedMutinyIndexByParent.set(parentPhaseIdx, cursor + 1);
    } else {
      // Fallback when the vote table does not add a separate Post-Mutiny phase header: find the
      // earliest Episode in the parent Phase where a mutineer votes with or leaves on their new Tribe.
      const mutineerNewSlugByAppearance = new Map<AppearanceId, string>();

      for (const entry of castEntries) {
        const mutinyCell = entry.castRow.tribes.find((t) => t.phaseLabel === mutinyCol.phaseLabel);

        const parentCell = entry.castRow.tribes.find(
          (t) => t.phaseLabel === mutinyCol.parentPhaseLabel,
        );

        const mutinySlug =
          mutinyCell?.status === null && mutinyCell.slug !== null
            ? mutinyCell.slug.trim().toLowerCase()
            : null;

        const parentSlug =
          parentCell?.status === null && parentCell.slug !== null
            ? parentCell.slug.trim().toLowerCase()
            : null;

        if (mutinySlug !== null && mutinySlug !== parentSlug) {
          mutineerNewSlugByAppearance.set(entry.appearanceId, mutinySlug);
        }
      }

      for (const { colIndex, column } of gameColumns) {
        if (column.episode < phaseStartEp || column.episode >= nextPhaseStartEp) {
          continue;
        }

        const votedOutApp = votedOutAppearanceByColIndex.get(colIndex);
        const voKey = column.votedOut.key?.trim().toLowerCase() ?? null;

        if (
          votedOutApp !== undefined &&
          voKey !== null &&
          mutineerNewSlugByAppearance.get(votedOutApp) === voKey
        ) {
          startEpNumber = column.episode;
          break;
        }

        let matchedVoter = false;

        for (const [appearanceId, newSlug] of mutineerNewSlugByAppearance) {
          const slot = resolvedVoterByAppearanceId.get(appearanceId)?.cells[colIndex];

          if (
            slot?.some(
              (cell) => cell.kind === "vote" && cell.groupKey.trim().toLowerCase() === newSlug,
            )
          ) {
            matchedVoter = true;
            break;
          }
        }

        if (matchedVoter) {
          startEpNumber = column.episode;
          break;
        }
      }
    }

    if (startEpNumber === undefined) {
      issues.push(
        makeIssue(
          votetableSource,
          "missing_data",
          `phase "${mutinyCol.phaseLabel}"`,
          `Could not determine start Episode for mid-phase move "${mutinyCol.phaseLabel}"`,
        ),
      );

      continue;
    }

    const startEp = episodeByNumber.get(startEpNumber);

    if (startEp === undefined) {
      issues.push(
        makeIssue(
          votetableSource,
          "inconsistent_data",
          `phase "${mutinyCol.phaseLabel}"`,
          `Mutiny start Episode ${startEpNumber} does not exist in episode guide`,
        ),
      );

      continue;
    }

    mutinyStartEpisodeByCastLabel.set(mutinyCol.phaseLabel, startEp);
  }

  const tribeMemberships: Array<TribeMembership> = [];
  const movedMembershipCountByMoveLabel = new Map<string, number>();

  for (const entry of castEntries) {
    const tribeCellByLabel = new Map(
      entry.castRow.tribes.map((tribeCell) => [tribeCell.phaseLabel, tribeCell]),
    );

    for (let idx = 0; idx < orderedCastPhaseCols.length; idx++) {
      const col = orderedCastPhaseCols[idx]!;
      const tribeCell = tribeCellByLabel.get(col.phaseLabel);

      if (tribeCell === undefined || tribeCell.status !== null || tribeCell.slug === null) {
        continue;
      }

      const phase = phaseByCastLabel.get(col.phaseLabel);
      const tribe = tribeBySlug.get(tribeCell.slug.trim().toLowerCase());

      if (phase === undefined || tribe === undefined) {
        continue;
      }

      tribeMemberships.push(
        TribeMembership.make({
          id: yield* mintId(random, "mbr", TribeMembershipId),
          appearanceId: entry.appearanceId,
          phaseId: phase.id,
          tribeId: tribe.id,
          startEpisodeId: detectLateJoinStartEpisode(entry.appearanceId, idx),
        }),
      );
    }

    for (const mutinyCol of mutinyCastCols) {
      if (mutinyCol.parentPhaseLabel === null) {
        continue;
      }

      const mutinyCell = tribeCellByLabel.get(mutinyCol.phaseLabel);
      const parentCell = tribeCellByLabel.get(mutinyCol.parentPhaseLabel);

      if (mutinyCell === undefined || mutinyCell.status !== null || mutinyCell.slug === null) {
        continue;
      }

      const mutinySlug = mutinyCell.slug.trim().toLowerCase();

      const parentSlug =
        parentCell !== undefined && parentCell.status === null && parentCell.slug !== null
          ? parentCell.slug.trim().toLowerCase()
          : null;

      if (mutinySlug === parentSlug) {
        continue;
      }

      const parentPhase = phaseByCastLabel.get(mutinyCol.parentPhaseLabel);
      const tribe = tribeBySlug.get(mutinySlug);
      const moveStartEpisode = mutinyStartEpisodeByCastLabel.get(mutinyCol.phaseLabel);

      if (parentPhase === undefined || tribe === undefined || moveStartEpisode === undefined) {
        continue;
      }

      const moveLabelKey = normalizeMoveLabel(mutinyCol.phaseLabel);

      movedMembershipCountByMoveLabel.set(
        moveLabelKey,
        (movedMembershipCountByMoveLabel.get(moveLabelKey) ?? 0) + 1,
      );

      tribeMemberships.push(
        TribeMembership.make({
          id: yield* mintId(random, "mbr", TribeMembershipId),
          appearanceId: entry.appearanceId,
          phaseId: parentPhase.id,
          tribeId: tribe.id,
          startEpisodeId: moveStartEpisode.id,
        }),
      );
    }
  }

  // 8. Tribal Councils, Revote rounds, Votes, and Exits from non-jury vote-table columns.
  // First group consecutive non-jury columns sharing a Vote-row cell (`tallyId`) into one round.
  const roundGroups: Array<RoundColumnGroup> = [];
  const closedTallyIds = new Set<string>();

  for (const item of gameColumns) {
    const colCell = `col ${item.column.col} (ep ${item.column.episode})`;
    const lastRound = roundGroups.at(-1);

    if (lastRound !== undefined && lastRound.tallyId === item.column.tallyId) {
      if (lastRound.episode !== item.column.episode) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            `${colCell} Vote`,
            `Shared Vote-row cell "${item.column.tallyId}" spans multiple Episodes (${lastRound.episode} and ${item.column.episode})`,
          ),
        );

        continue;
      }

      if (lastRound.marker !== item.column.votedOut.marker) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            `${colCell} Voted Out`,
            `Shared Vote-row cell "${item.column.tallyId}" mixes round-marker and exit columns`,
          ),
        );

        continue;
      }

      roundGroups[roundGroups.length - 1] = {
        ...lastRound,
        columns: [...lastRound.columns, item],
      };
    } else {
      if (lastRound !== undefined) {
        closedTallyIds.add(lastRound.tallyId);
      }

      if (closedTallyIds.has(item.column.tallyId)) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            `${colCell} Vote`,
            `Vote-row cell "${item.column.tallyId}" appears in non-consecutive columns`,
          ),
        );

        continue;
      }

      roundGroups.push({
        tallyId: item.column.tallyId,
        episode: item.column.episode,
        marker: item.column.votedOut.marker,
        columns: [item],
      });
    }
  }

  // Next group consecutive marker rounds (Tie / Deadlock / Null) with their concluding exit round.
  const departureEvents: Array<DepartureEvent> = [];

  // Vote-back columns sit between departure events; `beforeEventIndex` keeps their place in order.
  const voteBackEvents: Array<{
    readonly beforeEventIndex: number;
    readonly round: RoundColumnGroup;
    readonly supplement: VoteBackSupplement;
  }> = [];

  const consumedVoteBackKeys = new Set<string>();
  let pendingMarkerRounds: Array<RoundColumnGroup> = [];

  for (const round of roundGroups) {
    const firstCol = round.columns[0]!.column;
    const colCell = `col ${firstCol.col} (ep ${firstCol.episode}) Voted Out`;

    if (round.marker) {
      const markerText = firstCol.votedOut.text.trim();
      const voteBackSupplementKey = voteBackKey(round.episode, markerText);
      const voteBackSupplement = voteBackOverrideByKey.get(voteBackSupplementKey);

      if (voteBackSupplement !== undefined) {
        consumedVoteBackKeys.add(voteBackSupplementKey);
        voteBackEvents.push({
          beforeEventIndex: departureEvents.length,
          round,
          supplement: voteBackSupplement,
        });

        continue;
      }

      if (!ROUND_MARKER_RE.test(markerText)) {
        issues.push(
          makeIssue(
            votetableSource,
            /outcast/i.test(markerText) ? "unsupported_mechanic" : "inconsistent_data",
            colCell,
            `Unrecognized round marker "${markerText}" in Voted Out row (a vote-back column needs a voteBack Supplement)`,
          ),
        );

        continue;
      }

      const pendingEpisode = pendingMarkerRounds[0]?.episode;

      if (pendingEpisode !== undefined && pendingEpisode !== round.episode) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            colCell,
            `Round marker "${markerText}" in Episode ${round.episode} continues a pending council from Episode ${pendingEpisode}`,
          ),
        );

        pendingMarkerRounds = [];
      }

      pendingMarkerRounds.push(round);
      continue;
    }

    const pendingEpisode = pendingMarkerRounds[0]?.episode;

    // Only a tie's resolution can air in the next Episode. Ballots there are another council's.
    const resolvesPreviousEpisode =
      pendingEpisode !== undefined &&
      cliffhangerEpisodes.has(pendingEpisode) &&
      round.episode === pendingEpisode + 1 &&
      DEADLOCK_RESOLUTION_TALLY_RE.test(firstCol.tally.trim());

    if (
      pendingEpisode !== undefined &&
      pendingEpisode !== round.episode &&
      !resolvesPreviousEpisode
    ) {
      issues.push(
        makeIssue(
          votetableSource,
          "inconsistent_data",
          colCell,
          `Exit column in Episode ${round.episode} follows unresolved round marker(s) from Episode ${pendingEpisode}`,
        ),
      );

      pendingMarkerRounds = [];
    }

    departureEvents.push({
      episode: round.episode,
      councilEpisode: pendingMarkerRounds[0]?.episode ?? round.episode,
      rounds: [...pendingMarkerRounds, round],
    });
    pendingMarkerRounds = [];
  }

  if (pendingMarkerRounds.length > 0) {
    const firstPending = pendingMarkerRounds[0]!.columns[0]!.column;

    issues.push(
      makeIssue(
        votetableSource,
        "inconsistent_data",
        `col ${firstPending.col} (ep ${firstPending.episode}) Voted Out`,
        `Dangling round marker "${firstPending.votedOut.text}" has no concluding exit column`,
      ),
    );
  }

  const tribalCouncils: Array<TribalCouncil> = [];
  const exits: Array<Exit> = [];
  const returns: Array<Return> = [];
  // Appearances out of the game right now: added at an Exit, removed again at a Return (ADR 0006).
  const outOfGameAppearances = new Set<AppearanceId>();
  const exitCountByAppearance = new Map<AppearanceId, number>();
  const lastExitOrderByAppearance = new Map<AppearanceId, number>();
  // Appearances whose Exit from Redemption Island / the Edge of Extinction ended their Season.
  const doneAppearances = new Set<AppearanceId>();
  let exitOrder = 0;
  let councilNumber = 0;

  // Side events from the episode guide's Redemption Island / Edge of Extinction columns, never from
  // vote-table status cells (#75, ADR 0006). One group is one event: same Episode, same Day.
  interface SideEntry {
    readonly name: string;
    readonly page: string | null;
    // null for a Return.
    readonly exitKind: ExitKind | null;
    readonly returnKind: ReturnKind;
    readonly cell: string;
  }

  interface SideGroup {
    readonly episode: number;
    readonly day: number | null;
    readonly entries: Array<SideEntry>;
  }

  const pendingSideGroups: Array<SideGroup> = [];

  for (const episodeRow of tables.episodes.toSorted((left, right) => left.number - right.number)) {
    for (const departure of episodeRow.sideDepartures) {
      const cell = `ep ${episodeRow.number} side departure "${departure.names.join(", ")}"`;
      const block = departure.finish[0];

      if (block === undefined || departure.place === undefined) {
        issues.push(
          makeIssue(
            epguideSource,
            "missing_data",
            cell,
            "Side departure has no Finish or no Redemption Island / Edge of Extinction column",
          ),
        );

        continue;
      }

      const isReturn = block.events.some((event) => event.kind === "returnee");
      const isQuit = block.events.some((event) => event.kind === "quit");
      const placeKind = departure.place === "redemption_island" ? "duel" : "return_challenge";
      const exitKind: ExitKind | null = isReturn ? null : isQuit ? "quit" : placeKind;

      let group = pendingSideGroups.find(
        (candidate) => candidate.episode === episodeRow.number && candidate.day === block.day,
      );

      if (group === undefined) {
        group = { episode: episodeRow.number, day: block.day, entries: [] };
        pendingSideGroups.push(group);
      }

      for (let index = 0; index < departure.names.length; index++) {
        group.entries.push({
          name: departure.names[index]!,
          page: departure.pages[index] ?? null,
          exitKind,
          returnKind: placeKind,
          cell,
        });
      }
    }
  }

  // Same-event side Exits, then same-event Returns, each ordered by the Appearance's previous Exit
  // (ADR 0006): the source orders neither a multi-way duel's losers nor a return challenge's.
  const flushSideGroup = Effect.fn("Assemble.flushSideGroup")(function* (group: SideGroup) {
    const episode = episodeByNumber.get(group.episode);

    if (episode === undefined) {
      issues.push(
        makeIssue(
          epguideSource,
          "inconsistent_data",
          `ep ${group.episode} side departures`,
          `Side departures reference Episode ${group.episode}, which does not exist in episode guide`,
        ),
      );

      return;
    }

    const resolved: Array<{ readonly appearanceId: AppearanceId; readonly entry: SideEntry }> = [];

    for (const entry of group.entries) {
      const appearanceId =
        entry.page !== null
          ? resolveLinkedName(entry.page, entry.cell)
          : resolveShortName(entry.name, entry.cell);

      if (appearanceId === null) {
        continue;
      }

      const name = castEntryByAppearanceId.get(appearanceId)?.castaway.name ?? entry.name;

      if (!outOfGameAppearances.has(appearanceId) || doneAppearances.has(appearanceId)) {
        issues.push(
          makeIssue(
            epguideSource,
            "inconsistent_data",
            entry.cell,
            doneAppearances.has(appearanceId)
              ? `Castaway "${name}" already left ${entry.exitKind === null ? "and cannot come back" : "for good"}`
              : `Castaway "${name}" ${entry.exitKind === null ? "comes back" : "leaves Redemption Island / the Edge of Extinction"} while still in the game`,
          ),
        );

        continue;
      }

      resolved.push({ appearanceId, entry });
    }

    const byPreviousExit = (
      left: { readonly appearanceId: AppearanceId },
      right: { readonly appearanceId: AppearanceId },
    ): number =>
      (lastExitOrderByAppearance.get(left.appearanceId) ?? 0) -
      (lastExitOrderByAppearance.get(right.appearanceId) ?? 0);

    for (const { appearanceId, entry } of resolved
      .filter(({ entry }) => entry.exitKind !== null)
      .toSorted(byPreviousExit)) {
      exitOrder += 1;
      doneAppearances.add(appearanceId);
      lastExitOrderByAppearance.set(appearanceId, exitOrder);
      exits.push(
        Exit.make({
          id: yield* mintId(random, "ext", ExitId),
          appearanceId,
          order: exitOrder,
          kind: entry.exitKind!,
          episodeId: episode.id,
          day: group.day,
          tribalCouncilId: null,
        }),
      );
    }

    for (const { appearanceId, entry } of resolved
      .filter(({ entry }) => entry.exitKind === null)
      .toSorted(byPreviousExit)) {
      exitOrder += 1;
      outOfGameAppearances.delete(appearanceId);
      returns.push(
        Return.make({
          id: yield* mintId(random, "ret", ReturnId),
          appearanceId,
          order: exitOrder,
          kind: entry.returnKind,
          episodeId: episode.id,
          day: group.day,
        }),
      );
    }
  });

  // A `switched` Exit puts the castaway the episode guide names ("Switched with Laura B.") back into
  // the game in their place, right after it (S27's Day 1 switch, #47).
  const returnSwitchedPartner = Effect.fn("Assemble.returnSwitchedPartner")(function* (
    exit: Exit,
    episodeNumber: number,
  ) {
    const exitCell = `ep ${episodeNumber} switched Exit`;
    let partnerName: string | null = null;

    for (const departure of tables.episodes.find((row) => row.number === episodeNumber)
      ?.departures ?? []) {
      const partner = departure.finish
        .flatMap((block) => block.events)
        .find((finishEvent) => finishEvent.kind === "switched")?.partner;

      if (partner === undefined || partner === null) {
        continue;
      }

      const names = departure.names.map((name, index) =>
        resolveCellName(name, departure.pages[index] ?? null, exitCell),
      );

      if (names.includes(exit.appearanceId)) {
        partnerName = partner;
        break;
      }
    }

    if (partnerName === null) {
      issues.push(
        makeIssue(
          epguideSource,
          "missing_data",
          exitCell,
          `Switched Exit in Episode ${episodeNumber} has no "Switched with <name>" Finish in the episode guide`,
        ),
      );

      return;
    }

    const partnerId = resolveShortName(partnerName, `${exitCell} partner "${partnerName}"`);

    if (partnerId === null) {
      return;
    }

    if (!outOfGameAppearances.has(partnerId) || doneAppearances.has(partnerId)) {
      issues.push(
        makeIssue(
          epguideSource,
          "inconsistent_data",
          exitCell,
          `"${partnerName}" switches into the game while not out of it`,
        ),
      );

      return;
    }

    exitOrder += 1;
    outOfGameAppearances.delete(partnerId);
    returns.push(
      Return.make({
        id: yield* mintId(random, "ret", ReturnId),
        appearanceId: partnerId,
        order: exitOrder,
        kind: "switched",
        episodeId: exit.episodeId,
        day: exit.day,
      }),
    );
  });

  // Flushes side events that happened before a vote-table departure in `episode` on `day`. A side
  // event on the same Day goes after it: S40 Sandra is voted out and quits the Edge on Day 16.
  const flushSideGroupsBefore = Effect.fn("Assemble.flushSideGroupsBefore")(function* (
    episode: number,
    day: number | null,
  ) {
    while (pendingSideGroups.length > 0) {
      const next = pendingSideGroups[0]!;

      const isEarlier =
        next.episode < episode ||
        (next.episode === episode && next.day !== null && day !== null && next.day < day);

      if (!isEarlier) {
        return;
      }

      pendingSideGroups.shift();
      yield* flushSideGroup(next);
    }
  });

  interface CollectedVoteEntry {
    readonly voterAppearanceId: AppearanceId;
    readonly targets: VoteTargets;
    readonly nullified: boolean;
    readonly groupKey: string;
    readonly cellLabel: string;
  }

  for (let eventIndex = 0; eventIndex <= departureEvents.length; eventIndex++) {
    for (const voteBack of voteBackEvents) {
      if (voteBack.beforeEventIndex !== eventIndex) {
        continue;
      }

      const { round, supplement } = voteBack;
      const voteBackCell = `col ${round.columns[0]!.column.col} (ep ${round.episode}) Voted Out`;
      const lastRoundColIndex = Math.max(...round.columns.map((item) => item.colIndex));
      const participants: Array<AppearanceId> = [];
      let tableStatesReturn = false;

      for (const voter of resolvedVoters) {
        const cellsInRound = round.columns.flatMap(({ colIndex }) => voter.cells[colIndex] ?? []);

        if (
          cellsInRound.some(
            (cell) => cell.kind === "status" && RETURNED_STATUS_RE.test(cell.status.trim()),
          )
        ) {
          tableStatesReturn = true;
        }

        if (voter.appearanceId !== null && cellsInRound.some((cell) => cell.kind === "vote")) {
          participants.push(voter.appearanceId);
        }
      }

      if (tableStatesReturn) {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_redundant",
            formatSupplementKey(supplement),
            `voteBack Supplement is redundant (written against rev ${supplement.revision}): the vote table already marks a comeback in ${voteBackCell}`,
          ),
        );

        continue;
      }

      // Whoever voted at the vote-back and votes again later came back into the game.
      const comebacks = participants.filter((appearanceId) =>
        gameColumns.some(
          ({ colIndex }) =>
            colIndex > lastRoundColIndex &&
            (resolvedVoterByAppearanceId.get(appearanceId)?.cells[colIndex] ?? []).some(
              (cell) => cell.kind === "vote",
            ),
        ),
      );

      if (comebacks.length === 0) {
        issues.push(
          makeOverrideIssue(
            votetableSource,
            "override_conflict",
            formatSupplementKey(supplement),
            `voteBack Supplement conflicts with the vote table (written against rev ${supplement.revision}): nobody who voted in ${voteBackCell} votes again later`,
          ),
        );

        continue;
      }

      const returnEpisode = episodeByNumber.get(round.episode);

      if (returnEpisode === undefined) {
        continue;
      }

      // The episode guide's "Returned / Day <n>" departure cell is the only source of the Day.
      const returnDay =
        tables.episodes
          .find((episodeRow) => episodeRow.number === round.episode)
          ?.departures.flatMap((departure) => departure.finish)
          .find((block) => block.events.some((event) => event.kind === "returned"))?.day ?? null;

      // Same-event Returns follow each one's previous Exit (ADR 0006).
      const orderedComebacks = comebacks.toSorted(
        (left, right) =>
          (lastExitOrderByAppearance.get(left) ?? 0) - (lastExitOrderByAppearance.get(right) ?? 0),
      );

      for (const appearanceId of orderedComebacks) {
        if (!outOfGameAppearances.has(appearanceId)) {
          const name = castEntryByAppearanceId.get(appearanceId)?.castaway.name ?? "";

          issues.push(
            makeIssue(
              votetableSource,
              "inconsistent_data",
              voteBackCell,
              `Castaway "${name}" is voted back while still in the game`,
            ),
          );

          continue;
        }

        exitOrder += 1;
        outOfGameAppearances.delete(appearanceId);
        returns.push(
          Return.make({
            id: yield* mintId(random, "ret", ReturnId),
            appearanceId,
            order: exitOrder,
            kind: "voted_back",
            episodeId: returnEpisode.id,
            day: returnDay,
          }),
        );
      }
    }

    const event = departureEvents[eventIndex];

    if (event === undefined) {
      yield* flushSideGroupsBefore(Number.POSITIVE_INFINITY, null);
      break;
    }

    // The event's Day is its departures' Finish Day, read ahead of assembling it.
    const eventDays = event.rounds[event.rounds.length - 1]!.columns.flatMap(({ colIndex }) => {
      const appearanceId = votedOutAppearanceByColIndex.get(colIndex);

      const entry =
        appearanceId === undefined ? undefined : castEntryByAppearanceId.get(appearanceId);

      const day =
        appearanceId === undefined || entry === undefined
          ? undefined
          : entry.castRow.finish[exitCountByAppearance.get(appearanceId) ?? 0]?.day;

      return day === undefined || day === null ? [] : [day];
    });

    yield* flushSideGroupsBefore(
      event.episode,
      eventDays.length === 0 ? null : Math.min(...eventDays),
    );

    const markerRounds = event.rounds.slice(0, -1);
    const terminalRound = event.rounds[event.rounds.length - 1]!;
    const firstTerminalCol = terminalRound.columns[0]!.column;
    const eventCell = `col ${firstTerminalCol.col} (ep ${event.episode})`;
    const episode = episodeByNumber.get(event.episode);
    const councilEpisode = episodeByNumber.get(event.councilEpisode);

    if (episode === undefined) {
      issues.push(
        makeIssue(
          votetableSource,
          "inconsistent_data",
          `${eventCell} Episode`,
          `Vote table references Episode ${event.episode}, which does not exist in episode guide`,
        ),
      );
    }

    // Count Appearances still in the game right before this event (used for final-four rules).
    const inGameBeforeEvent = castEntries.length - outOfGameAppearances.size;

    const roundBallots: Array<{
      readonly round: RoundColumnGroup;
      readonly voteEntries: ReadonlyArray<CollectedVoteEntry>;
    }> = [];

    for (const round of event.rounds) {
      const roundFirstCol = round.columns[0]!.column;
      const roundCell = `col ${roundFirstCol.col} (ep ${round.episode})`;
      const voteEntries: Array<CollectedVoteEntry> = [];
      let cancelledByDeparture = false;

      for (const voter of resolvedVoters) {
        let sawAnyCellInRound = false;

        for (const { colIndex, column } of round.columns) {
          const slot = voter.cells[colIndex];
          const cellLabel = `row ${voter.rowNumber} (${voter.name}) col ${column.col} (ep ${column.episode})`;

          if (slot === undefined || slot.length === 0) {
            continue;
          }

          sawAnyCellInRound = true;

          for (const cell of slot) {
            if (
              cell.kind === "status" &&
              voter.appearanceId === votedOutAppearanceByColIndex.get(colIndex)
            ) {
              const kind = mapVoteTableStatusToExitKind(cell.status);

              if (kind === "quit" || kind === "medevac" || kind === "removed") {
                cancelledByDeparture = true;
              }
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
                targets: cell.targets,
                nullified: cell.nullified,
                groupKey: cell.groupKey,
                cellLabel,
              });
            }
          }
        }

        if (!sawAnyCellInRound) {
          issues.push(
            makeIssue(
              votetableSource,
              "missing_data",
              `row ${voter.rowNumber} (${voter.name}) ${roundCell}`,
              "Missing vote cell",
            ),
          );
        }
      }

      const roundTally = roundFirstCol.tally.trim();

      // A quit can cancel the vote after an advance ballot was cast (S45). A struck
      // ballot in a standalone "No vote" column never became a Vote at a Tribal Council.
      if (
        cancelledByDeparture &&
        markerRounds.length === 0 &&
        isNoVoteColumn(roundFirstCol) &&
        voteEntries.length > 0 &&
        voteEntries.every((entry) => entry.nullified)
      ) {
        for (const entry of voteEntries) {
          for (const target of entry.targets) {
            resolveCellName(target.name, target.page, entry.cellLabel);
          }
        }

        continue;
      }

      if (round.marker && voteEntries.length === 0) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            `${roundCell} Vote`,
            `Round marker "${roundFirstCol.votedOut.text}" has tally "${roundTally}" but contains zero ballots`,
          ),
        );
      } else if (!round.marker) {
        if (isZeroBallotTally(roundTally) && voteEntries.length > 0) {
          issues.push(
            makeIssue(
              votetableSource,
              "inconsistent_data",
              `${roundCell} Vote`,
              `Column has tally "${roundTally}" but contains ${voteEntries.length} ballot(s)`,
            ),
          );
        } else if (PLAIN_TALLY_RE.test(roundTally) && voteEntries.length === 0) {
          issues.push(
            makeIssue(
              votetableSource,
              "inconsistent_data",
              `${roundCell} Vote`,
              `Council column has tally "${roundTally}" but contains zero ballots`,
            ),
          );
        }
      }

      roundBallots.push({ round, voteEntries });
    }

    const totalBallots = roundBallots.reduce((sum, entry) => sum + entry.voteEntries.length, 0);
    const terminalBallots = roundBallots[roundBallots.length - 1]?.voteEntries.length ?? 0;
    const terminalTally = firstTerminalCol.tally.trim();

    const hasDeadlockMarker = markerRounds.some((round) =>
      /^deadlock$/i.test(round.columns[0]!.column.votedOut.text.trim()),
    );

    const hasTieMarker = markerRounds.some((round) =>
      /^tie$/i.test(round.columns[0]!.column.votedOut.text.trim()),
    );

    const isDeadlockResolutionTally = DEADLOCK_RESOLUTION_TALLY_RE.test(terminalTally);

    // Structural Exit-kind rules (#51, #71, #74), used only when Cast Finish is ambiguous "Eliminated":
    // 1. Deadlocked Revote in Seasons 4+ followed by Eliminated/Tiebreaker -> rock_draw, or
    //    fire_making at F4 (Rock Draw did not exist in Seasons 1-3, e.g. S3 Carl's trivia tiebreaker).
    // 2. Zero-ballot final-four council in Seasons 35-50 -> fire_making.
    let structuralExitKind: ExitKind | null = null;

    if (
      tables.season >= 4 &&
      markerRounds.length > 0 &&
      terminalBallots === 0 &&
      isDeadlockResolutionTally &&
      (hasDeadlockMarker || (inGameBeforeEvent === 4 && hasTieMarker))
    ) {
      structuralExitKind = inGameBeforeEvent === 4 ? "fire_making" : "rock_draw";
    } else if (
      markerRounds.length === 0 &&
      totalBallots === 0 &&
      inGameBeforeEvent === 4 &&
      terminalRound.columns.length === 1 &&
      tables.season >= 35 &&
      tables.season <= 50 &&
      isDeadlockResolutionTally
    ) {
      structuralExitKind = "fire_making";
    }

    const resolvedExits: Array<{
      readonly appearanceId: AppearanceId;
      readonly kind: ExitKind | null;
      readonly day: number | null;
      readonly colCell: string;
    }> = [];

    for (const { colIndex, column } of terminalRound.columns) {
      const colCell = `col ${column.col} (ep ${column.episode})`;

      const exitedAppearanceId =
        votedOutAppearanceByColIndex.get(colIndex) ??
        (column.votedOut.page === null
          ? resolveShortName(column.votedOut.text, `${colCell} Voted Out`)
          : null);

      if (exitedAppearanceId === null) {
        continue;
      }

      if (outOfGameAppearances.has(exitedAppearanceId)) {
        const name = castEntryByAppearanceId.get(exitedAppearanceId)?.castaway.name ?? "";

        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            `${colCell} Voted Out`,
            `Castaway "${name}" departs again with no Return since their last Exit`,
          ),
        );

        continue;
      }

      const exitIndex = exitCountByAppearance.get(exitedAppearanceId) ?? 0;

      outOfGameAppearances.add(exitedAppearanceId);
      exitCountByAppearance.set(exitedAppearanceId, exitIndex + 1);

      const exitedEntry = castEntryByAppearanceId.get(exitedAppearanceId);

      if (exitedEntry === undefined || episode === undefined) {
        continue;
      }

      const exitedVoter = resolvedVoterByAppearanceId.get(exitedAppearanceId);
      // Explicit vote-table tallies (e.g. "Past votes", "Default") are more specific than generic
      // voter-cell statuses like "Voted Out" (S2 Mitchell/Jeff, S3 Lindsey print status "Voted Out"
      // alongside tally "Past votes").
      let voteTableExitKind: ExitKind | null = mapVoteTableTallyToExitKind(column.tally);

      if (voteTableExitKind === null && exitedVoter !== undefined) {
        for (const terminalCol of terminalRound.columns) {
          const slot = exitedVoter.cells[terminalCol.colIndex] ?? [];

          for (const cell of slot) {
            if (cell.kind === "status") {
              const mapped = mapVoteTableStatusToExitKind(cell.status);

              if (mapped !== null) {
                voteTableExitKind = mapped;
                break;
              }
            }
          }

          if (voteTableExitKind !== null) {
            break;
          }
        }
      }

      // A ballot-backed Voted Out column is vote-table evidence of a voted_out Exit (unless an
      // explicit vote-table status cell, explicit tally, or structural rule already classified it).
      if (voteTableExitKind === null && structuralExitKind === null && terminalBallots > 0) {
        voteTableExitKind = "voted_out";
      }

      const { kind: exitKind, day: exitDay } = mapFinishToExitKind(
        exitedEntry.castRow,
        exitIndex,
        exitedEntry.castaway.wikiPageId,
        episode.number,
        seasonSource,
        votetableSource,
        voteTableExitKind,
        structuralExitKind,
        exitKindOverrideByKey,
        consumedExitKindKeys,
        flaggedExitKindKeys,
        issues,
      );

      resolvedExits.push({
        appearanceId: exitedAppearanceId,
        kind: exitKind,
        day: exitDay,
        colCell,
      });
    }

    if (episode === undefined || councilEpisode === undefined || resolvedExits.length === 0) {
      continue;
    }

    const isTribalCouncil =
      totalBallots > 0 ||
      resolvedExits.some(
        (exit) =>
          exit.kind === "fire_making" ||
          exit.kind === "rock_draw" ||
          exit.kind === "past_votes" ||
          exit.kind === "tiebreaker_challenge" ||
          exit.kind === "default",
      );

    if (!isTribalCouncil) {
      for (const exit of resolvedExits) {
        exitOrder += 1;
        lastExitOrderByAppearance.set(exit.appearanceId, exitOrder);

        if (exit.kind !== null) {
          const made = Exit.make({
            id: yield* mintId(random, "ext", ExitId),
            appearanceId: exit.appearanceId,
            order: exitOrder,
            kind: exit.kind,
            episodeId: episode.id,
            day: exit.day,
            tribalCouncilId: null,
          });

          exits.push(made);

          if (made.kind === "switched") {
            yield* returnSwitchedPartner(made, episode.number);
          }
        }
      }

      continue;
    }

    const nonNullDays = Array.from(
      new Set(resolvedExits.flatMap((exit) => (exit.day === null ? [] : [exit.day]))),
    );

    if (nonNullDays.length > 1) {
      issues.push(
        makeIssue(
          seasonSource,
          "inconsistent_data",
          eventCell,
          `Exits at the same Tribal Council disagree on Day (${nonNullDays.join(", ")})`,
        ),
      );
    }

    const councilDay = nonNullDays[0] ?? null;
    const attendingSlugSet = new Set<string>();

    for (const { column } of terminalRound.columns) {
      if (column.votedOut.key !== null) {
        const key = column.votedOut.key.trim().toLowerCase();

        if (tribeBySlug.has(key)) {
          attendingSlugSet.add(key);
        } else if (key !== "status" && key !== "none" && key !== "tie") {
          issues.push(
            makeIssue(
              votetableSource,
              "inconsistent_data",
              `col ${column.col} (ep ${column.episode}) Voted Out`,
              `Voted Out tribe key "${key}" does not match any Tribe in the cast table`,
            ),
          );
        }
      }
    }

    const votes: Array<Vote> = [];
    let voteRoundNumber = 0;

    for (const { voteEntries } of roundBallots) {
      if (voteEntries.length === 0) {
        continue;
      }

      voteRoundNumber += 1;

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

        const resolvedTargetIds: Array<AppearanceId> = [];
        let targetResolutionFailed = false;

        for (const target of voteEntry.targets) {
          const targetId = resolveCellName(target.name, target.page, voteEntry.cellLabel);

          if (targetId === null) {
            targetResolutionFailed = true;
          } else {
            resolvedTargetIds.push(targetId);
          }
        }

        if (targetResolutionFailed || resolvedTargetIds.length === 0) {
          continue;
        }

        if (new Set(resolvedTargetIds).size !== resolvedTargetIds.length) {
          issues.push(
            makeIssue(
              votetableSource,
              "inconsistent_data",
              voteEntry.cellLabel,
              `Pair ballot targets the same castaway twice (${voteEntry.targets.map((target) => target.name).join(" & ")})`,
            ),
          );

          continue;
        }

        votes.push(
          Vote.make({
            id: yield* mintId(random, "vot", VoteId),
            round: voteRoundNumber,
            voterId: voteEntry.voterAppearanceId,
            targetIds: resolvedTargetIds,
            nullified: voteEntry.nullified,
          }),
        );
      }
    }

    const activePhase = findPhaseForEpisodeNumber(councilEpisode.number);
    const tribeIds: Array<TribeId> = [];

    if (activePhase?.kind === "merged" && mergedTribe !== null) {
      // Mergatory, split merge councils, and zero-ballot F4 fire-making all list the merged Tribe (#51, #71).
      tribeIds.push(mergedTribe.id);
    } else {
      for (const slug of orderedSlugs) {
        if (attendingSlugSet.has(slug)) {
          const tribe = tribeBySlug.get(slug);

          if (tribe !== undefined) {
            tribeIds.push(tribe.id);
          }
        }
      }
    }

    if (tribeIds.length === 0) {
      issues.push(
        makeIssue(
          votetableSource,
          "missing_data",
          eventCell,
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
        episodeId: councilEpisode.id,
        day: councilDay,
        tribeIds,
        votes,
      }),
    );

    for (const exit of resolvedExits) {
      exitOrder += 1;
      lastExitOrderByAppearance.set(exit.appearanceId, exitOrder);

      if (exit.kind !== null) {
        const made = Exit.make({
          id: yield* mintId(random, "ext", ExitId),
          appearanceId: exit.appearanceId,
          order: exitOrder,
          kind: exit.kind,
          episodeId: episode.id,
          day: exit.day,
          tribalCouncilId: councilId,
        });

        exits.push(made);

        if (made.kind === "switched") {
          yield* returnSwitchedPartner(made, episode.number);
        }
      }
    }
  }

  // A returnee out of the game when its Phase began joins that Phase's Tribe at its Return, so the
  // membership starts in the Return's Episode (S38 Chris, S40 Natalie rejoin the merged Tribe).
  const episodeNumberById = new Map(episodes.map((episode) => [episode.id, episode.number]));

  for (let index = 0; index < tribeMemberships.length; index++) {
    const membership = tribeMemberships[index]!;

    if (membership.startEpisodeId !== null) {
      continue;
    }

    const phaseIndex = phases.findIndex((phase) => phase.id === membership.phaseId);
    const phaseStart = phaseStartEpisodeNumberByPhaseId.get(membership.phaseId);
    const nextPhase = phases[phaseIndex + 1];

    const nextPhaseStart =
      nextPhase === undefined
        ? Number.POSITIVE_INFINITY
        : (phaseStartEpisodeNumberByPhaseId.get(nextPhase.id) ?? Number.POSITIVE_INFINITY);

    if (phaseStart === undefined) {
      continue;
    }

    const timeline = [
      ...exits.flatMap((exit) =>
        exit.appearanceId === membership.appearanceId
          ? [{ order: exit.order, episodeId: exit.episodeId, isReturn: false }]
          : [],
      ),
      ...returns.flatMap((entry) =>
        entry.appearanceId === membership.appearanceId
          ? [{ order: entry.order, episodeId: entry.episodeId, isReturn: true }]
          : [],
      ),
    ].toSorted((left, right) => left.order - right.order);

    let inGame = true;

    // A Return in the Phase's first Episode (S23 Ozzy rejoins at the merge) precedes a membership
    // that starts there, so it counts as in the game at the Phase start.
    for (const item of timeline) {
      const episodeNumber = episodeNumberById.get(item.episodeId) ?? 0;

      if (episodeNumber > phaseStart || (episodeNumber === phaseStart && !item.isReturn)) {
        break;
      }

      inGame = item.isReturn;
    }

    const rejoin = timeline.find((item) => {
      const episodeNumber = episodeNumberById.get(item.episodeId) ?? 0;

      return item.isReturn && episodeNumber > phaseStart && episodeNumber < nextPhaseStart;
    });

    if (!inGame && rejoin !== undefined) {
      tribeMemberships[index] = TribeMembership.make({
        id: membership.id,
        appearanceId: membership.appearanceId,
        phaseId: membership.phaseId,
        tribeId: membership.tribeId,
        startEpisodeId: rejoin.episodeId,
      });
    }
  }

  // 9. Final Tribal Council and Jury Votes.
  let finalTribalCouncil: FinalTribalCouncil | null = null;

  // A Finish that only a Final Tribal Council can give (a Finalist's place or the Jury Vote).
  const finalistFinishBlock = (entry: CastEntry): FinishBlock | undefined =>
    entry.castRow.finish.find((block) =>
      block.events.some(
        (event) =>
          event.kind === "sole_survivor" ||
          event.kind === "runner_up" ||
          event.kind === "jury_vote",
      ),
    );

  if (juryColumns.length === 0) {
    // No Jury Vote block: the Season is still airing (#77). It has no Final Tribal Council and so
    // no Winner, and the Appearances still in the game have a blank Finish and no Exit. A Finish
    // naming a Finalist means a finished Season lost its jury block, which fails loudly.
    for (const entry of castEntries) {
      const block = finalistFinishBlock(entry);

      if (block !== undefined) {
        issues.push(
          makeIssue(
            seasonSource,
            "inconsistent_data",
            `cast row ${entry.castRow.row} (${entry.castRow.page}) Finish`,
            `Finish "${block.raw}" names a Finalist, but the vote table has no Jury Vote block`,
          ),
        );
      }
    }

    const stillInGame = castEntries.filter((entry) => entry.castRow.finish.length === 0).length;

    const unaired =
      tables.unairedEpisodes.length === 0
        ? "none"
        : tables.unairedEpisodes.map((number) => `Episode ${number}`).join(", ");

    notices.push(
      SeasonNotice.make({
        kind: "airing_season",
        page: votetableSource.page,
        revId: votetableSource.revId,
        detail: `No Jury Vote block, so the Season is airing: no Final Tribal Council or Winner, ${stillInGame} Appearance(s) still in the game, unaired Episodes dropped: ${unaired}, infobox finale date ${seasonInfobox.finaleDate ?? "(none)"} not yet aired (published as null)`,
      }),
    );
  } else {
    // A Season with a Final Tribal Council has a Finish for everyone; extract reads a blank one as
    // "still in the game", which only an airing Season has.
    for (const entry of castEntries) {
      if (entry.castRow.finish.length === 0) {
        issues.push(
          makeIssue(
            seasonSource,
            "missing_data",
            `cast row ${entry.castRow.row} (${entry.castRow.page}) Finish`,
            `Empty Finish for "${entry.castaway.name}" in a Season with a Jury Vote block`,
          ),
        );
      }
    }

    if (tables.unairedEpisodes.length > 0) {
      issues.push(
        makeIssue(
          epguideSource,
          "inconsistent_data",
          `ep ${tables.unairedEpisodes[0]}`,
          `Episode guide lists unaired Episode(s) ${tables.unairedEpisodes.join(", ")} with placeholder ("TBD") departures, but the vote table has a Jury Vote block`,
        ),
      );
    }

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

    const juryVotes: Array<JuryVote> = [];

    for (const voter of resolvedVoters) {
      const nonNullCells = juryColumns.flatMap(({ colIndex, column }) =>
        (voter.cells[colIndex] ?? []).map((cell) => ({
          cell,
          cellLabel: `row ${voter.rowNumber} (${voter.name}) col ${column.col} (jury)`,
        })),
      );

      if (nonNullCells.length === 0) {
        continue;
      }

      if (nonNullCells.every(({ cell }) => cell.kind === "jury_finalist")) {
        continue;
      }

      if (
        nonNullCells.every(
          ({ cell }) => cell.kind === "out" || cell.kind === "absent" || cell.kind === "no_vote",
        )
      ) {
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
      // verifying every spanned cell names the same single Finalist and is never nullified.
      const distinctTargets = new Set<string>();
      const distinctPages = new Set<string | null>();
      let firstVoteCell: Extract<VoteCell, { readonly kind: "vote" }> | null = null;
      let hasNullifiedJuryVote = false;
      let hasPairJuryVote = false;

      for (const { cell } of voteCells) {
        if (cell.kind === "vote") {
          if (cell.targets.length !== 1) {
            hasPairJuryVote = true;
            continue;
          }

          const target = cell.targets[0]!;

          if (firstVoteCell === null) {
            firstVoteCell = cell;
          }

          distinctTargets.add(target.name.replace(/\s+/g, " ").trim());
          distinctPages.add(target.page === null ? null : normalizeWikiTitle(target.page));

          if (cell.nullified) {
            hasNullifiedJuryVote = true;
          }
        }
      }

      if (hasPairJuryVote) {
        issues.push(
          makeIssue(
            votetableSource,
            "inconsistent_data",
            voteCells[0]!.cellLabel,
            `Jury Vote for "${voter.name}" cannot target a pair`,
          ),
        );

        continue;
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

      const firstTarget = firstVoteCell.targets[0]!;

      const finalistId = resolveCellName(
        firstTarget.name,
        firstTarget.page,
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

    // ADR 0003: Winner is stored explicitly from cast-table Finish Sole Survivor, never taken
    // from the most Jury Votes; finish_vs_jury_votes checks Finish against the Jury Vote tally.
    // A returnee's earlier Exits come first in its Finish (S38 Chris: "3rd Voted Out", then the win).
    const winnerEntries = castEntries.filter((entry) =>
      entry.castRow.finish.at(-1)?.events.some((event) => event.kind === "sole_survivor"),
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
  // When running inside runSeasonPipeline, alias Supplements not consumed in assemble are checked
  // again after the check stage so epguide-only aliases (e.g. Scout -> Caleb) count as consumed.
  const unconsumedAliasSupplements: Array<AliasSupplement> = [];

  for (const [shortKey, entry] of aliasOverrideByShortName) {
    if (!consumedAliasKeys.has(shortKey)) {
      if (deferUnusedAliasCheck) {
        unconsumedAliasSupplements.push(entry.supplement);
      } else {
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

  for (const [key, supplement] of voteBackOverrideByKey) {
    if (consumedVoteBackKeys.has(key)) {
      continue;
    }

    const unmatched = !episodeByNumber.has(supplement.episode);

    issues.push(
      makeOverrideIssue(
        votetableSource,
        unmatched ? "override_unmatched" : "override_unused",
        formatSupplementKey(supplement),
        unmatched
          ? `voteBack Supplement names Episode ${supplement.episode}, which is not in this Season (written against rev ${supplement.revision})`
          : `voteBack Supplement matched no italic "${supplement.column}" Voted Out column in Episode ${supplement.episode} (written against rev ${supplement.revision})`,
      ),
    );
  }

  for (const [key, supplement] of notAPhaseOverrideByLabel) {
    const usage = notAPhaseUsage.get(key);
    const supplementKey = formatSupplementKey(supplement);

    if (NAMED_PHASE_RE.test(supplement.phaseLabel.trim())) {
      issues.push(
        makeOverrideIssue(
          seasonSource,
          "override_conflict",
          supplementKey,
          `notAPhase Supplement conflicts with the tables (written against rev ${supplement.revision}): "${supplement.phaseLabel}" is named as a Phase`,
        ),
      );
    } else if (usage === undefined) {
      const labelInCast = tables.cast.some((castRow) =>
        castRow.tribes.some((tribeCell) => normalizePhaseLabel(tribeCell.phaseLabel) === key),
      );

      issues.push(
        makeOverrideIssue(
          seasonSource,
          labelInCast ? "override_redundant" : "override_unused",
          supplementKey,
          labelInCast
            ? `notAPhase Supplement is redundant (written against rev ${supplement.revision}): no cell under "${supplement.phaseLabel}" names a Tribe and no vote-table column sits under it`
            : `notAPhase Supplement matched no cast-table column or vote-table phase header "${supplement.phaseLabel}" (written against rev ${supplement.revision})`,
        ),
      );
    }
  }

  for (const [key, supplement] of midPhaseMoveOverrideByLabel) {
    if (flaggedMidPhaseMoveKeys.has(key)) {
      continue;
    }

    const seen = seenMidPhaseMoveKeys.has(key);

    if (!seen || (movedMembershipCountByMoveLabel.get(key) ?? 0) === 0) {
      issues.push(
        makeOverrideIssue(
          seasonSource,
          seen ? "override_conflict" : "override_unused",
          formatSupplementKey(supplement),
          seen
            ? `midPhaseMove Supplement conflicts with the tables (written against rev ${supplement.revision}): no Appearance changes Tribe in "${supplement.phaseLabel}"`
            : `midPhaseMove Supplement matched no cast-table column or vote-table phase header "${supplement.phaseLabel}" (written against rev ${supplement.revision})`,
        ),
      );
    }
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
    // An airing Season's infobox already prints the scheduled finale date; it hasn't aired (#52).
    finaleDate: finalTribalCouncil === null ? null : seasonInfobox.finaleDate,
    dayCount: seasonInfobox.dayCount,
    episodes,
    tribes,
    phases,
    appearances,
    tribeMemberships,
    tribalCouncils,
    exits,
    returns,
    finalTribalCouncil,
  });

  const castaways = castEntries.map((entry) => entry.castaway);

  return {
    assembled: AssembledSeason.make({
      castaways,
      season,
      notices,
    }),
    unconsumedAliasSupplements,
  };
});

export const assembleSeason = Effect.fn("Assemble.assembleSeason")(function* (
  input: AssembleSeasonInput,
): Effect.fn.Return<AssembledSeason, ReadonlyArray<SourceIssue>, SecureRandom.SecureRandom> {
  const { assembled } = yield* assembleSeasonCore(input, false);

  return assembled;
});

// Seam 2: pure Season pipeline — typed rows + castaway facts + overrides + ID ledger in,
// validated/derived Season or every override/assembly/ID-match/validation failure out. No I/O, no HTML.
export const runSeasonPipeline = Effect.fn("Assemble.runSeasonPipeline")(function* (
  input: AssembleSeasonInput,
): Effect.fn.Return<SeasonPipelineResult, never, SecureRandom.SecureRandom> {
  const seasonOverrides = input.overrides ?? emptySeasonOverrides;
  const corrections: Array<CorrectionOverride> = [];
  const aliasSupplements: Array<AliasSupplement> = [];
  const survivorPairings: Array<SurvivorPairingSupplement> = [];

  for (const override of seasonOverrides.overrides) {
    if (override.kind === "correction") {
      corrections.push(override);
    } else if (override.kind === "alias") {
      aliasSupplements.push(override);
    } else if (override.kind === "survivorPairing") {
      survivorPairings.push(override);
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

  const assembled = yield* assembleSeasonCore(
    {
      ...input,
      tables: corrected.success.tables,
      seasonInfobox: corrected.success.seasonInfobox,
      castawaysByPageId: corrected.success.castawaysByPageId,
      overrides: seasonOverrides,
    },
    true,
  ).pipe(Effect.result);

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
    assembled: assembled.success.assembled,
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

  const checked = yield* checkSeason({
    tables: corrected.success.tables,
    seasonInfobox: corrected.success.seasonInfobox,
    derivedSeason,
    castaways: validated.success.castaways,
    pageIdByTitle: input.pageIdByTitle,
    aliasSupplements,
    unconsumedAliasSupplements: assembled.success.unconsumedAliasSupplements,
    acknowledgements: seasonOverrides.acknowledgements,
    survivor: input.survivor,
    survivorPairings,
    castawayFactsByPageId: corrected.success.castawaysByPageId,
    ledger: input.ledger,
  });

  if (checked.issues.length > 0) {
    const [firstIssue, ...restIssues] = checked.issues;

    if (firstIssue === undefined) {
      return yield* Effect.die("checkSeason returned an empty non-empty issue list");
    }

    return SeasonPipelineResult.cases.blocked.make({
      seasonNumber: input.tables.season,
      issues: [firstIssue, ...restIssues],
    });
  }

  return SeasonPipelineResult.cases.published.make({
    season: validatedSeason,
    castaways: validated.success.castaways,
    derivedSeason,
    notices,
    survivorCheckedThroughEpisode: checked.survivorCheckedThroughEpisode,
  });
});
