import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { AppearanceDetail, AppearanceList } from "../src/appearances/api.ts";
import { Problem } from "../src/http/problems.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";
import {
  appearance,
  australianOutback,
  bloodVsWater,
  borneo,
  caramoan,
  cookIslands,
  episode,
  ghostIsland,
  palau,
  pearlIslands,
  philippines,
  redemptionIsland,
  season42,
  seasonSummary,
} from "./support/data.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const FRANCESCA_S22 = appearance(redemptionIsland, "Francesca");
const FRANCESCA_S26 = appearance(caramoan, "Francesca");

const notFound = (detail: string) => ({
  type: "https://outwit.dev/api/docs#problem-not-found",
  title: "Not Found",
  status: 404,
  detail,
});

const decodeAppearanceList = Schema.decodeUnknownEffect(AppearanceList);
const decodeAppearanceDetail = Schema.decodeUnknownEffect(AppearanceDetail);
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

const walkAppearancePages = (path: string, limit: number) =>
  Effect.gen(function* () {
    const pages: Array<AppearanceList> = [];
    let cursor: string | null = null;

    do {
      const query: string =
        cursor === null ? `limit=${limit}` : `limit=${limit}&cursor=${encodeURIComponent(cursor)}`;

      const response = yield* get(web, `${path}${path.includes("?") ? "&" : "?"}${query}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");

      const page: AppearanceList = yield* decodeAppearanceList(yield* json(response));

      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor !== null);

    return pages;
  });

const firstPageCursor = (path: string) =>
  Effect.gen(function* () {
    const page = yield* decodeAppearanceList(yield* json(yield* get(web, `${path}?limit=1`)));

    return page.nextCursor ?? "";
  });

const listNames = (path: string) =>
  Effect.gen(function* () {
    const response = yield* get(web, path);

    expect(response.status).toBe(200);

    const body = yield* decodeAppearanceList(yield* json(response));

    return body.data.map((item) => `S${item.season.number} ${item.billedName}`);
  });

describe("GET /api/v1/appearances", () => {
  it.effect("lists filtered Appearances by Season number then boot order", () =>
    Effect.gen(function* () {
      const bySeason = yield* Effect.forEach([borneo.id, australianOutback.id], (id) =>
        walkAppearancePages(`/api/v1/seasons/${id}/appearances`, 50),
      );

      const pages = yield* walkAppearancePages("/api/v1/appearances?season=1,2", 4);

      expect(pages.flatMap((page) => page.data)).toEqual(
        bySeason.flat().flatMap((page) => page.data),
      );
    }),
  );

  it.effect.each([
    ["season=2&isFinalist=true", ["S2 Colby", "S2 Tina"]],
    ["season=26&isReturnee=true&isFinalist=true", ["S26 Dawn", "S26 Cochran"]],
    ["season=1,2&isWinner=true", ["S1 Richard", "S2 Tina"]],
    ["season=26&isWinner=true&isReturnee=false", []],
    ["season=1,2&placement=1,2", ["S1 Kelly", "S1 Richard", "S2 Colby", "S2 Tina"]],
    ["season=2&exitKind=medevac", ["S2 Michael"]],
    ["season=7,22&exitKind=quit,duel&placement=11", ["S7 Osten", "S22 Mike"]],
    ["season=1&exitKind=voted_out&placement=3,4&order=desc", ["S1 Rudy", "S1 Susan"]],
    ["season=99", []],
  ] as const)("filters by ?%s", ([query, expected]) =>
    Effect.gen(function* () {
      expect(yield* listNames(`/api/v1/appearances?${query}`)).toEqual(expected);
    }),
  );

  it.effect(
    "splits the first two Seasons’ Appearances between ?isJuror=true and ?isJuror=false",
    () =>
      Effect.gen(function* () {
        const all = yield* listNames("/api/v1/appearances?season=1,2");
        const jurors = yield* listNames("/api/v1/appearances?season=1,2&isJuror=true");
        const others = yield* listNames("/api/v1/appearances?season=1,2&isJuror=false");

        expect(jurors.length).toBeGreaterThan(0);
        expect([...jurors, ...others].toSorted()).toEqual(all.toSorted());
      }),
  );

  it.effect(
    "keeps a cursor valid when only limit changes, or the default order is spelled out",
    () =>
      Effect.gen(function* () {
        const path = "/api/v1/appearances?season=1&isJuror=true";
        const first = yield* decodeAppearanceList(yield* json(yield* get(web, `${path}&limit=1`)));
        const all = yield* listNames(path);

        expect(yield* listNames(`${path}&order=asc&limit=50&cursor=${first.nextCursor}`)).toEqual(
          all.slice(1),
        );
      }),
  );

  it.effect.each(["season=1", "season=2&isJuror=true", "season=1&isJuror=true&order=desc"])(
    "returns 400 when a ?season=1&isJuror=true cursor is reused with ?%s",
    (query) =>
      Effect.gen(function* () {
        const first = yield* decodeAppearanceList(
          yield* json(yield* get(web, "/api/v1/appearances?season=1&isJuror=true&limit=1")),
        );

        yield* expectInvalidRequest(
          yield* get(web, `/api/v1/appearances?${query}&cursor=${first.nextCursor}`),
          ["cursor"],
        );
      }),
  );

  it.effect.each([
    ["season", "0"],
    ["season", "1,,2"],
    ["season", "99999999999999999999"],
    ["placement", "first"],
    ["exitKind", "voted_off"],
    ["exitKind", "quit,"],
    ["isWinner", "1"],
    ["isFinalist", "TRUE"],
    ["isJuror", ""],
    ["isReturnee", "yes"],
    ["order", "down"],
  ] as const)("returns a 400 invalid-request problem for %s=%s", ([name, value]) =>
    Effect.gen(function* () {
      yield* expectInvalidRequest(yield* get(web, `/api/v1/appearances?${name}=${value}`), [name]);
    }),
  );
});

describe("GET /api/v1/castaways/{id}/appearances", () => {
  it.effect("lists Francesca’s Appearances in Season order with full representations", () =>
    Effect.gen(function* () {
      const pages = yield* walkAppearancePages(
        `/api/v1/castaways/${FRANCESCA_S22.castawayId}/appearances`,
        2,
      );

      expect(pages).toHaveLength(1);
      expect(pages[0]?.nextCursor).toBeNull();
      expect(pages.flatMap((page) => page.data).map(({ id }) => id)).toEqual([
        FRANCESCA_S22.id,
        FRANCESCA_S26.id,
      ]);

      for (const item of pages.flatMap((page) => page.data)) {
        const response = yield* get(web, `/api/v1/appearances/${item.id}`);
        expect(response.status).toBe(200);
        expect(yield* json(response)).toEqual(item);
      }
    }),
  );

  it.effect("paginates Francesca’s Appearances with limit=1", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways/${FRANCESCA_S22.castawayId}/appearances`);
      const full = yield* decodeAppearanceList(yield* json(response));

      const pages = yield* walkAppearancePages(
        `/api/v1/castaways/${FRANCESCA_S22.castawayId}/appearances`,
        1,
      );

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

  it.effect("returns 400 when given a Season's appearances cursor on a Castaway's", () =>
    Effect.gen(function* () {
      const cursor = yield* firstPageCursor(`/api/v1/seasons/${borneo.id}/appearances`);

      const response = yield* get(
        web,
        `/api/v1/castaways/${FRANCESCA_S22.castawayId}/appearances?cursor=${cursor}`,
      );

      yield* expectInvalidRequest(response, ["cursor"]);
    }),
  );

  it.effect.each([
    ["an unknown Castaway ID", "cst_00000000000000000000000000"],
    ["a malformed Castaway ID", "not-a-valid-id"],
    ["a wrong-prefix Castaway ID", borneo.id],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/castaways/${id}/appearances`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Castaway with ID "${id}".`));
    }),
  );
});

