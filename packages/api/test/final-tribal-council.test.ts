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

const SEASON_1_ID = "szn_01M9BT4N54Y11B9EKFDRC461MT";
const SEASON_2_ID = "szn_01M9BT4N6HYTPMQXV0PV6DN1W2";
const SEASON_3_ID = "szn_01M9BT4N80K58AGX1BBTRWXCB8";

const SEASON_1_FTC = {
  id: "ftc_01M9C1ZF3F1MZNP7N2BM243YN5",
  season: {
    id: SEASON_1_ID,
    number: 1,
    title: "Coral Shoals",
  },
  episode: {
    id: "epi_01M9C1Z6KWCG7T933WRBAWSZRE",
    number: 7,
    title: "The Final Tide",
  },
  day: 39,
  winner: {
    id: "apr_01M9C1Z5BMQKG58253Y59JV505",
    castawayId: "cst_01M9C1Z442TEFBMHVYA62Z1KFH",
    billedName: "Camila Reyes",
  },
  juryVotes: [
    {
      id: "jvt_01M9C1ZF4GD55EHHRBWKFKF31M",
      juror: {
        id: "apr_01M9C1Z59EBZDD4VAJFMYT7JR4",
        castawayId: "cst_01M9C1Z43EMY52QRCFM1H0T2DF",
        billedName: "Tessa Caldwell",
      },
      finalist: {
        id: "apr_01M9C1Z5BMQKG58253Y59JV505",
        castawayId: "cst_01M9C1Z442TEFBMHVYA62Z1KFH",
        billedName: "Camila Reyes",
      },
    },
    {
      id: "jvt_01M9C1ZF7QA5D866VYQPBQ2HVS",
      juror: {
        id: "apr_01M9C1Z5EJ3PBFBJ8H5QYXJJNM",
        castawayId: "cst_01M9C1Z4834MEMB86YBZ9NS7FC",
        billedName: "Owen Gallagher",
      },
      finalist: {
        id: "apr_01M9C1Z54519ZSVWFZDGWZFKFM",
        castawayId: "cst_01M9C1Z44HHVTQZ2ZTKPCDZYNN",
        billedName: "Devon Brooks",
      },
    },
    {
      id: "jvt_01M9C1ZF6QGEYXPMKKY8TJV3Y3",
      juror: {
        id: "apr_01M9C1Z5563X4ZJB1W3A985T4F",
        castawayId: "cst_01M9C1Z436S62Z54VVNZ2CG7J4",
        billedName: "Priya Nair",
      },
      finalist: {
        id: "apr_01M9C1Z5B5YKYC548CPH7AVX9E",
        castawayId: "cst_01M9C1Z4679KSRZMHDQN56CBFJ",
        billedName: "Hector Alvarez",
      },
    },
    {
      id: "jvt_01M9C1ZFAPDRGEQCEE4D65MP9Y",
      juror: {
        id: "apr_01M9C1Z5GBERAV1ZA6TMN8T67N",
        castawayId: "cst_01M9C1Z47VBN06Q168DCNDTB0J",
        billedName: "Nadia Okafor",
      },
      finalist: {
        id: "apr_01M9C1Z5BMQKG58253Y59JV505",
        castawayId: "cst_01M9C1Z442TEFBMHVYA62Z1KFH",
        billedName: "Camila Reyes",
      },
    },
  ],
} as const;

