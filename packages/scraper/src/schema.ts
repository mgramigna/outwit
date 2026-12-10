import { PositiveInt } from "@outwit/domain";
import { Schema } from "effect";

export const TRIBECOLOR_TITLE = "Template:Tribecolor";

export const CASTAWAY_INFOBOX_TEMPLATE = "Template:Contestant";

export const Sha1Hex = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/));

export type Sha1Hex = typeof Sha1Hex.Type;

export const PageRole = Schema.Literals(["season", "epguide", "votetable"]);

export type PageRole = typeof PageRole.Type;

export const SeasonManifestPage = Schema.Struct({
  role: PageRole,
  title: Schema.NonEmptyString,
  pageId: PositiveInt,
  revId: PositiveInt,
  sha1: Sha1Hex,
  revTimestamp: Schema.NonEmptyString,
});

export interface SeasonManifestPage extends Schema.Schema.Type<typeof SeasonManifestPage> {}

export const SeasonManifest = Schema.Struct({
  season: PositiveInt,
  pages: Schema.NonEmptyArray(SeasonManifestPage),
});

export interface SeasonManifest extends Schema.Schema.Type<typeof SeasonManifest> {}

export const SharedManifestPage = Schema.Struct({
  pageId: PositiveInt,
  title: Schema.NonEmptyString,
  revId: PositiveInt,
  sha1: Sha1Hex,
  revTimestamp: Schema.NonEmptyString,
});

export interface SharedManifestPage extends Schema.Schema.Type<typeof SharedManifestPage> {}

export const SharedManifest = Schema.Struct({
  castaways: Schema.Array(SharedManifestPage),
  templates: Schema.Array(SharedManifestPage),
});

export interface SharedManifest extends Schema.Schema.Type<typeof SharedManifest> {}

export const PageProperties = Schema.JsonObject;

export type PageProperties = typeof PageProperties.Type;

export const CacheRevisionStatus = Schema.Struct({
  hasWikitext: Schema.Boolean,
  hasParsoidHtml: Schema.Boolean,
  hasProperties: Schema.Boolean,
});

export interface CacheRevisionStatus extends Schema.Schema.Type<typeof CacheRevisionStatus> {}

export const CachedRevision = Schema.Struct({
  revId: PositiveInt,
  wikitext: Schema.String,
  parsoidHtml: Schema.String,
  properties: Schema.optionalKey(PageProperties),
});

export interface CachedRevision extends Schema.Schema.Type<typeof CachedRevision> {}
