import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { listCursor } from "../src/http/pagination.ts";
import { Problem } from "../src/http/problems.ts";
import { PhaseList } from "../src/phases/api.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const SEASON_1_ID = "szn_01M9BT4N54Y11B9EKFDRC461MT";
const SEASON_2_ID = "szn_01M9BT4N6HYTPMQXV0PV6DN1W2";

const MAREA = { id: "trb_01M9C1Z762KDB10APE25KKQY21", name: "Marea" } as const;
const SIROCCO = { id: "trb_01M9C1Z799MCVDB6ND7RHR2WJ6", name: "Sirocco" } as const;
const ARRECIFE = { id: "trb_01M9C1Z7EBNXNRE0CBDHFMGZ76", name: "Arrecife" } as const;

const SEASON_1_PHASES = [
  {
    id: "phs_01M9C1Z7HYN33N7J2FN9P9MGAQ",
    sequence: 1,
    kind: "original",
    startEpisode: {
      id: "epi_01M9C1Z6FRXR1KCKDAQDS0JFWB",
      number: 1,
      title: "Marooned on the Reef",
    },
    startDay: 1,
    tribeMemberships: [
      {
        id: "mbr_01M9C1Z7R7811GXR2S3TRX8ZGH",
        appearance: {
          id: "apr_01M9C1Z5BMQKG58253Y59JV505",
          castawayId: "cst_01M9C1Z442TEFBMHVYA62Z1KFH",
          billedName: "Camila Reyes",
        },
        tribe: MAREA,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z809374M3804W81XWJQ8",
        appearance: {
          id: "apr_01M9C1Z54519ZSVWFZDGWZFKFM",
          castawayId: "cst_01M9C1Z44HHVTQZ2ZTKPCDZYNN",
          billedName: "Devon Brooks",
        },
        tribe: MAREA,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z82AMDFQQQWZTJQJ533G",
        appearance: {
          id: "apr_01M9C1Z59NGKJWB128VD7KYS09",
          castawayId: "cst_01M9C1Z4A6RQTQP6NF5TMP34R7",
          billedName: "Gavin Mercer",
        },
        tribe: MAREA,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z7SFBGJV0NM0WMYH1ZN5",
        appearance: {
          id: "apr_01M9C1Z5563X4ZJB1W3A985T4F",
          castawayId: "cst_01M9C1Z436S62Z54VVNZ2CG7J4",
          billedName: "Priya Nair",
        },
        tribe: MAREA,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z7XYVYMMDJTQ6H6XZSRW",
        appearance: {
          id: "apr_01M9C1Z59EBZDD4VAJFMYT7JR4",
          castawayId: "cst_01M9C1Z43EMY52QRCFM1H0T2DF",
          billedName: "Tessa Caldwell",
        },
        tribe: MAREA,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z89Z18EQ4ZP5ZD3ZWTBT",
        appearance: {
          id: "apr_01M9C1Z5GT89RV22AAWYKVEX3S",
          castawayId: "cst_01M9C1Z4CKAVVA1B0SESCRNZ06",
          billedName: "Brielle Foster",
        },
        tribe: SIROCCO,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z80810HMNHCZSKVR2GN2",
        appearance: {
          id: "apr_01M9C1Z5B5YKYC548CPH7AVX9E",
          castawayId: "cst_01M9C1Z4679KSRZMHDQN56CBFJ",
          billedName: "Hector Alvarez",
        },
        tribe: SIROCCO,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z7ZVRM67H4V4ZB5BWB2W",
        appearance: {
          id: "apr_01M9C1Z5GBERAV1ZA6TMN8T67N",
          castawayId: "cst_01M9C1Z47VBN06Q168DCNDTB0J",
          billedName: "Nadia Okafor",
        },
        tribe: SIROCCO,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z814S239HDB5ZSJT796B",
        appearance: {
          id: "apr_01M9C1Z5EJ3PBFBJ8H5QYXJJNM",
          castawayId: "cst_01M9C1Z4834MEMB86YBZ9NS7FC",
          billedName: "Owen Gallagher",
        },
        tribe: SIROCCO,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z84QW8HTX8ZZVMDXYQCV",
        appearance: {
          id: "apr_01M9C1Z5EY5YCJZ3VX8XN5XERP",
          castawayId: "cst_01M9C1Z4BWT851QYX54HMGKYPK",
          billedName: "Sora Takahashi",
        },
        tribe: SIROCCO,
        startEpisode: null,
        startDay: null,
      },
    ],
  },
  {
    id: "phs_01M9C1Z7KRFRNVEPWMXYBS5556",
    sequence: 2,
    kind: "merged",
    startEpisode: {
      id: "epi_01M9C1Z6FVKDNAYT71NCEKE8CB",
      number: 3,
      title: "Breaking Point",
    },
    startDay: 10,
    tribeMemberships: [
      {
        id: "mbr_01M9C1Z87ZE739VCAHEJWHZG33",
        appearance: {
          id: "apr_01M9C1Z5BMQKG58253Y59JV505",
          castawayId: "cst_01M9C1Z442TEFBMHVYA62Z1KFH",
          billedName: "Camila Reyes",
        },
        tribe: ARRECIFE,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z8866WPR4J4MCYBQZHGW",
        appearance: {
          id: "apr_01M9C1Z54519ZSVWFZDGWZFKFM",
          castawayId: "cst_01M9C1Z44HHVTQZ2ZTKPCDZYNN",
          billedName: "Devon Brooks",
        },
        tribe: ARRECIFE,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z89DWQG0TMDSECBPNRYQ",
        appearance: {
          id: "apr_01M9C1Z5B5YKYC548CPH7AVX9E",
          castawayId: "cst_01M9C1Z4679KSRZMHDQN56CBFJ",
          billedName: "Hector Alvarez",
        },
        tribe: ARRECIFE,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z8CPEK6HC7S5K1R0PG5N",
        appearance: {
          id: "apr_01M9C1Z5GBERAV1ZA6TMN8T67N",
          castawayId: "cst_01M9C1Z47VBN06Q168DCNDTB0J",
          billedName: "Nadia Okafor",
        },
        tribe: ARRECIFE,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z8EYY02NRF7ZZZY8M5A4",
        appearance: {
          id: "apr_01M9C1Z5EJ3PBFBJ8H5QYXJJNM",
          castawayId: "cst_01M9C1Z4834MEMB86YBZ9NS7FC",
          billedName: "Owen Gallagher",
        },
        tribe: ARRECIFE,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z8BXBFQ4AT8T9RV1Z250",
        appearance: {
          id: "apr_01M9C1Z5563X4ZJB1W3A985T4F",
          castawayId: "cst_01M9C1Z436S62Z54VVNZ2CG7J4",
          billedName: "Priya Nair",
        },
        tribe: ARRECIFE,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z8H6QHEEVJWV04WXW7VA",
        appearance: {
          id: "apr_01M9C1Z5EY5YCJZ3VX8XN5XERP",
          castawayId: "cst_01M9C1Z4BWT851QYX54HMGKYPK",
          billedName: "Sora Takahashi",
        },
        tribe: ARRECIFE,
        startEpisode: null,
        startDay: null,
      },
      {
        id: "mbr_01M9C1Z8DCDX7H027B7GPJYJE3",
        appearance: {
          id: "apr_01M9C1Z59EBZDD4VAJFMYT7JR4",
          castawayId: "cst_01M9C1Z43EMY52QRCFM1H0T2DF",
          billedName: "Tessa Caldwell",
        },
        tribe: ARRECIFE,
        startEpisode: null,
        startDay: null,
      },
    ],
  },
] as const;

