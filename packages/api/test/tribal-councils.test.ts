import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { listCursor } from "../src/http/pagination.ts";
import { Problem } from "../src/http/problems.ts";
import { TribalCouncilDetail, TribalCouncilList } from "../src/tribal-councils/api.ts";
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

const S1_TC1_TIE_REVOTE_DETAIL = {
  id: "tc_01M9C1ZA44F0WP2T0ZAC8XXNN7",
  season: { id: SEASON_1_ID, number: 1, title: "Coral Shoals" },
  number: 1,
  day: 4,
  episode: {
    id: "epi_01M9C1Z6FRXR1KCKDAQDS0JFWB",
    number: 1,
    title: "Marooned on the Reef",
  },
  tribes: [{ id: "trb_01M9C1Z762KDB10APE25KKQY21", name: "Marea" }],
  votes: [
    {
      id: "vot_01M9C1ZAS5Z68J2SCTD1PQ9FEY",
      round: 1,
      voter: {
        id: "apr_01M9C1Z5BMQKG58253Y59JV505",
        castawayId: "cst_01M9C1Z442TEFBMHVYA62Z1KFH",
        billedName: "Camila Reyes",
      },
      targets: [
        {
          id: "apr_01M9C1Z59NGKJWB128VD7KYS09",
          castawayId: "cst_01M9C1Z4A6RQTQP6NF5TMP34R7",
          billedName: "Gavin Mercer",
        },
      ],
      nullified: false,
    },
    {
      id: "vot_01M9C1ZAVSFYM65A30MATZ1CRY",
      round: 1,
      voter: {
        id: "apr_01M9C1Z54519ZSVWFZDGWZFKFM",
        castawayId: "cst_01M9C1Z44HHVTQZ2ZTKPCDZYNN",
        billedName: "Devon Brooks",
      },
      targets: [
        {
          id: "apr_01M9C1Z59NGKJWB128VD7KYS09",
          castawayId: "cst_01M9C1Z4A6RQTQP6NF5TMP34R7",
          billedName: "Gavin Mercer",
        },
      ],
      nullified: false,
    },
    {
      id: "vot_01M9C1ZAX3CJ4RX76CPKSE8F7H",
      round: 1,
      voter: {
        id: "apr_01M9C1Z5563X4ZJB1W3A985T4F",
        castawayId: "cst_01M9C1Z436S62Z54VVNZ2CG7J4",
        billedName: "Priya Nair",
      },
      targets: [
        {
          id: "apr_01M9C1Z59EBZDD4VAJFMYT7JR4",
          castawayId: "cst_01M9C1Z43EMY52QRCFM1H0T2DF",
          billedName: "Tessa Caldwell",
        },
      ],
      nullified: false,
    },
    {
      id: "vot_01M9C1ZAYTPHJX86W4ZFQ7T095",
      round: 1,
      voter: {
        id: "apr_01M9C1Z59NGKJWB128VD7KYS09",
        castawayId: "cst_01M9C1Z4A6RQTQP6NF5TMP34R7",
        billedName: "Gavin Mercer",
      },
      targets: [
        {
          id: "apr_01M9C1Z59EBZDD4VAJFMYT7JR4",
          castawayId: "cst_01M9C1Z43EMY52QRCFM1H0T2DF",
          billedName: "Tessa Caldwell",
        },
      ],
      nullified: false,
    },
    {
      id: "vot_01M9C1ZB2M1GEGJFSWFVMW7GSB",
      round: 1,
      voter: {
        id: "apr_01M9C1Z59EBZDD4VAJFMYT7JR4",
        castawayId: "cst_01M9C1Z43EMY52QRCFM1H0T2DF",
        billedName: "Tessa Caldwell",
      },
      targets: [
        {
          id: "apr_01M9C1Z54519ZSVWFZDGWZFKFM",
          castawayId: "cst_01M9C1Z44HHVTQZ2ZTKPCDZYNN",
          billedName: "Devon Brooks",
        },
      ],
      nullified: false,
    },
    {
      id: "vot_01M9C1ZB0KY8CXTJH9VC8MVDN3",
      round: 2,
      voter: {
        id: "apr_01M9C1Z54519ZSVWFZDGWZFKFM",
        castawayId: "cst_01M9C1Z44HHVTQZ2ZTKPCDZYNN",
        billedName: "Devon Brooks",
      },
      targets: [
        {
          id: "apr_01M9C1Z59NGKJWB128VD7KYS09",
          castawayId: "cst_01M9C1Z4A6RQTQP6NF5TMP34R7",
          billedName: "Gavin Mercer",
        },
      ],
      nullified: false,
    },
    {
      id: "vot_01M9C1ZB3EXBD079WAW84CTEFW",
      round: 2,
      voter: {
        id: "apr_01M9C1Z5563X4ZJB1W3A985T4F",
        castawayId: "cst_01M9C1Z436S62Z54VVNZ2CG7J4",
        billedName: "Priya Nair",
      },
      targets: [
        {
          id: "apr_01M9C1Z59EBZDD4VAJFMYT7JR4",
          castawayId: "cst_01M9C1Z43EMY52QRCFM1H0T2DF",
          billedName: "Tessa Caldwell",
        },
      ],
      nullified: false,
    },
    {
      id: "vot_01M9C1ZB59G53PC4013RH4Z1NW",
      round: 2,
      voter: {
        id: "apr_01M9C1Z5BMQKG58253Y59JV505",
        castawayId: "cst_01M9C1Z442TEFBMHVYA62Z1KFH",
        billedName: "Camila Reyes",
      },
      targets: [
        {
          id: "apr_01M9C1Z59NGKJWB128VD7KYS09",
          castawayId: "cst_01M9C1Z4A6RQTQP6NF5TMP34R7",
          billedName: "Gavin Mercer",
        },
      ],
      nullified: false,
    },
  ],
  exits: [
    {
      id: "ext_01M9C1ZE8SP06QTX91QVKW0CFK",
      appearance: {
        id: "apr_01M9C1Z59NGKJWB128VD7KYS09",
        castawayId: "cst_01M9C1Z4A6RQTQP6NF5TMP34R7",
        billedName: "Gavin Mercer",
      },
      kind: "voted_out",
      order: 1,
      day: 4,
      episode: {
        id: "epi_01M9C1Z6FRXR1KCKDAQDS0JFWB",
        number: 1,
        title: "Marooned on the Reef",
      },
      tribalCouncil: { id: "tc_01M9C1ZA44F0WP2T0ZAC8XXNN7", number: 1 },
    },
  ],
} as const;

