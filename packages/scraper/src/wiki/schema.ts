import { PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { PageProperties, Sha1Hex } from "../schema.ts";

export const WikiApiErrorEnvelope = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
    info: Schema.String,
  }),
});

export interface WikiApiErrorEnvelope extends Schema.Schema.Type<typeof WikiApiErrorEnvelope> {}

const TitleMapping = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
});

const MetadataRevision = Schema.Struct({
  revid: PositiveInt,
  timestamp: Schema.NonEmptyString,
  sha1: Schema.NonEmptyString,
});

const MetadataTemplate = Schema.Struct({
  ns: Schema.Int,
  title: Schema.NonEmptyString,
});

const MetadataPage = Schema.Struct({
  pageid: Schema.optionalKey(PositiveInt),
  ns: Schema.optionalKey(Schema.Int),
  title: Schema.optionalKey(Schema.String),
  missing: Schema.optionalKey(Schema.Boolean),
  invalid: Schema.optionalKey(Schema.Boolean),
  invalidreason: Schema.optionalKey(Schema.String),
  lastrevid: Schema.optionalKey(PositiveInt),
  revisions: Schema.optionalKey(Schema.Array(MetadataRevision)),
  templates: Schema.optionalKey(Schema.Array(MetadataTemplate)),
});

export const WikiQueryMetadataResponse = Schema.Struct({
  continue: Schema.optionalKey(Schema.JsonObject),
  query: Schema.Struct({
    normalized: Schema.optionalKey(Schema.Array(TitleMapping)),
    redirects: Schema.optionalKey(Schema.Array(TitleMapping)),
    pages: Schema.Array(MetadataPage),
  }),
});

export interface WikiQueryMetadataResponse extends Schema.Schema.Type<
  typeof WikiQueryMetadataResponse
> {}

const WikitextSlot = Schema.Struct({
  content: Schema.optionalKey(Schema.String),
  texthidden: Schema.optionalKey(Schema.Boolean),
});

const WikitextRevision = Schema.Struct({
  revid: PositiveInt,
  timestamp: Schema.NonEmptyString,
  sha1: Schema.NonEmptyString,
  slots: Schema.Struct({
    main: WikitextSlot,
  }),
});

const WikitextPage = Schema.Struct({
  pageid: PositiveInt,
  title: Schema.NonEmptyString,
  revisions: Schema.Array(WikitextRevision),
});

export const WikiQueryWikitextResponse = Schema.Struct({
  query: Schema.Struct({
    pages: Schema.optionalKey(Schema.Array(WikitextPage)),
  }),
});

export interface WikiQueryWikitextResponse extends Schema.Schema.Type<
  typeof WikiQueryWikitextResponse
> {}

export const WikiParseResponse = Schema.Struct({
  parse: Schema.Struct({
    title: Schema.NonEmptyString,
    pageid: PositiveInt,
    revid: PositiveInt,
    text: Schema.String,
    properties: Schema.optionalKey(PageProperties),
  }),
});

export interface WikiParseResponse extends Schema.Schema.Type<typeof WikiParseResponse> {}

export const ResolvedPageRevision = Schema.Struct({
  requestedTitle: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  pageId: PositiveInt,
  ns: Schema.optionalKey(Schema.Int),
  revId: PositiveInt,
  sha1: Sha1Hex,
  revTimestamp: Schema.NonEmptyString,
  templates: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
});

export interface ResolvedPageRevision extends Schema.Schema.Type<typeof ResolvedPageRevision> {}

export const RevisionWikitext = Schema.Struct({
  revId: PositiveInt,
  pageId: PositiveInt,
  title: Schema.NonEmptyString,
  sha1: Sha1Hex,
  revTimestamp: Schema.NonEmptyString,
  wikitext: Schema.String,
});

export interface RevisionWikitext extends Schema.Schema.Type<typeof RevisionWikitext> {}

export const ParsedRevision = Schema.Struct({
  revId: PositiveInt,
  pageId: PositiveInt,
  title: Schema.NonEmptyString,
  parsoidHtml: Schema.String,
  properties: Schema.optionalKey(PageProperties),
});

export interface ParsedRevision extends Schema.Schema.Type<typeof ParsedRevision> {}

export const FoundPageLatestRevision = Schema.Struct({
  status: Schema.tag("found"),
  pageId: PositiveInt,
  title: Schema.NonEmptyString,
  ns: Schema.optionalKey(Schema.Int),
  lastRevId: PositiveInt,
  revId: PositiveInt,
  sha1: Sha1Hex,
  revTimestamp: Schema.NonEmptyString,
  templates: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
});

export interface FoundPageLatestRevision extends Schema.Schema.Type<
  typeof FoundPageLatestRevision
> {}

export const MissingPageLatestRevision = Schema.Struct({
  status: Schema.tag("missing"),
  pageId: PositiveInt,
  reason: Schema.String,
});

export interface MissingPageLatestRevision extends Schema.Schema.Type<
  typeof MissingPageLatestRevision
> {}

export const PageLatestRevision = Schema.Union([
  FoundPageLatestRevision,
  MissingPageLatestRevision,
]).pipe(Schema.toTaggedUnion("status"));

export type PageLatestRevision = typeof PageLatestRevision.Type;
