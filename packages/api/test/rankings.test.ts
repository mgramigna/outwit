import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { Problem } from "../src/http/problems.ts";
import { RankingList } from "../src/rankings/api.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";
import { appearance, borneo, castaway, palau, season50, seasonSummary } from "./support/data.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const decodeRankingList = Schema.decodeUnknownEffect(RankingList);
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

const fetchRankings = (query: string) =>
  Effect.gen(function* () {
    const response = yield* get(web, `/api/v1/rankings?${query}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");

    return yield* decodeRankingList(yield* json(response));
  });

const walkRankingPages = (query: string, limit: number) =>
  Effect.gen(function* () {
    const pages: Array<RankingList> = [];
    let cursor: string | null = null;

    do {
      const pageQuery: string =
        cursor === null
          ? `${query}&limit=${limit}`
          : `${query}&limit=${limit}&cursor=${encodeURIComponent(cursor)}`;

      const page: RankingList = yield* fetchRankings(pageQuery);

      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor !== null);

    return pages;
  });

describe("GET /api/v1/rankings", () => {
  it.effect("ranks career appearances best-first with Appearance and Season summaries", () =>
    Effect.gen(function* () {
      const page = yield* fetchRankings("stat=appearances&limit=5");
      const cirie = castaway("Cirie Fields");

      expect(page.nextCursor).not.toBeNull();
      expect(page.data[0]).toMatchObject({
        rank: 1,
        total: 5,
        castaway: { id: cirie.id, name: "Cirie Fields" },
      });

      const cirieEntry = page.data[0];

      expect(cirieEntry?.appearances.map(({ season }) => season.number)).toEqual([
        12, 16, 20, 34, 50,
      ]);
      expect(cirieEntry?.appearances.at(-1)).toEqual({
        id: appearance(season50, "Cirie").id,
        billedName: "Cirie",
        season: seasonSummary(season50),
      });
    }),
  );

  it.effect("counts only matching Seasons when filtered with ?season=", () =>
    Effect.gen(function* () {
      const page = yield* fetchRankings("stat=appearances&season=12,16,50&limit=100");
      const cirie = page.data.find((row) => row.castaway.name === "Cirie Fields");

      expect(cirie).toMatchObject({
        rank: 1,
        total: 3,
        castaway: { name: "Cirie Fields" },
      });
      expect(cirie?.appearances.map(({ season }) => season.number)).toEqual([12, 16, 50]);

      const none = yield* fetchRankings("stat=appearances&season=99");

      expect(none).toEqual({ data: [], nextCursor: null });
    }),
  );

  it.effect(
    "shares ranks for ties across page boundaries and jumps after the tie (career wins)",
    () =>
      Effect.gen(function* () {
        const first = yield* fetchRankings("stat=wins&limit=1");

        const second = yield* fetchRankings(
          `stat=wins&limit=1&cursor=${encodeURIComponent(first.nextCursor ?? "")}`,
        );

        const third = yield* fetchRankings(
          `stat=wins&limit=1&cursor=${encodeURIComponent(second.nextCursor ?? "")}`,
        );

        expect(first.data).toHaveLength(1);
        expect(first.data[0]).toMatchObject({
          rank: 1,
          total: 2,
          castaway: { name: "Sandra Diaz-Twine" },
        });
        expect(first.data[0]?.appearances.map(({ season }) => season.number)).toEqual([7, 20]);

        expect(second.data).toHaveLength(1);
        expect(second.data[0]).toMatchObject({
          rank: 1,
          total: 2,
          castaway: { name: "Tony Vlachos" },
        });
        expect(second.data[0]?.appearances.map(({ season }) => season.number)).toEqual([28, 40]);

        expect(third.data).toHaveLength(1);
        expect(third.data[0]).toMatchObject({ rank: 3, total: 1 });
      }),
  );

  it.effect("ranks single Appearances under scope=season with exactly one Appearance per row", () =>
    Effect.gen(function* () {
      const pages = yield* walkRankingPages("stat=wins&scope=season", 20);
      const rows = pages.flatMap((page) => page.data);
      const sandraRows = rows.filter((row) => row.castaway.name === "Sandra Diaz-Twine");

      expect(rows.length).toBeGreaterThan(40);
      expect(rows.every((row) => row.rank === 1 && row.total === 1)).toBe(true);
      expect(rows.every((row) => row.appearances.length === 1)).toBe(true);
      expect(sandraRows.map((row) => row.appearances[0]?.season.number)).toEqual([7, 20]);
    }),
  );

  it.effect("reverses row order under order=desc while keeping each row's rank across pages", () =>
    Effect.gen(function* () {
      const ascending = (yield* walkRankingPages("stat=finals&season=1,2,7,20", 3)).flatMap(
        (page) => page.data,
      );

      const descending = (yield* walkRankingPages(
        "stat=finals&season=1,2,7,20&order=desc",
        3,
      )).flatMap((page) => page.data);

      expect(ascending.length).toBeGreaterThan(5);
      expect(descending).toEqual(ascending.toReversed());
      expect(descending.at(-1)?.rank).toBe(1);
      expect(descending.at(-1)?.castaway.name).toBe("Sandra Diaz-Twine");

      const seasonAsc = (yield* walkRankingPages(
        "stat=votes_against&scope=season&season=1",
        4,
      )).flatMap((page) => page.data);

      const seasonDesc = (yield* walkRankingPages(
        "stat=votes_against&scope=season&season=1&order=desc",
        4,
      )).flatMap((page) => page.data);

      expect(seasonDesc).toEqual(seasonAsc.toReversed());
      expect(seasonDesc.at(-1)?.rank).toBe(1);
    }),
  );

  it.effect("leaves out Castaways with a total of zero", () =>
    Effect.gen(function* () {
      // Borneo had only two Finalists receiving Jury Votes (Richard 4, Kelly 3).
      const jury = yield* fetchRankings("stat=jury_votes_received&season=1&limit=100");

      expect(
        jury.data.map((row) => ({
          rank: row.rank,
          total: row.total,
          name: row.castaway.name,
          seasons: row.appearances.map(({ season }) => season.number),
        })),
      ).toEqual([
        { rank: 1, total: 4, name: "Richard Hatch", seasons: [1] },
        { rank: 2, total: 3, name: "Kelly Wiglesworth", seasons: [1] },
      ]);

      // Borneo had no hidden immunity idols, so nobody had votes nullified.
      expect(yield* fetchRankings("stat=votes_nullified&season=1")).toEqual({
        data: [],
        nextCursor: null,
      });

      // Jonathan Libby was unpicked in Palau and received zero votes against.
      const palauVotes = yield* fetchRankings("stat=votes_against&season=10&limit=100");
      const jonathan = appearance(palau, "Jonathan");

      expect(palauVotes.data.some((row) => row.castaway.id === jonathan.castawayId)).toBe(false);
    }),
  );

  it.effect(
    "counts Revotes and excludes Jury Votes for votes_cast, and counts Double Duo Votes against both targets",
    () =>
      Effect.gen(function* () {
        // Verify votes_cast on Borneo matches all non-null Tribal Council ballots (Revotes included, Jury Votes excluded).
        const expectedBorneoCast = new Map<string, number>();

        for (const tc of borneo.tribalCouncils) {
          for (const vote of tc.votes) {
            if (vote.voterId !== null) {
              expectedBorneoCast.set(vote.voterId, (expectedBorneoCast.get(vote.voterId) ?? 0) + 1);
            }
          }
        }

        const borneoCast = yield* fetchRankings("stat=votes_cast&season=1&limit=100");

        expect(borneoCast.data).toHaveLength(expectedBorneoCast.size);

        for (const row of borneoCast.data) {
          const appId = row.appearances[0]?.id ?? "";

          expect(row.total).toBe(expectedBorneoCast.get(appId));
        }

        // Verify Season 50 votes_against counts each target of a Double Duo Vote once.
        const expectedS50Against = new Map<string, number>();

        for (const tc of season50.tribalCouncils) {
          for (const vote of tc.votes) {
            if (!vote.nullified) {
              for (const targetId of vote.targetIds) {
                expectedS50Against.set(targetId, (expectedS50Against.get(targetId) ?? 0) + 1);
              }
            }
          }
        }

        const s50Against = yield* fetchRankings("stat=votes_against&season=50&limit=100");

        expect(s50Against.data).toHaveLength(expectedS50Against.size);

        for (const targetName of ["Chrissy", "Coach", "Aubry", "Rick"] as const) {
          const target = appearance(season50, targetName);
          const row = s50Against.data.find((entry) => entry.appearances[0]?.id === target.id);

          expect(row?.total).toBe(expectedS50Against.get(target.id));
        }

        // Also verify votes_nullified returns non-empty real data on a Season with idol plays.
        const nullified = yield* fetchRankings("stat=votes_nullified&limit=5");

        expect(nullified.data.length).toBeGreaterThan(0);
        expect(nullified.data[0]?.rank).toBe(1);
        expect(nullified.data[0]?.total).toBeGreaterThan(0);
      }),
  );

  it.effect(
    "keeps a cursor valid when only limit changes or default scope/order are spelled out",
    () =>
      Effect.gen(function* () {
        const full = yield* fetchRankings("stat=wins&limit=100");
        const first = yield* fetchRankings("stat=wins&limit=2");

        expect(first.nextCursor).not.toBeNull();

        const rest = yield* fetchRankings(
          `stat=wins&scope=career&order=asc&limit=100&cursor=${encodeURIComponent(first.nextCursor ?? "")}`,
        );

        expect(rest.data).toEqual(full.data.slice(2));
        expect(rest.nextCursor).toBeNull();
      }),
  );

  it.effect.each([
    "stat=finals",
    "stat=wins&scope=season",
    "stat=wins&season=1,2",
    "stat=wins&order=desc",
  ])("returns 400 when a ?stat=wins cursor is reused with ?%s", (query) =>
    Effect.gen(function* () {
      const first = yield* fetchRankings("stat=wins&limit=1");

      yield* expectInvalidRequest(
        yield* get(
          web,
          `/api/v1/rankings?${query}&cursor=${encodeURIComponent(first.nextCursor ?? "")}`,
        ),
        ["cursor"],
      );
    }),
  );

  it.effect("returns 400 when given a cursor from another list", () =>
    Effect.gen(function* () {
      const seasonsResponse = yield* get(web, "/api/v1/seasons?limit=1");

      const seasonsBody = yield* Schema.decodeUnknownEffect(
        Schema.Struct({ nextCursor: Schema.NullOr(Schema.String) }),
      )(yield* json(seasonsResponse));

      yield* expectInvalidRequest(
        yield* get(
          web,
          `/api/v1/rankings?stat=wins&cursor=${encodeURIComponent(seasonsBody.nextCursor ?? "")}`,
        ),
        ["cursor"],
      );
    }),
  );

  it.effect("returns 400 when stat is missing", () =>
    Effect.gen(function* () {
      yield* expectInvalidRequest(yield* get(web, "/api/v1/rankings"), ["stat"]);
    }),
  );

  it.effect.each([
    ["stat=days_lasted", ["stat"]],
    ["stat=", ["stat"]],
    ["stat=wins&scope=all", ["scope"]],
    ["stat=wins&scope=", ["scope"]],
    ["stat=wins&season=0", ["season"]],
    ["stat=wins&season=1,,2", ["season"]],
    ["stat=wins&limit=0", ["limit"]],
    ["stat=wins&limit=101", ["limit"]],
    ["stat=wins&order=down", ["order"]],
    ["stat=wins&nope=1", ["nope"]],
  ] as const)("returns a 400 invalid-request problem for ?%s", ([query, expectedParams]) =>
    Effect.gen(function* () {
      yield* expectInvalidRequest(yield* get(web, `/api/v1/rankings?${query}`), expectedParams);
    }),
  );
});
