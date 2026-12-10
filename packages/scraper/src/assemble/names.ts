import type { CastRow, VoteTable } from "../extract/schema.ts";

const TRAILING_DISAMBIGUATION_RE = /\s*\([^)]*\)$/;
const GENERATIONAL_SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/i;
const FIRST_LETTER_RE = /\p{L}/u;

// MediaWiki canonicalizes titles by turning underscores into spaces and capitalizing the first letter.
export const normalizeWikiTitle = (title: string): string => {
  const collapsed = title.replace(/_/g, " ").replace(/\s+/g, " ").trim();

  if (collapsed.length === 0) {
    return collapsed;
  }

  return `${collapsed[0]!.toUpperCase()}${collapsed.slice(1)}`;
};

export const normalizeShortName = (name: string): string => name.replace(/\s+/g, " ").trim();

// Extracts Step 3 name-resolution keys from a cast table's printed name (ADR 0007): first name,
// plus first name with last initial ("Laura B." / "Laura B") when the name has at least two words.
export const extractCastNameCandidates = (castTableName: string): ReadonlyArray<string> => {
  const normalized = normalizeShortName(castTableName)
    .replace(TRAILING_DISAMBIGUATION_RE, "")
    .trim();

  if (normalized === "") {
    return [];
  }

  const tokens = normalized.split(" ").filter((token) => token.length > 0);

  if (tokens.length === 0) {
    return [];
  }

  const firstName = tokens[0]!;
  const candidates = new Set<string>([firstName]);

  if (tokens.length >= 2) {
    const lastIndex =
      tokens.length >= 3 && GENERATIONAL_SUFFIX_RE.test(tokens[tokens.length - 1]!)
        ? tokens.length - 2
        : tokens.length - 1;

    const lastToken = tokens[lastIndex]!;
    const initialMatch = FIRST_LETTER_RE.exec(lastToken);
    const lastInitial = initialMatch !== null ? initialMatch[0] : lastToken[0];

    if (lastInitial !== undefined) {
      candidates.add(`${firstName} ${lastInitial}.`);
      candidates.add(`${firstName} ${lastInitial}`);
    }
  }

  return Array.from(candidates);
};

// Normalizes link lookup keys (space vs underscore, leading cap) and indexes canonical Castaway titles.
export const buildNormalizedPageIdByTitle = (
  pageIdByTitle: ReadonlyMap<string, number>,
  castaways: Iterable<{ readonly wikiPageId: number; readonly name: string }>,
): ReadonlyMap<string, number> => {
  const normalized = new Map<string, number>();

  for (const [title, pageId] of pageIdByTitle) {
    normalized.set(normalizeWikiTitle(title), pageId);
  }

  for (const castaway of castaways) {
    const key = normalizeWikiTitle(castaway.name);

    if (!normalized.has(key)) {
      normalized.set(key, castaway.wikiPageId);
    }
  }

  return normalized;
};

export interface CastRowPageIndex {
  readonly castRowByPageId: ReadonlyMap<number, CastRow>;
  readonly missingPageRows: ReadonlyArray<CastRow>;
  readonly duplicatePageRows: ReadonlyArray<{
    readonly castRow: CastRow;
    readonly wikiPageId: number;
  }>;
}

export const indexCastRowsByPageId = (
  cast: ReadonlyArray<CastRow>,
  normalizedPageIdByTitle: ReadonlyMap<string, number>,
): CastRowPageIndex => {
  const castRowByPageId = new Map<number, CastRow>();
  const missingPageRows: Array<CastRow> = [];
  const duplicatePageRows: Array<{ readonly castRow: CastRow; readonly wikiPageId: number }> = [];

  for (const castRow of cast) {
    const wikiPageId = normalizedPageIdByTitle.get(normalizeWikiTitle(castRow.page));

    if (wikiPageId === undefined) {
      missingPageRows.push(castRow);
      continue;
    }

    if (castRowByPageId.has(wikiPageId)) {
      duplicatePageRows.push({ castRow, wikiPageId });
      continue;
    }

    castRowByPageId.set(wikiPageId, castRow);
  }

  return { castRowByPageId, missingPageRows, duplicatePageRows };
};

export const registerNameAlias = <T>(
  map: Map<string, Set<T>>,
  rawName: string,
  target: T,
): void => {
  const key = normalizeShortName(rawName);

  if (key.length === 0) {
    return;
  }

  const existing = map.get(key);

  if (existing === undefined) {
    map.set(key, new Set([target]));
  } else {
    existing.add(target);
  }
};

