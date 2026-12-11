import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, FileSystem, Layer, Path, Result, type Scope } from "effect";
import {
  buildDataset,
  cacheSurvivoRTables,
  CASTAWAY_INFOBOX_TEMPLATE,
  CorpusNetworkAccessError,
  CorpusOutcome,
  CorpusProblem,
  corpusPathsFromConfig,
  formatCorpusOutcome,
  makeOfflineBuildLayer,
  Manifests,
  ManifestsLive,
  type PageRole,
  RevisionCache,
  RevisionCacheLive,
  runCorpusRegression,
  runScraperCli,
  ScraperConfig,
  type ScraperConfigData,
  SeasonManifest,
  SeasonManifestPage,
  sha1Hex,
  SharedManifest,
  SharedManifestPage,
  TRIBECOLOR_TITLE,
} from "../src/index.ts";
import {
  FAKE_SURVIVOR_SHA,
  type FakePageSpec,
  handleMediaWikiApi,
  makeCliTestEnv,
  makeFakeSurvivoRClient,
  makeFakeWikiState,
  makePlainSeasonWikiPages,
  makeSurvivoRTables,
  runWithTestClock,
  servedParsoidHtml,
} from "./support/fake-wiki.ts";

const ROLE_BY_TITLE = new Map<string, PageRole>([
  ["Survivor: Crestfall", "season"],
  ["Template:S1epguide", "epguide"],
  ["Template:S1votetable", "votetable"],
]);

const VOTETABLE_REV_ID = 100003;

const toSeasonPage = (page: FakePageSpec, role: PageRole): SeasonManifestPage =>
  SeasonManifestPage.make({
    role,
    title: page.title,
    pageId: page.pageId,
    revId: page.revId,
    sha1: sha1Hex(page.wikitext),
    revTimestamp: page.revTimestamp,
  });

const toSharedPage = (page: FakePageSpec): SharedManifestPage =>
  SharedManifestPage.make({
    pageId: page.pageId,
    title: page.title,
    revId: page.revId,
    sha1: sha1Hex(page.wikitext),
    revTimestamp: page.revTimestamp,
  });

// An invented one-Season corpus laid out like the checkout: the plain Season 1 "Crestfall" pinned in
// data/sources/, every pinned revision and survivoR table in the cache, and the committed dataset
// and seed one offline build produced from them (as #79 commits the real corpus).
const makeFixtureCorpus = Effect.fn("Test.makeFixtureCorpus")(function* (options?: {
  readonly empty?: boolean | undefined;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "outwit-corpus-fixture-" });

  const config: ScraperConfigData = {
    wikiBaseUrl: "https://wiki.invalid",
    dataDir: path.join(root, "data"),
    sourcesDir: path.join(root, "data", "sources"),
    overridesDir: path.join(root, "packages", "scraper", "overrides"),
    cacheDir: path.join(root, "packages", "scraper", ".cache", "wiki"),
    survivorCacheDir: path.join(root, "packages", "scraper", ".cache", "survivor"),
    seedSqlPath: path.join(root, "packages", "api", "seed", "seed.sql"),
    reportPath: path.join(root, "packages", "scraper", ".cache", "report.md"),
  };

  const pages = yield* makePlainSeasonWikiPages;

  const survivor = yield* makeFakeSurvivoRClient({
    tablesBySha: { [FAKE_SURVIVOR_SHA]: makeSurvivoRTables() },
  });

  yield* fs.makeDirectory(config.cacheDir, { recursive: true });
  yield* fs.makeDirectory(config.survivorCacheDir, { recursive: true });

  if (options?.empty !== true) {
    yield* Effect.gen(function* () {
      const cache = yield* RevisionCache;
      const manifests = yield* Manifests;

      for (const page of pages) {
        yield* cache.writeWikitext(page.revId, page.wikitext, sha1Hex(page.wikitext));
        yield* cache.writeParsoidHtml(page.revId, servedParsoidHtml(page));
      }

      const [first, ...rest] = pages.flatMap((page) => {
        const role = ROLE_BY_TITLE.get(page.title);

        return role === undefined ? [] : [toSeasonPage(page, role)];
      });

      yield* manifests.writeSeason(
        SeasonManifest.make({
          season: 1,
          pages: [first!, ...rest],
          survivor: { sha: FAKE_SURVIVOR_SHA, checkedThroughEpisode: 4 },
        }),
      );

      yield* manifests.writeShared(
        SharedManifest.make({
          castaways: pages
            .filter((page) => page.templates?.includes(CASTAWAY_INFOBOX_TEMPLATE) === true)
            .map(toSharedPage),
          templates: pages.filter((page) => page.title === TRIBECOLOR_TITLE).map(toSharedPage),
        }),
      );

      yield* cacheSurvivoRTables(FAKE_SURVIVOR_SHA);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(ManifestsLive, RevisionCacheLive, survivor.layer).pipe(
          Layer.provideMerge(Layer.succeed(ScraperConfig, config)),
        ),
      ),
    );
  }

  const report = yield* buildDataset().pipe(Effect.provide(makeOfflineBuildLayer(config)));

  expect(report.publishedCount).toBe(options?.empty === true ? 0 : 1);

  return { root, config, paths: corpusPathsFromConfig(config) };
});

