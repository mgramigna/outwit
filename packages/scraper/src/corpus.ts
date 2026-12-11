import { AuthoredCastawaysFile, AuthoredSeasonFile } from "@outwit/domain";
import {
  Cause,
  Data,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Result,
  Schema,
  type Scope,
} from "effect";
import { SecureRandom } from "effect/crypto";
import type { PlatformError } from "effect/PlatformError";
import { RevisionCache, RevisionCacheLive } from "./cache.ts";
import { buildDataset } from "./commands/build.ts";
import { ScraperConfig, type ScraperConfigData } from "./config.ts";
import type { CacheError, ManifestError } from "./errors.ts";
import { HtmlParserLive } from "./html/parser.ts";
import { LedgerLive } from "./ledger.ts";
import { Manifests, ManifestsLive } from "./manifest.ts";
import { OverridesLive } from "./overrides/service.ts";
import { formatSeasonIssue } from "./report.ts";
import { SurvivoRClient } from "./survivor/client.ts";
import { SURVIVOR_TABLE_NAMES } from "./survivor/schema.ts";
import { WikiClient } from "./wiki/client.ts";

// The full-corpus regression test (#46, #78): rebuild every manifested Season from its pinned wiki
// revisions and survivoR commit, out of the local caches only, and require the committed dataset
// back byte for byte.

// What the regression reads from the checkout. Only `cacheDir` and `survivorCacheDir` are read in
// place; data/, its manifests and the seed are copied before the rebuild touches them.
export interface CorpusPaths {
  readonly dataDir: string;
  readonly sourcesDir: string;
  readonly overridesDir: string;
  readonly cacheDir: string;
  readonly survivorCacheDir: string;
  readonly seedSqlPath: string;
}

export const corpusPathsFromConfig = (config: ScraperConfigData): CorpusPaths => ({
  dataDir: config.dataDir,
  sourcesDir: config.sourcesDir,
  overridesDir: config.overridesDir,
  cacheDir: config.cacheDir,
  survivorCacheDir: config.survivorCacheDir,
  seedSqlPath: config.seedSqlPath,
});

// Raised as a defect, not a typed failure, so no `catchTag` in the pipeline can turn a network
// request into a Season issue and let the run carry on.
export class CorpusNetworkAccessError extends Schema.TaggedError<
  CorpusNetworkAccessError,
  { readonly brand: unique symbol }
>()("CorpusNetworkAccessError", {
  service: Schema.Literals(["wiki", "survivoR"]),
  request: Schema.String,
}) {
  override get message(): string {
    return `The corpus rebuild asked the ${this.service} for ${this.request}, but it runs offline from the local cache only`;
  }
}

const offline = (service: "wiki" | "survivoR", request: string) =>
  Effect.die(new CorpusNetworkAccessError({ service, request }));

// Stand-ins for the network clients: every call dies, so a revision or table missing from the cache
// fails the rebuild instead of being fetched. The live clients (and any HttpClient) are never built.
export const OfflineWikiClient = Layer.succeed(
  WikiClient,
  WikiClient.of({
    resolvePages: (titles) => offline("wiki", `the pages titled ${titles.join(", ")}`),
    fetchLatestRevisionsByPageId: (pageIds) =>
      offline("wiki", `the latest revisions of page IDs ${pageIds.join(", ")}`),
    fetchWikitexts: (revIds) => offline("wiki", `the wikitext of revisions ${revIds.join(", ")}`),
    fetchParsoidHtml: (revId) => offline("wiki", `the Parsoid HTML of revision ${revId}`),
  }),
);

export const OfflineSurvivoRClient = Layer.succeed(
  SurvivoRClient,
  SurvivoRClient.of({
    resolveHead: () => offline("survivoR", "its HEAD commit"),
    fetchTable: (sha, table) => offline("survivoR", `table ${table} at ${sha}`),
  }),
);

// Everything `buildDataset` needs, wired to `config` and the offline clients.
export const makeOfflineBuildLayer = (config: ScraperConfigData) =>
  Layer.mergeAll(
    ManifestsLive,
    LedgerLive,
    OverridesLive,
    RevisionCacheLive,
    HtmlParserLive,
    SecureRandom.layerWebCrypto,
    OfflineWikiClient,
    OfflineSurvivoRClient,
  ).pipe(Layer.provideMerge(Layer.succeed(ScraperConfig, config)));

