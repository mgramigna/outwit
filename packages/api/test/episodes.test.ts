import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { EpisodeDetail, EpisodeList } from "../src/episodes/api.ts";
import { listCursor } from "../src/http/pagination.ts";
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

const SEASON_1_SUMMARY = {
  id: SEASON_1_ID,
  number: 1,
  title: "Coral Shoals",
} as const;

const SEASON_2_SUMMARY = {
  id: SEASON_2_ID,
  number: 2,
  title: "Tempest",
} as const;

const SEASON_3_SUMMARY = {
  id: SEASON_3_ID,
  number: 3,
  title: null,
} as const;

const S1_EP1_DETAIL = {
  id: "epi_01M9C1Z6FRXR1KCKDAQDS0JFWB",
  season: SEASON_1_SUMMARY,
  number: 1,
  kind: "regular",
  title: "Marooned on the Reef",
  airDate: "2024-09-18",
  tribalCouncils: [{ id: "tc_01M9C1ZA44F0WP2T0ZAC8XXNN7", number: 1 }],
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
  returns: [],
} as const;

const S1_EP2_MEDEVAC_DETAIL = {
  id: "epi_01M9C1Z6BDJVAZN2DRZ3GP8BEB",
  season: SEASON_1_SUMMARY,
  number: 2,
  kind: "regular",
  title: "Salt and Fever",
  airDate: "2024-10-02",
  tribalCouncils: [],
  exits: [
    {
      id: "ext_01M9C1ZE9930441R5716TA15E1",
      appearance: {
        id: "apr_01M9C1Z5GT89RV22AAWYKVEX3S",
        castawayId: "cst_01M9C1Z4CKAVVA1B0SESCRNZ06",
        billedName: "Brielle Foster",
      },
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
} as const;

const S2_EP4_DOUBLE_BOOT_DETAIL = {
  id: "epi_01M9C1Z6RYVYPP0MBDPZVHM7HT",
  season: SEASON_2_SUMMARY,
  number: 4,
  kind: "regular",
  title: "Mutiny in the Squall",
  airDate: "2025-10-29",
  tribalCouncils: [
    { id: "tc_01M9C1ZAHFY0DF24MPQNP66AV7", number: 4 },
    { id: "tc_01M9C1ZAEWSC7J0P8PEWE1C9B4", number: 5 },
  ],
  exits: [
    {
      id: "ext_01M9C1ZEPVH3TDCK3KQ1FZVTX7",
      appearance: {
        id: "apr_01M9C1Z5WFTSETV4VMHNCGAG4A",
        castawayId: "cst_01M9C1Z4Q8Y95W574RXEBMYBBR",
        billedName: "Simone Baptiste",
      },
      kind: "voted_out",
      order: 4,
      day: 14,
      episode: {
        id: "epi_01M9C1Z6RYVYPP0MBDPZVHM7HT",
        number: 4,
        title: "Mutiny in the Squall",
      },
      tribalCouncil: { id: "tc_01M9C1ZAHFY0DF24MPQNP66AV7", number: 4 },
    },
    {
      id: "ext_01M9C1ZEVKTBKNYKB3984NB17T",
      appearance: {
        id: "apr_01M9C1Z5RXVX1RP31FZNXJBZ2M",
        castawayId: "cst_01M9C1Z4JP6QR6GN4EP2Y0SVE0",
        billedName: "Jalen Carter",
      },
      kind: "voted_out",
      order: 5,
      day: 14,
      episode: {
        id: "epi_01M9C1Z6RYVYPP0MBDPZVHM7HT",
        number: 4,
        title: "Mutiny in the Squall",
      },
      tribalCouncil: { id: "tc_01M9C1ZAEWSC7J0P8PEWE1C9B4", number: 5 },
    },
  ],
  returns: [],
} as const;

const S2_EP6_RECAP_DETAIL = {
  id: "epi_01M9EPMWVJYBGD7BCW9RCET6EZ",
  season: SEASON_2_SUMMARY,
  number: 6,
  kind: "recap",
  title: "The Storm So Far",
  airDate: "2025-11-19",
  tribalCouncils: [],
  exits: [],
  returns: [],
} as const;

const S3_EP4_COMEBACK_DETAIL = {
  id: "epi_01M9C1Z742GG7CEF18DD43ZQJS",
  season: SEASON_3_SUMMARY,
  number: 4,
  kind: "regular",
  title: "Squall Line",
  airDate: null,
  tribalCouncils: [],
  exits: [
    {
      id: "ext_01M9G0A9BFP9BGCEETPV70NW08",
      appearance: {
        id: "apr_01M9C1Z6C29J59BJEJY42B40B8",
        castawayId: "cst_01M9C1Z58F1AZX938GFMS4JJCF",
        billedName: "Zoe Beaumont",
      },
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
  ],
  returns: [
    {
      id: "ret_01M9G0A960MP9MF4SMY92ZJN3W",
      appearance: {
        id: "apr_01M9C1Z60NAWYB5WCWVSRV2W4P",
        castawayId: "cst_01M9C1Z4VBRQ216VA8E6NYF7BE",
        billedName: "Cole Whitaker",
      },
      kind: "duel",
      order: 5,
      day: 11,
      episode: {
        id: "epi_01M9C1Z742GG7CEF18DD43ZQJS",
        number: 4,
        title: "Squall Line",
      },
    },
  ],
} as const;

const S3_EP5_AIRING_DETAIL = {
  id: "epi_01M9C1Z74X0N11WZZTM9NRBMM6",
  season: SEASON_3_SUMMARY,
  number: 5,
  kind: "regular",
  title: null,
  airDate: null,
  tribalCouncils: [],
  exits: [],
  returns: [],
} as const;

const notFound = (detail: string) => ({
  type: "https://outwit.dev/api/docs#problem-not-found",
  title: "Not Found",
  status: 404,
  detail,
});

const decodeEpisodeList = Schema.decodeUnknownEffect(EpisodeList);
const decodeEpisodeDetail = Schema.decodeUnknownEffect(EpisodeDetail);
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

const walkSeasonEpisodes = (seasonId: string, limit: number) =>
  Effect.gen(function* () {
    const pages: Array<EpisodeList> = [];
    let cursor: string | null = null;

    do {
      const query: string = cursor === null ? `limit=${limit}` : `limit=${limit}&cursor=${cursor}`;
      const response = yield* get(web, `/api/v1/seasons/${seasonId}/episodes?${query}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");

      const page: EpisodeList = yield* decodeEpisodeList(yield* json(response));

      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor !== null);

    return pages;
  });

describe("GET /api/v1/seasons/{id}/episodes", () => {
  it.effect(
    "lists a Season's Episodes in number order using the same representation as GET /episodes/{id}",
    () =>
      Effect.gen(function* () {
        const listResponse = yield* get(web, `/api/v1/seasons/${SEASON_1_ID}/episodes`);

        expect(listResponse.status).toBe(200);
        expect(listResponse.headers.get("content-type")).toBe("application/json");

        const rawListBody = yield* json(listResponse);
        const listBody = yield* decodeEpisodeList(rawListBody);

        expect(listBody.nextCursor).toBeNull();
        expect(listBody.data.map((episode) => episode.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
        expect(JSON.stringify(rawListBody)).not.toContain("firstDay");
        expect(JSON.stringify(rawListBody)).not.toContain("lastDay");
        expect(listBody.data[0]).toEqual(S1_EP1_DETAIL);
        expect(listBody.data[1]).toEqual(S1_EP2_MEDEVAC_DETAIL);

        const detailResponse = yield* get(web, `/api/v1/episodes/${S1_EP1_DETAIL.id}`);
        const rawDetailBody = yield* json(detailResponse);
        const detailBody = yield* decodeEpisodeDetail(rawDetailBody);

        expect(rawDetailBody).toEqual(S1_EP1_DETAIL);
        expect(listBody.data[0]).toEqual(detailBody);
      }),
  );

  it.effect("paginates through all Episodes with a small limit without overlap", () =>
    Effect.gen(function* () {
      const fullResponse = yield* get(web, `/api/v1/seasons/${SEASON_1_ID}/episodes`);
      const fullList = yield* decodeEpisodeList(yield* json(fullResponse));

      const pages = yield* walkSeasonEpisodes(SEASON_1_ID, 2);

      expect(pages.map((page) => page.data.length)).toEqual([2, 2, 2, 1]);
      expect(pages[0]?.nextCursor).not.toBeNull();
      expect(pages[1]?.nextCursor).not.toBeNull();
      expect(pages[2]?.nextCursor).not.toBeNull();
      expect(pages[3]?.nextCursor).toBeNull();

      const combined = pages.flatMap((page) => page.data);
      const uniqueIds = new Set(combined.map((episode) => episode.id));

      expect(uniqueIds.size).toBe(combined.length);
      expect(combined).toEqual(fullList.data);
    }),
  );

  it.effect(
    "lists a mid-season recap Episode in number order with kind 'recap' and no game events",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${SEASON_2_ID}/episodes`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");

        const listBody = yield* decodeEpisodeList(yield* json(response));

        expect(listBody.nextCursor).toBeNull();
        expect(listBody.data.map((episode) => [episode.number, episode.kind])).toEqual([
          [1, "regular"],
          [2, "regular"],
          [3, "regular"],
          [4, "regular"],
          [5, "regular"],
          [6, "recap"],
          [7, "regular"],
          [8, "regular"],
          [9, "regular"],
        ]);
        expect(listBody.data[5]).toEqual(S2_EP6_RECAP_DETAIL);
      }),
  );

  it.effect("returns airing Season 3 Episodes with null airDate and title", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${SEASON_3_ID}/episodes`);

      expect(response.status).toBe(200);

      const listBody = yield* decodeEpisodeList(yield* json(response));

      expect(listBody.data.map((episode) => episode.number)).toEqual([1, 2, 3, 4, 5, 6]);

      // Ep 3: known airDate, has TC #3 and Exit #3 (both day null).
      const ep3 = listBody.data[2];

      expect(ep3?.airDate).toBe("2026-09-30");
      expect(ep3?.tribalCouncils).toEqual([{ id: "tc_01M9C1ZAS62PZ8QN1E2PS4HQNK", number: 3 }]);
      expect(ep3?.exits[0]?.day).toBeNull();

      // Ep 4: known title, unknown airDate, embeds Return and duel-loss Exit.
      expect(listBody.data[3]).toEqual(S3_EP4_COMEBACK_DETAIL);

      // Ep 5 & Ep 6: title and airDate both null.
      expect(listBody.data[4]).toEqual(S3_EP5_AIRING_DETAIL);
      expect(listBody.data[5]?.title).toBeNull();
      expect(listBody.data[5]?.airDate).toBeNull();
    }),
  );

  it.effect.each(["0", "-1", "101", "abc", ""])(
    "returns a 400 invalid-request problem for limit=%s",
    (limit) =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${SEASON_1_ID}/episodes?limit=${limit}`);

        yield* expectInvalidRequest(response, ["limit"]);
      }),
  );

  it.effect.each([
    ["a garbage cursor", "not-a-valid-cursor!!!"],
    ["an empty cursor", ""],
    [
      "a cursor with another list's tag",
      listCursor("seasons", [Schema.Int]).encode({ fingerprint: 0, key: [1, SEASON_1_ID] }),
    ],
  ] as const)("returns a 400 invalid-request problem for %s", ([, cursor]) =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/seasons/${SEASON_1_ID}/episodes?cursor=${encodeURIComponent(cursor)}`,
      );

      yield* expectInvalidRequest(response, ["cursor"]);
    }),
  );

  it.effect.each([
    ["an unknown Season ID", "szn_01M9BT4N54Y11B9EKFDRC461ZZ"],
    ["a malformed Season ID", "not-a-valid-id"],
    ["a wrong-prefix Season ID", "epi_01M9C1Z6FRXR1KCKDAQDS0JFWB"],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${id}/episodes`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Season with ID "${id}".`));
    }),
  );
});

describe("GET /api/v1/episodes/{id}", () => {
  it.effect("returns Episode detail embedding its Season, Tribal Councils, and Exits", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${S1_EP1_DETAIL.id}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual(S1_EP1_DETAIL);
    }),
  );

  it.effect("double-boot Episode (S2 Ep 4) embeds two Tribal Councils and two Exits in order", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${S2_EP4_DOUBLE_BOOT_DETAIL.id}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual(S2_EP4_DOUBLE_BOOT_DETAIL);
    }),
  );

  it.effect(
    "medevac Episode (S1 Ep 2) embeds its medevac Exit with tribalCouncil null and no Tribal Councils",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/episodes/${S1_EP2_MEDEVAC_DETAIL.id}`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(yield* json(response)).toEqual(S1_EP2_MEDEVAC_DETAIL);
      }),
  );

  it.effect("recap Episode (S2 Ep 6) returns kind 'recap' with no Tribal Councils or Exits", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${S2_EP6_RECAP_DETAIL.id}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual(S2_EP6_RECAP_DETAIL);
    }),
  );

  it.effect(
    "Season 3 premiere (S3 Ep 1) embeds its unpicked Exit with tribalCouncil null before the voted_out Exit",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, "/api/v1/episodes/epi_01M9C1Z72HBH78K0PNA6ABMA0V");

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(yield* json(response)).toEqual({
          id: "epi_01M9C1Z72HBH78K0PNA6ABMA0V",
          season: SEASON_3_SUMMARY,
          number: 1,
          kind: "regular",
          title: "Driftwood",
          airDate: "2026-09-16",
          tribalCouncils: [{ id: "tc_01M9C1ZAVKNJSATJPY0VKA64JW", number: 1 }],
          exits: [
            {
              id: "ext_01M9EQA5DK4SSFAXV0WTY0DFZG",
              appearance: {
                id: "apr_01M9EQA57Q17N5YCS7EH9F73Q1",
                castawayId: "cst_01M9EQA515X5N9ZFAE34P7GNV2",
                billedName: "Milo Grant",
              },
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
            {
              id: "ext_01M9C1ZEXABW0Y9EN2F684Y4PY",
              appearance: {
                id: "apr_01M9C1Z60NAWYB5WCWVSRV2W4P",
                castawayId: "cst_01M9C1Z4VBRQ216VA8E6NYF7BE",
                billedName: "Cole Whitaker",
              },
              kind: "voted_out",
              order: 2,
              day: 3,
              episode: {
                id: "epi_01M9C1Z72HBH78K0PNA6ABMA0V",
                number: 1,
                title: "Driftwood",
              },
              tribalCouncil: { id: "tc_01M9C1ZAVKNJSATJPY0VKA64JW", number: 1 },
            },
          ],
          returns: [],
        });
      }),
  );

  it.effect("comeback Episode (S3 Ep 4) embeds its Return alongside its duel-loss Exit", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${S3_EP4_COMEBACK_DETAIL.id}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual(S3_EP4_COMEBACK_DETAIL);
    }),
  );

  it.effect("airing Season 3 Episode returns null airDate and title", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${S3_EP5_AIRING_DETAIL.id}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual(S3_EP5_AIRING_DETAIL);
    }),
  );

  it.effect.each([
    ["an unknown ID", "epi_01M9C1Z6FRXR1KCKDAQDS0JFZZ"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", SEASON_1_ID],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Episode with ID "${id}".`));
    }),
  );
});
