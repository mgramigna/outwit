import { JsonSchema, Schema } from "effect";
import { Appearance } from "./appearance.ts";
import { Castaway } from "./castaway.ts";
import { Episode } from "./episode.ts";
import { FinalTribalCouncil } from "./final-tribal-council.ts";
import { Season } from "./season.ts";
import { Exit, Return, TribalCouncil } from "./tribal-council.ts";
import { Phase, Tribe, TribeMembership } from "./tribes.ts";

// The import contract (#14): what hand-written fixtures and, later, the scraper produce.
//
// - `castaways.json` → AuthoredCastawaysFile
// - `seasons/<number>.json` → AuthoredSeasonFile (Season facts at the top level, then everything
//   scoped to the Season). Entities never repeat `seasonId`; the file implies it.
//
// Every key is present; unknown facts are `null`. References are by prefixed ID.

const schemaPointer = { $schema: Schema.optionalKey(Schema.String) };

export const AuthoredCastawaysFile = Schema.Struct({
  ...schemaPointer,
  castaways: Schema.Array(Castaway),
}).annotate({
  title: "Outwit Castaways",
  description: "Every Castaway in the dataset.",
});

export interface AuthoredCastawaysFile extends Schema.Schema.Type<typeof AuthoredCastawaysFile> {}

// One Season and everything in it, without the editor `$schema` pointer.
export const SeasonDataset = Season.pipe(
  Schema.fieldsAssign({
    episodes: Schema.Array(Episode),
    tribes: Schema.Array(Tribe),
    phases: Schema.Array(Phase),
    appearances: Schema.Array(Appearance),
    tribeMemberships: Schema.Array(TribeMembership),
    tribalCouncils: Schema.Array(TribalCouncil),
    exits: Schema.Array(Exit),
    returns: Schema.Array(Return),
    finalTribalCouncil: Schema.NullOr(FinalTribalCouncil),
  }),
);

export interface SeasonDataset extends Schema.Schema.Type<typeof SeasonDataset> {}

export const AuthoredSeasonFile = SeasonDataset.pipe(Schema.fieldsAssign(schemaPointer)).annotate({
  title: "Outwit Season",
  description: "One US Survivor Season and everything scoped to it.",
});

export interface AuthoredSeasonFile extends Schema.Schema.Type<typeof AuthoredSeasonFile> {}

// The validated dataset: every cross-row rule in #14 holds. Seasons are sorted by number.
export const Dataset = Schema.Struct({
  castaways: Schema.Array(Castaway),
  seasons: Schema.Array(SeasonDataset),
});

export interface Dataset extends Schema.Schema.Type<typeof Dataset> {}

function toJsonSchema(schema: Schema.Top): JsonSchema.JsonSchema {
  const document = Schema.toJsonSchemaDocument(schema, {
    onExcessProperty: "error",
    generateDescriptions: true,
  });

  const result: JsonSchema.JsonSchema = {
    $schema: JsonSchema.META_SCHEMA_URI_DRAFT_2020_12,
    ...document.schema,
  };

  if (Object.keys(document.definitions).length > 0) {
    result.$defs = document.definitions;
  }

  return result;
}

// Editor autocomplete for `data/seasons/<number>.json`.
export function seasonJsonSchema(): JsonSchema.JsonSchema {
  return toJsonSchema(AuthoredSeasonFile);
}

// Editor autocomplete for `data/castaways.json`.
export function castawaysJsonSchema(): JsonSchema.JsonSchema {
  return toJsonSchema(AuthoredCastawaysFile);
}
