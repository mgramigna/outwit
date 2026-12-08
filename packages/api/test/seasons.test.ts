import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { ProblemDetails } from "effect/http";
import { get, json, serveD1, startDatabases } from "./support/app.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const notFound = (detail: string) => ({
  type: "https://outwit.dev/api/docs#problem-not-found",
  title: "Not Found",
  status: 404,
  detail,
});

describe("GET /api/v1/seasons/{id}", () => {
  it.effect("returns the Season's facts with winner null", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT");

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual({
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

  it.effect("returns unknown facts of an airing Season as null", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons/szn_01M9BT4N80K58AGX1BBTRWXCB8");

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual({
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

  it.effect.each([
    ["an unknown ID", "szn_01M9BT4N54Y11B9EKFDRC461ZZ"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", "cst_01M9BT4N54Y11B9EKFDRC461MT"],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Season with ID "${id}".`));
    }),
  );
});
