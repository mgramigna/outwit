import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { CastawayDetail, CastawayList } from "../src/castaways/api.ts";
import { listCursor } from "../src/http/pagination.ts";
import { Problem } from "../src/http/problems.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const PRIYA_NAIR_ID = "cst_01M9C1Z436S62Z54VVNZ2CG7J4";
const TALIA_OCONNOR_ID = "cst_01M9C1Z543H26H5T3S4SBS9SVN";

const EXPECTED_PRIYA_NAIR = {
  id: PRIYA_NAIR_ID,
  name: "Priya Nair",
  birthDate: "1996-02-05",
  appearances: [
    {
      id: "apr_01M9C1Z5563X4ZJB1W3A985T4F",
      castawayId: PRIYA_NAIR_ID,
      billedName: "Priya Nair",
      season: {
        id: "szn_01M9BT4N54Y11B9EKFDRC461MT",
        number: 1,
        title: "Coral Shoals",
      },
      placement: 5,
    },
    {
      id: "apr_01M9C1Z5MEYFS90PEPD5XRQD8X",
      castawayId: PRIYA_NAIR_ID,
      billedName: "Priya Nair",
      season: {
        id: "szn_01M9BT4N6HYTPMQXV0PV6DN1W2",
        number: 2,
        title: "Tempest",
      },
      placement: 1,
    },
  ],
} as const;

const EXPECTED_TALIA_OCONNOR = {
  id: TALIA_OCONNOR_ID,
  name: "Talia O'Connor",
  birthDate: null,
  appearances: [
    {
      id: "apr_01M9C1Z6A6CHJ6KK5ZJBH86F70",
      castawayId: TALIA_OCONNOR_ID,
      billedName: "Talia O'Connor",
      season: {
        id: "szn_01M9BT4N80K58AGX1BBTRWXCB8",
        number: 3,
        title: null,
      },
      placement: null,
    },
  ],
} as const;

