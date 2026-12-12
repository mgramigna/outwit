import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { listCursor } from "../src/http/pagination.ts";
import { Problem } from "../src/http/problems.ts";
import { PhaseList } from "../src/phases/api.ts";
import { TribeList } from "../src/tribes/api.ts";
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

const SEASON_2_SUMMARY = {
  id: SEASON_2_ID,
  number: 2,
  title: "Tempest",
} as const;

const SEASON_2_TRIBES = [
  {
    id: "trb_01M9C1Z79AHBVN80HZCYTG3R78",
    season: SEASON_2_SUMMARY,
    name: "Kava",
    color: "#E09F3E",
  },
  {
    id: "trb_01M9C1Z7B7QQ6T9V9G8NQG2CRD",
    season: SEASON_2_SUMMARY,
    name: "Tanoa",
    color: "#2B5876",
  },
  {
    id: "trb_01M9C1Z7EDKJQREZNQSSTYC394",
    season: SEASON_2_SUMMARY,
    name: "Vatu",
    color: "#B83B5E",
  },
  {
    id: "trb_01M9C1Z7D61XH46TW0H95ZWY87",
    season: SEASON_2_SUMMARY,
    name: "Cagi",
    color: "#4E878C",
  },
] as const;

const SEASON_3_YASAWA = {
  id: "trb_01M9C1Z7H3XCSTR4QR0QSH7CD2",
  season: {
    id: SEASON_3_ID,
    number: 3,
    title: null,
  },
  name: "Yasawa",
  color: null,
} as const;

const notFound = (detail: string) => ({
  type: "https://outwit.dev/api/docs#problem-not-found",
  title: "Not Found",
  status: 404,
  detail,
});

const decodeTribeList = Schema.decodeUnknownEffect(TribeList);
const decodePhaseList = Schema.decodeUnknownEffect(PhaseList);
const decodeProblem = Schema.decodeUnknownEffect(Problem);

const walkSeasonTribes = (seasonId: string, limit: number) =>
  Effect.gen(function* () {
    const pages: Array<TribeList> = [];
    let cursor: string | null = null;

    do {
      const query: string = cursor === null ? `limit=${limit}` : `limit=${limit}&cursor=${cursor}`;
      const response = yield* get(web, `/api/v1/seasons/${seasonId}/tribes?${query}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");

      const page: TribeList = yield* decodeTribeList(yield* json(response));

      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor !== null);

    return pages;
  });

describe("GET /api/v1/seasons/{id}/tribes", () => {
  it.effect(
    "lists Season 2 Tribes with the three original Tribes before the merged Tribe (first_phase_ordinal, name, id)",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${SEASON_2_ID}/tribes`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(yield* json(response)).toEqual({
          data: SEASON_2_TRIBES,
          nextCursor: null,
        });
      }),
  );

  it.effect(
    "keeps Tribe identity across Swaps: Vatu and Tanoa appear once each with the same IDs used in Phases",
    () =>
      Effect.gen(function* () {
        const [tribesResponse, phasesResponse] = yield* Effect.all([
          get(web, `/api/v1/seasons/${SEASON_2_ID}/tribes`),
          get(web, `/api/v1/seasons/${SEASON_2_ID}/phases`),
        ]);

        const tribes = yield* decodeTribeList(yield* json(tribesResponse));
        const phases = yield* decodePhaseList(yield* json(phasesResponse));

        const vatuEntries = tribes.data.filter((tribe) => tribe.name === "Vatu");
        const tanoaEntries = tribes.data.filter((tribe) => tribe.name === "Tanoa");

        expect(vatuEntries).toHaveLength(1);
        expect(tanoaEntries).toHaveLength(1);

        const originalPhase = phases.data.find((phase) => phase.kind === "original");
        const swapPhase = phases.data.find((phase) => phase.kind === "swap");

        expect(originalPhase).toBeDefined();
        expect(swapPhase).toBeDefined();

        const swapTribeIdsByName = new Map(
          swapPhase?.tribeMemberships.map((membership) => [
            membership.tribe.name,
            membership.tribe.id,
          ]),
        );

        expect(swapTribeIdsByName.get("Vatu")).toBe(vatuEntries[0]?.id);
        expect(swapTribeIdsByName.get("Tanoa")).toBe(tanoaEntries[0]?.id);
      }),
  );

  it.effect(
    "paginates across multiple pages with limit=2 without overlap until nextCursor is null",
    () =>
      Effect.gen(function* () {
        const pages = yield* walkSeasonTribes(SEASON_2_ID, 2);

        expect(pages.map((page) => page.data.length)).toEqual([2, 2]);
        expect(pages[0]?.nextCursor).not.toBeNull();
        expect(pages[1]?.nextCursor).toBeNull();

        const flattened = pages.flatMap((page) => page.data);
        const uniqueIds = new Set(flattened.map((tribe) => tribe.id));

        expect(uniqueIds.size).toBe(SEASON_2_TRIBES.length);
        expect(flattened).toEqual(SEASON_2_TRIBES);
      }),
  );

  it.effect("paginates across multiple pages with limit=1 until nextCursor is null", () =>
    Effect.gen(function* () {
      const pages = yield* walkSeasonTribes(SEASON_2_ID, 1);

      expect(pages.map((page) => page.data.length)).toEqual([1, 1, 1, 1]);
      expect(pages.at(-1)?.nextCursor).toBeNull();
      expect(pages.flatMap((page) => page.data)).toEqual(SEASON_2_TRIBES);
    }),
  );

  it.effect.each([
    ["an unknown Season ID", "szn_01M9BT4N54Y11B9EKFDRC461ZZ"],
    ["a malformed Season ID", "not-a-valid-id"],
    ["a wrong-prefix Season ID", "trb_01M9C1Z762KDB10APE25KKQY21"],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${id}/tribes`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Season with ID "${id}".`));
    }),
  );

  it.effect("returns a 400 invalid-request problem for a cursor with another list's tag", () =>
    Effect.gen(function* () {
      const wrongTagCursor = listCursor("seasons", [Schema.Int]).encode({
        fingerprint: 0,
        key: [1, SEASON_1_ID],
      });

      const response = yield* get(
        web,
        `/api/v1/seasons/${SEASON_2_ID}/tribes?cursor=${encodeURIComponent(wrongTagCursor)}`,
      );

      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);

      const body = yield* decodeProblem(yield* json(response));

      expect(body.type).toBe("https://outwit.dev/api/docs#problem-invalid-request");
      expect(body.invalidParams?.map((param) => param.name)).toEqual(["cursor"]);
    }),
  );
});

describe("GET /api/v1/tribes/{id}", () => {
  it.effect("returns a Tribe with its Season summary, name, and color", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribes/${SEASON_2_TRIBES[2].id}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual(SEASON_2_TRIBES[2]);
    }),
  );

  it.effect("returns a Tribe with color null (Season 3 Yasawa)", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribes/${SEASON_3_YASAWA.id}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(yield* json(response)).toEqual(SEASON_3_YASAWA);
    }),
  );

  it.effect.each([
    ["an unknown ID", "trb_01M9C1Z762KDB10APE25KKQYZZ"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", SEASON_1_ID],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribes/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Tribe with ID "${id}".`));
    }),
  );
});
