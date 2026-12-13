import * as D1Client from "@effect/sql-d1/D1Client";
import { formatDatasetViolation } from "@outwit/domain";
import { Effect, Layer, Logger, Result } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { Miniflare } from "miniflare";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { generateSeedSqlFromDir } from "../../scripts/dataset.ts";
import { AppearanceRepository } from "../../src/appearances/repository.ts";
import { CastawayRepository } from "../../src/castaways/repository.ts";
import { EpisodeRepository } from "../../src/episodes/repository.ts";
import { FinalTribalCouncilRepository } from "../../src/final-tribal-councils/repository.ts";
import { ApiLive, ApiLiveNoDeps, RepositoriesLive, ResponseVersionLive } from "../../src/index.ts";
import { PhaseRepository } from "../../src/phases/repository.ts";
import { RankingRepository } from "../../src/rankings/repository.ts";
import { SeasonRepository } from "../../src/seasons/repository.ts";
import { TribalCouncilRepository } from "../../src/tribal-councils/repository.ts";
import { TribeRepository } from "../../src/tribes/repository.ts";

// Seam A harness: the real app, in process, over Miniflare D1.

type D1 = Awaited<ReturnType<Miniflare["getD1Database"]>>;

// Splits on `;` outside '…' literals and `--` comments, dropping comments. Enough for our migrations and
// generated seed; not a general SQL parser.
const sqlStatements = (sql: string): ReadonlyArray<string> => {
  const statements: Array<string> = [];
  let current = "";
  let index = 0;

  while (index < sql.length) {
    const char = sql[index];

    if (char === "-" && sql[index + 1] === "-") {
      const newline = sql.indexOf("\n", index);
      index = newline === -1 ? sql.length : newline;
    } else if (char === "'") {
      const close = sql.indexOf("'", index + 1);
      const end = close === -1 ? sql.length : close + 1;
      current += sql.slice(index, end);
      index = end;
    } else if (char === ";") {
      statements.push(current.trim());
      current = "";
      index += 1;
    } else {
      current += char;
      index += 1;
    }
  }

  statements.push(current.trim());

  return statements.filter((statement) => statement !== "");
};

export const executeSqlFile = async (db: D1, sql: string) => {
  for (const statement of sqlStatements(sql)) {
    await db.prepare(statement).run();
  }
};

const FIXTURES_DIR = fileURLToPath(new URL("../fixtures", import.meta.url));

let cachedFixtureSeedSql: string | undefined;

// Generates the synthetic API test seed SQL through the same validator/deriver/generator pipeline as `bun run generate`.
export const fixtureSeedSql = (): string => {
  if (cachedFixtureSeedSql === undefined) {
    const generated = generateSeedSqlFromDir(FIXTURES_DIR);

    if (Result.isFailure(generated)) {
      throw new Error(
        `Invalid API test fixtures:\n${generated.failure.map(formatDatasetViolation).join("\n")}`,
      );
    }

    cachedFixtureSeedSql = generated.success;
  }

  return cachedFixtureSeedSql;
};

// Migrations in order, then seed SQL generated from the synthetic test fixtures (or a custom seed).
const loadSeededDatabase = async (db: D1, seed: string = fixtureSeedSql()) => {
  const migrations = new URL("../../migrations/", import.meta.url);
  const filenames = (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort();

  for (const filename of filenames) {
    await executeSqlFile(db, await readFile(new URL(filename, migrations), "utf8"));
  }

  await executeSqlFile(db, seed);
};

export interface TestDatabases {
  readonly mf: Miniflare;
  // Migrations then the synthetic fixture seed (or a caller-supplied seed).
  readonly seeded: D1;
  // No tables at all, so every query fails.
  readonly empty: D1;
}

export const startDatabases = async (seed?: string): Promise<TestDatabases> => {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok') } }",
    compatibilityDate: "2026-07-01",
    d1Databases: ["SEEDED", "EMPTY"],
  });

  const seeded = await mf.getD1Database("SEEDED");

  await loadSeededDatabase(seeded, seed);

  return { mf, seeded, empty: await mf.getD1Database("EMPTY") };
};

const options = { disableLogger: true };

export const TEST_RESPONSE_VERSION = "test-response-version";

// The production app (real repositories) over a D1 database.
export const serveD1 = (
  db: D1,
  logger: Layer.Layer<never> = Layer.empty,
  version: string = TEST_RESPONSE_VERSION,
) =>
  HttpRouter.toWebHandler(
    ApiLive.pipe(
      Layer.provide(D1Client.layer({ db })),
      Layer.provide(ResponseVersionLive(version)),
      Layer.provide(HttpServer.layerServices),
      Layer.provideMerge(logger),
    ),
    options,
  );

type Repositories = Layer.Success<typeof RepositoriesLive>;

// Every repository as a stub whose methods die if called; overrides replace the ones a test uses.
const unusedRepositories: Layer.Layer<Repositories> = Layer.mergeAll(
  Layer.mock(SeasonRepository, {}),
  Layer.mock(CastawayRepository, {}),
  Layer.mock(AppearanceRepository, {}),
  Layer.mock(EpisodeRepository, {}),
  Layer.mock(TribalCouncilRepository, {}),
  Layer.mock(TribeRepository, {}),
  Layer.mock(PhaseRepository, {}),
  Layer.mock(FinalTribalCouncilRepository, {}),
  Layer.mock(RankingRepository, {}),
);

// The production routes over stand-in repositories, e.g. `Layer.mock(SeasonRepository, …)`.
export const serveRepositories = <Overridden extends Repositories>(
  overrides: Layer.Layer<Overridden>,
  logger: Layer.Layer<never> = Layer.empty,
  version: string = TEST_RESPONSE_VERSION,
) =>
  HttpRouter.toWebHandler(
    ApiLiveNoDeps.pipe(
      Layer.provide(Layer.merge(unusedRepositories, overrides)),
      Layer.provide(ResponseVersionLive(version)),
      Layer.provide(HttpServer.layerServices),
      Layer.provideMerge(logger),
    ),
    options,
  );

export type WebHandler = ReturnType<typeof serveD1>;

export const request = (
  web: WebHandler,
  method: string,
  path: string,
  headers?: Readonly<Record<string, string>>,
) =>
  Effect.promise(() =>
    web.handler(
      new Request(`http://outwit.test${path}`, headers ? { method, headers } : { method }),
    ),
  );

export const get = (web: WebHandler, path: string, headers?: Readonly<Record<string, string>>) =>
  request(web, "GET", path, headers);

export const json = (response: Response) => Effect.promise(() => response.json());

// Collects `level:message` for every log line, to assert failures are logged.
export const captureLogs = () => {
  const lines: Array<string> = [];

  const layer = Logger.layer([
    Logger.make(({ logLevel, message }) => {
      lines.push(`${logLevel}:${String(message)}`);
    }),
  ]);

  return { lines, layer };
};
