import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { AppearanceDetail, AppearanceList } from "../src/appearances/api.ts";
import { Problem } from "../src/http/problems.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const SEASON_1_ID = "szn_01M9BT4N54Y11B9EKFDRC461MT";
const SEASON_2_ID = "szn_01M9BT4N6HYTPMQXV0PV6DN1W2";
const SEASON_3_ID = "szn_01M9BT4N80K58AGX1BBTRWXCB8";

const PRIYA_CASTAWAY_ID = "cst_01M9C1Z436S62Z54VVNZ2CG7J4";
const PRIYA_S1_ID = "apr_01M9C1Z5563X4ZJB1W3A985T4F";
const PRIYA_S2_ID = "apr_01M9C1Z5MEYFS90PEPD5XRQD8X";

const TESSA_S1_ID = "apr_01M9C1Z59EBZDD4VAJFMYT7JR4";
const TESSA_S2_ID = "apr_01M9C1Z5P97PX1GJB83Y7DDPTR";

const BRIELLE_S1_ID = "apr_01M9C1Z5GT89RV22AAWYKVEX3S";
const SORA_S1_ID = "apr_01M9C1Z5EY5YCJZ3VX8XN5XERP";
const SORA_S2_ID = "apr_01M9C1Z5MC908FH0ATXR4QP864";
const CAMILA_S1_ID = "apr_01M9C1Z5BMQKG58253Y59JV505";
const MEI_LING_S2_ID = "apr_01M9C1Z632YJGC1NG4PQJGMW9T";
const ELENA_S2_ID = "apr_01M9C1Z5NDVXP10MJTFQVCWS4Q";
const MILO_S3_ID = "apr_01M9EQA57Q17N5YCS7EH9F73Q1";
const COLE_S3_ID = "apr_01M9C1Z60NAWYB5WCWVSRV2W4P";
const ZOE_S3_ID = "apr_01M9C1Z6C29J59BJEJY42B40B8";
const VATU_TRIBE_ID = "trb_01M9C1Z7EDKJQREZNQSSTYC394";

const EXPECTED_PRIYA_S1 = {
  id: PRIYA_S1_ID,
  season: {
    id: SEASON_1_ID,
    number: 1,
    title: "Coral Shoals",
  },
  castaway: {
    id: PRIYA_CASTAWAY_ID,
    name: "Priya Nair",
  },
  billedName: "Priya Nair",
  age: 28,
  hometown: "Seattle, WA",
  occupation: "Product Designer",
  placement: 5,
  bootOrder: 6,
  isFinalist: false,
  isWinner: false,
  isJuror: true,
  isReturnee: false,
  exits: [
    {
      id: "ext_01M9C1ZEFC5KRZSG9ZY4SSW6QQ",
      kind: "voted_out",
      order: 6,
      day: 33,
      episode: {
        id: "epi_01M9C1Z6KF1TV1WZ2KYDBC925M",
        number: 6,
        title: "High Water Mark",
      },
      tribalCouncil: {
        id: "tc_01M9C1ZAASAS7PKH75YXFQDFXE",
        number: 5,
      },
    },
  ],
  returns: [],
  tribeMemberships: [
    {
      id: "mbr_01M9C1Z7SFBGJV0NM0WMYH1ZN5",
      phase: {
        id: "phs_01M9C1Z7HYN33N7J2FN9P9MGAQ",
        sequence: 1,
        kind: "original",
      },
      tribe: {
        id: "trb_01M9C1Z762KDB10APE25KKQY21",
        name: "Marea",
      },
      startEpisode: null,
    },
    {
      id: "mbr_01M9C1Z8BXBFQ4AT8T9RV1Z250",
      phase: {
        id: "phs_01M9C1Z7KRFRNVEPWMXYBS5556",
        sequence: 2,
        kind: "merged",
      },
      tribe: {
        id: "trb_01M9C1Z7EBNXNRE0CBDHFMGZ76",
        name: "Arrecife",
      },
      startEpisode: null,
    },
  ],
} as const;

