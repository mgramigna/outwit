import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { listCursor } from "../src/http/pagination.ts";
import { Problem } from "../src/http/problems.ts";
import { PhaseList } from "../src/phases/api.ts";
import { TribeList } from "../src/tribes/api.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";
import { borneo, cookIslands, find, ghostIsland, seasonSummary } from "./support/data.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const COOK_ISLANDS_TRIBES = ["Aitutaki", "Manihiki", "Puka Puka", "Rarotonga", "Aitutonga"].map(
  (name) => ({
    ...find(cookIslands.tribes, (tribe) => tribe.name === name),
    season: seasonSummary(cookIslands),
  }),
);

const LAVITA = find(ghostIsland.tribes, ({ name }) => name === "Lavita");
const TAGI = find(borneo.tribes, ({ name }) => name === "Tagi");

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
  it.effect("lists original Cook Islands Tribes by name before the merged Tribe", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${cookIslands.id}/tribes`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeTribeList(yield* json(response));
      expect(body).toEqual({ data: COOK_ISLANDS_TRIBES, nextCursor: null });
    }),
  );

  it.effect("retains Aitutaki and Rarotonga IDs across the Cook Islands Swap", () =>
    Effect.gen(function* () {
      const tribes = yield* get(web, `/api/v1/seasons/${cookIslands.id}/tribes`);
      const phases = yield* get(web, `/api/v1/seasons/${cookIslands.id}/phases`);
      expect(tribes.status).toBe(200);
      expect(phases.status).toBe(200);
      const { data: tribeList } = yield* decodeTribeList(yield* json(tribes));
      const { data: phaseList } = yield* decodePhaseList(yield* json(phases));

      for (const name of ["Aitutaki", "Rarotonga"]) {
        const matching = tribeList.filter((tribe) => tribe.name === name);
        expect(matching).toHaveLength(1);

        for (const kind of ["original", "swap"]) {
          const phase = phaseList.find((item) => item.kind === kind);
          const memberships = phase?.tribeMemberships.filter(({ tribe }) => tribe.name === name);
          expect(memberships?.length).toBeGreaterThan(0);
          expect(new Set(memberships?.map(({ tribe }) => tribe.id))).toEqual(
            new Set([matching[0]?.id]),
          );
        }
      }
    }),
  );

  it.effect("paginates Tribes with limit=2", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${cookIslands.id}/tribes`);
      const full = yield* decodeTribeList(yield* json(response));
      const pages = yield* walkSeasonTribes(cookIslands.id, 2);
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

  it.effect("paginates Tribes with limit=1", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${cookIslands.id}/tribes`);
      const full = yield* decodeTribeList(yield* json(response));
      const pages = yield* walkSeasonTribes(cookIslands.id, 1);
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

  it.effect.each([
    ["an unknown Season ID", "szn_00000000000000000000000000"],
    ["a malformed Season ID", "not-a-valid-id"],
    ["a wrong-prefix Season ID", TAGI.id],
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
        key: [1, borneo.id],
      });

      const response = yield* get(
        web,
        `/api/v1/seasons/${cookIslands.id}/tribes?cursor=${encodeURIComponent(wrongTagCursor)}`,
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
  it.effect("returns Lavita’s name, color and Season summary", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribes/${LAVITA.id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* json(response);
      expect(body).toEqual({
        id: LAVITA.id,
        name: "Lavita",
        color: "#7C5B9B",
        season: seasonSummary(ghostIsland),
      });
    }),
  );

  it.effect("returns a null color for Tagi", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribes/${TAGI.id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* json(response);
      expect(body).toEqual({
        id: TAGI.id,
        name: "Tagi",
        color: null,
        season: seasonSummary(borneo),
      });
    }),
  );

  it.effect.each([
    ["an unknown ID", "trb_00000000000000000000000000"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", borneo.id],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribes/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Tribe with ID "${id}".`));
    }),
  );
});
