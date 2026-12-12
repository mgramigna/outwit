import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { listCursor } from "../src/http/pagination.ts";
import { Problem } from "../src/http/problems.ts";
import { SeasonList } from "../src/seasons/api.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const SEEDED_SEASONS = [
  {
    id: "szn_01M9BT4N54Y11B9EKFDRC461MT",
    number: 1,
    title: "Coral Shoals",
    location: "Isla Corales, Panama",
    filmingStart: "2024-03-04",
    filmingEnd: "2024-04-11",
    premiereDate: "2024-09-18",
    finaleDate: "2024-12-11",
    dayCount: 39,
    winner: {
      id: "apr_01M9C1Z5BMQKG58253Y59JV505",
      castawayId: "cst_01M9C1Z442TEFBMHVYA62Z1KFH",
      billedName: "Camila Reyes",
    },
  },
  {
    id: "szn_01M9BT4N6HYTPMQXV0PV6DN1W2",
    number: 2,
    title: "Tempest",
    location: "Viti Levu, Fiji",
    filmingStart: "2025-03-10",
    filmingEnd: "2025-04-15",
    premiereDate: "2025-09-17",
    finaleDate: "2025-12-10",
    dayCount: 37,
    winner: {
      id: "apr_01M9C1Z5MEYFS90PEPD5XRQD8X",
      castawayId: "cst_01M9C1Z436S62Z54VVNZ2CG7J4",
      billedName: "Priya Nair",
    },
  },
  {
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
  },
] as const;

const notFound = (detail: string) => ({
  type: "https://outwit.dev/api/docs#problem-not-found",
  title: "Not Found",
  status: 404,
  detail,
});

const decodeSeasonList = Schema.decodeUnknownEffect(SeasonList);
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

