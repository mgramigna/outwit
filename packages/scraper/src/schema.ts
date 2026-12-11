import { NonNegativeInt, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { SurvivoRSha } from "./survivor/schema.ts";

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

// The survivoR commit this Season was cross-checked against, and survivoR's last Episode of the
// Season at that commit (0 when it has none): Episodes after it were published unchecked.
export const SeasonManifestSurvivoR = Schema.Struct({
  sha: SurvivoRSha,
  checkedThroughEpisode: NonNegativeInt,
});

export interface SeasonManifestSurvivoR extends Schema.Schema.Type<typeof SeasonManifestSurvivoR> {}

export const SeasonManifest = Schema.Struct({
  season: PositiveInt,
  pages: Schema.NonEmptyArray(SeasonManifestPage),
  survivor: SeasonManifestSurvivoR,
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

// A link title that MediaWiki redirected to a pinned castaway page, recorded the first time a
// command resolves it so a rebuild never asks the wiki again. `title` is normalized
// (`normalizeWikiTitle`); the pin's own title is never recorded.
export const SharedManifestRedirect = Schema.Struct({
  title: Schema.NonEmptyString,
  pageId: PositiveInt,
});

export interface SharedManifestRedirect extends Schema.Schema.Type<typeof SharedManifestRedirect> {}

export const SharedManifest = Schema.Struct({
  castaways: Schema.Array(SharedManifestPage),
  templates: Schema.Array(SharedManifestPage),
  // Absent when there are none, so a manifest written before redirects were recorded still decodes.
  redirects: Schema.optionalKey(Schema.Array(SharedManifestRedirect)),
});

export interface SharedManifest extends Schema.Schema.Type<typeof SharedManifest> {}

export const CacheRevisionStatus = Schema.Struct({
  hasWikitext: Schema.Boolean,
  hasParsoidHtml: Schema.Boolean,
});

export interface CacheRevisionStatus extends Schema.Schema.Type<typeof CacheRevisionStatus> {}

export const CachedRevision = Schema.Struct({
  revId: PositiveInt,
  wikitext: Schema.String,
  parsoidHtml: Schema.String,
});

export interface CachedRevision extends Schema.Schema.Type<typeof CachedRevision> {}
