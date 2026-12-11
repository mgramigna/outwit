import { Context, Effect, FileSystem, Layer, Option, Path, Schema } from "effect";
import { ScraperConfig } from "./config.ts";
import { ManifestError } from "./errors.ts";
import { writeFileAtomic } from "./fs-utils.ts";
import {
  SeasonManifest,
  SharedManifest,
  type SharedManifestPage,
  SharedManifestRedirect,
} from "./schema.ts";

export interface ManifestsInterface {
  readonly seasonPath: (season: number) => string;
  readonly seasonExists: (season: number) => Effect.Effect<boolean, ManifestError>;
  readonly readSeason: (season: number) => Effect.Effect<SeasonManifest, ManifestError>;
  readonly listSeasons: () => Effect.Effect<ReadonlyArray<SeasonManifest>, ManifestError>;
  readonly writeSeason: (manifest: SeasonManifest) => Effect.Effect<string, ManifestError>;
  readonly sharedPath: () => string;
  readonly sharedExists: () => Effect.Effect<boolean, ManifestError>;
  readonly readShared: () => Effect.Effect<Option.Option<SharedManifest>, ManifestError>;
  readonly writeShared: (manifest: SharedManifest) => Effect.Effect<string, ManifestError>;
}

export class Manifests extends Context.Service<Manifests, ManifestsInterface>()(
  "@outwit/scraper/Manifests",
) {}

const SeasonManifestFromJson = Schema.fromJsonString(SeasonManifest);

const SeasonManifestToPrettyJson = Schema.fromJsonString(SeasonManifest, { space: 2 });

const SharedManifestFromJson = Schema.fromJsonString(SharedManifest);

const SharedManifestToPrettyJson = Schema.fromJsonString(SharedManifest, { space: 2 });

const validateUniquePageIds = Effect.fn("Manifests.validateUniquePageIds")(function* (
  entries: ReadonlyArray<SharedManifestPage>,
  section: "castaways" | "templates",
  filePath: string,
): Effect.fn.Return<void, ManifestError> {
  const seen = new Set<number>();

  for (const entry of entries) {
    if (seen.has(entry.pageId)) {
      return yield* new ManifestError({
        path: filePath,
        operation: "validate",
        detail: `Duplicate pageId ${entry.pageId} in shared manifest "${section}"`,
      });
    }

    seen.add(entry.pageId);
  }
});

const validateRedirects = Effect.fn("Manifests.validateRedirects")(function* (
  manifest: SharedManifest,
  filePath: string,
): Effect.fn.Return<void, ManifestError> {
  const pinnedPageIds = new Set(manifest.castaways.map((entry) => entry.pageId));
  const seen = new Set<string>();

  for (const redirect of manifest.redirects ?? []) {
    if (seen.has(redirect.title)) {
      return yield* new ManifestError({
        path: filePath,
        operation: "validate",
        detail: `Duplicate title "${redirect.title}" in shared manifest "redirects"`,
      });
    }

    seen.add(redirect.title);

    if (!pinnedPageIds.has(redirect.pageId)) {
      return yield* new ManifestError({
        path: filePath,
        operation: "validate",
        detail: `Redirect "${redirect.title}" points at pageId ${redirect.pageId}, which is not a pinned castaway`,
      });
    }
  }
});

const canonicalizeSharedManifest = (manifest: SharedManifest): SharedManifest => {
  const redirects = (manifest.redirects ?? []).toSorted((a, b) =>
    a.title < b.title ? -1 : a.title > b.title ? 1 : 0,
  );

  const castaways = manifest.castaways.toSorted((a, b) => a.pageId - b.pageId);
  const templates = manifest.templates.toSorted((a, b) => a.pageId - b.pageId);

  // Left out when empty, so a corpus with no redirects keeps the shared.json it had before them.
  if (redirects.length === 0) {
    return SharedManifest.make({ castaways, templates });
  }

  return SharedManifest.make({ castaways, templates, redirects });
};

// The recorded redirects keyed by normalized title, for resolving links without the wiki.
export const redirectPageIdByTitle = (
  manifest: SharedManifest | undefined,
): ReadonlyMap<string, number> =>
  new Map((manifest?.redirects ?? []).map((redirect) => [redirect.title, redirect.pageId]));

// `existing` with `additions` laid over it (a re-resolved title takes its new page), keeping only
// redirects to pages in `pinnedPageIds`.
export const mergeRedirects = (
  existing: ReadonlyMap<string, number>,
  additions: ReadonlyMap<string, number>,
  pinnedPageIds: ReadonlySet<number>,
): ReadonlyArray<SharedManifestRedirect> =>
  Array.from(new Map([...existing, ...additions]))
    .filter(([, pageId]) => pinnedPageIds.has(pageId))
    .map(([title, pageId]) => SharedManifestRedirect.make({ title, pageId }));