const S1_TC2_QUIT_DETAIL = {
  id: "tc_01M9C1ZA5F3SGRCZG7DX4XM5F1",
  season: { id: SEASON_1_ID, number: 1, title: "Coral Shoals" },
  number: 2,
  day: 15,
  episode: {
    id: "epi_01M9C1Z6FVKDNAYT71NCEKE8CB",
    number: 3,
    title: "Breaking Point",
  },
  tribes: [{ id: "trb_01M9C1Z7EBNXNRE0CBDHFMGZ76", name: "Arrecife" }],
  votes: [],
  exits: [
    {
      id: "ext_01M9C1ZEFZ9HK565AZY55FQEKW",
      appearance: {
        id: "apr_01M9C1Z5EY5YCJZ3VX8XN5XERP",
        castawayId: "cst_01M9C1Z4BWT851QYX54HMGKYPK",
        billedName: "Sora Takahashi",
      },
      kind: "quit",
      order: 3,
      day: 15,
      episode: {
        id: "epi_01M9C1Z6FVKDNAYT71NCEKE8CB",
        number: 3,
        title: "Breaking Point",
      },
      tribalCouncil: { id: "tc_01M9C1ZA5F3SGRCZG7DX4XM5F1", number: 2 },
    },
  ],
} as const;

const S2_TC9_FIRE_MAKING_DETAIL = {
  id: "tc_01M9C1ZAVZWHY599PQ4W29S01B",
  season: { id: SEASON_2_ID, number: 2, title: "Tempest" },
  number: 9,
  day: 35,
  episode: {
    id: "epi_01M9C1Z6XZTR3T3ZN5MQNZ2GNQ",
    number: 9,
    title: "After the Tempest",
  },
  tribes: [{ id: "trb_01M9C1Z7D61XH46TW0H95ZWY87", name: "Cagi" }],
  votes: [],
  exits: [
    {
      id: "ext_01M9C1ZEVZMNYB657PVJTQY14W",
      appearance: {
        id: "apr_01M9C1Z5MC908FH0ATXR4QP864",
        castawayId: "cst_01M9C1Z4BWT851QYX54HMGKYPK",
        billedName: "Sora Takahashi",
      },
      kind: "fire_making",
      order: 9,
      day: 35,
      episode: {
        id: "epi_01M9C1Z6XZTR3T3ZN5MQNZ2GNQ",
        number: 9,
        title: "After the Tempest",
      },
      tribalCouncil: { id: "tc_01M9C1ZAVZWHY599PQ4W29S01B", number: 9 },
    },
  ],
} as const;

