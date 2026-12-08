import * as D1Client from "@effect/sql-d1/D1Client";
import { Effect, Layer, Logger } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { Miniflare } from "miniflare";
import { readdir, readFile } from "node:fs/promises";
import { ApiLive, ApiLiveNoDeps, RepositoriesLive } from "../../src/index.ts";

// Seam A harness: the real app, in process, over Miniflare D1.

type D1 = Awaited<ReturnType<Miniflare["getD1Database"]>>;

const executeSqlFile = async (db: D1, sql: string) => {
  for (const statement of sql.split(";")) {
    const trimmed = statement.trim();

    if (trimmed !== "") {
      await db.prepare(trimmed).run();
    }
  }
};

// Migrations in order, then the committed seed, as Alchemy applies them.
const loadSeededDatabase = async (db: D1) => {
  const migrations = new URL("../../migrations/", import.meta.url);
  const filenames = (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort();

  for (const filename of filenames) {
    await executeSqlFile(db, await readFile(new URL(filename, migrations), "utf8"));
  }

  await executeSqlFile(db, await readFile(new URL("../../seed/seed.sql", import.meta.url), "utf8"));
};

export interface TestDatabases {
  readonly mf: Miniflare;
  // Migrations then the committed seed.
  readonly seeded: D1;
  // No tables at all, so every query fails.
  readonly empty: D1;
}

export const startDatabases = async (): Promise<TestDatabases> => {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok') } }",
    compatibilityDate: "2026-07-01",
    d1Databases: ["SEEDED", "EMPTY"],
  });

  const seeded = await mf.getD1Database("SEEDED");

  await loadSeededDatabase(seeded);

  return { mf, seeded, empty: await mf.getD1Database("EMPTY") };
};

const options = { disableLogger: true };

// The production app (real repositories) over a D1 database.
export const serveD1 = (db: D1, logger: Layer.Layer<never> = Layer.empty) =>
  HttpRouter.toWebHandler(
    ApiLive.pipe(
      Layer.provide(D1Client.layer({ db })),
      Layer.provide(HttpServer.layerServices),
      Layer.provideMerge(logger),
    ),
    options,
  );

// The production routes over stand-in repositories, e.g. `Layer.mock(SeasonRepository, …)`.
export const serveRepositories = (
  repositories: Layer.Layer<Layer.Success<typeof RepositoriesLive>>,
  logger: Layer.Layer<never> = Layer.empty,
) =>
  HttpRouter.toWebHandler(
    ApiLiveNoDeps.pipe(
      Layer.provide(repositories),
      Layer.provide(HttpServer.layerServices),
      Layer.provideMerge(logger),
    ),
    options,
  );

export type WebHandler = ReturnType<typeof serveD1>;

export const get = (web: WebHandler, path: string) =>
  Effect.promise(() => web.handler(new Request(`http://outwit.test${path}`)));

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
