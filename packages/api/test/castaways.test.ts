import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { CastawayDetail, CastawayList } from "../src/castaways/api.ts";
import { listCursor } from "../src/http/pagination.ts";
import { Problem } from "../src/http/problems.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";
import {
  appearance,
  caramoan,
  castaway,
  castaways,
  redemptionIsland,
  seasonSummary,
  worldsApart,
} from "./support/data.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const FRANCESCA = {
  id: castaway("Francesca Hogi").id,
  name: "Francesca Hogi",
  birthDate: "1974-11-03",
  appearances: [
    {
      ...appearance(redemptionIsland, "Francesca"),
      season: seasonSummary(redemptionIsland),
      placement: 18,
    },
    { ...appearance(caramoan, "Francesca"), season: seasonSummary(caramoan), placement: 20 },
  ],
};

const CASTAWAY_NAMES = castaways.map(({ name }) => name).toSorted();

const notFound = (detail: string) => ({
  type: "https://outwit.dev/api/docs#problem-not-found",
  title: "Not Found",
  status: 404,
  detail,
});

const decodeCastawayList = Schema.decodeUnknownEffect(CastawayList);
const decodeCastawayDetail = Schema.decodeUnknownEffect(CastawayDetail);
const decodeProblem = Schema.decodeUnknownEffect(Problem);

const expectInvalidRequest = (response: Response, expectedParamNames: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);

    const body = yield* decodeProblem(yield* json(response));

    expect(body.type).toBe("https://outwit.dev/api/docs#problem-invalid-request");
    expect(body.title).toBe("Bad Request");
    expect(body.status).toBe(400);
    expect(body.detail.length).toBeGreaterThan(0);
    expect(body.invalidParams?.map((param) => param.name)).toEqual(expectedParamNames);
    expect(body.invalidParams?.every((param) => param.reason.length > 0)).toBe(true);
  });

const walkCastawayPages = (limit: number, extraQuery?: string) =>
  Effect.gen(function* () {
    const pages: Array<CastawayList> = [];
    let cursor: string | null = null;

    do {
      const params = [`limit=${limit}`];

      if (extraQuery !== undefined) {
        params.push(extraQuery);
      }

      if (cursor !== null) {
        params.push(`cursor=${encodeURIComponent(cursor)}`);
      }

      const response = yield* get(web, `/api/v1/castaways?${params.join("&")}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");

      const page = yield* decodeCastawayList(yield* json(response));

      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor !== null);

    return pages;
  });

describe("GET /api/v1/castaways", () => {
  it.effect("lists Castaways by name and ID with the same representation as detail", () =>
    Effect.gen(function* () {
      const pages = yield* walkCastawayPages(100);
      const items = pages.flatMap((page) => page.data);
      expect(items.map(({ name }) => name)).toEqual(CASTAWAY_NAMES);
      expect(items.map(({ id }) => id)).toEqual(
        castaways
          .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1))
          .map(({ id }) => id),
      );
      expect(items.find(({ id }) => id === FRANCESCA.id)).toEqual(FRANCESCA);
      const response = yield* get(web, `/api/v1/castaways/${FRANCESCA.id}`);
      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual(FRANCESCA);
    }),
  );

  it.effect("omits wikiPageId from Castaway list responses", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/castaways?name=Francesca");
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* json(response);
      expect(body).toEqual({ data: [FRANCESCA], nextCursor: null });
    }),
  );

  it.effect("walks all Castaways across multiple pages without overlap", () =>
    Effect.gen(function* () {
      const pages = yield* walkCastawayPages(73);
      const combined = pages.flatMap((page) => page.data);
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.at(-1)?.nextCursor).toBeNull();
      expect(combined.map(({ name }) => name)).toEqual(CASTAWAY_NAMES);
      expect(new Set(combined.map(({ id }) => id)).size).toBe(castaways.length);
    }),
  );

  it.effect("filters Castaways by a case-insensitive name fragment", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/castaways?name=cesca%20ho");
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeCastawayList(yield* json(response));
      expect(body).toEqual({ data: [FRANCESCA], nextCursor: null });
    }),
  );

  it.effect("filters multiple matches in name order", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/castaways?name=fran");
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeCastawayList(yield* json(response));
      expect(body.data.map(({ name }) => name)).toEqual(
        CASTAWAY_NAMES.filter((name) => name.toLowerCase().includes("fran")),
      );
      expect(body.data.length).toBeGreaterThan(1);
      expect(body.nextCursor).toBeNull();
    }),
  );

  it.effect("paginates name matches while preserving embedded Appearances", () =>
    Effect.gen(function* () {
      const full = yield* walkCastawayPages(100, "name=fran");
      const pages = yield* walkCastawayPages(1, "name=fran");
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.at(-1)?.nextCursor).toBeNull();
      expect(pages.flatMap((page) => page.data)).toEqual(full.flatMap((page) => page.data));
      expect(pages.flatMap((page) => page.data).find(({ id }) => id === FRANCESCA.id)).toEqual(
        FRANCESCA,
      );
    }),
  );

  it.effect("returns 200 with an empty list for a ?name= miss", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/castaways?name=nonexistent");

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual({
        data: [],
        nextCursor: null,
      });
    }),
  );

  it.effect.each([
    ["%", "%25"],
    ["_", "_"],
    ["\\", "%5C"],
  ] as const)("treats LIKE wildcard character %s literally in ?name=", ([, encoded]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways?name=${encoded}`);

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual({
        data: [],
        nextCursor: null,
      });
    }),
  );

  it.effect.each([
    ["whitespace-only name=%20%20", "name=%20%20"],
    ["empty name=", "name="],
  ] as const)("returns a 400 invalid-request problem for %s", ([, query]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways?${query}`);

      yield* expectInvalidRequest(response, ["name"]);
    }),
  );

  it.effect.each([
    ["a garbage cursor", "not-a-valid-cursor!!!"],
    ["an empty cursor", ""],
    [
      "a cursor with another list's tag",
      listCursor("seasons", [Schema.Int]).encode([1, "szn_123"]),
    ],
  ] as const)("returns a 400 invalid-request problem for %s", ([, cursor]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways?cursor=${encodeURIComponent(cursor)}`);

      yield* expectInvalidRequest(response, ["cursor"]);
    }),
  );
});

describe("GET /api/v1/castaways/{id}", () => {
  it.effect("returns Francesca’s two Appearances in Season order", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways/${FRANCESCA.id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeCastawayDetail(yield* json(response));
      expect(body).toEqual(FRANCESCA);
    }),
  );

  it.effect("omits wikiPageId from Castaway detail", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways/${FRANCESCA.id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* json(response);
      expect(body).toEqual(FRANCESCA);
    }),
  );

  it.effect("returns a null birthDate for Vince S.", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways/${castaway("Vince S.").id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeCastawayDetail(yield* json(response));
      expect(body.name).toBe("Vince S.");
      expect(body.birthDate).toBeNull();
      expect(body.appearances[0]?.season).toEqual(seasonSummary(worldsApart));
    }),
  );

  it.effect.each([
    ["an unknown ID", "cst_00000000000000000000000000"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", redemptionIsland.id],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Castaway with ID "${id}".`));
    }),
  );
});
