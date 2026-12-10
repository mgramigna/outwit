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
  "ret",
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

export const CastawayId = prefixedId("cst").pipe(Schema.brand("CastawayId"));

export type CastawayId = typeof CastawayId.Type;

export const AppearanceId = prefixedId("apr").pipe(Schema.brand("AppearanceId"));

export type AppearanceId = typeof AppearanceId.Type;

export const EpisodeId = prefixedId("epi").pipe(Schema.brand("EpisodeId"));

export type EpisodeId = typeof EpisodeId.Type;

export const TribeId = prefixedId("trb").pipe(Schema.brand("TribeId"));

export type TribeId = typeof TribeId.Type;

export const PhaseId = prefixedId("phs").pipe(Schema.brand("PhaseId"));

export type PhaseId = typeof PhaseId.Type;

export const TribeMembershipId = prefixedId("mbr").pipe(Schema.brand("TribeMembershipId"));

export type TribeMembershipId = typeof TribeMembershipId.Type;

export const TribalCouncilId = prefixedId("tc").pipe(Schema.brand("TribalCouncilId"));

export type TribalCouncilId = typeof TribalCouncilId.Type;

export const VoteId = prefixedId("vot").pipe(Schema.brand("VoteId"));

export type VoteId = typeof VoteId.Type;

export const ExitId = prefixedId("ext").pipe(Schema.brand("ExitId"));

export type ExitId = typeof ExitId.Type;

export const ReturnId = prefixedId("ret").pipe(Schema.brand("ReturnId"));

export type ReturnId = typeof ReturnId.Type;

export const FinalTribalCouncilId = prefixedId("ftc").pipe(Schema.brand("FinalTribalCouncilId"));

export type FinalTribalCouncilId = typeof FinalTribalCouncilId.Type;

export const JuryVoteId = prefixedId("jvt").pipe(Schema.brand("JuryVoteId"));

export type JuryVoteId = typeof JuryVoteId.Type;
