import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { listCursor } from "../src/http/pagination.ts";
import { Problem } from "../src/http/problems.ts";
import { PhaseList } from "../src/phases/api.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";
import { borneo, cookIslands } from "./support/data.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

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
  it.effect("orders Borneo Phases and sorts Tribe Memberships by Tribe and Billed name", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${borneo.id}/phases`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodePhaseList(yield* json(response));
      expect(body.nextCursor).toBeNull();
      expect(
        body.data.map(({ sequence, kind, startEpisode }) => [sequence, kind, startEpisode.number]),
      ).toEqual([
        [1, "original", 1],
        [2, "merged", 7],
      ]);
      const [original, merged] = body.data;
      expect(
        original?.tribeMemberships.map(({ tribe, appearance }) => [
          tribe.name,
          appearance.billedName,
        ]),
      ).toEqual([
        ["Pagong", "B.B."],
        ["Pagong", "Colleen"],
        ["Pagong", "Gervase"],
        ["Pagong", "Greg"],
        ["Pagong", "Gretchen"],
        ["Pagong", "Jenna"],
        ["Pagong", "Joel"],
        ["Pagong", "Ramona"],
        ["Tagi", "Dirk"],
        ["Tagi", "Kelly"],
        ["Tagi", "Richard"],
        ["Tagi", "Rudy"],
        ["Tagi", "Sean"],
        ["Tagi", "Sonja"],
        ["Tagi", "Stacey"],
        ["Tagi", "Susan"],
      ]);
      expect(new Set(merged?.tribeMemberships.map(({ tribe }) => tribe.name))).toEqual(
        new Set(["Rattana"]),
      );
      expect(merged?.tribeMemberships).toHaveLength(10);
    }),
  );

  it.effect(
    "dissolves Manihiki and Puka Puka in the Cook Islands Swap and records Candice’s mutiny",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${cookIslands.id}/phases`);
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        const body = yield* decodePhaseList(yield* json(response));
        const swap = body.data.find(({ kind }) => kind === "swap");
        expect(swap?.startEpisode.number).toBe(3);
        expect(new Set(swap?.tribeMemberships.map(({ tribe }) => tribe.name))).toEqual(
          new Set(["Aitutaki", "Rarotonga"]),
        );

        const candice = swap?.tribeMemberships.filter(
          ({ appearance }) => appearance.billedName === "Candice",
        );

        expect(
          candice?.map(({ tribe, startEpisode }) => [tribe.name, startEpisode?.number ?? null]),
        ).toEqual([
          ["Aitutaki", null],
          ["Rarotonga", 9],
        ]);
      }),
  );

  it.effect("paginates Cook Islands Phases without overlap", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${cookIslands.id}/phases`);
      const full = yield* decodePhaseList(yield* json(response));
      const pages = yield* walkSeasonPhases(cookIslands.id, 1);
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
    ["a wrong-prefix Season ID", borneo.phases[0]?.id ?? ""],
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
      const wrongTagCursor = listCursor("tribes", [Schema.Int, Schema.String]).encode({
        fingerprint: 0,
        key: [1, "Marea", "trb_123"],
      });

      const response = yield* get(
        web,
        `/api/v1/seasons/${borneo.id}/phases?cursor=${encodeURIComponent(wrongTagCursor)}`,
      );

      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);

      const body = yield* decodeProblem(yield* json(response));

      expect(body.type).toBe("https://outwit.dev/api/docs#problem-invalid-request");
      expect(body.invalidParams?.map((param) => param.name)).toEqual(["cursor"]);
    }),
  );
});
