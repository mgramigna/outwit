import { Context, Effect, FileSystem, Layer, Path, Schema } from "effect";
import { ScraperConfig } from "./config.ts";
import { ManifestError } from "./errors.ts";
import { writeFileAtomic } from "./fs-utils.ts";
import { SeasonManifest } from "./schema.ts";

export interface ManifestsInterface {
  readonly seasonPath: (season: number) => string;
  readonly seasonExists: (season: number) => Effect.Effect<boolean, ManifestError>;
  readonly readSeason: (season: number) => Effect.Effect<SeasonManifest, ManifestError>;
  readonly listSeasons: () => Effect.Effect<ReadonlyArray<SeasonManifest>, ManifestError>;
  readonly writeSeason: (manifest: SeasonManifest) => Effect.Effect<string, ManifestError>;
}

export class Manifests extends Context.Service<Manifests, ManifestsInterface>()(
  "@outwit/scraper/Manifests",
) {}

const SeasonManifestFromJson = Schema.fromJsonString(SeasonManifest);

const SeasonManifestToPrettyJson = Schema.fromJsonString(SeasonManifest, { space: 2 });

export const ManifestsLive = Layer.effect(
  Manifests,
  Effect.gen(function* () {
    const config = yield* ScraperConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const seasonsDir = path.join(config.sourcesDir, "seasons");

    const seasonPath = (season: number): string => path.join(seasonsDir, `${season}.json`);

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

    return Manifests.of({
      seasonPath,
      seasonExists,
      readSeason,
      listSeasons,
      writeSeason,
    });
  }),
);
