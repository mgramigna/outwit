import * as D1Client from "@effect/sql-d1/D1Client";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Logger } from "effect";
import { HttpRouter, HttpServer, ProblemDetails } from "effect/http";
import { OpenApi } from "effect/http-api";
import { Miniflare } from "miniflare";
import { readdir, readFile } from "node:fs/promises";
import {
  ApiRoutes,
  ApiRoutesNoDeps,
  INTERNAL_PROBLEM_DETAIL,
  OutwitApi,
  PROBLEM_TYPES,
  Seasons,
} from "../src/index.ts";

const executeSqlFile = async (db: Awaited<ReturnType<Miniflare["getD1Database"]>>, sql: string) => {
  for (const statement of sql.split(";")) {
    const trimmed = statement.trim();

    if (trimmed !== "") {
      await db.prepare(trimmed).run();
    }
  }
};

const mf = new Miniflare({
  modules: true,
  script: "export default { fetch() { return new Response('ok') } }",
  compatibilityDate: "2026-07-01",
  d1Databases: ["DB", "UNMIGRATED"],
});

const db = await mf.getD1Database("DB");
const unmigratedDb = await mf.getD1Database("UNMIGRATED");

const web = HttpRouter.toWebHandler(
  ApiRoutes.pipe(Layer.provide(D1Client.layer({ db })), Layer.provide(HttpServer.layerServices)),
  { disableLogger: true },
);

const get = (path: string) =>
  Effect.promise(() => web.handler(new Request(`http://outwit.test${path}`)));

beforeAll(async () => {
  const migrationsDir = new URL("../migrations/", import.meta.url);
  const filenames = (await readdir(migrationsDir)).filter((name) => name.endsWith(".sql")).sort();

  for (const filename of filenames) {
    const migrationSql = await readFile(new URL(filename, migrationsDir), "utf8");
    await executeSqlFile(db, migrationSql);
  }

  const seedSql = await readFile(new URL("../seed/seed.sql", import.meta.url), "utf8");
  await executeSqlFile(db, seedSql);
});

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

describe("GET /api/v1/seasons/:id", () => {
  it.effect("returns Season 1 with all facts and winner null", () =>
    Effect.gen(function* () {
      const response = yield* get("/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT");
      const body = yield* Effect.promise(() => response.json());

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(body).toEqual({
        id: "szn_01M9BT4N54Y11B9EKFDRC461MT",
        number: 1,
        title: "Coral Shoals",
        location: "Isla Corales, Panama",
        filmingStart: "2024-03-04",
        filmingEnd: "2024-04-11",
        premiereDate: "2024-09-18",
        finaleDate: "2024-12-11",
        dayCount: 39,
        winner: null,
      });
    }),
  );

  it.effect("returns Season 3 with nullable facts preserved as null", () =>
    Effect.gen(function* () {
      const response = yield* get("/api/v1/seasons/szn_01M9BT4N80K58AGX1BBTRWXCB8");
      const body = yield* Effect.promise(() => response.json());

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(body).toEqual({
        id: "szn_01M9BT4N80K58AGX1BBTRWXCB8",
        number: 3,
        title: null,
        location: "Mamanuca Islands, Fiji",
        filmingStart: "2026-03-09",
        filmingEnd: "2026-04-03",
        premiereDate: "2026-09-16",
        finaleDate: null,
        dayCount: null,
        winner: null,
      });
    }),
  );

  it.effect("returns 404 problem+json for an unknown szn_ ID", () =>
    Effect.gen(function* () {
      const missingId = "szn_01M9BT4N54Y11B9EKFDRC461ZZ";
      const response = yield* get(`/api/v1/seasons/${missingId}`);
      const body = yield* Effect.promise(() => response.json());

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(body).toEqual({
        type: PROBLEM_TYPES.notFound,
        title: "Not Found",
        status: 404,
        detail: `No Season with ID "${missingId}".`,
      });
    }),
  );

  it.effect("returns 404 problem+json for a malformed ID", () =>
    Effect.gen(function* () {
      const malformedId = "not-a-valid-id";
      const response = yield* get(`/api/v1/seasons/${malformedId}`);
      const body = yield* Effect.promise(() => response.json());

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(body).toEqual({
        type: PROBLEM_TYPES.notFound,
        title: "Not Found",
        status: 404,
        detail: `No Season with ID "${malformedId}".`,
      });
    }),
  );

  it.effect("returns 404 problem+json for a wrong-prefix ID", () =>
    Effect.gen(function* () {
      const wrongPrefixId = "cst_01M9BT4N54Y11B9EKFDRC461MT";
      const response = yield* get(`/api/v1/seasons/${wrongPrefixId}`);
      const body = yield* Effect.promise(() => response.json());

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(body).toEqual({
        type: PROBLEM_TYPES.notFound,
        title: "Not Found",
        status: 404,
        detail: `No Season with ID "${wrongPrefixId}".`,
      });
    }),
  );
});