const notFound = (detail: string) => ({
  type: "https://outwit.dev/api/docs#problem-not-found",
  title: "Not Found",
  status: 404,
  detail,
});

const decodePhaseList = Schema.decodeUnknownEffect(PhaseList);
const decodeProblem = Schema.decodeUnknownEffect(Problem);

const walkSeasonPhases = (seasonId: string, limit: number) =>
  Effect.gen(function* () {
    const pages: Array<PhaseList> = [];
    let cursor: string | null = null;

    do {
      const query: string = cursor === null ? `limit=${limit}` : `limit=${limit}&cursor=${cursor}`;
      const response = yield* get(web, `/api/v1/seasons/${seasonId}/phases?${query}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");

      const page: PhaseList = yield* decodePhaseList(yield* json(response));

      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor !== null);

    return pages;
  });

describe("GET /api/v1/seasons/{id}/phases", () => {
  it.effect(
    "lists Season 1 original then merged Phases with the merged Phase having exactly one Tribe and memberships ordered by tribe name then billedName",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${SEASON_1_ID}/phases`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(yield* json(response)).toEqual({
          data: SEASON_1_PHASES,
          nextCursor: null,
        });

        const mergedTribes = new Set(
          SEASON_1_PHASES[1].tribeMemberships.map((membership) => membership.tribe.id),
        );

        expect(mergedTribes.size).toBe(1);
      }),
  );

  it.effect(
    "dissolves Kava in Season 2 swap Phase (Kava absent from swap memberships) and records Sora's mutiny as a second swap-Phase membership with its own startEpisode and startDay",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${SEASON_2_ID}/phases`);

        expect(response.status).toBe(200);

        const body = yield* decodePhaseList(yield* json(response));

        expect(body.data.map((phase) => [phase.sequence, phase.kind])).toEqual([
          [1, "original"],
          [2, "swap"],
          [3, "merged"],
        ]);

        const [originalPhase, swapPhase, mergedPhase] = body.data;

        expect(originalPhase).toBeDefined();
        expect(swapPhase).toBeDefined();
        expect(mergedPhase).toBeDefined();

        const originalTribeNames = new Set(
          originalPhase?.tribeMemberships.map((membership) => membership.tribe.name),
        );

        const swapTribeNames = new Set(
          swapPhase?.tribeMemberships.map((membership) => membership.tribe.name),
        );

        const mergedTribeNames = new Set(
          mergedPhase?.tribeMemberships.map((membership) => membership.tribe.name),
        );

        expect(originalTribeNames).toEqual(new Set(["Kava", "Tanoa", "Vatu"]));
        expect(swapTribeNames).toEqual(new Set(["Tanoa", "Vatu"]));
        expect(swapTribeNames.has("Kava")).toBe(false);
        expect(mergedTribeNames).toEqual(new Set(["Cagi"]));

        const soraSwapMemberships =
          swapPhase?.tribeMemberships.filter(
            (membership) => membership.appearance.id === "apr_01M9C1Z5MC908FH0ATXR4QP864",
          ) ?? [];

        expect(soraSwapMemberships).toEqual([
          {
            id: "mbr_01M9C1Z990PR1P5RH3NFEF7AVW",
            appearance: {
              id: "apr_01M9C1Z5MC908FH0ATXR4QP864",
              castawayId: "cst_01M9C1Z4BWT851QYX54HMGKYPK",
              billedName: "Sora Takahashi",
            },
            tribe: {
              id: "trb_01M9C1Z7B7QQ6T9V9G8NQG2CRD",
              name: "Tanoa",
            },
            startEpisode: null,
            startDay: null,
          },
          {
            id: "mbr_01M9C1Z9DXKMKGHRNFPS30TJ86",
            appearance: {
              id: "apr_01M9C1Z5MC908FH0ATXR4QP864",
              castawayId: "cst_01M9C1Z4BWT851QYX54HMGKYPK",
              billedName: "Sora Takahashi",
            },
            tribe: {
              id: "trb_01M9C1Z7EDKJQREZNQSSTYC394",
              name: "Vatu",
            },
            startEpisode: {
              id: "epi_01M9C1Z6RYVYPP0MBDPZVHM7HT",
              number: 4,
              title: "Mutiny in the Squall",
            },
            startDay: 12,
          },
        ]);
      }),
  );

  it.effect(
    "paginates Season 2 Phases across multiple pages with limit=1 without overlap until nextCursor is null",
    () =>
      Effect.gen(function* () {
        const fullResponse = yield* get(web, `/api/v1/seasons/${SEASON_2_ID}/phases`);
        const full = yield* decodePhaseList(yield* json(fullResponse));
        const pages = yield* walkSeasonPhases(SEASON_2_ID, 1);

        expect(pages.map((page) => page.data.length)).toEqual([1, 1, 1]);
        expect(pages[0]?.nextCursor).not.toBeNull();
        expect(pages[1]?.nextCursor).not.toBeNull();
        expect(pages[2]?.nextCursor).toBeNull();

        const flattened = pages.flatMap((page) => page.data);
        const uniqueIds = new Set(flattened.map((phase) => phase.id));

        expect(uniqueIds.size).toBe(3);
        expect(flattened).toEqual(full.data);
      }),
  );

  it.effect.each([
    ["an unknown Season ID", "szn_01M9BT4N54Y11B9EKFDRC461ZZ"],
    ["a malformed Season ID", "not-a-valid-id"],
    ["a wrong-prefix Season ID", "phs_01M9C1Z7HYN33N7J2FN9P9MGAQ"],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${id}/phases`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Season with ID "${id}".`));
    }),
  );

  it.effect("returns a 400 invalid-request problem for a cursor with another list's tag", () =>
    Effect.gen(function* () {
      const wrongTagCursor = listCursor("tribes", [Schema.Int, Schema.String]).encode([
        1,
        "Marea",
        "trb_123",
      ]);

      const response = yield* get(
        web,
        `/api/v1/seasons/${SEASON_1_ID}/phases?cursor=${encodeURIComponent(wrongTagCursor)}`,
      );

      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);

      const body = yield* decodeProblem(yield* json(response));

      expect(body.type).toBe("https://outwit.dev/api/docs#problem-invalid-request");
      expect(body.invalidParams?.map((param) => param.name)).toEqual(["cursor"]);
    }),
  );
});
