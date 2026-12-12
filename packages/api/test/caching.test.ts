import { afterAll, describe, expect, it } from "@effect/vitest";
import { Digest } from "effect/crypto";
import { Effect, Layer } from "effect";
import { deriveDataset } from "@outwit/domain";
import {
  CACHE_CONTROL_ERROR,
  CACHE_CONTROL_OK,
  DOCS_PATH,
  matchesIfNoneMatch,
  OPENAPI_PATH,
  responseVersion,
  weakEtag,
} from "../src/index.ts";
import {
  EDGE_CACHE_CONTROL_HEADER,
  EDGE_CACHE_CONTROL_NOT_MODIFIED,
  EDGE_CACHE_CONTROL_OK,
} from "../src/http/caching.ts";
import { SeasonRepository } from "../src/seasons/repository.ts";
import { seedSql } from "../src/seed.ts";
import {
  fixtureSeedSql,
  get,
  json,
  request,
  serveD1,
  serveRepositories,
  startDatabases,
  TEST_RESPONSE_VERSION,
} from "./support/app.ts";

const { mf, seeded, empty } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const expectedEtag = weakEtag(TEST_RESPONSE_VERSION);

describe("200 caching headers", () => {
  it.effect.each([
    "/api/v1/seasons",
    "/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT",
    OPENAPI_PATH,
    DOCS_PATH,
  ])("returns the shared weak ETag and public Cache-Control for %s", (path) =>
    Effect.gen(function* () {
      const response = yield* get(web, path);

      expect(response.status).toBe(200);
      expect(response.headers.get("etag")).toBe(expectedEtag);
      expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_OK);
      expect(response.headers.get(EDGE_CACHE_CONTROL_HEADER)).toBe(EDGE_CACHE_CONTROL_OK);
    }),
  );

  it.effect("uses the version supplied to the app", () =>
    Effect.gen(function* () {
      const custom = serveD1(seeded, Layer.empty, "custom-build-42");

      const response = yield* get(custom, "/api/v1/seasons").pipe(
        Effect.ensuring(Effect.promise(() => custom.dispose())),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("etag")).toBe('W/"custom-build-42"');
      expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_OK);
    }),
  );

  it.effect(
    "changes the HTTP ETag when the seed SQL changes from an empty dataset to populated data",
    () =>
      Effect.gen(function* () {
        // Test-owned rather than the committed seed, which stops being empty once a Season is published.
        const emptySeed = seedSql(deriveDataset({ castaways: [], seasons: [] }));

        const buildId = "same-build-sha";

        const [emptyVersion, populatedVersion] = yield* Effect.all([
          responseVersion({ seedSql: emptySeed, buildId }),
          responseVersion({ seedSql: fixtureSeedSql(), buildId }),
        ]).pipe(Effect.provide(Digest.layerWebCrypto));

        expect(emptyVersion).not.toBe(populatedVersion);

        const emptyDbs = yield* Effect.promise(() => startDatabases(emptySeed));
        const emptyApp = serveD1(emptyDbs.seeded, Layer.empty, emptyVersion);
        const populatedApp = serveD1(seeded, Layer.empty, populatedVersion);

        const cleanup = Effect.promise(async () => {
          await populatedApp.dispose();
          await emptyApp.dispose();
          await emptyDbs.mf.dispose();
        });

        yield* Effect.gen(function* () {
          const emptyResponse = yield* get(emptyApp, "/api/v1/seasons");
          const emptyEtag = emptyResponse.headers.get("etag");

          expect(emptyResponse.status).toBe(200);
          expect(emptyEtag).toBe(weakEtag(emptyVersion));
          expect(yield* json(emptyResponse)).toEqual({ data: [], nextCursor: null });

          const populatedResponse = yield* get(populatedApp, "/api/v1/seasons", {
            "if-none-match": emptyEtag ?? "",
          });

          expect(populatedResponse.status).toBe(200);
          expect(populatedResponse.headers.get("etag")).toBe(weakEtag(populatedVersion));
          expect(populatedResponse.headers.get("etag")).not.toBe(emptyEtag);
        }).pipe(Effect.ensuring(cleanup));
      }),
  );
});