const EXPECTED_PRIYA_S2 = {
  id: PRIYA_S2_ID,
  season: {
    id: SEASON_2_ID,
    number: 2,
    title: "Tempest",
  },
  castaway: {
    id: PRIYA_CASTAWAY_ID,
    name: "Priya Nair",
  },
  billedName: "Priya Nair",
  age: 29,
  hometown: "Seattle, WA",
  occupation: "Design Director",
  placement: 1,
  bootOrder: 12,
  isFinalist: true,
  isWinner: true,
  isJuror: false,
  isReturnee: true,
  exits: [],
  returns: [],
  tribeMemberships: [
    {
      id: "mbr_01M9C1Z8P2XMMK61T25HXCWM3Z",
      phase: {
        id: "phs_01M9C1Z7NHSP4GGNKSC7DN1Y0R",
        sequence: 1,
        kind: "original",
      },
      tribe: {
        id: VATU_TRIBE_ID,
        name: "Vatu",
      },
      startEpisode: null,
    },
    {
      id: "mbr_01M9C1Z8YVP2PDJZHY3VFCV201",
      phase: {
        id: "phs_01M9C1Z7PCZ5FAWDSRJ33PDHA4",
        sequence: 2,
        kind: "swap",
      },
      tribe: {
        id: VATU_TRIBE_ID,
        name: "Vatu",
      },
      startEpisode: null,
    },
    {
      id: "mbr_01M9C1Z9ENKCG95P1HWN7NJ29Z",
      phase: {
        id: "phs_01M9C1Z7TE8NVDEJ9THXXMWXVB",
        sequence: 3,
        kind: "merged",
      },
      tribe: {
        id: "trb_01M9C1Z7D61XH46TW0H95ZWY87",
        name: "Cagi",
      },
      startEpisode: null,
    },
  ],
} as const;

const EXPECTED_BRIELLE_S1 = {
  id: BRIELLE_S1_ID,
  season: {
    id: SEASON_1_ID,
    number: 1,
    title: "Coral Shoals",
  },
  castaway: {
    id: "cst_01M9C1Z4CKAVVA1B0SESCRNZ06",
    name: "Brielle Foster",
  },
  billedName: "Brielle Foster",
  age: 33,
  hometown: "Denver, CO",
  occupation: "Physical Therapist",
  placement: 9,
  bootOrder: 2,
  isFinalist: false,
  isWinner: false,
  isJuror: false,
  isReturnee: false,
  exits: [
    {
      id: "ext_01M9C1ZE9930441R5716TA15E1",
      kind: "medevac",
      order: 2,
      day: 8,
      episode: {
        id: "epi_01M9C1Z6BDJVAZN2DRZ3GP8BEB",
        number: 2,
        title: "Salt and Fever",
      },
      tribalCouncil: null,
    },
  ],
  returns: [],
  tribeMemberships: [
    {
      id: "mbr_01M9C1Z89Z18EQ4ZP5ZD3ZWTBT",
      phase: {
        id: "phs_01M9C1Z7HYN33N7J2FN9P9MGAQ",
        sequence: 1,
        kind: "original",
      },
      tribe: {
        id: "trb_01M9C1Z799MCVDB6ND7RHR2WJ6",
        name: "Sirocco",
      },
      startEpisode: null,
    },
  ],
} as const;

