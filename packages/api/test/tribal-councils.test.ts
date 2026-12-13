import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { listCursor } from "../src/http/pagination.ts";
import { Problem } from "../src/http/problems.ts";
import { TribalCouncilDetail, TribalCouncilList } from "../src/tribal-councils/api.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";
import {
  appearance,
  australianOutback,
  bloodVsWater,
  borneo,
  cookIslands,
  council,
  episode,
  ghostIsland,
  pearlIslands,
  redemptionIsland,
  season50,
  seasonSummary,
} from "./support/data.ts";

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

const rudy = appearance(borneo, "Rudy");
const kelly = appearance(borneo, "Kelly");
const coach = appearance(season50, "Coach");
const kristina = appearance(redemptionIsland, "Kristina");

const listCouncils = (path: string) =>
  Effect.gen(function* () {
    const response = yield* get(web, path);

    expect(response.status).toBe(200);

    const body = yield* decodeTribalCouncilList(yield* json(response));

    return body.data.map((council) => `S${council.season.number} #${council.number}`);
  });

describe("GET /api/v1/tribal-councils", () => {
  it.effect("lists filtered Tribal Councils by Season number then council number", () =>
    Effect.gen(function* () {
      const seasons = yield* Effect.forEach([borneo.id, australianOutback.id], (id) =>
        walkSeasonTribalCouncils(id, 50),
      );

      const body = yield* decodeTribalCouncilList(
        yield* json(yield* get(web, "/api/v1/tribal-councils?season=1,2&limit=100")),
      );

      expect(body.data).toEqual(seasons.flat().flatMap((page) => page.data));
    }),
  );

  it.effect.each([
    ["season=1&episode=1,4", ["S1 #1", "S1 #4"]],
    ["season=1,2&episode=1", ["S1 #1", "S2 #1"]],
    ["hasRevote=true&season=1", ["S1 #13"]],
    ["hasRevote=false&season=1&episode=1,2", ["S1 #1", "S1 #2"]],
    ["hasNullifiedVote=true&season=22", ["S22 #2", "S22 #16"]],
    ["hasNullifiedVote=false&season=22&episode=1,2", ["S22 #1"]],
    [`target=${rudy.id}`, ["S1 #1", "S1 #3", "S1 #5", "S1 #7", "S1 #14"]],
    [`target=${kristina.id}&hasNullifiedVote=true&season=22`, ["S22 #2"]],
    [`voter=${kelly.id}&target=${rudy.id}`, ["S1 #1", "S1 #3", "S1 #14"]],
    [`season=50&episode=8&target=${coach.id}`, ["S50 #11"]],
    ["voter=apr_01M9C1Z5BMQKG58253Y59JV5ZZ", []],
  ] as const)("filters by ?%s", ([query, expected]) =>
    Effect.gen(function* () {
      expect(yield* listCouncils(`/api/v1/tribal-councils?${query}`)).toEqual(expected);
    }),
  );

  it.effect("takes the same filters on a Season's Tribal Councils", () =>
    Effect.gen(function* () {
      expect(yield* listCouncils("/api/v1/seasons/1/tribal-councils?hasRevote=true")).toEqual([
        "S1 #13",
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
    "lists Borneo Tribal Councils in number order with the same representation as detail",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${borneo.id}/tribal-councils`);
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        const body = yield* decodeTribalCouncilList(yield* json(response));
        expect(body.nextCursor).toBeNull();
        expect(body.data.map(({ id, number }) => ({ id, number }))).toEqual(
          borneo.tribalCouncils.map(({ id, number }) => ({ id, number })),
        );

        for (const item of body.data) {
          const detail = yield* get(web, `/api/v1/tribal-councils/${item.id}`);
          expect(detail.status).toBe(200);
          expect(yield* json(detail)).toEqual(item);
        }
      }),
  );

  it.effect("paginates Borneo Tribal Councils without overlap", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${borneo.id}/tribal-councils`);
      const full = yield* decodeTribalCouncilList(yield* json(response));
      const pages = yield* walkSeasonTribalCouncils(borneo.id, 3);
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

  it.effect("filters Ghost Island Episode 10 to its two Tribal Councils", () =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/seasons/${ghostIsland.id}/tribal-councils?episode=10`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeTribalCouncilList(yield* json(response));
      expect(body.nextCursor).toBeNull();
      expect(body.data.map(({ id, number }) => ({ id, number }))).toEqual([
        council(ghostIsland, 11),
        council(ghostIsland, 12),
      ]);
      expect(
        body.data.map(({ exits }) => exits.map(({ appearance: person }) => person.billedName)),
      ).toEqual([["Jenna"], ["Michael"]]);
    }),
  );

  it.effect("returns 200 with empty data for ?episode=99 (nonexistent Episode number)", () =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/seasons/${ghostIsland.id}/tribal-councils?episode=99`,
      );

      expect(response.status).toBe(200);
      expect(yield* json(response)).toEqual({ data: [], nextCursor: null });
    }),
  );

  it.effect("returns an empty Council list for the Cook Islands recap", () =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/seasons/${cookIslands.id}/tribal-councils?episode=7`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* json(response);
      expect(body).toEqual({ data: [], nextCursor: null });
    }),
  );

  it.effect.each(["0", "-1", "1.5", "abc", ""])(
    "returns a 400 invalid-request problem for episode=%s",
    (episode) =>
      Effect.gen(function* () {
        const response = yield* get(
          web,
          `/api/v1/seasons/${ghostIsland.id}/tribal-councils?episode=${episode}`,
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
          `/api/v1/seasons/${ghostIsland.id}/tribal-councils?limit=${limit}`,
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
        key: [1, episode(borneo, 1).id],
      }),
    ],
  ] as const)("returns a 400 invalid-request problem for %s", ([, cursor]) =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/seasons/${ghostIsland.id}/tribal-councils?cursor=${encodeURIComponent(cursor)}`,
      );

      yield* expectInvalidRequest(response, ["cursor"]);
    }),
  );

  it.effect.each([
    ["an unknown Season ID", "szn_00000000000000000000000000"],
    ["a malformed Season ID", "not-a-valid-id"],
    ["a wrong-prefix Season ID", council(borneo, 1).id],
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
  it.effect("returns both rounds of Borneo’s final-four Revote in round and ID order", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribal-councils/${council(borneo, 13).id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeTribalCouncilDetail(yield* json(response));
      expect(body).toMatchObject({
        season: seasonSummary(borneo),
        episode: episode(borneo, 13),
        day: 37,
        tribes: [{ name: "Rattana" }],
        exits: [
          {
            kind: "voted_out",
            appearance: appearance(borneo, "Susan"),
            tribalCouncil: council(borneo, 13),
          },
        ],
      });
      expect(body.votes.map(({ round }) => round)).toEqual([1, 1, 1, 1, 2, 2]);

      for (const round of [1, 2]) {
        const ids = body.votes.filter((vote) => vote.round === round).map(({ id }) => id);
        expect(ids).toEqual(ids.toSorted());
      }

      expect(
        body.votes
          .map(
            ({ round, targets }) =>
              `${round}:${targets.map(({ billedName }) => billedName).join()}`,
          )
          .toSorted(),
      ).toEqual(["1:Richard", "1:Richard", "1:Susan", "1:Susan", "2:Susan", "2:Susan"]);
    }),
  );

  it.effect("excludes Osten’s quit from the Pearl Islands Episode 7 Council results", () =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/seasons/${pearlIslands.id}/tribal-councils?episode=7`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeTribalCouncilList(yield* json(response));
      expect(body.data).toHaveLength(1);
      expect(
        body.data[0]?.exits.map(({ appearance: person, kind }) => [person.billedName, kind]),
      ).toEqual([["Shawn", "voted_out"]]);
    }),
  );

  it.effect("marks the nullified Votes against Kristina in Redemption Island", () =>
    Effect.gen(function* () {
      const response = yield* get(
        web,
        `/api/v1/tribal-councils/${council(redemptionIsland, 2).id}`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeTribalCouncilDetail(yield* json(response));
      expect(body.tribes).toMatchObject([{ name: "Ometepe" }]);
      expect(body.votes).toHaveLength(8);
      expect(
        body.votes
          .filter(({ nullified }) => nullified)
          .map(({ targets }) => targets.map(({ billedName }) => billedName)),
      ).toEqual([["Kristina"], ["Kristina"]]);
      expect(
        body.votes
          .filter(({ nullified }) => !nullified)
          .map(({ targets }) => targets.map(({ billedName }) => billedName).join())
          .toSorted(),
      ).toEqual(["Matt", "Matt", "Matt", "Matt", "Phillip", "Phillip"]);
      expect(body.exits).toMatchObject([
        { appearance: appearance(redemptionIsland, "Matt"), kind: "voted_out" },
      ]);
    }),
  );

  it.effect("returns Katie’s Rock Draw Exit after a deadlocked Revote in Blood vs. Water", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribal-councils/${council(bloodVsWater, 15).id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeTribalCouncilDetail(yield* json(response));
      expect(body.tribes).toMatchObject([{ name: "Kasama" }]);
      expect(body.votes.filter(({ round }) => round === 1)).toHaveLength(6);
      expect(
        body.votes
          .filter(({ round }) => round === 2)
          .map(({ targets }) => targets.map(({ billedName }) => billedName).join())
          .toSorted(),
      ).toEqual(["Hayden", "Hayden", "Monica", "Monica"]);
      expect(body.exits).toMatchObject([
        {
          kind: "rock_draw",
          order: 30,
          day: 32,
          appearance: appearance(bloodVsWater, "Katie"),
          tribalCouncil: council(bloodVsWater, 15),
        },
      ]);
    }),
  );

  it.effect("returns zero Votes and Angela’s Exit for the Ghost Island fire-making Council", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribal-councils/${council(ghostIsland, 17).id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeTribalCouncilDetail(yield* json(response));
      expect(body.votes).toEqual([]);
      expect(body.exits).toMatchObject([
        {
          kind: "fire_making",
          appearance: appearance(ghostIsland, "Angela"),
          tribalCouncil: council(ghostIsland, 17),
        },
      ]);
    }),
  );

  it.effect("serves both Double Duo targets on one Vote on Season 50 list and detail routes", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribal-councils/${council(season50, 11).id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeTribalCouncilDetail(yield* json(response));
      expect(body.votes).toHaveLength(12);
      expect(body.votes.every(({ targets }) => targets.length === 2)).toBe(true);
      expect(body.votes.find(({ voter }) => voter?.billedName === "Aubry")).toMatchObject({
        round: 1,
        voter: appearance(season50, "Aubry"),
        targets: [appearance(season50, "Chrissy"), appearance(season50, "Coach")],
        nullified: false,
      });
      expect(body.votes.find(({ voter }) => voter?.billedName === "Jonathan")?.targets).toEqual([
        appearance(season50, "Aubry"),
        appearance(season50, "Rick"),
      ]);
      const list = yield* get(web, `/api/v1/seasons/${season50.id}/tribal-councils?episode=8`);
      expect(list.status).toBe(200);
      expect(yield* json(list)).toEqual({ data: [body], nextCursor: null });
    }),
  );

  it.effect.each([
    ["an unknown ID", "tc_00000000000000000000000000"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", episode(borneo, 1).id],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/tribal-councils/${id}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Tribal Council with ID "${id}".`));
    }),
  );
});
