import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Path, Schema } from "effect";
import { TestConsole } from "effect/testing";
import { runScraperCli, SeasonManifest, type SurvivoRSha } from "../src/index.ts";
import {
  FAKE_SURVIVOR_SHA,
  type FakeSurvivoRTables,
  handleMediaWikiApi,
  ID,
  makeCliTestEnv,
  makeFakeSurvivoRClient,
  makeFakeWikiState,
  makePlainSeasonWikiPages,
  makeSurvivoRTables,
  runWithTestClock,
} from "./support/fake-wiki.ts";

const SeasonManifestFromJson = Schema.fromJsonString(SeasonManifest);
const NEXT_SURVIVOR_SHA: SurvivoRSha = "b0b1b2b3b4b5b6b7b8b9c0c1c2c3c4c5c6c7c8c9";

const readManifest = Effect.fn("Test.readManifest")(function* (sourcesDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  return yield* Schema.decodeEffect(SeasonManifestFromJson)(
    yield* fs.readFileString(path.join(sourcesDir, "seasons", "1.json")),
  );
});

const setUp = Effect.fn("Test.setUp")(function* (
  tablesBySha: Readonly<Record<string, FakeSurvivoRTables>>,
) {
  const pages = yield* makePlainSeasonWikiPages;
  const state = makeFakeWikiState({ pages });
  const survivor = yield* makeFakeSurvivoRClient({ tablesBySha });

  const env = yield* makeCliTestEnv({
    responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
    survivor,
  });

  const run = (args: ReadonlyArray<string>) =>
    runWithTestClock(
      Effect.gen(function* () {
        yield* runScraperCli(args);

        return (yield* TestConsole.logLines).map(String).join("\n");
      }).pipe(Effect.provide(env.layer)),
    );

  return { env, run };
});

describe("survivoR cross-check at the CLI seam (#69)", () => {
  it.effect(
    "add-season pins survivoR's HEAD at Episode 0; build checks against the pin, caches its tables, records and reports how far it checked, and never moves the pin",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const { env, run } = yield* setUp({ [FAKE_SURVIVOR_SHA]: makeSurvivoRTables() });

          expect(Exit.isSuccess(yield* run(["add-season", "1", "Survivor: Crestfall"]))).toBe(true);
          expect((yield* readManifest(env.sourcesDir)).survivor).toEqual({
            sha: FAKE_SURVIVOR_SHA,
            checkedThroughEpisode: 0,
          });
          expect(yield* env.survivor.calls).toEqual([{ kind: "head" }]);

          // survivoR moves on; build stays on the pinned commit.
          yield* env.survivor.setHead(NEXT_SURVIVOR_SHA);

          const build = yield* run(["build"]);

          expect(Exit.isSuccess(build)).toBe(true);

          if (Exit.isSuccess(build)) {
            expect(build.value).toContain("published");
            expect(build.value).toContain("survivoR-checked through Episode 4");
          }

          expect((yield* readManifest(env.sourcesDir)).survivor).toEqual({
            sha: FAKE_SURVIVOR_SHA,
            checkedThroughEpisode: 4,
          });

          const report = yield* fs.readFileString(env.reportPath);

          expect(report).toContain(
            `survivoR-checked through Episode 4 (survivoR @ ${FAKE_SURVIVOR_SHA})`,
          );

          const callsAfterBuild = yield* env.survivor.calls;

          expect(callsAfterBuild.filter((call) => call.kind === "head")).toHaveLength(1);
          expect(callsAfterBuild.filter((call) => call.kind === "table")).toHaveLength(8);

          for (const table of ["boot_order", "vote_history", "tribe_mapping"]) {
            expect(
              yield* fs.exists(path.join(env.survivorCacheDir, FAKE_SURVIVOR_SHA, `${table}.json`)),
            ).toBe(true);
          }

          // A second build reads survivoR from the cache.
          expect(Exit.isSuccess(yield* run(["build"]))).toBe(true);
          expect(yield* env.survivor.calls).toHaveLength(callsAfterBuild.length);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect("build blocks a Season whose facts disagree with survivoR", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const { env, run } = yield* setUp({
          [FAKE_SURVIVOR_SHA]: makeSurvivoRTables({ winnerId: ID.devon }),
        });

        expect(Exit.isSuccess(yield* run(["add-season", "1", "Survivor: Crestfall"]))).toBe(true);

        const build = yield* run(["build"]);

        expect(Exit.isSuccess(build)).toBe(true);
        expect(yield* fs.exists(path.join(env.dataDir, "seasons", "1.json"))).toBe(false);

        const report = yield* fs.readFileString(env.reportPath);

        expect(report).toContain("**[check:survivor_winner]** (`season`) Winner");
        // Row 1: the Australian Season 1 row before it was filtered out.
        expect(report).toContain(
          '**Other:** `"Devon Park"` (survivoR season_summary @ 5a1d2c3, row 1)',
        );
        // A blocked Season keeps its recorded coverage.
        expect((yield* readManifest(env.sourcesDir)).survivor.checkedThroughEpisode).toBe(0);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect(
    "build takes survivoR's finale date from its episodes table, not season_summary's ended",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // At 4e571ca, season_summary `ended` holds the next Season's finale for US Seasons 1-41.
          const { run } = yield* setUp({
            [FAKE_SURVIVOR_SHA]: makeSurvivoRTables({ summaryEnded: "2025-12-18" }),
          });

          expect(Exit.isSuccess(yield* run(["add-season", "1", "Survivor: Crestfall"]))).toBe(true);

          const build = yield* run(["build"]);

          expect(Exit.isSuccess(build)).toBe(true);

          if (Exit.isSuccess(build)) {
            expect(build.value).toContain("published");
            expect(build.value).not.toContain("survivor_finale_date");
          }
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "update moves the survivoR pin to HEAD for a Season that publishes, and fetch caches every pinned commit",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          const { env, run } = yield* setUp({
            [FAKE_SURVIVOR_SHA]: makeSurvivoRTables({ throughEpisode: 2 }),
            [NEXT_SURVIVOR_SHA]: makeSurvivoRTables(),
          });

          expect(Exit.isSuccess(yield* run(["add-season", "1", "Survivor: Crestfall"]))).toBe(true);
          expect(Exit.isSuccess(yield* run(["fetch"]))).toBe(true);
          expect(
            yield* fs.exists(path.join(env.survivorCacheDir, FAKE_SURVIVOR_SHA, "episodes.json")),
          ).toBe(true);

          expect(Exit.isSuccess(yield* run(["build"]))).toBe(true);
          expect((yield* readManifest(env.sourcesDir)).survivor).toEqual({
            sha: FAKE_SURVIVOR_SHA,
            checkedThroughEpisode: 2,
          });

          yield* env.survivor.setHead(NEXT_SURVIVOR_SHA);

          const update = yield* run(["update"]);

          expect(Exit.isSuccess(update)).toBe(true);

          if (Exit.isSuccess(update)) {
            expect(update.value).toContain("survivoR-checked through Episode 4");
          }

          expect((yield* readManifest(env.sourcesDir)).survivor).toEqual({
            sha: NEXT_SURVIVOR_SHA,
            checkedThroughEpisode: 4,
          });
          expect(
            yield* fs.exists(path.join(env.survivorCacheDir, NEXT_SURVIVOR_SHA, "episodes.json")),
          ).toBe(true);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );
});