// `"all"`: a file every Season feeds (the seed, an unparseable castaways.json, shared.json).
export type CorpusSeasons = ReadonlyArray<number> | "all";

export type CorpusProblem = Data.TaggedEnum<{
  MissingFromCache: { readonly season: number | null; readonly detail: string };
  NetworkAccess: { readonly detail: string };
  BuildFailed: { readonly detail: string };
  NotRepublished: {
    readonly season: number;
    readonly status: string;
    readonly issues: ReadonlyArray<string>;
  };
  FileDiffers: { readonly file: string; readonly seasons: CorpusSeasons; readonly detail: string };
  FileMissing: { readonly file: string; readonly seasons: CorpusSeasons };
  FileExtra: { readonly file: string; readonly seasons: CorpusSeasons };
}>;

export const CorpusProblem = Data.taggedEnum<CorpusProblem>();

export type CorpusOutcome = Data.TaggedEnum<{
  // The cache is absent, so nothing was rebuilt; `reason` says what is missing and how to fill it.
  Skipped: { readonly reason: string };
  Reproduced: {
    readonly seasons: ReadonlyArray<number>;
    // Manifested Seasons the rebuild blocked that have no committed data either.
    readonly blockedSeasons: ReadonlyArray<number>;
    readonly filesCompared: number;
  };
  Failed: { readonly problems: ReadonlyArray<CorpusProblem> };
}>;

export const CorpusOutcome = Data.taggedEnum<CorpusOutcome>();

const formatSeasons = (seasons: CorpusSeasons): string =>
  seasons === "all"
    ? "every Season"
    : seasons.length === 0
      ? "no Season"
      : `Season${seasons.length === 1 ? "" : "s"} ${seasons.join(", ")}`;

export const formatCorpusProblem = CorpusProblem.$match({
  MissingFromCache: ({ season, detail }) =>
    `${season === null ? "Shared pin" : `Season ${season}`}: not in the cache: ${detail}`,
  NetworkAccess: ({ detail }) => `Network access refused: ${detail}`,
  BuildFailed: ({ detail }) => `The rebuild failed: ${detail}`,
  NotRepublished: ({ season, status, issues }) =>
    `Season ${season}: rebuilt as "${status}" instead of "published", so its committed data was kept rather than reproduced:\n${issues.map((issue) => `    ${issue}`).join("\n")}`,
  FileDiffers: ({ file, seasons, detail }) =>
    `${file} (${formatSeasons(seasons)}) differs from the rebuild: ${detail}`,
  FileMissing: ({ file, seasons }) =>
    `${file} (${formatSeasons(seasons)}) is committed but the rebuild did not produce it`,
  FileExtra: ({ file, seasons }) =>
    `${file} (${formatSeasons(seasons)}) was produced by the rebuild but is not committed`,
});

export const formatCorpusOutcome = CorpusOutcome.$match({
  Skipped: ({ reason }) => `Full-corpus regression skipped: ${reason}`,
  Reproduced: ({ seasons, blockedSeasons, filesCompared }) => {
    const reproduced =
      seasons.length === 0
        ? "No Season manifests in data/sources/seasons/, so the corpus is empty"
        : `Reproduced ${formatSeasons(seasons)}`;

    const blocked =
      blockedSeasons.length === 0
        ? ""
        : ` (${formatSeasons(blockedSeasons)} blocked, as committed: no data)`;

    return `${reproduced}${blocked}; ${filesCompared} committed file(s) match the rebuild byte for byte.`;
  },
  Failed: ({ problems }) =>
    [
      `Full-corpus regression failed with ${problems.length} problem(s):`,
      ...problems.map((problem) => `  - ${formatCorpusProblem(problem)}`),
    ].join("\n"),
});

const MAX_LINE_PREVIEW = 160;