// Every file under `root`, by path, so a test can show the regression wrote nothing there.
const snapshotTree = Effect.fn("Test.snapshotTree")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const snapshot = new Map<string, string>();

  for (const entry of (yield* fs.readDirectory(root, { recursive: true })).toSorted()) {
    const target = path.join(root, entry);

    if ((yield* fs.stat(target)).type === "File") {
      snapshot.set(entry, yield* fs.readFileString(target));
    }
  }

  return snapshot;
});

const replaceOnce = Effect.fn("Test.replaceOnce")(function* (
  filePath: string,
  from: string,
  to: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const content = yield* fs.readFileString(filePath);

  expect(content).toContain(from);

  yield* fs.writeFileString(filePath, content.replace(from, to));
});

// Each problem as one line: its kind and the file or Season it names.
const summarize = CorpusProblem.$match({
  MissingFromCache: ({ season }) => `MissingFromCache Season ${season}`,
  NetworkAccess: () => "NetworkAccess",
  BuildFailed: () => "BuildFailed",
  NotRepublished: ({ season, status }) => `NotRepublished Season ${season} (${status})`,
  FileDiffers: ({ file, seasons }) => `FileDiffers ${file} ${JSON.stringify(seasons)}`,
  FileMissing: ({ file, seasons }) => `FileMissing ${file} ${JSON.stringify(seasons)}`,
  FileExtra: ({ file, seasons }) => `FileExtra ${file} ${JSON.stringify(seasons)}`,
});

const failedProblems = (outcome: CorpusOutcome): ReadonlyArray<string> => {
  expect(outcome._tag, formatCorpusOutcome(outcome)).toBe("Failed");

  return CorpusOutcome.$is("Failed")(outcome) ? outcome.problems.map(summarize) : [];
};

const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Scope.Scope>) =>
  Effect.scoped(effect).pipe(Effect.provide(NodeServices.layer));