describe("If-None-Match conditional requests", () => {
  it.effect.each([
    ["weak tag", expectedEtag],
    ["strong tag", `"${TEST_RESPONSE_VERSION}"`],
    ["tag list with weak match", `W/"stale", ${expectedEtag}, "other"`],
    ["tag list with quoted comma and strong match", `"a,b", "${TEST_RESPONSE_VERSION}"`],
  ] as const)("returns 304 without running any repository or D1 query for %s", ([, header]) =>
    Effect.gen(function* () {
      let queryCount = 0;

      const spyRepo = Layer.mock(SeasonRepository, {
        list: () => {
          queryCount++;

          return Effect.die("list must not run on 304");
        },
        findById: () => {
          queryCount++;

          return Effect.die("findById must not run on 304");
        },
      });

      const spied = serveRepositories(spyRepo);

      const [listResponse, itemResponse] = yield* Effect.all([
        get(spied, "/api/v1/seasons", { "if-none-match": header }),
        get(spied, "/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT", {
          "if-none-match": header,
        }),
      ]).pipe(Effect.ensuring(Effect.promise(() => spied.dispose())));

      expect(queryCount).toBe(0);

      for (const response of [listResponse, itemResponse]) {
        expect(response.status).toBe(304);
        expect(response.headers.get("etag")).toBe(expectedEtag);
        expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_OK);
        expect(yield* Effect.promise(() => response.text())).toBe("");
      }
    }),
  );

  it.effect("returns 304 on an unmigrated D1 database without touching D1", () =>
    Effect.gen(function* () {
      const brokenDb = serveD1(empty);

      const response = yield* get(brokenDb, "/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT", {
        "if-none-match": expectedEtag,
      }).pipe(Effect.ensuring(Effect.promise(() => brokenDb.dispose())));

      expect(response.status).toBe(304);
      expect(response.headers.get("etag")).toBe(expectedEtag);
      expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_OK);
      expect(yield* Effect.promise(() => response.text())).toBe("");
    }),
  );

  it.effect("returns 304 for matching HEAD requests and docs endpoints", () =>
    Effect.gen(function* () {
      const [headResponse, openapiResponse, docsResponse] = yield* Effect.all([
        request(web, "HEAD", "/api/v1/seasons", { "if-none-match": expectedEtag }),
        get(web, OPENAPI_PATH, { "if-none-match": expectedEtag }),
        get(web, DOCS_PATH, { "if-none-match": expectedEtag }),
      ]);

      for (const response of [headResponse, openapiResponse, docsResponse]) {
        expect(response.status).toBe(304);
        expect(response.headers.get(EDGE_CACHE_CONTROL_HEADER)).toBe(
          EDGE_CACHE_CONTROL_NOT_MODIFIED,
        );
        expect(response.headers.get("etag")).toBe(expectedEtag);
        expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_OK);
        expect(yield* Effect.promise(() => response.text())).toBe("");
      }
    }),
  );

  it.effect.each([
    ["stale weak tag", 'W/"different-version"'],
    ["stale list", 'W/"old-1", "old-2"'],
    ["lowercase weak indicator", `w/"${TEST_RESPONSE_VERSION}"`],
    ["unquoted token", TEST_RESPONSE_VERSION],
  ] as const)("returns 200 with body when If-None-Match does not match (%s)", ([, header]) =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT", {
        "if-none-match": header,
      });

      expect(response.status).toBe(200);
      expect(response.headers.get("etag")).toBe(expectedEtag);
      expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_OK);
      expect(yield* json(response)).toMatchObject({ id: "szn_01M9BT4N54Y11B9EKFDRC461MT" });
    }),
  );

  it.effect("a matching ETag on an unknown path is still a 404 not-found, not a 304", () =>
    Effect.gen(function* () {
      for (const header of [expectedEtag, "*"]) {
        const response = yield* get(web, "/api/nope", { "if-none-match": header });

        expect(response.status).toBe(404);
        expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_ERROR);
        expect(response.headers.get("etag")).toBeNull();
      }
    }),
  );

  it.effect("If-None-Match: * is a 304 for an existing resource and a 404 for an unknown one", () =>
    Effect.gen(function* () {
      const existing = yield* get(web, "/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT", {
        "if-none-match": "*",
      });

      const unknown = yield* get(web, "/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461ZZ", {
        "if-none-match": "*",
      });

      expect(existing.status).toBe(304);
      expect(existing.headers.get("etag")).toBe(expectedEtag);
      expect(yield* Effect.promise(() => existing.text())).toBe("");
      expect(unknown.status).toBe(404);
      expect(unknown.headers.get("cache-control")).toBe(CACHE_CONTROL_ERROR);
    }),
  );

  it.effect("does not short-circuit non-GET/HEAD requests to 304", () =>
    Effect.gen(function* () {
      const response = yield* request(web, "POST", "/api/v1/seasons", { "if-none-match": "*" });

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
      expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_ERROR);
      expect(response.headers.get("etag")).toBeNull();
    }),
  );
});