const preview = (line: string | undefined): string =>
  line === undefined
    ? "(end of file)"
    : JSON.stringify(line.length > MAX_LINE_PREVIEW ? `${line.slice(0, MAX_LINE_PREVIEW)}…` : line);

const bytesEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) {
    return false;
  }

  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }

  return true;
};

const describeDifference = (committed: Uint8Array, rebuilt: Uint8Array): string => {
  const decoder = new TextDecoder();
  const committedLines = decoder.decode(committed).split("\n");
  const rebuiltLines = decoder.decode(rebuilt).split("\n");
  const lineCount = Math.max(committedLines.length, rebuiltLines.length);

  for (let i = 0; i < lineCount; i++) {
    if (committedLines[i] !== rebuiltLines[i]) {
      return `first difference at line ${i + 1}: committed ${preview(committedLines[i])}, rebuilt ${preview(rebuiltLines[i])}`;
    }
  }

  // Same text, different bytes (e.g. invalid UTF-8 decoded to the same replacement characters).
  return `${committed.length} committed byte(s) vs ${rebuilt.length} rebuilt byte(s)`;
};

const listFiles = Effect.fn("Corpus.listFiles")(function* (
  root: string,
): Effect.fn.Return<ReadonlyArray<string>, PlatformError, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  if (!(yield* fs.exists(root))) {
    return [];
  }

  const files: Array<string> = [];

  for (const entry of yield* fs.readDirectory(root, { recursive: true })) {
    const info = yield* fs.stat(path.join(root, entry));

    if (info.type === "File") {
      files.push(entry.split(path.sep).join("/"));
    }
  }

  return files.toSorted();
});

const SEASON_FILE = /^seasons\/(\d+)\.json$/;

// `seasons/<n>.json` (a Season's data or its manifest) belongs to Season n; anything else to all.
const seasonsOfFile = (relative: string): CorpusSeasons => {
  const match = SEASON_FILE.exec(relative);

  return match === null ? "all" : [Number(match[1])];
};

const AuthoredCastawaysFromJson = Schema.fromJsonString(AuthoredCastawaysFile);
const AuthoredSeasonFromJson = Schema.fromJsonString(AuthoredSeasonFile);

// Which Seasons a castaways.json difference touches: the Seasons (committed or rebuilt) holding an
// Appearance of any Castaway whose entry was added, removed or changed.
const castawaySeasons = (
  committed: Uint8Array,
  rebuilt: Uint8Array,
  seasonFiles: ReadonlyArray<Uint8Array>,
): CorpusSeasons => {
  const decoder = new TextDecoder();
  const decodeCastaways = Schema.decodeUnknownResult(AuthoredCastawaysFromJson);
  const before = decodeCastaways(decoder.decode(committed));
  const after = decodeCastaways(decoder.decode(rebuilt));

  if (Result.isFailure(before) || Result.isFailure(after)) {
    return "all";
  }

  const encodeEntries = (castaways: AuthoredCastawaysFile["castaways"]) =>
    new Map(castaways.map((castaway) => [castaway.id, JSON.stringify(castaway)] as const));

  const beforeById = encodeEntries(before.success.castaways);
  const afterById = encodeEntries(after.success.castaways);
  const changedIds = new Set<string>();

  for (const id of new Set([...beforeById.keys(), ...afterById.keys()])) {
    if (beforeById.get(id) !== afterById.get(id)) {
      changedIds.add(id);
    }
  }

  const seasons = new Set<number>();
  const decodeSeason = Schema.decodeUnknownResult(AuthoredSeasonFromJson);

  for (const bytes of seasonFiles) {
    const season = decodeSeason(decoder.decode(bytes));

    if (Result.isFailure(season)) {
      return "all";
    }

    if (season.success.appearances.some((appearance) => changedIds.has(appearance.castawayId))) {
      seasons.add(season.success.number);
    }
  }

  return Array.from(seasons).toSorted((a, b) => a - b);
};

interface ComparedTree {
  // Display prefix, e.g. "data/".
  readonly label: string;
  readonly committedRoot: string;
  readonly rebuiltRoot: string;
  // Paths under the tree compared elsewhere (the manifests when they live inside data/).
  readonly skipPrefix?: string | undefined;
  readonly seasonsOf: (relative: string) => CorpusSeasons;
}