export interface SeasonNameIndex<T> {
  readonly aliasMap: ReadonlyMap<string, ReadonlySet<T>>;
  readonly firstNameMap: ReadonlyMap<string, ReadonlySet<T>>;
  readonly aliasOverrideMap: ReadonlyMap<string, T>;
}

export type ShortNameResolution<T> =
  | {
      readonly kind: "resolved";
      readonly target: T;
      readonly step: "alias" | "first_name" | "override";
    }
  | {
      readonly kind: "ambiguous";
      readonly step: "alias" | "first_name";
      readonly matches: ReadonlyArray<T>;
    }
  | { readonly kind: "unresolved" };

export interface SeasonNameMaps<T> {
  readonly aliasMap: Map<string, Set<T>>;
  readonly firstNameMap: Map<string, Set<T>>;
}

// Builds the Season-local alias map (Step 2) and cast-table first-name map (Step 3) shared by
// both assemble and check (ADR 0007 / spec story 35).
export const buildSeasonNameMaps = <T>(input: {
  readonly castEntries: ReadonlyArray<{
    readonly target: T;
    readonly wikiPageId: number;
    readonly castRow: CastRow;
    readonly castawayName: string;
  }>;
  readonly voteTable: VoteTable;
  readonly normalizedPageIdByTitle: ReadonlyMap<string, number>;
}): SeasonNameMaps<T> => {
  const aliasMap = new Map<string, Set<T>>();
  const firstNameMap = new Map<string, Set<T>>();
  const targetByPageId = new Map<number, T>();

  for (const entry of input.castEntries) {
    targetByPageId.set(entry.wikiPageId, entry.target);
    registerNameAlias(aliasMap, entry.castRow.page, entry.target);
    registerNameAlias(aliasMap, normalizeWikiTitle(entry.castRow.page), entry.target);
    registerNameAlias(aliasMap, entry.castRow.name, entry.target);
    registerNameAlias(aliasMap, entry.castawayName, entry.target);

    for (const candidate of extractCastNameCandidates(entry.castRow.name)) {
      registerNameAlias(firstNameMap, candidate, entry.target);
    }
  }

  for (const voterRow of input.voteTable.voters) {
    if (voterRow.page === null) {
      continue;
    }

    const wikiPageId = input.normalizedPageIdByTitle.get(normalizeWikiTitle(voterRow.page));

    if (wikiPageId === undefined) {
      continue;
    }

    const target = targetByPageId.get(wikiPageId);

    if (target !== undefined) {
      registerNameAlias(aliasMap, voterRow.name, target);
    }
  }

  for (const column of input.voteTable.columns) {
    if (column.votedOut.marker || column.votedOut.page === null) {
      continue;
    }

    const wikiPageId = input.normalizedPageIdByTitle.get(normalizeWikiTitle(column.votedOut.page));

    if (wikiPageId === undefined) {
      continue;
    }

    const target = targetByPageId.get(wikiPageId);

    if (target !== undefined) {
      registerNameAlias(aliasMap, column.votedOut.text, target);
    }
  }

  return { aliasMap, firstNameMap };
};

// Shared Steps 2 -> 3 -> 4 short-name resolver (ADR 0007 / spec story 35).
// Ambiguity in Step 2 (Season-local alias map) stops immediately and never falls through to Step 3 or 4.
// Ambiguity in Step 3 (cast-table first name) may be disambiguated only by an explicit Step 4 alias override.
export const resolveShortNameFromIndex = <T>(
  index: SeasonNameIndex<T>,
  rawName: string,
): ShortNameResolution<T> => {
  const key = normalizeShortName(rawName);
  const aliasMatches = index.aliasMap.get(key);

  if (aliasMatches !== undefined && aliasMatches.size > 0) {
    if (aliasMatches.size === 1) {
      return { kind: "resolved", target: Array.from(aliasMatches)[0]!, step: "alias" };
    }

    return { kind: "ambiguous", step: "alias", matches: Array.from(aliasMatches) };
  }

  const firstNameMatches = index.firstNameMap.get(key);

  if (firstNameMatches !== undefined && firstNameMatches.size === 1) {
    return { kind: "resolved", target: Array.from(firstNameMatches)[0]!, step: "first_name" };
  }

  const overrideTarget = index.aliasOverrideMap.get(key);

  if (overrideTarget !== undefined) {
    return { kind: "resolved", target: overrideTarget, step: "override" };
  }

  if (firstNameMatches !== undefined && firstNameMatches.size > 1) {
    return { kind: "ambiguous", step: "first_name", matches: Array.from(firstNameMatches) };
  }

  return { kind: "unresolved" };
};
