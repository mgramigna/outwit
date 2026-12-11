import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Path, Schema } from "effect";
import { TestConsole } from "effect/testing";
import { runScraperCli, SeasonManifest, type SurvivoRSha } from "../src/index.ts";
import {
  FAKE_SURVIVOR_SHA,
  type FakePageSpec,
  type FakeSurvivoRTables,
  handleMediaWikiApi,
  makeCastawayPage,
  makeCliTestEnv,
  makeFakeSurvivoRClient,
  makeFakeWikiState,
  makeTribecolorPage,
  runWithTestClock,
} from "./support/fake-wiki.ts";

const SeasonManifestFromJson = Schema.fromJsonString(SeasonManifest);
const FIXTURES_DIR = new URL("./fixtures", import.meta.url).pathname;
const NEXT_SURVIVOR_SHA: SurvivoRSha = "b0b1b2b3b4b5b6b7b8b9c0c1c2c3c4c5c6c7c8c9";

// Season 1 "Crestfall" on the fake wiki: the plain Season (see support/plain-season.ts).
const makePlainSeasonWikiPages = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const fixture = (dir: string) =>
    fs.readFileString(path.join(FIXTURES_DIR, dir, "plain-season.html"));

  const castHtml = yield* fixture("cast");
  const epguideHtml = yield* fixture("epguide");
  const votetableHtml = yield* fixture("votetable");

  const castawayPages = [
    ["Caleb Stone", "April 12, 1983 (1983-04-12)"],
    ["Nadia Reid", undefined],
    ["Owen Brooks", "July 19, 1990 (1990-07-19)"],
    ["Tessa Cole", "January 25, 1998 (1998-01-25)"],
    ["Devon Park", "November 3, 1994 (1994-11-03)"],
    ["Maya Lin", "August 30, 1992 (1992-08-30)"],
  ].map(([title, birthDateHtml], index) =>
    makeCastawayPage({
      title: title!,
      pageId: 10101 + index,
      revId: 101001 + index,
      birthDateHtml,
    }),
  );

  const seasonPages: ReadonlyArray<FakePageSpec> = [
    {
      title: "Survivor: Crestfall",
      pageId: 10001,
      ns: 0,
      revId: 100001,
      revTimestamp: "2026-11-15T12:00:00Z",
      wikitext: "== Castaways ==\nCrestfall cast",
      parsoidHtml: castHtml,
      infobox: {
        location: "Coral Atoll, Veridia",
        filmingdates: "March 1 – March 16, 2025",
        seasonrun: "May 1 – May 22, 2025",
        days: "16",
      },
    },
    {
      title: "Template:S1epguide",
      pageId: 10002,
      ns: 10,
      revId: 100002,
      revTimestamp: "2026-11-15T12:05:00Z",
      wikitext: '{| class="wikitable"\n|-\n! Episode 1\n|}',
      parsoidHtml: epguideHtml,
    },
    {
      title: "Template:S1votetable",
      pageId: 10003,
      ns: 10,
      revId: 100003,
      revTimestamp: "2026-11-15T12:10:00Z",
      wikitext: '{| class="wikitable vote-hover"\n|-\n! Vote 1\n|}',
      parsoidHtml: votetableHtml,
    },
  ];

  return [...seasonPages, ...castawayPages, makeTribecolorPage()];
});

const ID = {
  caleb: "US0101",
  nadia: "US0102",
  owen: "US0103",
  tessa: "US0104",
  devon: "US0105",
  maya: "US0106",
} as const;