const compareFiles = Effect.fn("Corpus.compareFiles")(function* (
  label: string,
  committedPath: string,
  rebuiltPath: string,
  seasons: CorpusSeasons,
): Effect.fn.Return<Option.Option<CorpusProblem>, PlatformError, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  const committedExists = yield* fs.exists(committedPath);
  const rebuiltExists = yield* fs.exists(rebuiltPath);

  if (!committedExists && !rebuiltExists) {
    return Option.none();
  }

  if (!rebuiltExists) {
    return Option.some(CorpusProblem.FileMissing({ file: label, seasons }));
  }

  if (!committedExists) {
    return Option.some(CorpusProblem.FileExtra({ file: label, seasons }));
  }

  const committed = yield* fs.readFile(committedPath);
  const rebuilt = yield* fs.readFile(rebuiltPath);

  if (bytesEqual(committed, rebuilt)) {
    return Option.none();
  }

  return Option.some(
    CorpusProblem.FileDiffers({
      file: label,
      seasons,
      detail: describeDifference(committed, rebuilt),
    }),
  );
});

const compareTree = Effect.fn("Corpus.compareTree")(function* (
  tree: ComparedTree,
): Effect.fn.Return<
  { readonly compared: number; readonly problems: ReadonlyArray<CorpusProblem> },
  PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const path = yield* Path.Path;

  const inScope = (relative: string) =>
    tree.skipPrefix === undefined || !relative.startsWith(tree.skipPrefix);

  const committedFiles = (yield* listFiles(tree.committedRoot)).filter(inScope);
  const rebuiltFiles = (yield* listFiles(tree.rebuiltRoot)).filter(inScope);
  const problems: Array<CorpusProblem> = [];

  for (const relative of new Set([...committedFiles, ...rebuiltFiles])) {
    const problem = yield* compareFiles(
      `${tree.label}${relative}`,
      path.join(tree.committedRoot, relative),
      path.join(tree.rebuiltRoot, relative),
      tree.seasonsOf(relative),
    );

    if (Option.isSome(problem)) {
      problems.push(problem.value);
    }
  }

  return { compared: committedFiles.length, problems };
});

const readSeasonFiles = Effect.fn("Corpus.readSeasonFiles")(function* (
  dataDir: string,
): Effect.fn.Return<ReadonlyArray<Uint8Array>, PlatformError, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = (yield* listFiles(dataDir)).filter((relative) => SEASON_FILE.test(relative));
  const contents: Array<Uint8Array> = [];

  for (const relative of files) {
    contents.push(yield* fs.readFile(path.join(dataDir, relative)));
  }

  return contents;
});

// Every pinned wiki revision needs both its wikitext and its Parsoid HTML (the build's fetch step
// asks the wiki for either one missing), and every pinned survivoR commit needs all its tables.
const findCacheMisses = Effect.fn("Corpus.findCacheMisses")(function* (
  survivorCacheDir: string,
): Effect.fn.Return<
  ReadonlyArray<CorpusProblem>,
  ManifestError | CacheError | PlatformError,
  Manifests | RevisionCache | FileSystem.FileSystem | Path.Path
> {
  const manifests = yield* Manifests;
  const cache = yield* RevisionCache;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const problems: Array<CorpusProblem> = [];

  const checkRevision = Effect.fn("Corpus.checkRevision")(function* (
    season: number | null,
    revId: number,
    describe: string,
  ) {
    const status = yield* cache.status(revId);

    const missing = [
      ...(status.hasWikitext ? [] : ["wikitext"]),
      ...(status.hasParsoidHtml ? [] : ["Parsoid HTML"]),
    ];

    if (missing.length > 0) {
      problems.push(
        CorpusProblem.MissingFromCache({
          season,
          detail: `wiki revision ${revId} (${describe}), missing its ${missing.join(" and ")} in ${cache.revisionDir(revId)}`,
        }),
      );
    }
  });

  const seasonManifests = yield* manifests.listSeasons();
  const seasonsBySha = new Map<string, Array<number>>();

  for (const manifest of seasonManifests) {
    for (const page of manifest.pages) {
      yield* checkRevision(manifest.season, page.revId, `${page.role} page "${page.title}"`);
    }

    const shaSeasons = seasonsBySha.get(manifest.survivor.sha) ?? [];

    shaSeasons.push(manifest.season);
    seasonsBySha.set(manifest.survivor.sha, shaSeasons);
  }

  const shared = yield* manifests.readShared();

  if (Option.isSome(shared)) {
    for (const pin of [...shared.value.castaways, ...shared.value.templates]) {
      yield* checkRevision(null, pin.revId, `"${pin.title}"`);
    }
  }

  for (const [sha, seasons] of seasonsBySha) {
    for (const table of SURVIVOR_TABLE_NAMES) {
      const tablePath = path.join(survivorCacheDir, sha, `${table}.json`);

      if (!(yield* fs.exists(tablePath))) {
        for (const season of seasons) {
          problems.push(
            CorpusProblem.MissingFromCache({
              season,
              detail: `survivoR table ${table} at ${sha}, missing ${tablePath}`,
            }),
          );
        }
      }
    }
  }

  return problems;
});

