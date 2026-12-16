import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { ProblemDetails } from "effect/http";
import { EpisodeGameState } from "../src/episodes/api.ts";
import { FinalTribalCouncilDetail } from "../src/final-tribal-councils/api.ts";
import { Problem } from "../src/http/problems.ts";
import { get, json, serveD1, startDatabases } from "./support/app.ts";
import {
  bloodVsWater,
  borneo,
  cookIslands,
  edgeOfExtinction,
  episode,
  palau,
  panama,
  redemptionIsland,
  season42,
  seasonSummary,
} from "./support/data.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

interface SeasonWithEpisodes {
  readonly id: string;
  readonly episodes: ReadonlyArray<{ id: string; number: number; title: string | null }>;
}

const decodeGameState = Schema.decodeUnknownEffect(EpisodeGameState);

const gameStatePath = (season: SeasonWithEpisodes, number: number) =>
  `/api/v1/episodes/${episode(season, number).id}/game-state`;

const fetchGameState = (season: SeasonWithEpisodes, number: number) =>
  Effect.gen(function* () {
    const response = yield* get(web, gameStatePath(season, number));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");

    return yield* decodeGameState(yield* json(response));
  });

const inGameNames = (state: EpisodeGameState) =>
  state.inGame.map(({ appearance, tribe }) => [appearance.billedName, tribe?.name ?? null]);

const timeline = (entry: {
  readonly appearance: { readonly billedName: string };
  readonly exits: ReadonlyArray<{ readonly order: number }>;
  readonly returns: ReadonlyArray<{ readonly order: number }>;
}) => ({
  name: entry.appearance.billedName,
  exits: entry.exits.map(({ order }) => order),
  returns: entry.returns.map(({ order }) => order),
});

const findInGame = (state: EpisodeGameState, billedName: string) =>
  state.inGame.find(({ appearance }) => appearance.billedName === billedName);

const findOutOfGame = (state: EpisodeGameState, billedName: string) =>
  state.outOfGame.find(({ appearance }) => appearance.billedName === billedName);

