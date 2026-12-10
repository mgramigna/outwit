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