const problemFromBuildCause = (cause: Cause.Cause<unknown>): CorpusProblem => {
  const defect = Cause.findDefect(cause);

  if (Result.isSuccess(defect) && defect.success instanceof CorpusNetworkAccessError) {
    return CorpusProblem.NetworkAccess({ detail: defect.success.message });
  }

  return CorpusProblem.BuildFailed({ detail: Cause.pretty(cause) });
};

const describeRoot = (path: Path.Path, displayRoot: string, target: string): string => {
  const relative = path.relative(displayRoot, target);

  return relative.startsWith("..") || path.isAbsolute(relative) ? target : relative;
};

export const runCorpusRegression = Effect.fn("Corpus.runRegression")(function* (
  paths: CorpusPaths,
): Effect.fn.Return<
  CorpusOutcome,
  PlatformError | ManifestError | CacheError,
  FileSystem.FileSystem | Path.Path | Scope.Scope
> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const displayRoot = path.dirname(paths.dataDir);

  const missingCaches: Array<string> = [];

  for (const [name, dir] of [
    ["wiki revision cache", paths.cacheDir],
    ["survivoR table cache", paths.survivorCacheDir],
  ] as const) {
    if (!(yield* fs.exists(dir))) {
      missingCaches.push(`the ${name} (${describeRoot(path, displayRoot, dir)})`);
    }
  }

  if (missingCaches.length > 0) {
    return CorpusOutcome.Skipped({
      reason: `${missingCaches.join(" and ")} ${missingCaches.length === 1 ? "is" : "are"} missing. Populate the cache with \`bun run scraper fetch\` (needs the network; it fills every revision and survivoR commit pinned in data/sources/ without moving a pin), then rerun \`bun run test:corpus\`.`,
    });
  }

  // Rebuild into copies: the build writes data/, the seed, the report and (when a Season's survivoR
  // coverage moves) its manifest, and none of that may land in the checkout.
  const workDir = yield* fs.makeTempDirectoryScoped({ prefix: "outwit-corpus-" });
  const rebuiltDataDir = path.join(workDir, "data");
  const sourcesRelative = path.relative(paths.dataDir, paths.sourcesDir);
  const sourcesInsideData = !sourcesRelative.startsWith("..") && !path.isAbsolute(sourcesRelative);

  const rebuiltSourcesDir = sourcesInsideData
    ? path.join(rebuiltDataDir, sourcesRelative)
    : path.join(workDir, "sources");

  yield* fs.makeDirectory(rebuiltDataDir, { recursive: true });

  if (yield* fs.exists(paths.dataDir)) {
    yield* fs.copy(paths.dataDir, rebuiltDataDir, { overwrite: true });
  }

  if (!sourcesInsideData && (yield* fs.exists(paths.sourcesDir))) {
    yield* fs.copy(paths.sourcesDir, rebuiltSourcesDir, { overwrite: true });
  }

  const rebuiltSeedSqlPath = path.join(workDir, "seed.sql");

  const layer = makeOfflineBuildLayer({
    wikiBaseUrl: "offline:",
    dataDir: rebuiltDataDir,
    sourcesDir: rebuiltSourcesDir,
    overridesDir: paths.overridesDir,
    cacheDir: paths.cacheDir,
    survivorCacheDir: paths.survivorCacheDir,
    seedSqlPath: rebuiltSeedSqlPath,
    reportPath: path.join(workDir, "report.md"),
  });

  const { cacheMisses, seasons } = yield* Effect.gen(function* () {
    const manifests = yield* Manifests;

    return {
      cacheMisses: yield* findCacheMisses(paths.survivorCacheDir),
      seasons: (yield* manifests.listSeasons()).map((manifest) => manifest.season),
    };
  }).pipe(Effect.provide(layer));

  if (cacheMisses.length > 0) {
    return CorpusOutcome.Failed({ problems: cacheMisses });
  }

  const built = yield* buildDataset().pipe(Effect.provide(layer), Effect.exit);

  if (Exit.isFailure(built)) {
    return CorpusOutcome.Failed({ problems: [problemFromBuildCause(built.cause)] });
  }

  const problems: Array<CorpusProblem> = [];
  const blockedSeasons: Array<number> = [];

  for (const entry of built.value.seasons) {
    if (entry.status === "kept" || entry.status === "left_out") {
      problems.push(
        CorpusProblem.NotRepublished({
          season: entry.season,
          status: entry.status,
          issues: entry.status === "kept" ? entry.issues.map(formatSeasonIssue) : [entry.reason],
        }),
      );
    } else if (entry.status === "blocked") {
      blockedSeasons.push(entry.season);
    }
  }

  const committedSeasonFiles = yield* readSeasonFiles(paths.dataDir);
  const rebuiltSeasonFiles = yield* readSeasonFiles(rebuiltDataDir);

  const dataLabel = `${describeRoot(path, displayRoot, paths.dataDir)}/`;
  const sourcesLabel = `${describeRoot(path, displayRoot, paths.sourcesDir)}/`;

  const dataTree = yield* compareTree({
    label: dataLabel,
    committedRoot: paths.dataDir,
    rebuiltRoot: rebuiltDataDir,
    skipPrefix: sourcesInsideData ? `${sourcesRelative.split(path.sep).join("/")}/` : undefined,
    seasonsOf: seasonsOfFile,
  });

  // castaways.json gets a finer attribution than its tree default: the Seasons whose Castaways moved.
  const castawaysCommitted = path.join(paths.dataDir, "castaways.json");
  const castawaysRebuilt = path.join(rebuiltDataDir, "castaways.json");

  const dataProblems = yield* Effect.forEach(dataTree.problems, (problem) =>
    CorpusProblem.$is("FileDiffers")(problem) && problem.file === `${dataLabel}castaways.json`
      ? Effect.gen(function* () {
          const committed = yield* fs.readFile(castawaysCommitted);
          const rebuilt = yield* fs.readFile(castawaysRebuilt);

          return CorpusProblem.FileDiffers({
            ...problem,
            seasons: castawaySeasons(committed, rebuilt, [
              ...committedSeasonFiles,
              ...rebuiltSeasonFiles,
            ]),
          });
        })
      : Effect.succeed(problem),
  );

  const sourcesTree = yield* compareTree({
    label: sourcesLabel,
    committedRoot: paths.sourcesDir,
    rebuiltRoot: rebuiltSourcesDir,
    seasonsOf: seasonsOfFile,
  });

  const seedProblem = yield* compareFiles(
    describeRoot(path, displayRoot, paths.seedSqlPath),
    paths.seedSqlPath,
    rebuiltSeedSqlPath,
    "all",
  );

  problems.push(...dataProblems, ...sourcesTree.problems, ...Option.toArray(seedProblem));

  if (problems.length > 0) {
    return CorpusOutcome.Failed({ problems });
  }

  return CorpusOutcome.Reproduced({
    seasons,
    blockedSeasons,
    filesCompared:
      dataTree.compared + sourcesTree.compared + ((yield* fs.exists(paths.seedSqlPath)) ? 1 : 0),
  });
});