describe("GET /api/v1/seasons/{id}/appearances", () => {
  it.effect(
    "orders Philippines Appearances by Boot Order, with Lisa and Michael tied at Placement 2",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${philippines.id}/appearances`);
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        const body = yield* decodeAppearanceList(yield* json(response));
        expect(body.nextCursor).toBeNull();
        expect(body.data.map(({ billedName }) => billedName)).toEqual([
          "Zane",
          "Roxy",
          "Angie",
          "Russell",
          "Dana",
          "Dawson",
          "Katie",
          "RC",
          "Jeff",
          "Artis",
          "Pete",
          "Jonathan",
          "Carter",
          "Abi-Maria",
          "Malcolm",
          "Lisa",
          "Michael",
          "Denise",
        ]);
        expect(body.data.map(({ bootOrder }) => bootOrder)).toEqual(
          Array.from({ length: 18 }, (_, index) => index + 1),
        );
        expect(body.data.slice(-3).map(({ placement }) => placement)).toEqual([2, 2, 1]);
      }),
  );

  it.effect("paginates Borneo Appearances without overlap", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${borneo.id}/appearances`);
      const full = yield* decodeAppearanceList(yield* json(response));
      const pages = yield* walkAppearancePages(`/api/v1/seasons/${borneo.id}/appearances`, 3);
      expect(pages.map((page) => page.data.length)).toEqual(
        Array.from({ length: Math.ceil(full.data.length / 3) }, (_, index) =>
          Math.min(3, full.data.length - index * 3),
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

  it.effect("takes the cross-Season list's filters, and a Season number in place of the ID", () =>
    Effect.gen(function* () {
      expect(
        yield* listNames("/api/v1/seasons/2/appearances?isReturnee=true&placement=1,2,3,4"),
      ).toEqual(yield* listNames("/api/v1/appearances?season=2&isReturnee=true&placement=1,2,3,4"));
      expect(yield* listNames("/api/v1/seasons/2/appearances?isWinner=true")).toEqual(["S2 Tina"]);
    }),
  );

  it.effect("returns 400 when given another Season's appearances cursor", () =>
    Effect.gen(function* () {
      const cursor = yield* firstPageCursor(`/api/v1/seasons/${australianOutback.id}/appearances`);

      const response = yield* get(web, `/api/v1/seasons/${borneo.id}/appearances?cursor=${cursor}`);

      yield* expectInvalidRequest(response, ["cursor"]);
    }),
  );

  it.effect.each([
    ["an unknown Season ID", "szn_00000000000000000000000000"],
    ["a malformed Season ID", "not-a-valid-id"],
    ["a wrong-prefix Season ID", FRANCESCA_S22.castawayId],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${id}/appearances`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Season with ID "${id}".`));
    }),
  );
});

