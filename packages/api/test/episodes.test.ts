import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { EpisodeDetail, EpisodeList } from "../src/episodes/api.ts";
import { listCursor } from "../src/http/pagination.ts";
import { Problem } from "../src/http/problems.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";
import {
  australianOutback,
  borneo,
  cookIslands,
  council,
  episode,
  ghostIsland,
  palau,
  redemptionIsland,
  seasonSummary,
} from "./support/data.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const RECAP = episode(cookIslands, 7);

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
  it.effect("lists Borneo Episodes in number order with the same representation as detail", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${borneo.id}/episodes`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeEpisodeList(yield* json(response));
      expect(body.nextCursor).toBeNull();
      expect(body.data.map(({ number }) => number)).toEqual(
        borneo.episodes.map(({ number }) => number),
      );

      for (const item of body.data) {
        const detail = yield* get(web, `/api/v1/episodes/${item.id}`);
        expect(detail.status).toBe(200);
        expect(yield* json(detail)).toEqual(item);
      }
    }),
  );

  it.effect("paginates Borneo Episodes without overlap", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${borneo.id}/episodes`);
      const full = yield* decodeEpisodeList(yield* json(response));
      const pages = yield* walkSeasonEpisodes(borneo.id, 3);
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

  it.effect("includes the Cook Islands recap in Episode number order", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${cookIslands.id}/episodes`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeEpisodeList(yield* json(response));
      expect(body.data.slice(5, 8).map(({ number, kind }) => [number, kind])).toEqual([
        [6, "regular"],
        [7, "recap"],
        [8, "regular"],
      ]);
      expect(body.data[6]).toMatchObject({ ...RECAP, tribalCouncils: [], exits: [], returns: [] });
    }),
  );

  it.effect.each(["0", "-1", "101", "abc", ""])(
    "returns a 400 invalid-request problem for limit=%s",
    (limit) =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${borneo.id}/episodes?limit=${limit}`);

        yield* expectInvalidRequest(response, ["limit"]);
      }),
  );

  it.effect.each([
    ["a garbage cursor", "not-a-valid-cursor!!!"],
    ["an empty cursor", ""],
    [
      "a cursor with another list's tag",
      listCursor("seasons", [Schema.Int]).encode({ fingerprint: 0, key: [1, borneo.id] }),
    ],
  ] as const)("returns a 400 invalid-request problem for %s", ([, cursor]) =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/seasons/${borneo.id}/episodes?cursor=${encodeURIComponent(cursor)}`,
      );

      yield* expectInvalidRequest(response, ["cursor"]);
    }),
  );

  it.effect.each([
    ["an unknown Season ID", "szn_00000000000000000000000000"],
    ["a malformed Season ID", "not-a-valid-id"],
    ["a wrong-prefix Season ID", episode(borneo, 1).id],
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
  it.effect("embeds Borneo’s Season, first Tribal Council, and Sonja’s Exit", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${episode(borneo, 1).id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeEpisodeDetail(yield* json(response));
      expect(body).toMatchObject({
        ...episode(borneo, 1),
        season: seasonSummary(borneo),
        kind: "regular",
        airDate: "2000-05-31",
        tribalCouncils: [council(borneo, 1)],
        exits: [
          {
            kind: "voted_out",
            order: 1,
            appearance: { billedName: "Sonja" },
            episode: episode(borneo, 1),
            tribalCouncil: council(borneo, 1),
          },
        ],
        returns: [],
      });
    }),
  );

  it.effect("embeds both Tribal Councils and both Exits in Ghost Island Episode 10", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${episode(ghostIsland, 10).id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeEpisodeDetail(yield* json(response));
      expect(body.tribalCouncils).toEqual([council(ghostIsland, 11), council(ghostIsland, 12)]);
      expect(
        body.exits.map(({ appearance, tribalCouncil }) => [
          appearance.billedName,
          tribalCouncil?.number,
        ]),
      ).toEqual([
        ["Jenna", 11],
        ["Michael", 12],
      ]);
    }),
  );

  it.effect("embeds Michael’s medevac with no Tribal Council in The Australian Outback", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${episode(australianOutback, 6).id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeEpisodeDetail(yield* json(response));
      expect(body.tribalCouncils).toEqual([]);
      expect(body.exits).toMatchObject([
        {
          kind: "medevac",
          appearance: { billedName: "Michael" },
          tribalCouncil: null,
        },
      ]);
    }),
  );

  it.effect("returns a recap with no game events for Cook Islands Episode 7", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${RECAP.id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeEpisodeDetail(yield* json(response));
      expect(body).toEqual({
        ...RECAP,
        kind: "recap",
        airDate: "2006-10-26",
        season: seasonSummary(cookIslands),
        tribalCouncils: [],
        exits: [],
        returns: [],
      });
    }),
  );

  it.effect("orders both unpicked Exits before the first vote-out in Palau", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${episode(palau, 1).id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeEpisodeDetail(yield* json(response));
      expect(
        body.exits.map(({ kind, appearance, tribalCouncil }) => [
          kind,
          appearance.billedName,
          tribalCouncil?.number ?? null,
        ]),
      ).toEqual([
        ["unpicked", "Jonathan", null],
        ["unpicked", "Wanda", null],
        ["voted_out", "Jolanda", 1],
      ]);
    }),
  );

  it.effect("embeds Matt’s Return and Sarita’s duel loss in Redemption Island Episode 8", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${episode(redemptionIsland, 8).id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeEpisodeDetail(yield* json(response));
      expect(body.exits).toMatchObject([
        { kind: "duel", order: 13, appearance: { billedName: "Sarita" }, tribalCouncil: null },
        {
          kind: "voted_out",
          order: 15,
          appearance: { billedName: "Matt" },
          tribalCouncil: { number: 8 },
        },
      ]);
      expect(body.returns).toMatchObject([
        {
          kind: "duel",
          order: 14,
          appearance: { billedName: "Matt" },
          episode: episode(redemptionIsland, 8),
        },
      ]);
    }),
  );

  it.effect.each([
    ["an unknown ID", "epi_00000000000000000000000000"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", borneo.id],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Episode with ID "${id}".`));
    }),
  );
});
