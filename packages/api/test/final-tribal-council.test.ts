import { FinalTribalCouncilDetail } from "../src/final-tribal-councils/api.ts";
import { SeasonList } from "../src/seasons/api.ts";
import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { get, json, serveD1, startDatabases } from "./support/app.ts";
import {
  appearance,
  cookIslands,
  episode,
  ghostIsland,
  philippines,
  seasonSummary,
} from "./support/data.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const decodeFinalTribalCouncil = Schema.decodeUnknownEffect(FinalTribalCouncilDetail);
const decodeSeasonList = Schema.decodeUnknownEffect(SeasonList);

const notFound = (detail: string) => ({
  type: "https://outwit.dev/api/docs#problem-not-found",
  title: "Not Found",
  status: 404,
  detail,
});

describe("GET /api/v1/seasons/{id}/final-tribal-council", () => {
  it.effect("returns Denise’s Final Tribal Council and a 6–1–1 jury vote in Juror Boot Order", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${philippines.id}/final-tribal-council`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeFinalTribalCouncil(yield* json(response));
      expect(body).toMatchObject({
        season: seasonSummary(philippines),
        episode: episode(philippines, 14),
        day: 39,
        winner: appearance(philippines, "Denise"),
      });
      expect(body.finalists).toEqual([
        { appearance: appearance(philippines, "Denise"), juryVotesReceived: 6 },
        { appearance: appearance(philippines, "Michael"), juryVotesReceived: 1 },
        { appearance: appearance(philippines, "Lisa"), juryVotesReceived: 1 },
      ]);
      expect(
        body.juryVotes.map(({ juror, finalist }) => [juror.billedName, finalist.billedName]),
      ).toEqual([
        ["RC", "Lisa"],
        ["Jeff", "Denise"],
        ["Artis", "Denise"],
        ["Pete", "Denise"],
        ["Jonathan", "Denise"],
        ["Carter", "Michael"],
        ["Abi-Maria", "Denise"],
        ["Malcolm", "Denise"],
      ]);
    }),
  );

  it.effect("includes zero-vote Finalists with juryVotesReceived: 0", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${cookIslands.id}/final-tribal-council`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      const body = yield* decodeFinalTribalCouncil(yield* json(response));
      expect(body.finalists).toEqual([
        { appearance: appearance(cookIslands, "Yul"), juryVotesReceived: 5 },
        { appearance: appearance(cookIslands, "Ozzy"), juryVotesReceived: 4 },
        { appearance: appearance(cookIslands, "Becky"), juryVotesReceived: 0 },
      ]);
    }),
  );

  it.effect(
    "orders Laurel’s tie-breaking Jury Vote last at the Ghost Island Final Tribal Council",
    () =>
      Effect.gen(function* () {
        const response = yield* get(web, `/api/v1/seasons/${ghostIsland.id}/final-tribal-council`);
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/json");
        const body = yield* decodeFinalTribalCouncil(yield* json(response));
        expect(body).toMatchObject({
          season: seasonSummary(ghostIsland),
          episode: episode(ghostIsland, 13),
          day: 39,
          winner: appearance(ghostIsland, "Wendell"),
        });
        expect(body.finalists).toEqual([
          { appearance: appearance(ghostIsland, "Wendell"), juryVotesReceived: 6 },
          { appearance: appearance(ghostIsland, "Domenick"), juryVotesReceived: 5 },
          { appearance: appearance(ghostIsland, "Laurel"), juryVotesReceived: 0 },
        ]);
        expect(
          body.juryVotes.map(({ juror, finalist }) => [juror.billedName, finalist.billedName]),
        ).toEqual([
          ["Chris", "Domenick"],
          ["Libby", "Domenick"],
          ["Desiree", "Domenick"],
          ["Jenna", "Domenick"],
          ["Michael", "Domenick"],
          ["Chelsea", "Wendell"],
          ["Kellyn", "Wendell"],
          ["Sebastian", "Wendell"],
          ["Donathan", "Wendell"],
          ["Angela", "Wendell"],
          ["Laurel", "Wendell"],
        ]);
      }),
  );

  it.effect(
    "sums finalist juryVotesReceived to juryVotes.length with the Winner first for every Season with a Final Tribal Council",
    () =>
      Effect.gen(function* () {
        const seasonIds: Array<string> = [];
        let cursor: string | null = null;

        do {
          const query: string = cursor === null ? "limit=100" : `limit=100&cursor=${cursor}`;
          const listResponse = yield* get(web, `/api/v1/seasons?${query}`);
          expect(listResponse.status).toBe(200);
          const page = yield* decodeSeasonList(yield* json(listResponse));

          for (const season of page.data) {
            if (season.winner !== null) {
              seasonIds.push(season.id);
            }
          }

          cursor = page.nextCursor;
        } while (cursor !== null);

        expect(seasonIds.length).toBeGreaterThan(0);

        for (const seasonId of seasonIds) {
          const response = yield* get(web, `/api/v1/seasons/${seasonId}/final-tribal-council`);
          expect(response.status).toBe(200);
          const body = yield* decodeFinalTribalCouncil(yield* json(response));

          expect(body.finalists.length).toBeGreaterThan(0);
          expect(body.finalists[0]?.appearance).toEqual(body.winner);

          const totalVotes = body.finalists.reduce(
            (sum, { juryVotesReceived }) => sum + juryVotesReceived,
            0,
          );

          expect(totalVotes).toBe(body.juryVotes.length);

          for (const finalist of body.finalists) {
            const counted = body.juryVotes.filter(
              (vote) => vote.finalist.id === finalist.appearance.id,
            ).length;

            expect(finalist.juryVotesReceived).toBe(counted);
          }
        }
      }),
  );

  it.effect.each([
    ["an unknown Season ID", "szn_00000000000000000000000000"],
    ["a malformed Season ID", "not-a-valid-id"],
    ["a wrong-prefix Season ID", ghostIsland.finalTribalCouncil.id],
  ])("returns a 404 not-found problem with unknown-Season detail for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/seasons/${id}/final-tribal-council`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual(notFound(`No Season with ID "${id}".`));
    }),
  );
});
