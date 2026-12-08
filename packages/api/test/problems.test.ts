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
  serveD1,
  serveRepositories,
  startDatabases,
  type WebHandler,
} from "./support/app.ts";

// Cross-cutting problem behaviour: unknown routes, unexpected failures and the OpenAPI contract.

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
  it.effect.each(["/api/nope", "/api/v1/castaways", "//bad:port", "//api/nope"])(
    "returns a 404 not-found problem for %s",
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
});

describe("unexpected failures", () => {
  const requestSeason = (failing: WebHandler) =>
    get(failing, "/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT").pipe(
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
  it("declares one shared Problem component for 404 and 500 responses", () => {
    const spec = OpenApi.fromApi(OutwitApi);
    const responses = spec.paths["/api/v1/seasons/{id}"]?.get?.responses;
    const problemRef = { $ref: "#/components/schemas/Problem" };

    expect(spec.components.schemas.Problem).toBeDefined();
    expect(responses?.[404]?.content?.[ProblemDetails.contentType]?.schema).toEqual(problemRef);
    expect(responses?.[500]?.content?.[ProblemDetails.contentType]?.schema).toEqual(problemRef);
  });
});
