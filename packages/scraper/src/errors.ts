import { NonNegativeInt, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { CliError } from "effect/cli";

export const WikiChallengeKind = Schema.Literals([
  "status_403",
  "status_429",
  "cf_mitigated",
  "non_json",
]);

export type WikiChallengeKind = typeof WikiChallengeKind.Type;

export class WikiChallengeError extends Schema.TaggedError<
  WikiChallengeError,
  { readonly brand: unique symbol }
>()("WikiChallengeError", {
  kind: WikiChallengeKind,
  status: Schema.Int,
  url: Schema.String,
  detail: Schema.String,
}) {
  override get [CliError.userMessage](): string {
    return `Wiki challenge/restriction (${this.kind}, HTTP ${this.status}) for ${this.url}: ${this.detail}. Aborting without retry.`;
  }
}

export const WikiTransientKind = Schema.Literals(["http_5xx", "network", "maxlag"]);

export type WikiTransientKind = typeof WikiTransientKind.Type;

export class WikiTransientError extends Schema.TaggedError<
  WikiTransientError,
  { readonly brand: unique symbol }
>()("WikiTransientError", {
  kind: WikiTransientKind,
  url: Schema.String,
  status: Schema.optionalKey(Schema.Int),
  retryAfterMs: Schema.optionalKey(NonNegativeInt),
  detail: Schema.String,
}) {
  override get [CliError.userMessage](): string {
    const statusSuffix = this.status === undefined ? "" : ` (HTTP ${this.status})`;

    return `Wiki transient failure (${this.kind}${statusSuffix}) for ${this.url}: ${this.detail}`;
  }
}

export class WikiHttpError extends Schema.TaggedError<
  WikiHttpError,
  { readonly brand: unique symbol }
>()("WikiHttpError", {
  status: Schema.Int,
  url: Schema.String,
  detail: Schema.String,
}) {
  override get [CliError.userMessage](): string {
    return `Unexpected HTTP ${this.status} from ${this.url}: ${this.detail}`;
  }
}

export class WikiApiError extends Schema.TaggedError<
  WikiApiError,
  { readonly brand: unique symbol }
>()("WikiApiError", {
  code: Schema.String,
  info: Schema.String,
  url: Schema.String,
}) {
  override get [CliError.userMessage](): string {
    return `MediaWiki API error [${this.code}] for ${this.url}: ${this.info}`;
  }
}

export class WikiDecodeError extends Schema.TaggedError<
  WikiDecodeError,
  { readonly brand: unique symbol }
>()("WikiDecodeError", {
  url: Schema.String,
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get [CliError.userMessage](): string {
    return `Failed to decode MediaWiki response from ${this.url}: ${this.detail}`;
  }
}

export class WikiPageNotFoundError extends Schema.TaggedError<
  WikiPageNotFoundError,
  { readonly brand: unique symbol }
>()("WikiPageNotFoundError", {
  requestedTitle: Schema.String,
  resolvedTitle: Schema.String,
  reason: Schema.String,
}) {
  override get [CliError.userMessage](): string {
    const redirectNote =
      this.resolvedTitle === this.requestedTitle ? "" : ` (resolved to "${this.resolvedTitle}")`;

    return `Wiki page "${this.requestedTitle}"${redirectNote} could not be resolved: ${this.reason}`;
  }
}

export class WikiRevisionNotFoundError extends Schema.TaggedError<
  WikiRevisionNotFoundError,
  { readonly brand: unique symbol }
>()("WikiRevisionNotFoundError", {
  revId: PositiveInt,
  detail: Schema.String,
}) {
  override get [CliError.userMessage](): string {
    return `Wiki revision ${this.revId} was not found: ${this.detail}`;
  }
}

export type WikiClientError =
  | WikiChallengeError
  | WikiTransientError
  | WikiHttpError
  | WikiApiError
  | WikiDecodeError
  | WikiPageNotFoundError
  | WikiRevisionNotFoundError;

export class ManifestError extends Schema.TaggedError<
  ManifestError,
  { readonly brand: unique symbol }
>()("ManifestError", {
  path: Schema.String,
  operation: Schema.String,
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get [CliError.userMessage](): string {
    return `Manifest ${this.operation} failed for ${this.path}: ${this.detail}`;
  }
}

export class SeasonManifestExistsError extends Schema.TaggedError<
  SeasonManifestExistsError,
  { readonly brand: unique symbol }
>()("SeasonManifestExistsError", {
  season: PositiveInt,
  path: Schema.String,
}) {
  override get [CliError.userMessage](): string {
    return `Season ${this.season} manifest already exists at ${this.path}`;
  }
}

export class CacheError extends Schema.TaggedError<CacheError, { readonly brand: unique symbol }>()(
  "CacheError",
  {
    revId: PositiveInt,
    operation: Schema.String,
    detail: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get [CliError.userMessage](): string {
    return `Cache ${this.operation} failed for revision ${this.revId}: ${this.detail}`;
  }
}

export class Sha1MismatchError extends Schema.TaggedError<
  Sha1MismatchError,
  { readonly brand: unique symbol }
>()("Sha1MismatchError", {
  revId: PositiveInt,
  expectedSha1: Schema.String,
  actualSha1: Schema.String,
  source: Schema.Literals(["wiki", "cache", "manifest"]),
}) {
  override get [CliError.userMessage](): string {
    return `SHA-1 mismatch for revision ${this.revId} (${this.source}): expected ${this.expectedSha1}, got ${this.actualSha1}`;
  }
}

export class HtmlParseError extends Schema.TaggedError<
  HtmlParseError,
  { readonly brand: unique symbol }
>()("HtmlParseError", {
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get [CliError.userMessage](): string {
    return `Failed to parse HTML document: ${this.detail}`;
  }
}

export const ExtractTableKind = Schema.Literals([
  "cast",
  "epguide",
  "votetable",
  "infobox",
  "tribecolor",
]);

export type ExtractTableKind = typeof ExtractTableKind.Type;

export const ExtractErrorKind = Schema.Literals([
  "html_parse",
  "table_not_found",
  "unknown_header",
  "unknown_template",
  "invalid_cell",
  "unsupported_shape",
]);

export type ExtractErrorKind = typeof ExtractErrorKind.Type;

export class ExtractError extends Schema.TaggedError<
  ExtractError,
  { readonly brand: unique symbol }
>()("ExtractError", {
  kind: ExtractErrorKind,
  table: ExtractTableKind,
  page: Schema.NonEmptyString,
  revId: PositiveInt,
  cell: Schema.NonEmptyString,
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get [CliError.userMessage](): string {
    return `Extract error [${this.kind}] in ${this.table} (${this.page} @ rev ${this.revId}, ${this.cell}): ${this.detail}`;
  }
}

export const CastawayLinkErrorKind = Schema.Literals(["missing_page", "non_castaway_page"]);

export type CastawayLinkErrorKind = typeof CastawayLinkErrorKind.Type;

export class CastawayLinkError extends Schema.TaggedError<
  CastawayLinkError,
  { readonly brand: unique symbol }
>()("CastawayLinkError", {
  kind: CastawayLinkErrorKind,
  page: Schema.NonEmptyString,
  revId: PositiveInt,
  cell: Schema.NonEmptyString,
  link: Schema.NonEmptyString,
  resolvedTitle: Schema.String,
  detail: Schema.String,
}) {
  override get [CliError.userMessage](): string {
    const redirectNote =
      this.resolvedTitle === this.link ? "" : ` (resolved to "${this.resolvedTitle}")`;

    return `Castaway link error [${this.kind}] (${this.page} @ rev ${this.revId}, ${this.cell}): link "${this.link}"${redirectNote} — ${this.detail}`;
  }
}

export class BuildIoError extends Schema.TaggedError<
  BuildIoError,
  { readonly brand: unique symbol }
>()("BuildIoError", {
  path: Schema.String,
  operation: Schema.String,
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get [CliError.userMessage](): string {
    return `Build ${this.operation} failed for ${this.path}: ${this.detail}`;
  }
}

export class LedgerError extends Schema.TaggedError<
  LedgerError,
  { readonly brand: unique symbol }
>()("LedgerError", {
  path: Schema.String,
  operation: Schema.String,
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get [CliError.userMessage](): string {
    return `Ledger ${this.operation} failed for ${this.path}: ${this.detail}`;
  }
}

export class OverrideDecodeError extends Schema.TaggedError<
  OverrideDecodeError,
  { readonly brand: unique symbol }
>()("OverrideDecodeError", {
  season: PositiveInt,
  path: Schema.String,
  key: Schema.NonEmptyString,
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get [CliError.userMessage](): string {
    return `Override decode failed for Season ${this.season} (${this.key}): ${this.detail}`;
  }
}

export class OverrideIoError extends Schema.TaggedError<
  OverrideIoError,
  { readonly brand: unique symbol }
>()("OverrideIoError", {
  season: PositiveInt,
  path: Schema.String,
  operation: Schema.String,
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get [CliError.userMessage](): string {
    return `Override ${this.operation} failed for Season ${this.season} (${this.path}): ${this.detail}`;
  }
}

export class SurvivoRClientError extends Schema.TaggedError<
  SurvivoRClientError,
  { readonly brand: unique symbol }
>()("SurvivoRClientError", {
  url: Schema.String,
  status: Schema.optionalKey(Schema.Int),
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get [CliError.userMessage](): string {
    const statusSuffix = this.status === undefined ? "" : ` (HTTP ${this.status})`;

    return `survivoR request failed${statusSuffix} for ${this.url}: ${this.detail}`;
  }
}

export class SurvivoRCacheError extends Schema.TaggedError<
  SurvivoRCacheError,
  { readonly brand: unique symbol }
>()("SurvivoRCacheError", {
  sha: Schema.String,
  table: Schema.String,
  operation: Schema.String,
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get [CliError.userMessage](): string {
    return `survivoR cache ${this.operation} failed for ${this.table} @ ${this.sha}: ${this.detail}`;
  }
}

export class SurvivoRDecodeError extends Schema.TaggedError<
  SurvivoRDecodeError,
  { readonly brand: unique symbol }
>()("SurvivoRDecodeError", {
  sha: Schema.String,
  table: Schema.String,
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get [CliError.userMessage](): string {
    return `survivoR table ${this.table} @ ${this.sha} failed to decode: ${this.detail}`;
  }
}

export type SurvivoRError = SurvivoRClientError | SurvivoRCacheError | SurvivoRDecodeError;