// survivoR's raw tables for Season 1, as its JSON export has them, agreeing with the wiki. Rows
// from other versions (and an Australian namesake) must be filtered out before the check.
const makeSurvivoRTables = (options?: {
  readonly winnerId?: string | undefined;
  readonly throughEpisode?: number | undefined;
  readonly summaryEnded?: string | undefined;
}): FakeSurvivoRTables => {
  const through = options?.throughEpisode ?? 4;
  const us = { version: "US", season: 1 };

  const cast: ReadonlyArray<readonly [string, string, string, string | null]> = [
    [ID.caleb, "Caleb Stone", "Caleb", "1983-04-12"],
    [ID.nadia, "Nadia Reid", "Nadia", null],
    [ID.owen, "Owen Brooks", "Owen", "1990-07-19"],
    [ID.tessa, "Tessa Cole", "Tessa", "1998-01-25"],
    [ID.devon, "Devon Park", "Devon", "1994-11-03"],
    [ID.maya, "Maya Lin", "Maya", "1992-08-30"],
  ];

  const ballot = (voter: string, target: string, order: number, episode: number) => ({
    ...us,
    episode,
    castaway_id: voter,
    vote_id: target,
    vote_order: 1,
    nullified: false,
    order,
  });

  const tribe = (castawayId: string, episode: number, name: string, status: string) => ({
    ...us,
    episode,
    castaway_id: castawayId,
    tribe: name,
    tribe_status: status,
  });

  const boots = [
    { ...us, castaway_id: ID.caleb, order: 1, episode: 1, day: 3, result: "1st voted out" },
    { ...us, castaway_id: ID.nadia, order: 2, episode: 2, day: 6, result: "Medically evacuated" },
    { ...us, castaway_id: ID.owen, order: 3, episode: 3, day: 12, result: "2nd voted out" },
    { ...us, castaway_id: ID.tessa, order: 4, episode: 4, day: 15, result: "3rd voted out" },
    { ...us, castaway_id: ID.devon, order: 5, episode: 4, day: 16, result: "Runner-up" },
    { ...us, castaway_id: ID.maya, order: 6, episode: 4, day: 16, result: "Sole Survivor" },
  ];

  const ballots = [
    ballot(ID.maya, ID.caleb, 1, 1),
    ballot(ID.owen, ID.caleb, 1, 1),
    ballot(ID.caleb, ID.owen, 1, 1),
    ballot(ID.maya, ID.owen, 3, 3),
    ballot(ID.devon, ID.owen, 3, 3),
    ballot(ID.tessa, ID.owen, 3, 3),
    { ...ballot(ID.owen, ID.maya, 3, 3), nullified: true },
    ballot(ID.maya, ID.tessa, 4, 4),
    ballot(ID.devon, ID.tessa, 4, 4),
  ];

  const tribes = [
    ...[1, 2].flatMap((episode) => [
      tribe(ID.caleb, episode, "Kestrel", "Original"),
      tribe(ID.owen, episode, "Kestrel", "Original"),
      tribe(ID.maya, episode, "Kestrel", "Original"),
      tribe(ID.nadia, episode, "Osprey", "Original"),
      tribe(ID.tessa, episode, "Osprey", "Original"),
      tribe(ID.devon, episode, "Osprey", "Original"),
    ]),
    ...[ID.owen, ID.tessa, ID.devon, ID.maya].map((id) => tribe(id, 3, "Vespera", "Merged")),
    ...[ID.tessa, ID.devon, ID.maya].map((id) => tribe(id, 4, "Vespera", "Merged")),
  ];

  const episodes = [
    ["First Tide", "2025-05-01"],
    ["Broken Compass", "2025-05-08"],
    ["High Water", "2025-05-15"],
    ["Crestfall", "2025-05-22"],
  ] as const;

  // Until the finale airs, survivoR has no Winner or end date (R's NA: the keys are omitted).
  const summary =
    through >= 4
      ? {
          ...us,
          n_cast: 6,
          winner_id: options?.winnerId ?? ID.maya,
          premiered: "2025-05-01",
          ended: options?.summaryEnded ?? "2025-05-22",
        }
      : { ...us, n_cast: 6, premiered: "2025-05-01" };

  return {
    season_summary: [
      { version: "AU", season: 1, n_cast: 24, winner_id: "AU0001", premiered: "2016-08-21" },
      summary,
    ],
    episodes: [
      ...episodes.slice(0, through).map(([title, airDate], index) => ({
        ...us,
        episode: index + 1,
        episode_title: title,
        episode_date: airDate,
        episode_label: index === 3 ? "Finale" : `Ep ${index + 1}`,
      })),
      ...(through >= 4
        ? [{ ...us, episode: 5, episode_title: "Reunion", episode_label: "Reunion" }]
        : []),
    ],
    castaways: [
      {
        version: "AU",
        season: 1,
        castaway_id: "AU0101",
        full_name: "Caleb Stone",
        castaway: "Caleb",
      },
      ...cast.map(([castaway_id, full_name, castaway]) => ({
        ...us,
        castaway_id,
        full_name,
        castaway,
      })),
    ],
    castaway_details: [
      { castaway_id: "AU0101", date_of_birth: "1970-01-01" },
      ...cast.map(([castaway_id, , , date_of_birth]) =>
        date_of_birth === null ? { castaway_id } : { castaway_id, date_of_birth },
      ),
    ],
    boot_order: boots.filter((row) => row.episode <= through),
    vote_history: ballots.filter((row) => row.episode <= through),
    jury_votes:
      through >= 4
        ? [ID.owen, ID.tessa].flatMap((juror) =>
            [ID.devon, ID.maya].map((finalist) => ({
              ...us,
              castaway_id: juror,
              finalist_id: finalist,
              vote: finalist === ID.maya ? 1 : 0,
            })),
          )
        : [],
    tribe_mapping: tribes.filter((row) => row.episode <= through),
  };
};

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
