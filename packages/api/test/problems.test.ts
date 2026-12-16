import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { ProblemDetails } from "effect/http";
import { OpenApi } from "effect/http-api";
import { OutwitApi } from "../src/index.ts";
import { SeasonRepository } from "../src/seasons/repository.ts";
import {
  captureLogs,
  get,
  json,
  request,
  serveD1,
  serveRepositories,
  startDatabases,
  type WebHandler,
} from "./support/app.ts";

const { mf, seeded, empty } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const internal = {
  type: "https://outwit.dev/api/docs#problem-internal",
  title: "Internal Server Error",
  status: 500,
  detail: "An unexpected error occurred.",
};

describe("unknown paths under /api", () => {
  it.effect.each(["/api/nope", "/api/v1/nope", "//bad:port", "//api/nope"])(
    "returns a 404 not-found problem for GET %s",
    (path) =>
      Effect.gen(function* () {
        const response = yield* get(web, path);

        expect(response.status).toBe(404);
        expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
        expect(yield* json(response)).toEqual({
          type: "https://outwit.dev/api/docs#problem-not-found",
          title: "Not Found",
          status: 404,
          detail: `No route matches GET ${path}.`,
        });
      }),
  );

  it.effect("returns 404 (not 405) for POST to an unknown path", () =>
    Effect.gen(function* () {
      const response = yield* request(web, "POST", "/api/nope");

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(response.headers.get("allow")).toBeNull();
      expect(yield* json(response)).toEqual({
        type: "https://outwit.dev/api/docs#problem-not-found",
        title: "Not Found",
        status: 404,
        detail: "No route matches POST /api/nope.",
      });
    }),
  );
});

describe("unsupported methods on existing /api paths", () => {
  it.effect.each([
    ["POST", "/api/v1/seasons"],
    ["DELETE", "/api/v1/seasons"],
    ["POST", "/api/v1/seasons/szn_01M9K3HSXMP80ACSF44MX5GPV0"],
    ["DELETE", "/api/v1/seasons/szn_01M9K3HSXMP80ACSF44MX5GPV0"],
  ] as const)("returns a 405 problem with Allow header for %s %s", ([method, path]) =>
    Effect.gen(function* () {
      const response = yield* request(web, method, path);

      expect(response.status).toBe(405);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
      expect(yield* json(response)).toEqual({
        type: "about:blank",
        title: "Method Not Allowed",
        status: 405,
        detail: `Method ${method} is not allowed for ${path}.`,
      });
    }),
  );

  it.effect("serves HEAD on GET routes with status 200 and an empty body", () =>
    Effect.gen(function* () {
      const response = yield* request(web, "HEAD", "/api/v1/seasons");
      const text = yield* Effect.promise(() => response.text());

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(text).toBe("");
    }),
  );
});

describe("malformed path IDs", () => {
  // Every repository is a stub that dies when called, so a 404 here means no query ran.
  const noRepositories = serveRepositories(Layer.empty);

  afterAll(async () => {
    await noRepositories.dispose();
  });

  it.effect.each([
    ["/api/v1/seasons/not-a-valid-id", "Season"],
    ["/api/v1/seasons/cst_01M9K3HZTBR8H39R25JGDG8T1S/episodes", "Season"],
    ["/api/v1/seasons/szn_bad/final-tribal-council", "Season"],
    ["/api/v1/castaways/szn_01M9K3HSXMP80ACSF44MX5GPV0", "Castaway"],
    ["/api/v1/castaways/not-a-valid-id/appearances", "Castaway"],
    ["/api/v1/appearances/not-a-valid-id", "Appearance"],
    ["/api/v1/episodes/not-a-valid-id", "Episode"],
    ["/api/v1/tribes/not-a-valid-id", "Tribe"],
    ["/api/v1/tribal-councils/not-a-valid-id", "Tribal Council"],
  ] as const)("returns a 404 for %s without querying (%s)", ([path, resource]) =>
    Effect.gen(function* () {
      const response = yield* get(noRepositories, path);
      const body = yield* json(response);

      expect(response.status).toBe(404);
      expect(body).toMatchObject({
        status: 404,
        detail: expect.stringContaining(`No ${resource}`),
      });
    }),
  );
});

