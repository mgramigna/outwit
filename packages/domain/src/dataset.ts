import { JsonSchema, Schema } from "effect";
import { Season } from "./season.ts";

// Authored JSON file contract: Season facts plus optional editor `$schema` pointer.
export const AuthoredSeason = Season.pipe(
  Schema.fieldsAssign({
    $schema: Schema.optionalKey(Schema.String),
  }),
).annotate({
  title: "Outwit Season",
  description: "Authored Season-level facts for a single US Survivor season.",
});

export interface AuthoredSeason extends Schema.Schema.Type<typeof AuthoredSeason> {}

// The validated dataset. Castaways and season children are added in later tickets.
export const Dataset = Schema.Struct({
  seasons: Schema.Array(Season),
});

export interface Dataset extends Schema.Schema.Type<typeof Dataset> {}

export function seasonJsonSchema(): JsonSchema.JsonSchema {
  const document = Schema.toJsonSchemaDocument(AuthoredSeason, {
    onExcessProperty: "error",
    generateDescriptions: true,
  });

  const schema: JsonSchema.JsonSchema = {
    $schema: JsonSchema.META_SCHEMA_URI_DRAFT_2020_12,
    ...document.schema,
  };

  if (Object.keys(document.definitions).length > 0) {
    schema.$defs = document.definitions;
  }

  return schema;
}