describe("full-corpus regression mechanism (#78)", () => {
  it.effect(
    "an identical rebuild passes, and the regression writes nothing to the checkout or its cache",
    () =>
      run(
        Effect.gen(function* () {
          const { root, paths } = yield* makeFixtureCorpus();
          const before = yield* snapshotTree(root);

          const outcome = yield* runCorpusRegression(paths);

          expect(outcome._tag, formatCorpusOutcome(outcome)).toBe("Reproduced");

          if (CorpusOutcome.$is("Reproduced")(outcome)) {
            expect(outcome.seasons).toEqual([1]);
            // castaways.json, seasons/1.json, the two manifests, and the seed.
            expect(outcome.filesCompared).toBe(5);
            expect(formatCorpusOutcome(outcome)).toBe(
              "Reproduced Season 1; 5 committed file(s) match the rebuild byte for byte.",
            );
          }

          expect(yield* snapshotTree(root)).toEqual(before);
        }),
      ),
  );

  it.effect("one byte different in a Season's data fails, naming the file and the Season", () =>
    run(
      Effect.gen(function* () {
        const { config, paths } = yield* makeFixtureCorpus();
        const path = yield* Path.Path;

        yield* replaceOnce(
          path.join(config.dataDir, "seasons", "1.json"),
          '"title": "Crestfall"',
          '"title": "Crestfalk"',
        );

        const outcome = yield* runCorpusRegression(paths);
        expect(failedProblems(outcome)).toEqual(["FileDiffers data/seasons/1.json [1]"]);
        expect(formatCorpusOutcome(outcome)).toMatch(
          /data\/seasons\/1\.json \(Season 1\) differs from the rebuild: first difference at line \d+: committed "\s*\\"title\\": \\"Crestfalk\\",", rebuilt "\s*\\"title\\": \\"Crestfall\\","/,
        );
      }),
    ),
  );

  it.effect("a difference in castaways.json names the Seasons of the Castaway that changed", () =>
    run(
      Effect.gen(function* () {
        const { config, paths } = yield* makeFixtureCorpus();
        const path = yield* Path.Path;

        yield* replaceOnce(
          path.join(config.dataDir, "castaways.json"),
          '"name": "Maya Lin"',
          '"name": "Maya Lim"',
        );

        const outcome = yield* runCorpusRegression(paths);

        expect(failedProblems(outcome)).toEqual(["FileDiffers data/castaways.json [1]"]);
        expect(formatCorpusOutcome(outcome)).toContain("data/castaways.json (Season 1) differs");
      }),
    ),
  );

  it.effect("a difference in the seed SQL or a manifest fails, naming the file", () =>
    run(
      Effect.gen(function* () {
        const { config, paths } = yield* makeFixtureCorpus();
        const path = yield* Path.Path;

        yield* replaceOnce(config.seedSqlPath, "Maya Lin", "Maya Lim");
        // The rebuild records survivoR's coverage again (Episode 4), so a stale manifest shows.
        yield* replaceOnce(
          path.join(config.sourcesDir, "seasons", "1.json"),
          '"checkedThroughEpisode": 4',
          '"checkedThroughEpisode": 3',
        );

        const outcome = yield* runCorpusRegression(paths);

        expect(failedProblems(outcome)).toEqual([
          "FileDiffers data/sources/seasons/1.json [1]",
          'FileDiffers packages/api/seed/seed.sql "all"',
        ]);

        const message = formatCorpusOutcome(outcome);

        expect(message).toContain("data/sources/seasons/1.json (Season 1) differs");
        expect(message).toContain("packages/api/seed/seed.sql (every Season) differs");
      }),
    ),
  );

  it.effect("a committed Season file the rebuild does not produce fails, naming it", () =>
    run(
      Effect.gen(function* () {
        const { config, paths } = yield* makeFixtureCorpus();
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const seasonsDir = path.join(config.dataDir, "seasons");

        // Season 2 has data but no manifest, so the build drops it as an orphan.
        yield* fs.writeFileString(
          path.join(seasonsDir, "2.json"),
          (yield* fs.readFileString(path.join(seasonsDir, "1.json"))).replace(
            '"number": 1',
            '"number": 2',
          ),
        );

        const outcome = yield* runCorpusRegression(paths);
        expect(failedProblems(outcome)).toEqual(["FileMissing data/seasons/2.json [2]"]);
        expect(formatCorpusOutcome(outcome)).toContain(
          "data/seasons/2.json (Season 2) is committed but the rebuild did not produce it",
        );
      }),
    ),
  );

  it.effect(
    "a Season the rebuild keeps rather than republishes fails, even though its bytes survive",
    () =>
      run(
        Effect.gen(function* () {
          const { config, paths } = yield* makeFixtureCorpus();
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          yield* fs.makeDirectory(config.overridesDir, { recursive: true });
          yield* fs.writeFileString(path.join(config.overridesDir, "1.json"), "{ not json");

          const outcome = yield* runCorpusRegression(paths);
          expect(failedProblems(outcome)).toEqual(["NotRepublished Season 1 (kept)"]);
          expect(formatCorpusOutcome(outcome)).toContain(
            'Season 1: rebuilt as "kept" instead of "published"',
          );
        }),
      ),
  );

  it.effect("a pinned revision missing from the cache fails without fetching it", () =>
    run(
      Effect.gen(function* () {
        const { config, paths } = yield* makeFixtureCorpus();
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const revisionDir = path.join(config.cacheDir, String(VOTETABLE_REV_ID));

        yield* fs.remove(path.join(revisionDir, "parsoid.html"));

        const outcome = yield* runCorpusRegression(paths);

        expect(failedProblems(outcome)).toEqual(["MissingFromCache Season 1"]);
        expect(formatCorpusOutcome(outcome)).toContain(
          `Season 1: not in the cache: wiki revision ${VOTETABLE_REV_ID} (votetable page "Template:S1votetable"), missing its Parsoid HTML in ${revisionDir}`,
        );
        expect(yield* fs.exists(path.join(revisionDir, "parsoid.html"))).toBe(false);
      }),
    ),
  );

  it.effect("a pinned survivoR table missing from the cache fails without fetching it", () =>
    run(
      Effect.gen(function* () {
        const { config, paths } = yield* makeFixtureCorpus();
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const tablePath = path.join(
          config.survivorCacheDir,
          FAKE_SURVIVOR_SHA,
          "vote_history.json",
        );

        yield* fs.remove(tablePath);

        const outcome = yield* runCorpusRegression(paths);

        expect(failedProblems(outcome)).toEqual(["MissingFromCache Season 1"]);
        expect(formatCorpusOutcome(outcome)).toContain(
          `Season 1: not in the cache: survivoR table vote_history at ${FAKE_SURVIVOR_SHA}, missing ${tablePath}`,
        );
        expect(yield* fs.exists(tablePath)).toBe(false);
      }),
    ),
  );

  // The cache pre-check only explains a miss; the offline clients are what keep the network out.
  // Run the build on that layer directly, past the pre-check, and a miss still cannot be fetched.
  it.effect("the offline build refuses the network for a missing revision or survivoR table", () =>
    run(
      Effect.gen(function* () {
        const { config } = yield* makeFixtureCorpus();
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const networkRequestOf = (exit: Exit.Exit<unknown, unknown>) => {
          if (Exit.isSuccess(exit)) {
            return "build succeeded";
          }

          const defect = Cause.findDefect(exit.cause);

          return Result.isSuccess(defect) && defect.success instanceof CorpusNetworkAccessError
            ? defect.success.message
            : Cause.pretty(exit.cause);
        };

        const revisionDir = path.join(config.cacheDir, String(VOTETABLE_REV_ID));

        yield* fs.remove(path.join(revisionDir, "parsoid.html"));

        const missingRevision = yield* buildDataset().pipe(
          Effect.provide(makeOfflineBuildLayer(config)),
          Effect.exit,
        );

        expect(networkRequestOf(missingRevision)).toBe(
          `The corpus rebuild asked the wiki for the Parsoid HTML of revision ${VOTETABLE_REV_ID}, but it runs offline from the local cache only`,
        );
        expect(yield* fs.exists(path.join(revisionDir, "parsoid.html"))).toBe(false);

        const { config: survivorConfig } = yield* makeFixtureCorpus();

        yield* fs.remove(
          path.join(survivorConfig.survivorCacheDir, FAKE_SURVIVOR_SHA, "boot_order.json"),
        );

        const missingTable = yield* buildDataset().pipe(
          Effect.provide(makeOfflineBuildLayer(survivorConfig)),
          Effect.exit,
        );

        expect(networkRequestOf(missingTable)).toContain(
          `asked the survivoR for table boot_order at ${FAKE_SURVIVOR_SHA}`,
        );
      }),
    ),
  );

  // #79's first live run committed a corpus whose rebuild asked the wiki where "Jenna Lewis" redirects.
  it.effect(
    "a build records the redirects it resolves in shared.json, so the offline rebuild needs no wiki",
    () =>
      run(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          // The vote table links Caleb through a redirect the cast table (all add-season reads) never uses.
          const pages = (yield* makePlainSeasonWikiPages).map((page) =>
            page.title === "Template:S1votetable"
              ? {
                  ...page,
                  parsoidHtml: page.parsoidHtml.replaceAll(
                    'href="./Caleb_Stone" title="Caleb Stone"',
                    'href="./Caleb_S." title="Caleb S."',
                  ),
                }
              : page,
          );

          const state = makeFakeWikiState({ pages, redirects: { "Caleb S.": "Caleb Stone" } });

          const survivor = yield* makeFakeSurvivoRClient({
            tablesBySha: { [FAKE_SURVIVOR_SHA]: makeSurvivoRTables() },
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
            survivor,
          });

          const cli = (args: ReadonlyArray<string>) =>
            runWithTestClock(runScraperCli(args).pipe(Effect.provide(env.layer)));

          const sharedPath = path.join(env.sourcesDir, "shared.json");

          expect(Exit.isSuccess(yield* cli(["add-season", "1", "Survivor: Crestfall"]))).toBe(true);
          expect(yield* fs.readFileString(sharedPath)).not.toContain('"redirects"');
          expect(Exit.isSuccess(yield* cli(["build"]))).toBe(true);

          const recorded = yield* fs.readFileString(sharedPath);

          expect(JSON.parse(recorded).redirects).toEqual([{ title: "Caleb S.", pageId: 10101 }]);

          const paths = {
            dataDir: env.dataDir,
            sourcesDir: env.sourcesDir,
            overridesDir: env.overridesDir,
            cacheDir: env.cacheDir,
            survivorCacheDir: env.survivorCacheDir,
            seedSqlPath: env.seedSqlPath,
          };

          const outcome = yield* runCorpusRegression(paths);

          expect(outcome._tag, formatCorpusOutcome(outcome)).toBe("Reproduced");

          // Without the record, the offline rebuild would have to ask the wiki.
          const withoutRedirects = { ...JSON.parse(recorded), redirects: undefined };

          yield* fs.writeFileString(sharedPath, `${JSON.stringify(withoutRedirects, null, 2)}\n`);

          expect(failedProblems(yield* runCorpusRegression(paths))).toEqual(["NetworkAccess"]);
        }),
      ),
  );

  it.effect("a missing cache skips the regression, naming what is missing and how to fill it", () =>
    run(
      Effect.gen(function* () {
        const { root, config, paths } = yield* makeFixtureCorpus();
        const fs = yield* FileSystem.FileSystem;

        yield* fs.remove(config.cacheDir, { recursive: true });

        const before = yield* snapshotTree(root);
        const outcome = yield* runCorpusRegression(paths);

        expect(formatCorpusOutcome(outcome)).toBe(
          "Full-corpus regression skipped: the wiki revision cache (packages/scraper/.cache/wiki) is missing. Populate the cache with `bun run scraper fetch` (needs the network; it fills every revision and survivoR commit pinned in data/sources/ without moving a pin), then rerun `bun run test:corpus`.",
        );
        expect(yield* snapshotTree(root)).toEqual(before);

        yield* fs.remove(config.survivorCacheDir, { recursive: true });

        expect(formatCorpusOutcome(yield* runCorpusRegression(paths))).toContain(
          "the wiki revision cache (packages/scraper/.cache/wiki) and the survivoR table cache (packages/scraper/.cache/survivor) are missing",
        );
      }),
    ),
  );

  it.effect(
    "an empty corpus (no Season manifests) still reproduces castaways.json and the seed",
    () =>
      run(
        Effect.gen(function* () {
          const { paths } = yield* makeFixtureCorpus({ empty: true });

          const outcome = yield* runCorpusRegression(paths);

          expect(formatCorpusOutcome(outcome)).toBe(
            "No Season manifests in data/sources/seasons/, so the corpus is empty; 2 committed file(s) match the rebuild byte for byte.",
          );
        }),
      ),
  );
});
