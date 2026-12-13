import { FinalTribalCouncilDetail } from "../src/final-tribal-councils/api.ts";
import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { get, json, serveD1, startDatabases } from "./support/app.ts";
import { appearance, episode, ghostIsland, philippines, seasonSummary } from "./support/data.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const decodeFinalTribalCouncil = Schema.decodeUnknownEffect(FinalTribalCouncilDetail);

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
