import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Option, Path } from "effect";
import {
  Manifests,
  ManifestsLive,
  ScraperConfig,
  SharedManifest,
  SharedManifestPage,
} from "../src/index.ts";

const pin = (pageId: number, title: string): SharedManifestPage =>
  SharedManifestPage.make({
    pageId,
    title,
    revId: pageId * 10,
    sha1: "0".repeat(40),
    revTimestamp: "2026-11-15T12:00:00Z",
  });

const withManifests = <A, E>(effect: Effect.Effect<A, E, Manifests | FileSystem.FileSystem>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "outwit-manifest-" });
      const sourcesDir = path.join(root, "sources");

      yield* fs.makeDirectory(sourcesDir);

      const layer = ManifestsLive.pipe(
        Layer.provide(
          Layer.succeed(ScraperConfig, {
            wikiBaseUrl: "https://wiki.invalid",
            dataDir: path.join(root, "data"),
            sourcesDir,
            overridesDir: path.join(root, "overrides"),
            cacheDir: path.join(root, "cache"),
            survivorCacheDir: path.join(root, "survivor"),
            seedSqlPath: path.join(root, "seed.sql"),
            reportPath: path.join(root, "report.md"),
          }),
        ),
      );

      return yield* effect.pipe(Effect.provide(layer));
    }),
  ).pipe(Effect.provide(NodeServices.layer));

describe("shared manifest redirects", () => {
  it.effect("are written sorted by title, and left out when there are none", () =>
    withManifests(
      Effect.gen(function* () {
        const manifests = yield* Manifests;
        const fs = yield* FileSystem.FileSystem;
        const castaways = [pin(1, "Jenna Lewis-Dougherty"), pin(2, "Rob Mariano")];

        yield* manifests.writeShared(SharedManifest.make({ castaways, templates: [] }));

        expect(yield* fs.readFileString(manifests.sharedPath())).not.toContain("redirects");

        yield* manifests.writeShared(
          SharedManifest.make({
            castaways,
            templates: [],
            redirects: [
              { title: "Romber", pageId: 2 },
              { title: "Jenna Lewis", pageId: 1 },
            ],
          }),
        );

        const read = yield* manifests.readShared();

        expect(Option.getOrThrow(read).redirects).toEqual([
          { title: "Jenna Lewis", pageId: 1 },
          { title: "Romber", pageId: 2 },
        ]);
      }),
    ),
  );

  it.effect("are rejected when they point at a page shared.json doesn't pin", () =>
    withManifests(
      Effect.gen(function* () {
        const manifests = yield* Manifests;

        const error = yield* manifests
          .writeShared(
            SharedManifest.make({
              castaways: [pin(1, "Jenna Lewis-Dougherty")],
              templates: [],
              redirects: [{ title: "Rob M.", pageId: 2 }],
            }),
          )
          .pipe(Effect.flip);

        expect(error.detail).toBe(
          'Redirect "Rob M." points at pageId 2, which is not a pinned castaway',
        );
      }),
    ),
  );
});