export const ManifestsLive = Layer.effect(
  Manifests,
  Effect.gen(function* () {
    const config = yield* ScraperConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const seasonsDir = path.join(config.sourcesDir, "seasons");
    const sharedFilePath = path.join(config.sourcesDir, "shared.json");

    const seasonPath = (season: number): string => path.join(seasonsDir, `${season}.json`);

    const sharedPath = (): string => sharedFilePath;

    const seasonExists = Effect.fn("Manifests.seasonExists")(function* (
      season: number,
    ): Effect.fn.Return<boolean, ManifestError> {
      const target = seasonPath(season);

      return yield* fs.exists(target).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: target,
              operation: "exists",
              detail: cause.message,
              cause,
            }),
        ),
      );
    });

    const sharedExists = Effect.fn("Manifests.sharedExists")(function* (): Effect.fn.Return<
      boolean,
      ManifestError
    > {
      return yield* fs.exists(sharedFilePath).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: sharedFilePath,
              operation: "exists",
              detail: cause.message,
              cause,
            }),
        ),
      );
    });

    const readSeasonAtPath = Effect.fn("Manifests.readSeasonAtPath")(function* (
      filePath: string,
    ): Effect.fn.Return<SeasonManifest, ManifestError> {
      const content = yield* fs.readFileString(filePath).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: filePath,
              operation: "read",
              detail: cause.message,
              cause,
            }),
        ),
      );

      return yield* Schema.decodeEffect(SeasonManifestFromJson)(content).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: filePath,
              operation: "decode",
              detail: cause.message,
              cause,
            }),
        ),
      );
    });

    const readSeason = Effect.fn("Manifests.readSeason")(function* (
      season: number,
    ): Effect.fn.Return<SeasonManifest, ManifestError> {
      const target = seasonPath(season);
      const manifest = yield* readSeasonAtPath(target);

      if (manifest.season !== season) {
        return yield* new ManifestError({
          path: target,
          operation: "validate",
          detail: `Expected season ${season} in ${target}, found season ${manifest.season}`,
        });
      }

      return manifest;
    });

    const listSeasons = Effect.fn("Manifests.listSeasons")(function* (): Effect.fn.Return<
      ReadonlyArray<SeasonManifest>,
      ManifestError
    > {
      const dirExists = yield* fs.exists(seasonsDir).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: seasonsDir,
              operation: "exists",
              detail: cause.message,
              cause,
            }),
        ),
      );

      if (!dirExists) {
        return [];
      }

      const entries = yield* fs.readDirectory(seasonsDir).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: seasonsDir,
              operation: "list",
              detail: cause.message,
              cause,
            }),
        ),
      );

      const jsonFiles = entries.filter((entry) => entry.endsWith(".json")).toSorted();

      const manifests: Array<SeasonManifest> = [];

      for (const fileName of jsonFiles) {
        const filePath = path.join(seasonsDir, fileName);
        const manifest = yield* readSeasonAtPath(filePath);
        const expectedName = `${manifest.season}.json`;

        if (fileName !== expectedName) {
          return yield* new ManifestError({
            path: filePath,
            operation: "validate",
            detail: `Filename "${fileName}" does not match manifest season ${manifest.season}`,
          });
        }

        manifests.push(manifest);
      }

      return manifests.toSorted((a, b) => a.season - b.season);
    });

    const writeSeason = Effect.fn("Manifests.writeSeason")(function* (
      manifest: SeasonManifest,
    ): Effect.fn.Return<string, ManifestError> {
      const target = seasonPath(manifest.season);

      const json = yield* Schema.encodeEffect(SeasonManifestToPrettyJson)(manifest).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: target,
              operation: "encode",
              detail: cause.message,
              cause,
            }),
        ),
      );

      yield* writeFileAtomic(fs, path, target, `${json}\n`).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: target,
              operation: "write",
              detail: cause.message,
              cause,
            }),
        ),
      );

      return target;
    });

    const readShared = Effect.fn("Manifests.readShared")(function* (): Effect.fn.Return<
      Option.Option<SharedManifest>,
      ManifestError
    > {
      const exists = yield* sharedExists();

      if (!exists) {
        return Option.none();
      }

      const content = yield* fs.readFileString(sharedFilePath).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: sharedFilePath,
              operation: "read",
              detail: cause.message,
              cause,
            }),
        ),
      );

      const decoded = yield* Schema.decodeEffect(SharedManifestFromJson)(content).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: sharedFilePath,
              operation: "decode",
              detail: cause.message,
              cause,
            }),
        ),
      );

      yield* validateUniquePageIds(decoded.castaways, "castaways", sharedFilePath);
      yield* validateUniquePageIds(decoded.templates, "templates", sharedFilePath);
      yield* validateRedirects(decoded, sharedFilePath);

      return Option.some(decoded);
    });

    const writeShared = Effect.fn("Manifests.writeShared")(function* (
      manifest: SharedManifest,
    ): Effect.fn.Return<string, ManifestError> {
      yield* validateUniquePageIds(manifest.castaways, "castaways", sharedFilePath);
      yield* validateUniquePageIds(manifest.templates, "templates", sharedFilePath);
      yield* validateRedirects(manifest, sharedFilePath);

      const canonical = canonicalizeSharedManifest(manifest);

      const json = yield* Schema.encodeEffect(SharedManifestToPrettyJson)(canonical).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: sharedFilePath,
              operation: "encode",
              detail: cause.message,
              cause,
            }),
        ),
      );

      yield* writeFileAtomic(fs, path, sharedFilePath, `${json}\n`).pipe(
        Effect.mapError(
          (cause) =>
            new ManifestError({
              path: sharedFilePath,
              operation: "write",
              detail: cause.message,
              cause,
            }),
        ),
      );

      return sharedFilePath;
    });

    return Manifests.of({
      seasonPath,
      seasonExists,
      readSeason,
      listSeasons,
      writeSeason,
      sharedPath,
      sharedExists,
      readShared,
      writeShared,
    });
  }),
);