describe("GET /api/v1/episodes/{id}/game-state", () => {
  it.effect(
    "serves Borneo Episode 1 by Tribe then billed name, with the first vote-out out of the game",
    () =>
      Effect.gen(function* () {
        const state = yield* fetchGameState(borneo, 1);

        expect(state.episode).toEqual(episode(borneo, 1));
        expect(state.season).toEqual(seasonSummary(borneo));
        expect(state.phase).toMatchObject({ sequence: 1, kind: "original" });

        // Alphabetical within each Tribe, so B.B. (out next) leads Pagong and nothing hints at the
        // Boot Order.
        expect(inGameNames(state)).toEqual([
          ["B.B.", "Pagong"],
          ["Colleen", "Pagong"],
          ["Gervase", "Pagong"],
          ["Greg", "Pagong"],
          ["Gretchen", "Pagong"],
          ["Jenna", "Pagong"],
          ["Joel", "Pagong"],
          ["Ramona", "Pagong"],
          ["Dirk", "Tagi"],
          ["Kelly", "Tagi"],
          ["Richard", "Tagi"],
          ["Rudy", "Tagi"],
          ["Sean", "Tagi"],
          ["Stacey", "Tagi"],
          ["Susan", "Tagi"],
        ]);
        expect(
          state.inGame.every(({ exits, returns }) => exits.length + returns.length === 0),
        ).toBe(true);
        expect(state.outOfGame).toMatchObject([
          {
            appearance: { billedName: "Sonja" },
            exits: [{ kind: "voted_out", order: 1, episode: episode(borneo, 1) }],
            returns: [],
          },
        ]);
      }),
  );

  it.effect("orders Borneo Episode 2's outOfGame by latest Exit order", () =>
    Effect.gen(function* () {
      const state = yield* fetchGameState(borneo, 2);

      expect(state.inGame).toHaveLength(14);
      expect(findInGame(state, "B.B.")).toBeUndefined();
      expect(state.outOfGame.map(timeline)).toEqual([
        { name: "Sonja", exits: [1], returns: [] },
        { name: "B.B.", exits: [2], returns: [] },
      ]);
    }),
  );

  it.effect(
    "keeps Redemption Island duelists out of the game while their latest Exit order moves",
    () =>
      Effect.gen(function* () {
        const second = yield* fetchGameState(redemptionIsland, 2);

        expect(second.outOfGame.map(timeline)).toEqual([
          { name: "Francesca", exits: [1], returns: [] },
          { name: "Matt", exits: [2], returns: [] },
        ]);

        // Francesca's duel loss (order 3) moves her after Matt, who keeps winning duels.
        const third = yield* fetchGameState(redemptionIsland, 3);

        expect(third.outOfGame.map(timeline)).toEqual([
          { name: "Matt", exits: [2], returns: [] },
          { name: "Francesca", exits: [1, 3], returns: [] },
          { name: "Russell", exits: [4], returns: [] },
        ]);
        expect(findOutOfGame(third, "Francesca")?.exits.map(({ kind }) => kind)).toEqual([
          "voted_out",
          "duel",
        ]);
        expect(findInGame(third, "Francesca")).toBeUndefined();

        // Matt's Return in Episode 8 is not revealed a week early.
        const seventh = yield* fetchGameState(redemptionIsland, 7);

        expect(findOutOfGame(seventh, "Matt")).toMatchObject({
          exits: [{ order: 2 }],
          returns: [],
        });
      }),
  );

  it.effect(
    "lists Matt's Return and second vote-out, both in Redemption Island Episode 8, while he stays out",
    () =>
      Effect.gen(function* () {
        const eighth = yield* fetchGameState(redemptionIsland, 8);

        expect(eighth.phase).toMatchObject({ sequence: 2, kind: "merged" });
        expect(findInGame(eighth, "Matt")).toBeUndefined();
        expect(eighth.outOfGame.map(timeline).at(-1)).toEqual({
          name: "Matt",
          exits: [2, 15],
          returns: [14],
        });
        expect(findOutOfGame(eighth, "Matt")?.returns).toMatchObject([
          { kind: "duel", episode: episode(redemptionIsland, 8) },
        ]);
      }),
  );

  it.effect(
    "moves a Redemption Island duel returnee back into the game in Blood vs. Water with her earlier Exit and Return",
    () =>
      Effect.gen(function* () {
        const seventh = yield* fetchGameState(bloodVsWater, 7);

        expect(findInGame(seventh, "Laura M.")).toBeUndefined();
        expect(findOutOfGame(seventh, "Laura M.")).toMatchObject({
          exits: [{ kind: "voted_out", order: 14, episode: episode(bloodVsWater, 5) }],
          returns: [],
        });

        // Laura M. wins the Redemption Island duel in Episode 8 and rejoins the merged Tribe.
        const eighth = yield* fetchGameState(bloodVsWater, 8);

        expect(eighth.phase).toMatchObject({ kind: "merged" });
        expect(findOutOfGame(eighth, "Laura M.")).toBeUndefined();
        expect(findInGame(eighth, "Laura M.")).toMatchObject({
          tribe: { name: "Kasama" },
          exits: [{ kind: "voted_out", order: 14, episode: episode(bloodVsWater, 5) }],
          returns: [{ kind: "duel", order: 21, episode: episode(bloodVsWater, 8) }],
        });

        // After her second vote-out in Episode 10, she moves back to outOfGame with both Exits and her Return.
        const tenth = yield* fetchGameState(bloodVsWater, 10);

        expect(findInGame(tenth, "Laura M.")).toBeUndefined();
        expect(findOutOfGame(tenth, "Laura M.")).toMatchObject({
          exits: [
            { kind: "voted_out", order: 14, episode: episode(bloodVsWater, 5) },
            { kind: "voted_out", order: 26, episode: episode(bloodVsWater, 10) },
          ],
          returns: [{ kind: "duel", order: 21, episode: episode(bloodVsWater, 8) }],
        });
      }),
  );

  it.effect(
    "moves Edge of Extinction returnees back into the game with their earlier Exit and Return",
    () =>
      Effect.gen(function* () {
        const fifth = yield* fetchGameState(edgeOfExtinction, 5);

        expect(findInGame(fifth, "Rick")).toBeUndefined();
        expect(findOutOfGame(fifth, "Rick")).toMatchObject({ exits: [{ order: 4 }], returns: [] });

        const sixth = yield* fetchGameState(edgeOfExtinction, 6);

        expect(findOutOfGame(sixth, "Rick")).toBeUndefined();
        expect(findInGame(sixth, "Rick")).toMatchObject({
          tribe: { name: "Vata" },
          exits: [{ kind: "voted_out", order: 4, episode: episode(edgeOfExtinction, 4) }],
          returns: [{ kind: "return_challenge", order: 9, episode: episode(edgeOfExtinction, 6) }],
        });

        const twelfth = yield* fetchGameState(edgeOfExtinction, 12);

        expect(findOutOfGame(twelfth, "Chris")).toMatchObject({
          exits: [{ order: 3 }],
          returns: [],
        });

        const thirteenth = yield* fetchGameState(edgeOfExtinction, 13);

        expect(thirteenth.inGame.map(timeline)).toContainEqual({
          name: "Chris",
          exits: [3],
          returns: [28],
        });
        expect(findOutOfGame(thirteenth, "Rick")).toMatchObject({
          exits: [{ order: 4 }, { kind: "fire_making", order: 31 }],
          returns: [{ order: 9 }],
        });
      }),
  );

  it.effect("starts Cook Islands' swap Phase in Episode 3 with the new two-Tribe split", () =>
    Effect.gen(function* () {
      const second = yield* fetchGameState(cookIslands, 2);

      expect(second.phase).toMatchObject({ sequence: 1, kind: "original" });
      expect(new Set(second.inGame.map(({ tribe }) => tribe?.name))).toEqual(
        new Set(["Aitutaki", "Manihiki", "Puka Puka", "Rarotonga"]),
      );

      const third = yield* fetchGameState(cookIslands, 3);

      expect(third.phase).toMatchObject({ sequence: 2, kind: "swap" });
      expect(new Set(third.inGame.map(({ tribe }) => tribe?.name))).toEqual(
        new Set(["Aitutaki", "Rarotonga"]),
      );
    }),
  );

  it.effect("moves Candice and Jonathan to Rarotonga at the Cook Islands mutiny mid-Phase", () =>
    Effect.gen(function* () {
      const eighth = yield* fetchGameState(cookIslands, 8);
      const ninth = yield* fetchGameState(cookIslands, 9);

      expect(ninth.phase).toEqual(eighth.phase);

      for (const name of ["Candice", "Jonathan"]) {
        expect(findInGame(eighth, name)?.tribe?.name).toBe("Aitutaki");
        expect(findInGame(ninth, name)?.tribe?.name).toBe("Rarotonga");
      }
    }),
  );

  it.effect("shows Bruce with no Tribe before his late join to Casaya in Panama", () =>
    Effect.gen(function* () {
      const second = yield* fetchGameState(panama, 2);

      expect(second.phase).toMatchObject({ sequence: 2, kind: "swap" });
      expect(second.inGame.at(-1)).toMatchObject({
        appearance: { billedName: "Bruce" },
        tribe: null,
      });
      expect(second.inGame.filter(({ tribe }) => tribe === null)).toHaveLength(1);

      const third = yield* fetchGameState(panama, 3);

      expect(findInGame(third, "Bruce")?.tribe?.name).toBe("Casaya");
    }),
  );

  it.effect(
    "shows Lydia with no Tribe at Season 42's Earn the Merge before her Episode 7 vote-out",
    () =>
      Effect.gen(function* () {
        const sixth = yield* fetchGameState(season42, 6);

        expect(sixth.phase).toMatchObject({ kind: "merged" });
        expect(sixth.inGame.at(-1)).toMatchObject({
          appearance: { billedName: "Lydia" },
          tribe: null,
        });
        expect(sixth.inGame.filter(({ tribe }) => tribe === null)).toHaveLength(1);

        const seventh = yield* fetchGameState(season42, 7);

        expect(findInGame(seventh, "Lydia")).toBeUndefined();
        expect(findOutOfGame(seventh, "Lydia")).toMatchObject({
          exits: [{ kind: "voted_out", episode: episode(season42, 7) }],
          returns: [],
        });
      }),
  );

  it.effect("repeats Cook Islands Episode 6's Game State on the Episode 7 recap", () =>
    Effect.gen(function* () {
      const sixth = yield* fetchGameState(cookIslands, 6);
      const recap = yield* fetchGameState(cookIslands, 7);

      expect(recap.episode).toEqual(episode(cookIslands, 7));
      expect({ phase: recap.phase, inGame: recap.inGame, outOfGame: recap.outOfGame }).toEqual({
        phase: sixth.phase,
        inGame: sixth.inGame,
        outOfGame: sixth.outOfGame,
      });
    }),
  );

  it.effect.each([
    ["Borneo", borneo],
    ["Palau", palau],
    ["Redemption Island", redemptionIsland],
    ["Edge of Extinction", edgeOfExtinction],
  ] as const)("lists exactly the Finalists in the game after %s's last Episode", ([, season]) =>
    Effect.gen(function* () {
      const last = Math.max(...season.episodes.map(({ number }) => number));
      const state = yield* fetchGameState(season, last);
      const response = yield* get(web, `/api/v1/seasons/${season.id}/final-tribal-council`);

      expect(response.status).toBe(200);

      const ftc = yield* Schema.decodeUnknownEffect(FinalTribalCouncilDetail)(
        yield* json(response),
      );

      expect(state.inGame.map(({ appearance }) => appearance.id).toSorted()).toEqual(
        ftc.finalists.map(({ appearance }) => appearance.id).toSorted(),
      );
    }),
  );

  it.effect.each([
    ["an unknown ID", "epi_00000000000000000000000000"],
    ["a malformed ID", "not-a-valid-id"],
    ["a wrong-prefix ID", borneo.id],
  ])("returns a 404 not-found problem for %s", ([, id]) =>
    Effect.gen(function* () {
      const response = yield* get(web, `/api/v1/episodes/${id}/game-state`);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
      expect(yield* json(response)).toEqual({
        type: "https://outwit.dev/api/docs#problem-not-found",
        title: "Not Found",
        status: 404,
        detail: `No Episode with ID "${id}".`,
      });
    }),
  );

  it.effect("rejects an unknown query parameter with an invalid-request problem", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `${gameStatePath(borneo, 1)}?foo=bar`);

      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);

      const body = yield* Schema.decodeUnknownEffect(Problem)(yield* json(response));

      expect(body.type).toBe("https://outwit.dev/api/docs#problem-invalid-request");
      expect(body.invalidParams?.map(({ name }) => name)).toEqual(["foo"]);
    }),
  );
});

const OUTCOME_KEYS = [
  "placement",
  "bootOrder",
  "isWinner",
  "isFinalist",
  "isJuror",
  "isReturnee",
] as const;

describe("Game State spoiler safety", () => {
  it.effect.each([
    ["Redemption Island", redemptionIsland],
    ["Edge of Extinction", edgeOfExtinction],
  ] as const)(
    "reveals no outcome field and no later Exit or Return in any %s Episode",
    ([, season]) =>
      Effect.gen(function* () {
        for (const { number } of season.episodes) {
          const response = yield* get(web, gameStatePath(season, number));

          expect(response.status).toBe(200);

          const raw = yield* json(response);

          // Scans the serialized body, so a key at any depth counts.
          const serialized = JSON.stringify(raw);

          for (const key of OUTCOME_KEYS) {
            expect(serialized).not.toContain(`"${key}":`);
          }

          const state = yield* decodeGameState(raw);
          const entries = [...state.inGame, ...state.outOfGame];

          for (const event of entries.flatMap(({ exits, returns }) => [...exits, ...returns])) {
            expect(event.episode.number).toBeLessThanOrEqual(number);
          }
        }
      }),
  );
});