const EXPECTED_CASTAWAY_NAMES = [
  "Amara Mensah",
  "Brielle Foster",
  "Camila Reyes",
  "Clara Lindqvist",
  "Cole Whitaker",
  "Dante Romano",
  "Devon Brooks",
  "Elena Vance",
  "Freya Lindholm",
  "Gavin Mercer",
  "Hector Alvarez",
  "Jalen Carter",
  "Kieran O'Malley",
  "Liam Henderson",
  "Marcus Delgado",
  "Mateo Silva",
  "Mei-Ling Zhou",
  "Milo Grant",
  "Nadia Okafor",
  "Noah Sterling",
  "Owen Gallagher",
  "Priya Nair",
  "Rina Patel",
  "Simone Baptiste",
  "Sora Takahashi",
  "Talia O'Connor",
  "Tariq Hassan",
  "Tessa Caldwell",
  "Victor Kowalski",
  "Zoe Beaumont",
] as const;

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
  it.effect(
    "lists all Castaways ordered by (name, id) with embedded Appearances matching GET /castaways/{id}",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, "/api/v1/castaways");

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");

        const body = yield* decodeCastawayList(yield* json(response));

        expect(body.nextCursor).toBeNull();
        expect(body.data.map((castaway) => castaway.name)).toEqual(EXPECTED_CASTAWAY_NAMES);

        const priya = body.data.find((castaway) => castaway.id === PRIYA_NAIR_ID);
        const talia = body.data.find((castaway) => castaway.id === TALIA_OCONNOR_ID);

        expect(priya).toEqual(EXPECTED_PRIYA_NAIR);
        expect(talia).toEqual(EXPECTED_TALIA_OCONNOR);
      }),
  );

  it.effect("never exposes wikiPageId in Castaway list responses", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/castaways");

      expect(response.status).toBe(200);

      const rawText = yield* Effect.promise(() => response.text());

      expect(rawText).not.toContain("wikiPageId");
      expect(rawText).not.toContain("wiki_page_id");
    }),
  );

  it.effect(
    "walks all Castaways across multiple pages without overlap until nextCursor is null",
    () =>
      Effect.gen(function* () {
        const fullResponse = yield* get(web, "/api/v1/castaways");
        const fullList = yield* decodeCastawayList(yield* json(fullResponse));
        const pages = yield* walkCastawayPages(7);

        expect(pages.map((page) => page.data.length)).toEqual([7, 7, 7, 7, 2]);
        expect(pages.slice(0, -1).every((page) => page.nextCursor !== null)).toBe(true);
        expect(pages.at(-1)?.nextCursor).toBeNull();

        const combined = pages.flatMap((page) => page.data);
        const uniqueIds = new Set(combined.map((castaway) => castaway.id));

        expect(uniqueIds.size).toBe(fullList.data.length);
        expect(combined).toEqual(fullList.data);
      }),
  );

  it.effect(
    "filters by ?name= case-insensitively on a lower-case fragment of a mixed-case name",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, "/api/v1/castaways?name=priya");

        expect(response.status).toBe(200);
        expect(yield* json(response)).toEqual({
          data: [EXPECTED_PRIYA_NAIR],
          nextCursor: null,
        });
      }),
  );

  it.effect.each(["FREYA", "fr\u00e9ya", "Lindh\u00f3lm"])(
    "ignores case and accents in ?name=%s",
    (name) =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/castaways?name=${encodeURIComponent(name)}`);
        const body = yield* decodeCastawayList(yield* json(response));

        expect(body.data.map((castaway) => castaway.name)).toEqual(["Freya Lindholm"]);
      }),
  );

  // D1 rejects LIKE patterns over 50 bytes.
  it.effect("accepts a ?name= longer than any name", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways?name=${"x".repeat(200)}`);

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual({ data: [], nextCursor: null });
    }),
  );

  it.effect("filters by ?isReturnee=, splitting every Castaway between true and false", () =>
    Effect.gen(function* () {
      const names = (value: boolean) =>
        Effect.map(
          get(web, `/api/v1/castaways?isReturnee=${value}`).pipe(
            Effect.flatMap(json),
            Effect.flatMap(decodeCastawayList),
          ),
          (body) => body.data.map((castaway) => castaway.name),
        );

      const returnees = yield* names(true);

      expect(returnees).toEqual(["Priya Nair", "Sora Takahashi", "Tessa Caldwell"]);
      expect([...returnees, ...(yield* names(false))].toSorted()).toEqual(EXPECTED_CASTAWAY_NAMES);
    }),
  );

  it.effect("filters by ?name= returning multiple matching Castaways in (name, id) order", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/castaways?name=lind");

      expect(response.status).toBe(200);

      const body = yield* decodeCastawayList(yield* json(response));

      expect(body.nextCursor).toBeNull();
      expect(body.data.map((castaway) => castaway.name)).toEqual([
        "Clara Lindqvist",
        "Freya Lindholm",
      ]);
      expect(body.data.every((castaway) => castaway.appearances.length === 1)).toBe(true);
    }),
  );

  it.effect(
    "paginates a multi-match ?name= filter across pages preserving embedded Appearances",
    () =>
      Effect.gen(function* () {
        const fullResponse = yield* get(web, "/api/v1/castaways?name=er");
        const fullList = yield* decodeCastawayList(yield* json(fullResponse));
        const pages = yield* walkCastawayPages(2, "name=er");

        expect(pages.length).toBeGreaterThan(1);
        expect(pages.flatMap((page) => page.data)).toEqual(fullList.data);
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
      listCursor("seasons", [Schema.Int]).encode({ fingerprint: 0, key: [1, "szn_123"] }),
    ],
  ] as const)("returns a 400 invalid-request problem for %s", ([, cursor]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways?cursor=${encodeURIComponent(cursor)}`);

      yield* expectInvalidRequest(response, ["cursor"]);
    }),
  );
});

describe("GET /api/v1/castaways/{id}", () => {
  it.effect("returns a Returnee's detail with both Appearances ordered by Season number", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways/${PRIYA_NAIR_ID}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");

      const body = yield* decodeCastawayDetail(yield* json(response));

      expect(body).toEqual(EXPECTED_PRIYA_NAIR);
    }),
  );

  it.effect("never exposes wikiPageId in a Castaway detail response", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways/${PRIYA_NAIR_ID}`);

      expect(response.status).toBe(200);

      const raw = yield* json(response);

      expect(raw).not.toHaveProperty("wikiPageId");
      expect(raw).not.toHaveProperty("wiki_page_id");
    }),
  );

  it.effect(
    "returns null birthDate, null Season name, and null placement for an airing Season Castaway",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/castaways/${TALIA_OCONNOR_ID}`);

        expect(response.status).toBe(200);
        expect(yield* json(response)).toEqual(EXPECTED_TALIA_OCONNOR);
      }),
  );

  it.effect.each([
    ["an unknown ID", "cst_01M9C1Z436S62Z54VVNZ2CG7ZZ"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", "szn_01M9BT4N54Y11B9EKFDRC461MT"],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Castaway with ID "${id}".`));
    }),
  );
});

describe("GET /api/v1/castaways query cost", () => {
  it.effect("looks up appearances from the page instead of scanning every Season", () =>
    Effect.gen(function* () {
      const statements: Array<string> = [];

      // `vi.spyOn` has no effect on Miniflare's proxied database.
      const recording: typeof seeded = {
        prepare: (sql) => {
          statements.push(sql);

          return seeded.prepare(sql);
        },
        batch: (prepared) => seeded.batch(prepared),
        exec: (sql) => seeded.exec(sql),
        withSession: (constraint) => seeded.withSession(constraint),
        dump: () => seeded.dump(),
      };

      const recorded = serveD1(recording);

      yield* get(recorded, "/api/v1/castaways").pipe(
        Effect.ensuring(Effect.promise(() => recorded.dispose())),
      );

      const appearances = statements.find((sql) => sql.includes("appearance a")) ?? "";

      const plan = yield* Effect.promise(() =>
        seeded.prepare(`EXPLAIN QUERY PLAN ${appearances}`).bind(51).all<{ detail: string }>(),
      );

      const steps = plan.results.map((step) => step.detail);

      expect(steps).toContain("SEARCH a USING INDEX appearance_castaway (castaway_id=?)");
      expect(steps.filter((step) => /^SCAN (a|s)\b/.test(step))).toEqual([]);
    }),
  );
});