const notFound = (detail: string) => ({
  type: "https://outwit.dev/api/docs#problem-not-found",
  title: "Not Found",
  status: 404,
  detail,
});

const decodeTribalCouncilList = Schema.decodeUnknownEffect(TribalCouncilList);
const decodeTribalCouncilDetail = Schema.decodeUnknownEffect(TribalCouncilDetail);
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

const walkSeasonTribalCouncils = (seasonId: string, limit: number) =>
  Effect.gen(function* () {
    const pages: Array<TribalCouncilList> = [];
    let cursor: string | null = null;

    do {
      const query: string = cursor === null ? `limit=${limit}` : `limit=${limit}&cursor=${cursor}`;
      const response = yield* get(web, `/api/v1/seasons/${seasonId}/tribal-councils?${query}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");

      const page: TribalCouncilList = yield* decodeTribalCouncilList(yield* json(response));

      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor !== null);

    return pages;
  });

const CAMILA_S1_ID = "apr_01M9C1Z5BMQKG58253Y59JV505";
const TESSA_S1_ID = "apr_01M9C1Z59EBZDD4VAJFMYT7JR4";
const PRIYA_S2_ID = "apr_01M9C1Z5MEYFS90PEPD5XRQD8X";
const TALIA_S3_ID = "apr_01M9C1Z6A6CHJ6KK5ZJBH86F70";

const listCouncils = (path: string) =>
  Effect.gen(function* () {
    const response = yield* get(web, path);

    expect(response.status).toBe(200);

    const body = yield* decodeTribalCouncilList(yield* json(response));

    return body.data.map((council) => `S${council.season.number} #${council.number}`);
  });

describe("GET /api/v1/tribal-councils", () => {
  it.effect("lists every Season's Tribal Councils by Season number then council number", () =>
    Effect.gen(function* () {
      const seasons = yield* Effect.forEach([SEASON_1_ID, SEASON_2_ID, SEASON_3_ID], (id) =>
        walkSeasonTribalCouncils(id, 50),
      );

      const body = yield* decodeTribalCouncilList(
        yield* json(yield* get(web, "/api/v1/tribal-councils")),
      );

      expect(body.data).toEqual(seasons.flat().flatMap((page) => page.data));
    }),
  );

  it.effect.each([
    ["season=1&episode=1,4", ["S1 #1", "S1 #3"]],
    ["episode=1", ["S1 #1", "S2 #1", "S3 #1"]],
    ["hasRevote=true", ["S1 #1", "S2 #7"]],
    ["hasRevote=false&season=1", ["S1 #2", "S1 #3", "S1 #4", "S1 #5", "S1 #6"]],
    ["hasNullifiedVote=true", ["S2 #3"]],
    ["hasNullifiedVote=false&season=2&episode=3,4", ["S2 #4", "S2 #5"]],
    [`target=${TESSA_S1_ID}`, ["S1 #1", "S1 #3"]],
    // The second name on a Double Duo ballot.
    [`target=${TALIA_S3_ID}`, ["S3 #2"]],
    // A nullified Vote against Priya (#3) still targeted her.
    [`target=${PRIYA_S2_ID}`, ["S2 #3", "S2 #6", "S2 #7"]],
    // Camila also voted at #1, where others voted for Tessa: one Vote has to match both.
    [`voter=${CAMILA_S1_ID}&target=${TESSA_S1_ID}`, ["S1 #3"]],
    [`voter=${TALIA_S3_ID},${TESSA_S1_ID}&order=desc`, ["S3 #2", "S1 #3", "S1 #1"]],
    ["voter=apr_01M9C1Z5BMQKG58253Y59JV5ZZ", []],
  ] as const)("filters by ?%s", ([query, expected]) =>
    Effect.gen(function* () {
      expect(yield* listCouncils(`/api/v1/tribal-councils?${query}`)).toEqual(expected);
    }),
  );

  it.effect("takes the same filters on a Season's Tribal Councils", () =>
    Effect.gen(function* () {
      expect(yield* listCouncils("/api/v1/seasons/2/tribal-councils?hasRevote=true")).toEqual([
        "S2 #7",
      ]);
    }),
  );

  it.effect.each([
    ["voter", "cst_01M9C1Z442TEFBMHVYA62Z1KFH"],
    ["target", "Tessa"],
    ["hasRevote", "maybe"],
    ["hasNullifiedVote", ""],
    ["season", "x"],
  ] as const)("returns a 400 invalid-request problem for %s=%s", ([name, value]) =>
    Effect.gen(function* () {
      yield* expectInvalidRequest(yield* get(web, `/api/v1/tribal-councils?${name}=${value}`), [
        name,
      ]);
    }),
  );
});

describe("GET /api/v1/seasons/{id}/tribal-councils", () => {
  it.effect(
    "lists a Season's Tribal Councils in number order with the same representation as GET /tribal-councils/{id}",
    () =>
      Effect.gen(function* () {
        const listResponse = yield* get(web, `/api/v1/seasons/${SEASON_1_ID}/tribal-councils`);

        expect(listResponse.status).toBe(200);
        expect(listResponse.headers.get("content-type")).toBe("application/json");

        const listBody = yield* decodeTribalCouncilList(yield* json(listResponse));

        expect(listBody.nextCursor).toBeNull();
        expect(listBody.data.map((council) => council.number)).toEqual([1, 2, 3, 4, 5, 6]);
        expect(listBody.data[0]).toEqual(S1_TC1_TIE_REVOTE_DETAIL);
        expect(listBody.data[1]).toEqual(S1_TC2_QUIT_DETAIL);

        const detailResponse = yield* get(
          web,
          `/api/v1/tribal-councils/${S1_TC1_TIE_REVOTE_DETAIL.id}`,
        );

        const detailBody = yield* decodeTribalCouncilDetail(yield* json(detailResponse));

        expect(listBody.data[0]).toEqual(detailBody);
      }),
  );

  it.effect("paginates through all Tribal Councils with a small limit without overlap", () =>
    Effect.gen(function* () {
      const fullResponse = yield* get(web, `/api/v1/seasons/${SEASON_2_ID}/tribal-councils`);
      const fullList = yield* decodeTribalCouncilList(yield* json(fullResponse));

      expect(fullList.data.map((council) => council.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);

      const pages = yield* walkSeasonTribalCouncils(SEASON_2_ID, 2);

      expect(pages.map((page) => page.data.length)).toEqual([2, 2, 2, 2, 1]);
      expect(pages[0]?.nextCursor).not.toBeNull();
      expect(pages[3]?.nextCursor).not.toBeNull();
      expect(pages[4]?.nextCursor).toBeNull();

      const combined = pages.flatMap((page) => page.data);
      const uniqueIds = new Set(combined.map((council) => council.id));

      expect(uniqueIds.size).toBe(combined.length);
      expect(combined).toEqual(fullList.data);
    }),
  );

  it.effect("filters by ?episode=4 on Season 2 to return the double-boot's two councils", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${SEASON_2_ID}/tribal-councils?episode=4`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");

      const body = yield* decodeTribalCouncilList(yield* json(response));

      expect(body.nextCursor).toBeNull();
      expect(body.data.map((council) => ({ id: council.id, number: council.number }))).toEqual([
        { id: "tc_01M9C1ZAHFY0DF24MPQNP66AV7", number: 4 },
        { id: "tc_01M9C1ZAEWSC7J0P8PEWE1C9B4", number: 5 },
      ]);
      expect(body.data.map((council) => council.tribes)).toEqual([
        [{ id: "trb_01M9C1Z7B7QQ6T9V9G8NQG2CRD", name: "Tanoa" }],
        [{ id: "trb_01M9C1Z7EDKJQREZNQSSTYC394", name: "Vatu" }],
      ]);
    }),
  );

  it.effect("returns 200 with empty data for ?episode=99 (nonexistent Episode number)", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${SEASON_2_ID}/tribal-councils?episode=99`);

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual({ data: [], nextCursor: null });
    }),
  );

  it.effect("returns 200 with empty data for an Episode with no Tribal Councils (S1 Ep 2)", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${SEASON_1_ID}/tribal-councils?episode=2`);

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual({ data: [], nextCursor: null });
    }),
  );

  it.effect.each(["0", "-1", "1.5", "abc", ""])(
    "returns a 400 invalid-request problem for episode=%s",
    (episode) =>
      Effect.gen(function* () {
        const response = yield* get(
          web,
          `/api/v1/seasons/${SEASON_2_ID}/tribal-councils?episode=${episode}`,
        );

        yield* expectInvalidRequest(response, ["episode"]);
      }),
  );

  it.effect.each(["0", "-1", "101", "abc", ""])(
    "returns a 400 invalid-request problem for limit=%s",
    (limit) =>
      Effect.gen(function* () {
        const response = yield* get(
          web,
          `/api/v1/seasons/${SEASON_2_ID}/tribal-councils?limit=${limit}`,
        );

        yield* expectInvalidRequest(response, ["limit"]);
      }),
  );

  it.effect.each([
    ["a garbage cursor", "not-a-valid-cursor!!!"],
    ["an empty cursor", ""],
    [
      "a cursor with another list's tag",
      listCursor("episodes", [Schema.Int]).encode({
        fingerprint: 0,
        key: [1, "epi_01M9C1Z6FRXR1KCKDAQDS0JFWB"],
      }),
    ],
  ] as const)("returns a 400 invalid-request problem for %s", ([, cursor]) =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/seasons/${SEASON_2_ID}/tribal-councils?cursor=${encodeURIComponent(cursor)}`,
      );

      yield* expectInvalidRequest(response, ["cursor"]);
    }),
  );

  it.effect.each([
    ["an unknown Season ID", "szn_01M9BT4N54Y11B9EKFDRC461ZZ"],
    ["a malformed Season ID", "not-a-valid-id"],
    ["a wrong-prefix Season ID", "tc_01M9C1ZA44F0WP2T0ZAC8XXNN7"],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${id}/tribal-councils`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Season with ID "${id}".`));
    }),
  );
});