const walkAllPages = (limit: number) =>
  Effect.gen(function* () {
    const pages: Array<SeasonList> = [];
    let cursor: string | null = null;

    do {
      const query: string = cursor === null ? `limit=${limit}` : `limit=${limit}&cursor=${cursor}`;
      const response = yield* get(web, `/api/v1/seasons?${query}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");

      const page: SeasonList = yield* decodeSeasonList(yield* json(response));

      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor !== null);

    return pages;
  });

describe("GET /api/v1/seasons", () => {
  it.effect(
    "lists Seasons ordered by number with the same representation as GET /seasons/{id}",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, "/api/v1/seasons");

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(yield* json(response)).toEqual({
          data: SEEDED_SEASONS,
          nextCursor: null,
        });
      }),
  );

  it.effect("paginates through all Seasons with limit=1 until nextCursor is null", () =>
    Effect.gen(function* () {
      const pages = yield* walkAllPages(1);

      expect(pages.map((page) => page.data.length)).toEqual([1, 1, 1]);
      expect(pages[0]?.nextCursor).not.toBeNull();
      expect(pages[1]?.nextCursor).not.toBeNull();
      expect(pages[2]?.nextCursor).toBeNull();
      expect(pages.flatMap((page) => page.data)).toEqual(SEEDED_SEASONS);
    }),
  );

  it.effect("paginates through all Seasons with limit=2 until nextCursor is null", () =>
    Effect.gen(function* () {
      const pages = yield* walkAllPages(2);

      expect(pages.map((page) => page.data.length)).toEqual([2, 1]);
      expect(pages[0]?.nextCursor).not.toBeNull();
      expect(pages[1]?.nextCursor).toBeNull();
      expect(pages.flatMap((page) => page.data)).toEqual(SEEDED_SEASONS);
    }),
  );

  it.effect("filters by ?number= when matching", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons?number=2");

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual({
        data: [SEEDED_SEASONS[1]],
        nextCursor: null,
      });
    }),
  );

  it.effect("returns an empty list for a ?number= miss", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons?number=99");

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual({
        data: [],
        nextCursor: null,
      });
    }),
  );

  it.effect("filters by several comma-separated numbers", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons?number=3,1");

      expect(yield* json(response)).toEqual({
        data: [SEEDED_SEASONS[0], SEEDED_SEASONS[2]],
        nextCursor: null,
      });
    }),
  );

  it.effect.each([
    ["coral", [1]],
    ["T\u00c9MPEST", [2]],
    ["nowhere", []],
  ] as const)(
    "filters by ?title=%s ignoring case and accents, never matching an untitled Season",
    ([title, numbers]) =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons?title=${encodeURIComponent(title)}`);
        const body = yield* decodeSeasonList(yield* json(response));

        expect(body.data.map((season) => season.number)).toEqual(numbers);
      }),
  );

  it.effect("finds the latest Season with ?order=desc&limit=1", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons?order=desc&limit=1");
      const body = yield* decodeSeasonList(yield* json(response));

      expect(body.data).toEqual([SEEDED_SEASONS[2]]);
      expect(body.nextCursor).not.toBeNull();
    }),
  );

  it.effect("rejects unknown query parameters, naming them and the accepted ones", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons?nubmer=1&extra=123");

      expect(response.status).toBe(400);
      expect(yield* json(response)).toMatchObject({
        type: "https://outwit.dev/api/docs#problem-invalid-request",
        invalidParams: ["nubmer", "extra"].map((name) => ({
          name,
          reason: "Unknown parameter. This endpoint accepts: limit, cursor, order, number, title.",
        })),
      });
    }),
  );

  it.effect.each(["0", "-1", "101", "1.5", "abc", ""])(
    "returns a 400 invalid-request problem for limit=%s",
    (limit) =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons?limit=${limit}`);

        yield* expectInvalidRequest(response, ["limit"]);
      }),
  );

  it.effect("returns a 400 invalid-request problem for repeated limit parameters", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons?limit=1&limit=2");

      yield* expectInvalidRequest(response, ["limit"]);
    }),
  );

  it.effect.each(["0", "-1", "1.5", "abc", "", "1,", "1,0", "99999999999999999999"])(
    "returns a 400 invalid-request problem for number=%s",
    (number) =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons?number=${number}`);

        yield* expectInvalidRequest(response, ["number"]);
      }),
  );

  it.effect.each([
    ["a garbage cursor", "not-a-valid-cursor!!!"],
    ["an empty cursor", ""],
    [
      "a cursor with another list's tag",
      listCursor("castaways", [Schema.String]).encode({
        fingerprint: 0,
        key: ["Amara Mensah", "cst_123"],
      }),
    ],
  ] as const)("returns a 400 invalid-request problem for %s", ([, cursor]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons?cursor=${encodeURIComponent(cursor)}`);

      yield* expectInvalidRequest(response, ["cursor"]);
    }),
  );

  it.effect("reports every bad parameter when multiple query parameters are invalid", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons?limit=abc&number=0");

      yield* expectInvalidRequest(response, ["limit", "number"]);
    }),
  );
});

describe("GET /api/v1/seasons/{id}", () => {
  it.effect("accepts the Season number in place of its ID", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons/2");

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual(SEEDED_SEASONS[1]);
    }),
  );

  it.effect("returns a 404 not-found problem for an unknown Season number", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons/99");

      expect(response.status).toBe(404);
      expect(yield* json(response)).toEqual(notFound("No Season with number 99."));
    }),
  );

  it.effect("returns Season 1 facts with Camila Reyes as Winner summary", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons/szn_01M9BT4N54Y11B9EKFDRC461MT");

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual(SEEDED_SEASONS[0]);
    }),
  );

  it.effect("returns Season 2 facts with Priya Nair as Winner summary", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons/szn_01M9BT4N6HYTPMQXV0PV6DN1W2");

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual(SEEDED_SEASONS[1]);
    }),
  );

  it.effect("returns unknown facts and null winner for an airing Season", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons/szn_01M9BT4N80K58AGX1BBTRWXCB8");

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual(SEEDED_SEASONS[2]);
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
