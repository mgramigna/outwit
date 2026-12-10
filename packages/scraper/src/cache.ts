import { Context, Effect, FileSystem, Layer, Path, Schema } from "effect";
import { ScraperConfig } from "./config.ts";
import { CacheError, Sha1MismatchError } from "./errors.ts";
import { sha1Hex, writeFileAtomic } from "./fs-utils.ts";
import { CacheRevisionStatus, PageProperties } from "./schema.ts";

export interface RevisionCacheInterface {
  readonly revisionDir: (revId: number) => string;
  readonly status: (revId: number) => Effect.Effect<CacheRevisionStatus, CacheError>;
  readonly verifyCachedWikitext: (
    revId: number,
    expectedSha1: string,
  ) => Effect.Effect<void, CacheError | Sha1MismatchError>;
  readonly readWikitext: (revId: number) => Effect.Effect<string, CacheError>;
  readonly readParsoidHtml: (revId: number) => Effect.Effect<string, CacheError>;
  readonly readProperties: (revId: number) => Effect.Effect<PageProperties, CacheError>;
  readonly writeWikitext: (
    revId: number,
    wikitext: string,
    expectedSha1: string,
  ) => Effect.Effect<void, CacheError | Sha1MismatchError>;
  readonly writeParsoidHtml: (revId: number, html: string) => Effect.Effect<void, CacheError>;
  readonly writeProperties: (
    revId: number,
    properties: PageProperties,
  ) => Effect.Effect<void, CacheError>;
}

export class RevisionCache extends Context.Service<RevisionCache, RevisionCacheInterface>()(
  "@outwit/scraper/RevisionCache",
) {}

const PagePropertiesFromJson = Schema.fromJsonString(PageProperties);

const PagePropertiesToPrettyJson = Schema.fromJsonString(PageProperties, { space: 2 });

export const RevisionCacheLive = Layer.effect(
  RevisionCache,
  Effect.gen(function* () {
    const config = yield* ScraperConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const revisionDir = (revId: number): string => path.join(config.cacheDir, String(revId));

    const wikitextPath = (revId: number): string => path.join(revisionDir(revId), "wikitext");

    const parsoidPath = (revId: number): string => path.join(revisionDir(revId), "parsoid.html");

    const propertiesPath = (revId: number): string =>
      path.join(revisionDir(revId), "properties.json");

    const exists = (revId: number, filePath: string): Effect.Effect<boolean, CacheError> =>
      fs.exists(filePath).pipe(
        Effect.mapError(
          (cause) =>
            new CacheError({
              revId,
              operation: "exists",
              detail: cause.message,
              cause,
            }),
        ),
      );

    const status = Effect.fn("RevisionCache.status")(function* (
      revId: number,
    ): Effect.fn.Return<CacheRevisionStatus, CacheError> {
      const hasWikitext = yield* exists(revId, wikitextPath(revId));
      const hasParsoidHtml = yield* exists(revId, parsoidPath(revId));
      const hasProperties = yield* exists(revId, propertiesPath(revId));

      return CacheRevisionStatus.make({
        hasWikitext,
        hasParsoidHtml,
        hasProperties,
      });
    });

    const readWikitext = Effect.fn("RevisionCache.readWikitext")(function* (
      revId: number,
    ): Effect.fn.Return<string, CacheError> {
      return yield* fs.readFileString(wikitextPath(revId)).pipe(
        Effect.mapError(
          (cause) =>
            new CacheError({
              revId,
              operation: "read-wikitext",
              detail: cause.message,
              cause,
            }),
        ),
      );
    });

    const verifyCachedWikitext = Effect.fn("RevisionCache.verifyCachedWikitext")(function* (
      revId: number,
      expectedSha1: string,
    ): Effect.fn.Return<void, CacheError | Sha1MismatchError> {
      const content = yield* readWikitext(revId);
      const actualSha1 = sha1Hex(content);
      const normalizedExpected = expectedSha1.toLowerCase();

      if (actualSha1 !== normalizedExpected) {
        return yield* new Sha1MismatchError({
          revId,
          expectedSha1: normalizedExpected,
          actualSha1,
          source: "cache",
        });
      }
    });

    const readParsoidHtml = Effect.fn("RevisionCache.readParsoidHtml")(function* (
      revId: number,
    ): Effect.fn.Return<string, CacheError> {
      return yield* fs.readFileString(parsoidPath(revId)).pipe(
        Effect.mapError(
          (cause) =>
            new CacheError({
              revId,
              operation: "read-parsoid",
              detail: cause.message,
              cause,
            }),
        ),
      );
    });

    const readProperties = Effect.fn("RevisionCache.readProperties")(function* (
      revId: number,
    ): Effect.fn.Return<PageProperties, CacheError> {
      const content = yield* fs.readFileString(propertiesPath(revId)).pipe(
        Effect.mapError(
          (cause) =>
            new CacheError({
              revId,
              operation: "read-properties",
              detail: cause.message,
              cause,
            }),
        ),
      );

      return yield* Schema.decodeEffect(PagePropertiesFromJson)(content).pipe(
        Effect.mapError(
          (cause) =>
            new CacheError({
              revId,
              operation: "decode-properties",
              detail: cause.message,
              cause,
            }),
        ),
      );
    });

    const writeWikitext = Effect.fn("RevisionCache.writeWikitext")(function* (
      revId: number,
      wikitext: string,
      expectedSha1: string,
    ): Effect.fn.Return<void, CacheError | Sha1MismatchError> {
      const actualSha1 = sha1Hex(wikitext);
      const normalizedExpected = expectedSha1.toLowerCase();

      if (actualSha1 !== normalizedExpected) {
        return yield* new Sha1MismatchError({
          revId,
          expectedSha1: normalizedExpected,
          actualSha1,
          source: "wiki",
        });
      }

      yield* writeFileAtomic(fs, path, wikitextPath(revId), wikitext).pipe(
        Effect.mapError(
          (cause) =>
            new CacheError({
              revId,
              operation: "write-wikitext",
              detail: cause.message,
              cause,
            }),
        ),
      );
    });

    const writeParsoidHtml = Effect.fn("RevisionCache.writeParsoidHtml")(function* (
      revId: number,
      html: string,
    ): Effect.fn.Return<void, CacheError> {
      yield* writeFileAtomic(fs, path, parsoidPath(revId), html).pipe(
        Effect.mapError(
          (cause) =>
            new CacheError({
              revId,
              operation: "write-parsoid",
              detail: cause.message,
              cause,
            }),
        ),
      );
    });

    const writeProperties = Effect.fn("RevisionCache.writeProperties")(function* (
      revId: number,
      properties: PageProperties,
    ): Effect.fn.Return<void, CacheError> {
      const json = yield* Schema.encodeEffect(PagePropertiesToPrettyJson)(properties).pipe(
        Effect.mapError(
          (cause) =>
            new CacheError({
              revId,
              operation: "encode-properties",
              detail: cause.message,
              cause,
            }),
        ),
      );

      yield* writeFileAtomic(fs, path, propertiesPath(revId), `${json}\n`).pipe(
        Effect.mapError(
          (cause) =>
            new CacheError({
              revId,
              operation: "write-properties",
              detail: cause.message,
              cause,
            }),
        ),
      );
    });

    return RevisionCache.of({
      revisionDir,
      status,
      verifyCachedWikitext,
      readWikitext,
      readParsoidHtml,
      readProperties,
      writeWikitext,
      writeParsoidHtml,
      writeProperties,
    });
  }),
);
