import { Schema } from "effect";

// Crockford base32 ULID: 26 characters, uppercase, first character 0-7 (ADR 0001).
const ULID = "[0-7][0-9A-HJKMNP-TV-Z]{25}";

export const ID_PREFIXES = [
  "szn",
  "cst",
  "apr",
  "epi",
  "trb",
  "phs",
  "mbr",
  "tc",
  "vot",
  "ext",
  "ftc",
  "jvt",
] as const;

export type IdPrefix = (typeof ID_PREFIXES)[number];

const ID_PREFIX_SET: ReadonlySet<string> = new Set(ID_PREFIXES);

export function isIdPrefix(value: string): value is IdPrefix {
  return ID_PREFIX_SET.has(value);
}

const prefixedId = (prefix: IdPrefix) => {
  const pattern = `^${prefix}_${ULID}$`;

  return Schema.String.check(
    Schema.isPattern(new RegExp(pattern), {
      expected: `a ${prefix}_ ID (${prefix}_ followed by an uppercase ULID)`,
      toJsonSchema: () => ({ pattern }),
    }),
  );
};

export const SeasonId = prefixedId("szn").pipe(Schema.brand("SeasonId"));

export type SeasonId = typeof SeasonId.Type;