const EXPECTED_SORA_S2 = {
  id: SORA_S2_ID,
  season: {
    id: SEASON_2_ID,
    number: 2,
    title: "Tempest",
  },
  castaway: {
    id: "cst_01M9C1Z4BWT851QYX54HMGKYPK",
    name: "Sora Takahashi",
  },
  billedName: "Sora Takahashi",
  age: 30,
  hometown: "San Diego, CA",
  occupation: "Restaurant Owner",
  placement: 4,
  bootOrder: 9,
  isFinalist: false,
  isWinner: false,
  isJuror: true,
  isReturnee: true,
  exits: [
    {
      id: "ext_01M9C1ZEVZMNYB657PVJTQY14W",
      kind: "fire_making",
      order: 9,
      day: 35,
      episode: {
        id: "epi_01M9C1Z6XZTR3T3ZN5MQNZ2GNQ",
        number: 9,
        title: "After the Tempest",
      },
      tribalCouncil: {
        id: "tc_01M9C1ZAVZWHY599PQ4W29S01B",
        number: 9,
      },
    },
  ],
  returns: [],
  tribeMemberships: [
    {
      id: "mbr_01M9C1Z8TFKX38BE3HBCEWK28R",
      phase: {
        id: "phs_01M9C1Z7NHSP4GGNKSC7DN1Y0R",
        sequence: 1,
        kind: "original",
      },
      tribe: {
        id: "trb_01M9C1Z79AHBVN80HZCYTG3R78",
        name: "Kava",
      },
      startEpisode: null,
    },
    {
      id: "mbr_01M9C1Z990PR1P5RH3NFEF7AVW",
      phase: {
        id: "phs_01M9C1Z7PCZ5FAWDSRJ33PDHA4",
        sequence: 2,
        kind: "swap",
      },
      tribe: {
        id: "trb_01M9C1Z7B7QQ6T9V9G8NQG2CRD",
        name: "Tanoa",
      },
      startEpisode: null,
    },
    {
      id: "mbr_01M9C1Z9DXKMKGHRNFPS30TJ86",
      phase: {
        id: "phs_01M9C1Z7PCZ5FAWDSRJ33PDHA4",
        sequence: 2,
        kind: "swap",
      },
      tribe: {
        id: VATU_TRIBE_ID,
        name: "Vatu",
      },
      startEpisode: {
        id: "epi_01M9C1Z6RYVYPP0MBDPZVHM7HT",
        number: 4,
        title: "Mutiny in the Squall",
      },
    },
    {
      id: "mbr_01M9C1Z9HN87KBKYV9DJM8VXWD",
      phase: {
        id: "phs_01M9C1Z7TE8NVDEJ9THXXMWXVB",
        sequence: 3,
        kind: "merged",
      },
      tribe: {
        id: "trb_01M9C1Z7D61XH46TW0H95ZWY87",
        name: "Cagi",
      },
      startEpisode: null,
    },
  ],
} as const;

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

      const response = yield* get(web, `${path}?${query}`);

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
  it.effect("lists every Season's Appearances by Season number then boot order", () =>
    Effect.gen(function* () {
      const bySeason = yield* Effect.forEach([SEASON_1_ID, SEASON_2_ID, SEASON_3_ID], (id) =>
        walkAppearancePages(`/api/v1/seasons/${id}/appearances`, 50),
      );

      const pages = yield* walkAppearancePages("/api/v1/appearances", 4);

      expect(pages.flatMap((page) => page.data)).toEqual(
        bySeason.flat().flatMap((page) => page.data),
      );
    }),
  );

  it.effect.each([
    ["season=2&isFinalist=true", ["S2 Elena Vance", "S2 Tessa Caldwell", "S2 Priya Nair"]],
    ["isReturnee=true&isFinalist=true", ["S2 Tessa Caldwell", "S2 Priya Nair"]],
    ["isWinner=true", ["S1 Camila Reyes", "S2 Priya Nair"]],
    ["isWinner=true&isReturnee=false", ["S1 Camila Reyes"]],
    [
      "season=1,2&placement=1,10",
      ["S1 Gavin Mercer", "S1 Camila Reyes", "S2 Kieran O'Malley", "S2 Priya Nair"],
    ],
    ["exitKind=medevac", ["S1 Brielle Foster"]],
    // Zoe's duel loss came after she was voted out: any of her Exits can match.
    ["exitKind=quit,duel", ["S1 Sora Takahashi", "S3 Zoe Beaumont"]],
    [
      "season=3&exitKind=voted_out&order=desc",
      ["S3 Cole Whitaker", "S3 Victor Kowalski", "S3 Zoe Beaumont"],
    ],
    ["season=99", []],
  ] as const)("filters by ?%s", ([query, expected]) =>
    Effect.gen(function* () {
      expect(yield* listNames(`/api/v1/appearances?${query}`)).toEqual(expected);
    }),
  );

  it.effect("splits every Appearance between ?isJuror=true and ?isJuror=false", () =>
    Effect.gen(function* () {
      const all = yield* listNames("/api/v1/appearances");
      const jurors = yield* listNames("/api/v1/appearances?isJuror=true");
      const others = yield* listNames("/api/v1/appearances?isJuror=false");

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
  it.effect(
    "lists a Returnee's Appearances ordered by Season number with full Appearance representations",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/castaways/${PRIYA_CASTAWAY_ID}/appearances`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(yield* json(response)).toEqual({
          data: [EXPECTED_PRIYA_S1, EXPECTED_PRIYA_S2],
          nextCursor: null,
        });
      }),
  );

  it.effect(
    "paginates a Castaway's Appearances across multiple pages with limit=1 until nextCursor is null",
    () =>
      Effect.gen(function* () {
        const pages = yield* walkAppearancePages(
          `/api/v1/castaways/${PRIYA_CASTAWAY_ID}/appearances`,
          1,
        );

        expect(pages.map((page) => page.data.length)).toEqual([1, 1]);
        expect(pages[0]?.nextCursor).not.toBeNull();
        expect(pages[1]?.nextCursor).toBeNull();
        expect(pages.flatMap((page) => page.data)).toEqual([EXPECTED_PRIYA_S1, EXPECTED_PRIYA_S2]);
      }),
  );

  it.effect("returns 400 when given a Season's appearances cursor on a Castaway's", () =>
    Effect.gen(function* () {
      const cursor = yield* firstPageCursor(`/api/v1/seasons/${SEASON_1_ID}/appearances`);

      const response = yield* get(
        web,
        `/api/v1/castaways/${PRIYA_CASTAWAY_ID}/appearances?cursor=${cursor}`,
      );

      yield* expectInvalidRequest(response, ["cursor"]);
    }),
  );

  it.effect.each([
    ["an unknown Castaway ID", "cst_01M9C1Z436S62Z54VVNZ2CG7ZZ"],
    ["a malformed Castaway ID", "not-a-valid-id"],
    ["a wrong-prefix Castaway ID", SEASON_1_ID],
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
    "lists Season 1 Appearances in boot order with first out (Gavin Mercer) first, tied runners-up sharing placement 2, and Winner (Camila Reyes) last",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${SEASON_1_ID}/appearances`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");

        const body = yield* decodeAppearanceList(yield* json(response));

        expect(body.nextCursor).toBeNull();
        expect(body.data.map((item) => [item.billedName, item.placement, item.bootOrder])).toEqual([
          ["Gavin Mercer", 10, 1],
          ["Brielle Foster", 9, 2],
          ["Sora Takahashi", 8, 3],
          ["Tessa Caldwell", 7, 4],
          ["Owen Gallagher", 6, 5],
          ["Priya Nair", 5, 6],
          ["Nadia Okafor", 4, 7],
          ["Devon Brooks", 2, 8],
          ["Hector Alvarez", 2, 9],
          ["Camila Reyes", 1, 10],
        ]);
        expect(body.data[1]).toEqual(EXPECTED_BRIELLE_S1);
        expect(body.data[5]).toEqual(EXPECTED_PRIYA_S1);
      }),
  );

  it.effect(
    "lists Season 3 (airing) Appearances with exited Castaways first (Zoe placed by her vote-out, Cole back in game after Return) and still-in-game Castaways after",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${SEASON_3_ID}/appearances`);

        expect(response.status).toBe(200);

        const body = yield* decodeAppearanceList(yield* json(response));

        expect(body.nextCursor).toBeNull();
        expect(body.data.map((item) => item.billedName)).toEqual([
          "Milo Grant",
          "Zoe Beaumont",
          "Victor Kowalski",
          "Amara Mensah",
          "Cole Whitaker",
          "Freya Lindholm",
          "Liam Henderson",
          "Mateo Silva",
          "Noah Sterling",
          "Rina Patel",
          "Talia O'Connor",
        ]);

        const exited = body.data.slice(0, 3);
        const stillInGame = body.data.slice(3);

        expect(exited.map((item) => item.placement)).toEqual([11, 10, 9]);
        expect(exited.map((item) => item.bootOrder)).toEqual([1, 2, 3]);
        expect(exited[0]?.exits[0]?.kind).toBe("unpicked");
        expect(exited[0]?.exits[0]?.tribalCouncil).toBeNull();
        expect(exited[0]?.returns).toEqual([]);
        expect(exited[0]?.tribeMemberships).toEqual([]);
        expect(exited[1]?.exits.map((exit) => [exit.order, exit.kind])).toEqual([
          [3, "voted_out"],
          [6, "duel"],
        ]);
        expect(exited[2]?.exits[0]?.day).toBeNull();

        for (const item of stillInGame) {
          expect(item.placement).toBeNull();
          expect(item.bootOrder).toBeNull();
          expect(item.isFinalist).toBe(false);
          expect(item.isWinner).toBe(false);
          expect(item.isJuror).toBe(false);
          expect(item.isReturnee).toBe(false);

          if (item.id === COLE_S3_ID) {
            expect(item.exits).toHaveLength(1);
            expect(item.returns).toHaveLength(1);
          } else {
            expect(item.exits).toEqual([]);
            expect(item.returns).toEqual([]);
          }
        }

        const talia = stillInGame.at(-1);

        expect(talia?.age).toBeNull();
        expect(talia?.occupation).toBeNull();
      }),
  );

  it.effect(
    "paginates Season 1 Appearances across multiple pages without overlap until nextCursor is null",
    () =>
      Effect.gen(function* () {
        const fullResponse = yield* get(web, `/api/v1/seasons/${SEASON_1_ID}/appearances`);
        const fullList = yield* decodeAppearanceList(yield* json(fullResponse));
        const pages = yield* walkAppearancePages(`/api/v1/seasons/${SEASON_1_ID}/appearances`, 3);

        expect(pages.map((page) => page.data.length)).toEqual([3, 3, 3, 1]);
        expect(pages.slice(0, -1).every((page) => page.nextCursor !== null)).toBe(true);
        expect(pages.at(-1)?.nextCursor).toBeNull();

        const combined = pages.flatMap((page) => page.data);
        const uniqueIds = new Set(combined.map((item) => item.id));

        expect(uniqueIds.size).toBe(fullList.data.length);
        expect(combined).toEqual(fullList.data);
      }),
  );

  it.effect("takes the cross-Season list's filters, and a Season number in place of the ID", () =>
    Effect.gen(function* () {
      expect(
        yield* listNames("/api/v1/seasons/2/appearances?isReturnee=true&placement=1,2,3,4"),
      ).toEqual(yield* listNames("/api/v1/appearances?season=2&isReturnee=true&placement=1,2,3,4"));
      expect(yield* listNames("/api/v1/seasons/2/appearances?isWinner=true")).toEqual([
        "S2 Priya Nair",
      ]);
    }),
  );

  it.effect("returns 400 when given another Season's appearances cursor", () =>
    Effect.gen(function* () {
      const cursor = yield* firstPageCursor(`/api/v1/seasons/${SEASON_2_ID}/appearances`);

      const response = yield* get(
        web,
        `/api/v1/seasons/${SEASON_1_ID}/appearances?cursor=${cursor}`,
      );

      yield* expectInvalidRequest(response, ["cursor"]);
    }),
  );

  it.effect.each([
    ["an unknown Season ID", "szn_01M9BT4N54Y11B9EKFDRC461ZZ"],
    ["a malformed Season ID", "not-a-valid-id"],
    ["a wrong-prefix Season ID", PRIYA_CASTAWAY_ID],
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
  it.effect(
    "sets isReturnee false on a Returnee's Season 1 Appearance and true on Season 2 with differing Billed facts",
    () =>
      Effect.gen(function* () {
        const [priyaS1Res, priyaS2Res, tessaS1Res, tessaS2Res] = yield* Effect.all([
          get(web, `/api/v1/appearances/${PRIYA_S1_ID}`),
          get(web, `/api/v1/appearances/${PRIYA_S2_ID}`),
          get(web, `/api/v1/appearances/${TESSA_S1_ID}`),
          get(web, `/api/v1/appearances/${TESSA_S2_ID}`),
        ]);

        expect(priyaS1Res.status).toBe(200);
        expect(priyaS2Res.status).toBe(200);
        expect(tessaS1Res.status).toBe(200);
        expect(tessaS2Res.status).toBe(200);

        const priyaS1 = yield* decodeAppearanceDetail(yield* json(priyaS1Res));
        const priyaS2 = yield* decodeAppearanceDetail(yield* json(priyaS2Res));
        const tessaS1 = yield* decodeAppearanceDetail(yield* json(tessaS1Res));
        const tessaS2 = yield* decodeAppearanceDetail(yield* json(tessaS2Res));

        expect(priyaS1).toEqual(EXPECTED_PRIYA_S1);
        expect(priyaS2).toEqual(EXPECTED_PRIYA_S2);
        expect(priyaS1.isReturnee).toBe(false);
        expect(priyaS2.isReturnee).toBe(true);
        expect(priyaS1.occupation).not.toBe(priyaS2.occupation);

        expect(tessaS1.isReturnee).toBe(false);
        expect(tessaS2.isReturnee).toBe(true);
        expect(tessaS1.hometown).toBe("Austin, TX");
        expect(tessaS2.hometown).toBe("Denver, CO");
        expect(tessaS1.occupation).toBe("ER Nurse");
        expect(tessaS2.occupation).toBe("Flight Nurse");
      }),
  );

  it.effect(
    "returns an unpicked Exit with tribalCouncil null and no tribeMemberships for Milo Grant in Season 3",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/appearances/${MILO_S3_ID}`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(yield* json(response)).toEqual({
          id: MILO_S3_ID,
          season: {
            id: SEASON_3_ID,
            number: 3,
            title: null,
          },
          castaway: {
            id: "cst_01M9EQA515X5N9ZFAE34P7GNV2",
            name: "Milo Grant",
          },
          billedName: "Milo Grant",
          age: 39,
          hometown: "Boise, ID",
          occupation: "Carpenter",
          placement: 11,
          bootOrder: 1,
          isFinalist: false,
          isWinner: false,
          isJuror: false,
          isReturnee: false,
          exits: [
            {
              id: "ext_01M9EQA5DK4SSFAXV0WTY0DFZG",
              kind: "unpicked",
              order: 1,
              day: 2,
              episode: {
                id: "epi_01M9C1Z72HBH78K0PNA6ABMA0V",
                number: 1,
                title: "Driftwood",
              },
              tribalCouncil: null,
            },
          ],
          returns: [],
          tribeMemberships: [],
        });
      }),
  );

  it.effect(
    "returns exits and returns arrays (without an exit field) for a comeback Appearance (Cole Whitaker in Season 3)",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/appearances/${COLE_S3_ID}`);

        expect(response.status).toBe(200);

        const rawBody = yield* json(response);

        expect(rawBody).not.toHaveProperty("exit");

        const body = yield* decodeAppearanceDetail(rawBody);

        expect(body.placement).toBeNull();
        expect(body.bootOrder).toBeNull();
        expect(body.exits).toEqual([
          {
            id: "ext_01M9C1ZEXABW0Y9EN2F684Y4PY",
            kind: "voted_out",
            order: 2,
            day: 3,
            episode: {
              id: "epi_01M9C1Z72HBH78K0PNA6ABMA0V",
              number: 1,
              title: "Driftwood",
            },
            tribalCouncil: {
              id: "tc_01M9C1ZAVKNJSATJPY0VKA64JW",
              number: 1,
            },
          },
        ]);
        expect(body.returns).toEqual([
          {
            id: "ret_01M9G0A960MP9MF4SMY92ZJN3W",
            kind: "duel",
            order: 5,
            day: 11,
            episode: {
              id: "epi_01M9C1Z742GG7CEF18DD43ZQJS",
              number: 4,
              title: "Squall Line",
            },
          },
        ]);
        expect(body.tribeMemberships).toHaveLength(2);
        expect(body.tribeMemberships[1]?.startEpisode).toEqual({
          id: "epi_01M9C1Z742GG7CEF18DD43ZQJS",
          number: 4,
          title: "Squall Line",
        });
      }),
  );

  it.effect(
    "returns multiple Exits in chronological order for an Appearance that loses a Redemption Island duel (Zoe Beaumont in Season 3)",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/appearances/${ZOE_S3_ID}`);

        expect(response.status).toBe(200);

        const body = yield* decodeAppearanceDetail(yield* json(response));

        expect(body.placement).toBe(10);
        expect(body.bootOrder).toBe(2);
        expect(body.returns).toEqual([]);
        expect(body.exits).toEqual([
          {
            id: "ext_01M9C1ZF56KRBTA5Z01GESX8K3",
            kind: "voted_out",
            order: 3,
            day: 6,
            episode: {
              id: "epi_01M9C1Z6ZYQMC4GT9M298ZGWVZ",
              number: 2,
              title: "High Tide",
            },
            tribalCouncil: {
              id: "tc_01M9C1ZAR15YTCGMTE3ZP47WTK",
              number: 2,
            },
          },
          {
            id: "ext_01M9G0A9BFP9BGCEETPV70NW08",
            kind: "duel",
            order: 6,
            day: 11,
            episode: {
              id: "epi_01M9C1Z742GG7CEF18DD43ZQJS",
              number: 4,
              title: "Squall Line",
            },
            tribalCouncil: null,
          },
        ]);
      }),
  );

  it.effect("returns a medevac Exit with tribalCouncil null", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/appearances/${BRIELLE_S1_ID}`);

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual(EXPECTED_BRIELLE_S1);
    }),
  );

  it.effect("returns a quit Exit at Tribal Council linked to that Tribal Council", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/appearances/${SORA_S1_ID}`);

      expect(response.status).toBe(200);

      const body = yield* decodeAppearanceDetail(yield* json(response));

      expect(body.exits).toEqual([
        {
          id: "ext_01M9C1ZEFZ9HK565AZY55FQEKW",
          kind: "quit",
          order: 3,
          day: 15,
          episode: {
            id: "epi_01M9C1Z6FVKDNAYT71NCEKE8CB",
            number: 3,
            title: "Breaking Point",
          },
          tribalCouncil: {
            id: "tc_01M9C1ZA5F3SGRCZG7DX4XM5F1",
            number: 2,
          },
        },
      ]);
      expect(body.returns).toEqual([]);
    }),
  );

  it.effect("returns a rock_draw Exit kind for Mei-Ling Zhou in Season 2", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/appearances/${MEI_LING_S2_ID}`);

      expect(response.status).toBe(200);

      const body = yield* decodeAppearanceDetail(yield* json(response));

      expect(body.isJuror).toBe(true);
      expect(body.exits).toEqual([
        {
          id: "ext_01M9C1ZEWRTYN0AGXMW1ZFZMTS",
          kind: "rock_draw",
          order: 7,
          day: 24,
          episode: {
            id: "epi_01M9C1Z6V3HTER2A01HF80XJ0W",
            number: 7,
            title: "Deadlock",
          },
          tribalCouncil: {
            id: "tc_01M9C1ZAKJ1P6J35V3EAYBGGXV",
            number: 7,
          },
        },
      ]);
      expect(body.returns).toEqual([]);
    }),
  );

  it.effect(
    "returns a fire_making Exit and two ordered swap-Phase memberships for Sora's mutiny in Season 2",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/appearances/${SORA_S2_ID}`);

        expect(response.status).toBe(200);
        expect(yield* json(response)).toEqual(EXPECTED_SORA_S2);
      }),
  );

  it.effect("keeps the same Tribe ID across original and swap Phases", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/appearances/${PRIYA_S2_ID}`);

      expect(response.status).toBe(200);

      const body = yield* decodeAppearanceDetail(yield* json(response));
      const [original, swap] = body.tribeMemberships;

      expect(original?.phase.kind).toBe("original");
      expect(swap?.phase.kind).toBe("swap");
      expect(original?.tribe.id).toBe(VATU_TRIBE_ID);
      expect(swap?.tribe.id).toBe(VATU_TRIBE_ID);
    }),
  );

  it.effect(
    "marks Season 2 tie-breaking Finalist Elena Vance as both isFinalist and isJuror with placement 3",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/appearances/${ELENA_S2_ID}`);

        expect(response.status).toBe(200);

        const body = yield* decodeAppearanceDetail(yield* json(response));

        expect(body.placement).toBe(3);
        expect(body.isFinalist).toBe(true);
        expect(body.isJuror).toBe(true);
        expect(body.isWinner).toBe(false);
        expect(body.exits).toEqual([]);
        expect(body.returns).toEqual([]);
      }),
  );

  it.effect("marks Season 1 Winner Camila Reyes with isWinner, isFinalist, and placement 1", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/appearances/${CAMILA_S1_ID}`);

      expect(response.status).toBe(200);

      const body = yield* decodeAppearanceDetail(yield* json(response));

      expect(body.placement).toBe(1);
      expect(body.isWinner).toBe(true);
      expect(body.isFinalist).toBe(true);
      expect(body.isJuror).toBe(false);
      expect(body.exits).toEqual([]);
      expect(body.returns).toEqual([]);
    }),
  );

  it.effect.each([
    ["an unknown ID", "apr_01M9C1Z5563X4ZJB1W3A985TZZ"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", PRIYA_CASTAWAY_ID],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/appearances/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Appearance with ID "${id}".`));
    }),
  );
});