describe("GET /api/v1/tribal-councils/{id}", () => {
  it.effect(
    "tie + Revote council (S1 TC #1) returns round 1 and round 2 votes ordered by (round, id), attending tribe, and exit",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/tribal-councils/${S1_TC1_TIE_REVOTE_DETAIL.id}`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(yield* json(response)).toEqual(S1_TC1_TIE_REVOTE_DETAIL);
      }),
  );

  it.effect("quit at Tribal Council (S1 TC #2) has zero votes and links the quit Exit", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribal-councils/${S1_TC2_QUIT_DETAIL.id}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual(S1_TC2_QUIT_DETAIL);
    }),
  );

  it.effect("unrevealed voter (S1 TC #3) returns voter: null on the unrevealed ballot", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/tribal-councils/tc_01M9C1ZA6DVB0BVT30C8NCAPAC");

      expect(response.status).toBe(200);

      const council = yield* decodeTribalCouncilDetail(yield* json(response));

      expect(council.tribes).toEqual([{ id: "trb_01M9C1Z7EBNXNRE0CBDHFMGZ76", name: "Arrecife" }]);
      expect(council.votes).toHaveLength(7);

      const unrevealed = council.votes.find((vote) => vote.id === "vot_01M9C1ZB50ZZQN2E0Z8M79FFWC");

      expect(unrevealed).toEqual({
        id: "vot_01M9C1ZB50ZZQN2E0Z8M79FFWC",
        round: 1,
        voter: null,
        targets: [
          {
            id: "apr_01M9C1Z59EBZDD4VAJFMYT7JR4",
            castawayId: "cst_01M9C1Z43EMY52QRCFM1H0T2DF",
            billedName: "Tessa Caldwell",
          },
        ],
        nullified: false,
      });
    }),
  );

  it.effect(
    "idol-nullified Votes (S2 TC #3) mark nullified votes true and non-nullified votes false",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, "/api/v1/tribal-councils/tc_01M9C1ZADXR2H5RGHCYMGM0V37");

        expect(response.status).toBe(200);

        const council = yield* decodeTribalCouncilDetail(yield* json(response));

        expect(council.tribes).toEqual([{ id: "trb_01M9C1Z7EDKJQREZNQSSTYC394", name: "Vatu" }]);
        expect(council.votes).toHaveLength(5);

        const nullifiedVotes = council.votes.filter((vote) => vote.nullified);
        const countingVotes = council.votes.filter((vote) => !vote.nullified);

        expect(nullifiedVotes).toHaveLength(3);
        expect(
          nullifiedVotes.every(
            (vote) => vote.targets.map((t) => t.billedName).join() === "Priya Nair",
          ),
        ).toBe(true);
        expect(countingVotes).toHaveLength(2);
        expect(
          countingVotes.every(
            (vote) => vote.targets.map((t) => t.billedName).join() === "Kieran O'Malley",
          ),
        ).toBe(true);
        expect(council.exits[0]?.appearance.billedName).toBe("Kieran O'Malley");
      }),
  );

  it.effect(
    "Rock Draw council (S2 TC #7) has a deadlocked round 2 and an exit with kind rock_draw",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, "/api/v1/tribal-councils/tc_01M9C1ZAKJ1P6J35V3EAYBGGXV");

        expect(response.status).toBe(200);

        const council = yield* decodeTribalCouncilDetail(yield* json(response));

        expect(council.tribes).toEqual([{ id: "trb_01M9C1Z7D61XH46TW0H95ZWY87", name: "Cagi" }]);
        expect(council.votes.filter((vote) => vote.round === 1)).toHaveLength(6);
        expect(council.votes.filter((vote) => vote.round === 2)).toHaveLength(4);
        expect(council.exits).toEqual([
          {
            id: "ext_01M9C1ZEWRTYN0AGXMW1ZFZMTS",
            appearance: {
              id: "apr_01M9C1Z632YJGC1NG4PQJGMW9T",
              castawayId: "cst_01M9C1Z4MJ9T65912HZ9WDM50G",
              billedName: "Mei-Ling Zhou",
            },
            kind: "rock_draw",
            order: 7,
            day: 24,
            episode: {
              id: "epi_01M9C1Z6V3HTER2A01HF80XJ0W",
              number: 7,
              title: "Deadlock",
            },
            tribalCouncil: { id: "tc_01M9C1ZAKJ1P6J35V3EAYBGGXV", number: 7 },
          },
        ]);
      }),
  );

  it.effect("final-four fire-making council (S2 TC #9) has zero votes and a fire_making Exit", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribal-councils/${S2_TC9_FIRE_MAKING_DETAIL.id}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual(S2_TC9_FIRE_MAKING_DETAIL);
    }),
  );

  it.effect(
    "Double Duo council (S3 TC #2) serves both targets on a single Vote on both detail and season list routes",
    () =>
      Effect.gen(function* () {
        const detailResponse = yield* get(
          web,
          "/api/v1/tribal-councils/tc_01M9C1ZAR15YTCGMTE3ZP47WTK",
        );

        expect(detailResponse.status).toBe(200);

        const council = yield* decodeTribalCouncilDetail(yield* json(detailResponse));

        expect(council.votes).toHaveLength(5);

        const freyaVote = council.votes.find(
          (vote) => vote.id === "vot_01M9C1ZDVYSYNWJT7N32PQNYSD",
        );

        expect(freyaVote).toEqual({
          id: "vot_01M9C1ZDVYSYNWJT7N32PQNYSD",
          round: 1,
          voter: {
            id: "apr_01M9C1Z677DMP6GK00RSC9JJGE",
            castawayId: "cst_01M9C1Z4X103062M0KNTQR1TCT",
            billedName: "Freya Lindholm",
          },
          targets: [
            {
              id: "apr_01M9C1Z6C29J59BJEJY42B40B8",
              castawayId: "cst_01M9C1Z58F1AZX938GFMS4JJCF",
              billedName: "Zoe Beaumont",
            },
            {
              id: "apr_01M9C1Z6A6CHJ6KK5ZJBH86F70",
              castawayId: "cst_01M9C1Z543H26H5T3S4SBS9SVN",
              billedName: "Talia O'Connor",
            },
          ],
          nullified: false,
        });

        const zoeVote = council.votes.find((vote) => vote.id === "vot_01M9C1ZE3S6MKYD2QJH4YFAS8Q");

        expect(zoeVote?.targets.map((target) => target.billedName)).toEqual([
          "Freya Lindholm",
          "Mateo Silva",
        ]);

        const listResponse = yield* get(
          web,
          `/api/v1/seasons/${SEASON_3_ID}/tribal-councils?episode=2`,
        );

        expect(listResponse.status).toBe(200);

        const listBody = yield* decodeTribalCouncilList(yield* json(listResponse));

        expect(listBody.data).toEqual([council]);
      }),
  );

  it.effect("Season 3 council with unknown Day (S3 TC #3) returns day: null", () =>
    Effect.gen(function* () {
      const response = yield* get(web, "/api/v1/tribal-councils/tc_01M9C1ZAS62PZ8QN1E2PS4HQNK");

      expect(response.status).toBe(200);

      const council = yield* decodeTribalCouncilDetail(yield* json(response));

      expect(council.season).toEqual({ id: SEASON_3_ID, number: 3, title: null });
      expect(council.day).toBeNull();
      expect(council.tribes).toEqual([{ id: "trb_01M9C1Z7CPJ0AAY6RT2A9MRCWS", name: "Nadroga" }]);
      expect(council.exits[0]?.day).toBeNull();
      expect(council.exits[0]?.appearance.billedName).toBe("Victor Kowalski");
    }),
  );

  it.effect.each([
    ["an unknown ID", "tc_01M9C1ZA44F0WP2T0ZAC8XXNZZ"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", "epi_01M9C1Z6FRXR1KCKDAQDS0JFWB"],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribal-councils/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Tribal Council with ID "${id}".`));
    }),
  );
});