describe("error responses carry Cache-Control: no-store", () => {
  it.effect("400 invalid-request problem carries no-store and no ETag", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons?limit=0");

      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_ERROR);
      expect(response.headers.get("etag")).toBeNull();
    }),
  );

  it.effect("404 handler problem carries no-store and no ETag", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons/szn_missing");

      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_ERROR);
      expect(response.headers.get("etag")).toBeNull();
    }),
  );

  it.effect("404 boundary problem for unknown route carries no-store and no ETag", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/nope");

      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_ERROR);
      expect(response.headers.get("etag")).toBeNull();
    }),
  );

  it.effect("405 boundary problem carries no-store and no ETag", () =>
    Effect.gen(function* () {
      const response = yield* request(web, "DELETE", "/api/v1/seasons");

      expect(response.status).toBe(405);
      expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_ERROR);
      expect(response.headers.get("etag")).toBeNull();
    }),
  );

  it.effect("500 D1 failure carries no-store and no ETag", () =>
    Effect.gen(function* () {
      const brokenDb = serveD1(empty);

      const response = yield* get(brokenDb, "/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT").pipe(
        Effect.ensuring(Effect.promise(() => brokenDb.dispose())),
      );

      expect(response.status).toBe(500);
      expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_ERROR);
      expect(response.headers.get("etag")).toBeNull();
    }),
  );

  it.effect("500 boundary defect carries no-store and no ETag", () =>
    Effect.gen(function* () {
      const defecting = serveRepositories(
        Layer.mock(SeasonRepository, {
          findById: () => Effect.die("unexpected boom"),
        }),
      );

      const response = yield* get(defecting, "/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT").pipe(
        Effect.ensuring(Effect.promise(() => defecting.dispose())),
      );

      expect(response.status).toBe(500);
      expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL_ERROR);
      expect(response.headers.get("etag")).toBeNull();
    }),
  );
});

describe("responseVersion", () => {
  const version = (seedSql: string, buildId: string) =>
    responseVersion({ seedSql, buildId }).pipe(Effect.provide(Digest.layerWebCrypto));

  it.effect("is deterministic and returns a lowercase hex token", () =>
    Effect.gen(function* () {
      const first = yield* version("INSERT INTO season VALUES (1);", "abc123");
      const second = yield* version("INSERT INTO season VALUES (1);", "abc123");

      expect(first).toBe(second);
      expect(first).toMatch(/^[0-9a-f]{32}$/);
    }),
  );

  it.effect("changes when seed SQL changes", () =>
    Effect.gen(function* () {
      const a = yield* version("INSERT INTO season VALUES (1);", "abc123");
      const b = yield* version("INSERT INTO season VALUES (2);", "abc123");

      expect(a).not.toBe(b);
    }),
  );

  it.effect("changes when build id changes", () =>
    Effect.gen(function* () {
      const a = yield* version("INSERT INTO season VALUES (1);", "sha-1");
      const b = yield* version("INSERT INTO season VALUES (1);", "sha-2");

      expect(a).not.toBe(b);
    }),
  );

  it.effect("separates seedSql and buildId boundaries unambiguously", () =>
    Effect.gen(function* () {
      const a = yield* version("ab", "c");
      const b = yield* version("a", "bc");

      expect(a).not.toBe(b);
    }),
  );
});

describe("matchesIfNoneMatch", () => {
  it("handles edge cases", () => {
    expect(matchesIfNoneMatch(undefined, "v1")).toBe(false);
    expect(matchesIfNoneMatch("   ", "v1")).toBe(false);
    expect(matchesIfNoneMatch(" * ", "v1")).toBe(false);
    expect(matchesIfNoneMatch('W/"v1"', "v1")).toBe(true);
    expect(matchesIfNoneMatch('"v1"', "v1")).toBe(true);
    expect(matchesIfNoneMatch('W/"v1"trailing', "v1")).toBe(false);
    expect(matchesIfNoneMatch('W/"v10"', "v1")).toBe(false);
    expect(matchesIfNoneMatch('W/"x", "a,b", W/"v1"', "v1")).toBe(true);
  });
});