describe("GET /api/v1/appearances/{id}", () => {
  it.effect("shows Francesca’s changing Billed facts and Returnee status", () =>
    Effect.gen(function* () {
      const first = yield* get(web, `/api/v1/appearances/${FRANCESCA_S22.id}`);
      const second = yield* get(web, `/api/v1/appearances/${FRANCESCA_S26.id}`);
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(yield* decodeAppearanceDetail(yield* json(first))).toMatchObject({
        id: FRANCESCA_S22.id,
        billedName: "Francesca",
        season: seasonSummary(redemptionIsland),
        castaway: { id: FRANCESCA_S22.castawayId, name: "Francesca Hogi" },
        age: 36,
        occupation: "Attorney",
        hometown: "Washington, DC",
        isReturnee: false,
      });
      expect(yield* decodeAppearanceDetail(yield* json(second))).toMatchObject({
        id: FRANCESCA_S26.id,
        billedName: "Francesca",
        season: seasonSummary(caramoan),
        castaway: { id: FRANCESCA_S22.castawayId, name: "Francesca Hogi" },
        age: 38,
        occupation: null,
        hometown: "Brooklyn, NY",
        isReturnee: true,
      });
    }),
  );

  it.effect("shows Jonathan’s unpicked Exit with no Tribe Memberships in Palau", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/appearances/${appearance(palau, "Jonathan").id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeAppearanceDetail(yield* json(response));
      expect(body).toMatchObject({
        billedName: "Jonathan",
        season: seasonSummary(palau),
        placement: 20,
        bootOrder: 1,
        exits: [{ kind: "unpicked", order: 1, episode: episode(palau, 1), tribalCouncil: null }],
        returns: [],
        tribeMemberships: [],
      });
    }),
  );

  it.effect("shows Matt’s Return between his Exits on Redemption Island", () =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/appearances/${appearance(redemptionIsland, "Matt").id}`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeAppearanceDetail(yield* json(response));
      expect(body).not.toHaveProperty("exit");
      expect(body.exits.map(({ order, kind }) => [order, kind])).toEqual([
        [2, "voted_out"],
        [15, "voted_out"],
        [27, "duel"],
      ]);
      expect(body.returns).toMatchObject([
        { order: 14, kind: "duel", episode: episode(redemptionIsland, 8) },
      ]);
      expect(body.placement).toBe(12);
      expect(body.bootOrder).toBe(7);
    }),
  );

  it.effect("uses Francesca’s vote-out for Boot Order despite her later duel loss", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/appearances/${FRANCESCA_S22.id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeAppearanceDetail(yield* json(response));
      expect(body.placement).toBe(18);
      expect(body.bootOrder).toBe(1);
      expect(body.exits.map(({ order, kind }) => [order, kind])).toEqual([
        [1, "voted_out"],
        [3, "duel"],
      ]);
      expect(body.exits[1]?.tribalCouncil).toBeNull();
      expect(body.returns).toEqual([]);
    }),
  );

  it.effect("returns Jackson’s medevac Exit with no Tribal Council", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/appearances/${appearance(season42, "Jackson").id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeAppearanceDetail(yield* json(response));
      expect(body.exits).toMatchObject([{ kind: "medevac", tribalCouncil: null }]);
    }),
  );

  it.effect("returns Osten’s quit Exit from Pearl Islands", () =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/appearances/${appearance(pearlIslands, "Osten").id}`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeAppearanceDetail(yield* json(response));
      expect(body.exits).toMatchObject([
        { kind: "quit", episode: episode(pearlIslands, 7), tribalCouncil: null },
      ]);
    }),
  );

  it.effect("returns Katie’s Rock Draw Exit in Blood vs. Water", () =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/appearances/${appearance(bloodVsWater, "Katie").id}`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeAppearanceDetail(yield* json(response));
      expect(body.exits).toMatchObject([
        { kind: "rock_draw", tribalCouncil: { number: 15 } },
        { kind: "duel", tribalCouncil: null },
      ]);
    }),
  );

  it.effect("returns Angela’s fire-making Exit in Ghost Island", () =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/appearances/${appearance(ghostIsland, "Angela").id}`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeAppearanceDetail(yield* json(response));
      expect(body.exits).toMatchObject([{ kind: "fire_making", tribalCouncil: { number: 17 } }]);
    }),
  );

  it.effect(
    "retains Tribe identity across the Cook Islands Swap and records Candice’s mutiny",
    () =>
      Effect.gen(function* () {
        const response = yield* get(
          web,
          `/api/v1/appearances/${appearance(cookIslands, "Candice").id}`,
        );

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        const body = yield* decodeAppearanceDetail(yield* json(response));
        expect(
          body.tribeMemberships.map(({ phase, tribe, startEpisode }) => [
            phase.kind,
            tribe.name,
            startEpisode?.number ?? null,
          ]),
        ).toEqual([
          ["original", "Rarotonga", null],
          ["swap", "Aitutaki", null],
          ["swap", "Rarotonga", 9],
          ["merged", "Aitutonga", null],
        ]);
        expect(body.tribeMemberships[0]?.tribe.id).toBe(body.tribeMemberships[2]?.tribe.id);
      }),
  );

  it.effect("marks Laurel as both a Finalist and a Juror in Ghost Island", () =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/appearances/${appearance(ghostIsland, "Laurel").id}`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeAppearanceDetail(yield* json(response));
      expect(body).toMatchObject({
        isFinalist: true,
        isJuror: true,
        isWinner: false,
        placement: 3,
        exits: [],
      });
    }),
  );

  it.effect("marks Richard as the Winner and a Finalist in Borneo", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/appearances/${appearance(borneo, "Richard").id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeAppearanceDetail(yield* json(response));
      expect(body).toMatchObject({
        isFinalist: true,
        isWinner: true,
        isJuror: false,
        placement: 1,
        bootOrder: 16,
      });
    }),
  );

  it.effect.each([
    ["an unknown ID", "apr_00000000000000000000000000"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", FRANCESCA_S22.castawayId],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/appearances/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Appearance with ID "${id}".`));
    }),
  );
});