describe("unknown query parameters", () => {
  // Every repository is a stub that dies when called, so a 400 here means no query ran.
  const noRepositories = serveRepositories(Layer.empty);

  afterAll(async () => {
    await noRepositories.dispose();
  });

  const paths = Object.keys(OpenApi.fromApi(OutwitApi).paths);

  it.effect.each(paths)("returns a 400 naming the parameter for GET %s", (path) =>
    Effect.gen(function* () {
      const response = yield* get(noRepositories, `${path.replace("{id}", "x")}?nope=1`);

      expect(response.status).toBe(400);
      expect(yield* json(response)).toMatchObject({
        invalidParams: expect.arrayContaining([
          { name: "nope", reason: expect.stringContaining("Unknown parameter.") },
        ]),
      });
    }),
  );
});

describe("unexpected failures", () => {
  const requestSeason = (failing: WebHandler) =>
    get(failing, "/api/v1/seasons/szn_01M9K3HSXMP80ACSF44MX5GPV0").pipe(
      Effect.ensuring(Effect.promise(() => failing.dispose())),
    );

  it.effect("turns a failed D1 query into a logged, generic 500 internal problem", () =>
    Effect.gen(function* () {
      const logs = captureLogs();
      const response = yield* requestSeason(serveD1(empty, logs.layer));
      const body = yield* json(response);

      expect(response.status).toBe(500);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(body).toEqual(internal);
      expect(logs.lines.some((line) => line.startsWith("Error:"))).toBe(true);
    }),
  );

  it.effect("turns a defect into a logged, generic 500 internal problem", () =>
    Effect.gen(function* () {
      const logs = captureLogs();

      const defecting = Layer.mock(SeasonRepository, {
        findById: () => Effect.die("secret internal defect"),
      });

      const response = yield* requestSeason(serveRepositories(defecting, logs.layer));

      const body = yield* json(response);

      expect(response.status).toBe(500);
      expect(body).toEqual(internal);
      expect(JSON.stringify(body)).not.toContain("secret");
      expect(logs.lines.some((line) => line.startsWith("Error:"))).toBe(true);
    }),
  );
});

describe("OpenAPI problem contract", () => {
  it("declares one shared Problem component and only attaches applicable problems per operation", () => {
    const spec = OpenApi.fromApi(OutwitApi);
    const problemRef = { $ref: "#/components/schemas/Problem" };
    const listResponses = spec.paths["/api/v1/seasons"]?.get?.responses;
    const itemResponses = spec.paths["/api/v1/seasons/{id}"]?.get?.responses;

    expect(spec.components.schemas.Problem).toBeDefined();
    expect(spec.components.schemas.Problem?.properties).toHaveProperty("invalidParams");
    expect(spec.components.schemas.Problem?.required).not.toContain("invalidParams");

    expect(spec.components.schemas.SeasonList).toBeDefined();
    expect(listResponses?.[200]?.content?.["application/json"]?.schema).toEqual({
      $ref: "#/components/schemas/SeasonList",
    });
    expect(listResponses?.[400]?.content?.[ProblemDetails.contentType]?.schema).toEqual(problemRef);
    expect(listResponses?.[404]).toBeUndefined();
    expect(listResponses?.[500]?.content?.[ProblemDetails.contentType]?.schema).toEqual(problemRef);

    expect(itemResponses?.[400]?.content?.[ProblemDetails.contentType]?.schema).toEqual(problemRef);
    expect(itemResponses?.[404]?.content?.[ProblemDetails.contentType]?.schema).toEqual(problemRef);
    expect(itemResponses?.[500]?.content?.[ProblemDetails.contentType]?.schema).toEqual(problemRef);
  });
});