const SEASON_2_FTC = {
  id: "ftc_01M9C1ZF7767ZFXYNZ89GKBG4W",
  season: {
    id: SEASON_2_ID,
    number: 2,
    title: "Tempest",
  },
  episode: {
    id: "epi_01M9C1Z6XZTR3T3ZN5MQNZ2GNQ",
    number: 9,
    title: "After the Tempest",
  },
  day: 37,
  winner: {
    id: "apr_01M9C1Z5MEYFS90PEPD5XRQD8X",
    castawayId: "cst_01M9C1Z436S62Z54VVNZ2CG7J4",
    billedName: "Priya Nair",
  },
  juryVotes: [
    {
      id: "jvt_01M9C1ZFBBGD9PDNZY0B5YXS2Z",
      juror: {
        id: "apr_01M9C1Z5MRVXXQ9CYY34FAFRWZ",
        castawayId: "cst_01M9C1Z4EKQTD2Z6YXD7K0NGZ6",
        billedName: "Marcus Delgado",
      },
      finalist: {
        id: "apr_01M9C1Z5P97PX1GJB83Y7DDPTR",
        castawayId: "cst_01M9C1Z43EMY52QRCFM1H0T2DF",
        billedName: "Tessa Caldwell",
      },
    },
    {
      id: "jvt_01M9C1ZFC2J94Q0VSFJYFK75C8",
      juror: {
        id: "apr_01M9C1Z632YJGC1NG4PQJGMW9T",
        castawayId: "cst_01M9C1Z4MJ9T65912HZ9WDM50G",
        billedName: "Mei-Ling Zhou",
      },
      finalist: {
        id: "apr_01M9C1Z5MEYFS90PEPD5XRQD8X",
        castawayId: "cst_01M9C1Z436S62Z54VVNZ2CG7J4",
        billedName: "Priya Nair",
      },
    },
    {
      id: "jvt_01M9C1ZFDGQYNEWMZEZB7FVPBT",
      juror: {
        id: "apr_01M9C1Z5SY9FJRK6501D1W4EZ9",
        castawayId: "cst_01M9C1Z4GH3E0E0Y5PD3VGXEZ4",
        billedName: "Tariq Hassan",
      },
      finalist: {
        id: "apr_01M9C1Z5P97PX1GJB83Y7DDPTR",
        castawayId: "cst_01M9C1Z43EMY52QRCFM1H0T2DF",
        billedName: "Tessa Caldwell",
      },
    },
    {
      id: "jvt_01M9C1ZFDB6KAG2B223Y7NN4H2",
      juror: {
        id: "apr_01M9C1Z5MC908FH0ATXR4QP864",
        castawayId: "cst_01M9C1Z4BWT851QYX54HMGKYPK",
        billedName: "Sora Takahashi",
      },
      finalist: {
        id: "apr_01M9C1Z5MEYFS90PEPD5XRQD8X",
        castawayId: "cst_01M9C1Z436S62Z54VVNZ2CG7J4",
        billedName: "Priya Nair",
      },
    },
    {
      id: "jvt_01M9C1ZFDXPY459NND2MAMGB42",
      juror: {
        id: "apr_01M9C1Z5NDVXP10MJTFQVCWS4Q",
        castawayId: "cst_01M9C1Z4DMFK0KQ065J0Y5EE2V",
        billedName: "Elena Vance",
      },
      finalist: {
        id: "apr_01M9C1Z5MEYFS90PEPD5XRQD8X",
        castawayId: "cst_01M9C1Z436S62Z54VVNZ2CG7J4",
        billedName: "Priya Nair",
      },
    },
  ],
} as const;

const notFound = (detail: string) => ({
  type: "https://outwit.dev/api/docs#problem-not-found",
  title: "Not Found",
  status: 404,
  detail,
});

describe("GET /api/v1/seasons/{id}/final-tribal-council", () => {
  it.effect(
    "returns Season 1 Final Tribal Council with Winner Camila Reyes, tied runners-up Devon and Hector, and juryVotes ordered by juror boot_order",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${SEASON_1_ID}/final-tribal-council`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(yield* json(response)).toEqual(SEASON_1_FTC);
      }),
  );

  it.effect(
    "returns Season 2 Final Tribal Council with tied jury vote broken by Finalist Elena Vance appearing as a juror ordered last by boot_order",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${SEASON_2_ID}/final-tribal-council`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(yield* json(response)).toEqual(SEASON_2_FTC);
      }),
  );

  it.effect(
    "returns a 404 not-found problem with a distinct detail when a real Season has no Final Tribal Council yet (Season 3)",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${SEASON_3_ID}/final-tribal-council`);

        expect(response.status).toBe(404);
        expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
        expect(yield* json(response)).toEqual(
          notFound("Season 3 has no Final Tribal Council yet."),
        );
      }),
  );

  it.effect.each([
    ["an unknown Season ID", "szn_01M9BT4N54Y11B9EKFDRC461ZZ"],
    ["a malformed Season ID", "not-a-valid-id"],
    ["a wrong-prefix Season ID", "ftc_01M9C1ZF3F1MZNP7N2BM243YN5"],
  ])("returns a 404 not-found problem with unknown-Season detail for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${id}/final-tribal-council`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Season with ID "${id}".`));
    }),
  );
});