describe("Unknown /api paths", () => {
  it.effect("returns 404 problem+json for /api/nope", () =>
    Effect.gen(function* () {
      const response = yield* get("/api/nope");
      const body = yield* Effect.promise(() => response.json());

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(body).toEqual({
        type: PROBLEM_TYPES.notFound,
        title: "Not Found",
        status: 404,
        detail: "No route matches GET /api/nope.",
      });
    }),
  );

  it.effect("returns 404 problem+json for /api/v1/castaways", () =>
    Effect.gen(function* () {
      const response = yield* get("/api/v1/castaways");
      const body = yield* Effect.promise(() => response.json());

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(body).toEqual({
        type: PROBLEM_TYPES.notFound,
        title: "Not Found",
        status: 404,
        detail: "No route matches GET /api/v1/castaways.",
      });
    }),
  );
});

describe("Unexpected failures", () => {
  it.effect("returns 404 problem+json for a path starting with //", () =>
    Effect.gen(function* () {
      for (const path of ["//bad:port", "//api/nope"]) {
        const response = yield* get(path);
        const body = yield* Effect.promise(() => response.json());

        expect(response.status).toBe(404);
        expect(body).toMatchObject({
          type: PROBLEM_TYPES.notFound,
          detail: `No route matches GET ${path}.`,
        });
      }
    }),
  );

  it.effect("returns 500 internal problem with generic detail and logs SQL failures", () =>
    Effect.gen(function* () {
      const logged: Array<string> = [];

      const captureLogger = Logger.layer([
        Logger.make(({ logLevel, message }) => {
          logged.push(`${logLevel}:${String(message)}`);
        }),
      ]);

      const failing = HttpRouter.toWebHandler(
        ApiRoutes.pipe(
          Layer.provide(D1Client.layer({ db: unmigratedDb })),
          Layer.provide(HttpServer.layerServices),
          Layer.provideMerge(captureLogger),
        ),
        { disableLogger: true },
      );

      const response = yield* Effect.ensuring(
        Effect.promise(() =>
          failing.handler(
            new Request("http://outwit.test/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT"),
          ),
        ),
        Effect.promise(() => failing.dispose()),
      );

      const body = yield* Effect.promise(() => response.json());

      expect(response.status).toBe(500);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(body).toEqual({
        type: PROBLEM_TYPES.internal,
        title: "Internal Server Error",
        status: 500,
        detail: INTERNAL_PROBLEM_DETAIL,
      });
      expect(JSON.stringify(body)).not.toContain("season");
      expect(logged.some((entry) => entry.startsWith("Error:"))).toBe(true);
    }),
  );

  it.effect("returns 500 internal problem with generic detail and logs defects", () =>
    Effect.gen(function* () {
      const logged: Array<string> = [];

      const captureLogger = Logger.layer([
        Logger.make(({ logLevel, message }) => {
          logged.push(`${logLevel}:${String(message)}`);
        }),
      ]);

      const defectingSeasons = Layer.mock(Seasons, {
        findById: () => Effect.die("secret internal defect"),
      });

      const failing = HttpRouter.toWebHandler(
        ApiRoutesNoDeps.pipe(
          Layer.provide(defectingSeasons),
          Layer.provide(HttpServer.layerServices),
          Layer.provideMerge(captureLogger),
        ),
        { disableLogger: true },
      );

      const response = yield* Effect.ensuring(
        Effect.promise(() =>
          failing.handler(
            new Request("http://outwit.test/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT"),
          ),
        ),
        Effect.promise(() => failing.dispose()),
      );

      const body = yield* Effect.promise(() => response.json());

      expect(response.status).toBe(500);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(body).toEqual({
        type: PROBLEM_TYPES.internal,
        title: "Internal Server Error",
        status: 500,
        detail: INTERNAL_PROBLEM_DETAIL,
      });
      expect(JSON.stringify(body)).not.toContain("secret internal defect");
      expect(logged.some((entry) => entry.startsWith("Error:"))).toBe(true);
    }),
  );
});

describe("OpenAPI problem contract", () => {
  it("declares one shared Problem component for 404 and 500 responses", () => {
    const spec = OpenApi.fromApi(OutwitApi);
    const responses = spec.paths["/api/v1/seasons/{id}"]?.get?.responses;

    expect(spec.components.schemas.Problem).toBeDefined();
    expect(responses?.[404]?.content?.[ProblemDetails.contentType]?.schema).toEqual({
      $ref: "#/components/schemas/Problem",
    });
    expect(responses?.[500]?.content?.[ProblemDetails.contentType]?.schema).toEqual({
      $ref: "#/components/schemas/Problem",
    });
  });
});
