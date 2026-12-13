import { SeasonDetail } from "../src/seasons/api.ts";
import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { listCursor } from "../src/http/pagination.ts";
import { Problem } from "../src/http/problems.ts";
import { SeasonList } from "../src/seasons/api.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";
import { appearance, borneo, australianOutback, castaway } from "./support/data.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const BORNEO = {
  id: borneo.id,
  number: 1,
  title: "Borneo",
  location: borneo.location,
  filmingStart: borneo.filmingStart,
  filmingEnd: borneo.filmingEnd,
  premiereDate: "2000-05-31",
  finaleDate: "2000-08-23",
  dayCount: 39,
  winner: appearance(borneo, "Richard"),
};

const decodeSeasonDetail = Schema.decodeUnknownEffect(SeasonDetail);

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
  it.effect("lists Seasons ordered by number with the same representation as Season detail", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons");
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeSeasonList(yield* json(response));
      expect(body.nextCursor).toBeNull();
      expect(body.data.map((season) => season.number)).toEqual(
        Array.from({ length: body.data.length }, (_, index) => index + 1),
      );
      expect(body.data.length).toBeGreaterThanOrEqual(50);
      expect(body.data[0]).toEqual(BORNEO);

      for (const season of body.data) {
        const detail = yield* get(web, `/api/v1/seasons/${season.id}`);
        expect(detail.status).toBe(200);
        expect(yield* json(detail)).toEqual(season);
      }
    }),
  );

  it.effect("paginates all Seasons with limit=1", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons");
      const full = yield* decodeSeasonList(yield* json(response));
      const pages = yield* walkAllPages(1);
      expect(pages.map((page) => page.data.length)).toEqual(
        Array.from({ length: Math.ceil(full.data.length / 1) }, (_, index) =>
          Math.min(1, full.data.length - index * 1),
        ),
      );
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.slice(0, -1).every((page) => page.nextCursor !== null)).toBe(true);
      expect(pages.at(-1)?.nextCursor).toBeNull();
      const combined = pages.flatMap((page) => page.data);
      expect(new Set(combined.map((item) => item.id)).size).toBe(combined.length);
      expect(combined).toEqual(full.data);
    }),
  );

  it.effect("paginates all Seasons with limit=2", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons");
      const full = yield* decodeSeasonList(yield* json(response));
      const pages = yield* walkAllPages(2);
      expect(pages.map((page) => page.data.length)).toEqual(
        Array.from({ length: Math.ceil(full.data.length / 2) }, (_, index) =>
          Math.min(2, full.data.length - index * 2),
        ),
      );
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.slice(0, -1).every((page) => page.nextCursor !== null)).toBe(true);
      expect(pages.at(-1)?.nextCursor).toBeNull();
      const combined = pages.flatMap((page) => page.data);
      expect(new Set(combined.map((item) => item.id)).size).toBe(combined.length);
      expect(combined).toEqual(full.data);
    }),
  );

  it.effect("filters by Season number", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons?number=2");
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeSeasonList(yield* json(response));
      expect(body.nextCursor).toBeNull();
      expect(body.data).toHaveLength(1);
      expect(body.data[0]).toMatchObject({
        id: australianOutback.id,
        number: 2,
        title: "The Australian Outback",
        winner: appearance(australianOutback, "Tina"),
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
        data: [BORNEO, yield* json(yield* get(web, "/api/v1/seasons/3"))],
        nextCursor: null,
      });
    }),
  );

  it.effect.each([
    ["BORNEÓ", [1]],
    ["australian", [2]],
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

      expect(body.data).toEqual([yield* json(yield* get(web, "/api/v1/seasons/50"))]);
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
        key: ["Francesca Hogi", "cst_123"],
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
      expect(yield* json(response)).toEqual(
        yield* json(yield* get(web, `/api/v1/seasons/${australianOutback.id}`)),
      );
    }),
  );

  it.effect("returns a 404 not-found problem for an unknown Season number", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/seasons/99");

      expect(response.status).toBe(404);
      expect(yield* json(response)).toEqual(notFound("No Season with number 99."));
    }),
  );

  it.effect("returns Borneo Season facts and Richard’s Winner summary", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${borneo.id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeSeasonDetail(yield* json(response));
      expect(body).toEqual(BORNEO);
    }),
  );

  it.effect("returns The Australian Outback Season facts and Tina’s Winner summary", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${australianOutback.id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeSeasonDetail(yield* json(response));
      expect(body).toMatchObject({
        id: australianOutback.id,
        number: 2,
        title: "The Australian Outback",
        dayCount: 42,
        winner: appearance(australianOutback, "Tina"),
      });
    }),
  );

  it.effect.each([
    ["an unknown ID", "szn_00000000000000000000000000"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", castaway("Francesca Hogi").id],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Season with ID "${id}".`));
    }),
  );
});
