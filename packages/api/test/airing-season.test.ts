import { afterAll, describe, expect, it } from "@effect/vitest";
import { deriveDataset, formatDatasetViolation, validateDataset } from "@outwit/domain";
import { Effect, Result, Schema } from "effect";
import { AppearanceList } from "../src/appearances/api.ts";
import { CastawayDetail } from "../src/castaways/api.ts";
import { EpisodeDetail, EpisodeGameState, EpisodeList } from "../src/episodes/api.ts";
import { SeasonDetail } from "../src/seasons/api.ts";
import { seedSql } from "../src/seed.ts";
import { TribalCouncilDetail } from "../src/tribal-councils/api.ts";
import { executeSqlFile, get, json, serveD1, startDatabases } from "./support/app.ts";
import {
  appearance,
  bloodVsWater,
  castaways,
  council,
  episode,
  find,
  seasonSummary,
} from "./support/data.ts";

// Replay Blood vs. Water through Episode 2, after Laura B.'s Return and Rupert's duel loss.
const episodes = bloodVsWater.episodes.filter(({ number }) => number <= 2);
const aired = (id: string) => episodes.some((entry) => entry.id === id);
const phases = bloodVsWater.phases.filter(({ startEpisodeId }) => aired(startEpisodeId));

const tribeMemberships = bloodVsWater.tribeMemberships.filter(
  ({ phaseId, startEpisodeId }) =>
    phases.some((phase) => phase.id === phaseId) &&
    (startEpisodeId === null || aired(startEpisodeId)),
);

const season = {
  ...bloodVsWater,
  finaleDate: null,
  dayCount: null,
  episodes,
  phases,
  tribeMemberships,
  tribes: bloodVsWater.tribes.filter(({ id }) =>
    tribeMemberships.some(({ tribeId }) => tribeId === id),
  ),
  tribalCouncils: bloodVsWater.tribalCouncils.filter(({ episodeId }) => aired(episodeId)),
  exits: bloodVsWater.exits.filter(({ episodeId }) => aired(episodeId)),
  returns: bloodVsWater.returns.filter(({ episodeId }) => aired(episodeId)),
  finalTribalCouncil: null,
};

const validated = validateDataset([
  {
    path: "castaways.json",
    content: {
      castaways: castaways.filter(({ id }) =>
        season.appearances.some(({ castawayId }) => castawayId === id),
      ),
    },
  },
  { path: "seasons/27.json", content: season },
]);

if (Result.isFailure(validated)) {
  throw new Error(validated.failure.violations.map(formatDatasetViolation).join("\n"));
}

const replaySeed = seedSql(deriveDataset(validated.success));
const { mf, seeded } = await startDatabases(replaySeed);
const web = serveD1(seeded);
const path = `/api/v1/seasons/${season.id}`;

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

describe("Blood vs. Water as of Episode 2", () => {
  it.effect("has no Winner, finale date, day count or Final Tribal Council", () =>
    Effect.gen(function* () {
      const response = yield* get(web, path);
      expect(response.status).toBe(200);
      expect(yield* Schema.decodeUnknownEffect(SeasonDetail)(yield* json(response))).toMatchObject({
        ...seasonSummary(season),
        winner: null,
        finaleDate: null,
        dayCount: null,
      });

      const final = yield* get(web, `${path}/final-tribal-council`);
      expect(final.status).toBe(404);
      expect(yield* json(final)).toEqual({
        type: "https://outwit.dev/api/docs#problem-not-found",
        title: "Not Found",
        status: 404,
        detail: "Season 27 has no Final Tribal Council yet.",
      });
    }),
  );

  it.effect("orders exited Appearances first and leaves the active cast unplaced", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `${path}/appearances`);
      expect(response.status).toBe(200);
      const body = yield* Schema.decodeUnknownEffect(AppearanceList)(yield* json(response));
      const exited = body.data.slice(0, 4);
      expect(
        exited.map(({ billedName, placement, bootOrder }) => [billedName, placement, bootOrder]),
      ).toEqual([
        ["Candice", 20, 1],
        ["Rupert", 19, 2],
        ["Marissa", 18, 3],
        ["Rachel", 17, 4],
      ]);
      expect(exited[1]?.exits.map(({ kind }) => kind)).toEqual(["switched", "duel"]);
      const active = body.data.slice(4);
      expect(active).toHaveLength(16);
      expect(active.map(({ billedName }) => billedName)).toEqual(
        active.map(({ billedName }) => billedName).toSorted(),
      );

      for (const item of active) {
        expect(item).toMatchObject({
          placement: null,
          bootOrder: null,
          isFinalist: false,
          isWinner: false,
          isJuror: false,
        });
      }

      expect(active.find(({ billedName }) => billedName === "Laura B.")).toMatchObject({
        exits: [{ kind: "voted_out", order: 1 }],
        returns: [{ kind: "switched", order: 4 }],
      });
    }),
  );

  it.effect("returns null Placement on Laura B.'s Castaway detail after her Return", () =>
    Effect.gen(function* () {
      const laura = appearance(bloodVsWater, "Laura B.");
      const response = yield* get(web, `/api/v1/castaways/${laura.castawayId}`);
      expect(response.status).toBe(200);

      const body = yield* Schema.decodeUnknownEffect(CastawayDetail)(yield* json(response));

      expect(body.appearances).toEqual([
        { ...laura, season: seasonSummary(bloodVsWater), placement: null },
      ]);
    }),
  );

  it.effect("only lists Episodes that had aired by the cutoff", () =>
    Effect.gen(function* () {
      const response = yield* get(web, `${path}/episodes`);
      expect(response.status).toBe(200);
      const body = yield* Schema.decodeUnknownEffect(EpisodeList)(yield* json(response));
      expect(body.data.map(({ number }) => number)).toEqual([1, 2]);
      const future = yield* get(web, `/api/v1/episodes/${episode(bloodVsWater, 3).id}`);
      expect(future.status).toBe(404);
    }),
  );

  it.effect("serves the Game State of each aired Episode with no Final Tribal Council", () =>
    Effect.gen(function* () {
      for (const number of [1, 2]) {
        const response = yield* get(
          web,
          `/api/v1/episodes/${episode(bloodVsWater, number).id}/game-state`,
        );

        expect(response.status).toBe(200);

        const state = yield* Schema.decodeUnknownEffect(EpisodeGameState)(yield* json(response));

        expect(state).toMatchObject({
          episode: episode(bloodVsWater, number),
          season: seasonSummary(season),
          phase: { sequence: 1, kind: "original" },
        });

        // Laura B. was voted out and switched back in on Day 1, so she is in the game in both.
        expect(
          state.inGame.find(({ appearance }) => appearance.billedName === "Laura B."),
        ).toMatchObject({ exits: [{ kind: "voted_out" }], returns: [{ kind: "switched" }] });

        for (const { exits, returns } of [...state.inGame, ...state.outOfGame]) {
          for (const event of [...exits, ...returns]) {
            expect(event.episode.number).toBeLessThanOrEqual(number);
          }
        }

        if (number === 2) {
          expect(state.inGame).toHaveLength(16);
          // By latest Exit order: Rupert's duel loss (6) falls after Marissa's vote-out (5).
          expect(
            state.outOfGame.map(({ appearance, exits }) => [
              appearance.billedName,
              exits.map(({ kind }) => kind),
            ]),
          ).toEqual([
            ["Candice", ["voted_out"]],
            ["Marissa", ["voted_out"]],
            ["Rupert", ["switched", "duel"]],
            ["Rachel", ["voted_out"]],
          ]);
        }
      }
    }),
  );

  it.effect("serializes unavailable facts on real records", () =>
    Effect.gen(function* () {
      const second = episode(bloodVsWater, 2);
      const fourth = council(bloodVsWater, 4);
      const { votes } = find(bloodVsWater.tribalCouncils, ({ number }) => number === 4);
      const vote = find(votes, ({ round }) => round === 1);
      const { id: rachel } = appearance(bloodVsWater, "Rachel");

      // The published corpus supplies every Episode title, air date, Council Day and voter.
      // Clear those fields on a separate database to exercise the nullable HTTP fields.
      const local = yield* Effect.promise(() => startDatabases(replaySeed));

      const localWeb = serveD1(local.seeded);
      yield* Effect.gen(function* () {
        yield* Effect.promise(() =>
          executeSqlFile(
            local.seeded,
            `
          UPDATE episode SET title = NULL, air_date = NULL WHERE id = '${second.id}';
          UPDATE tribal_council SET day = NULL WHERE id = '${fourth.id}';
          UPDATE exit SET day = NULL WHERE tribal_council_id = '${fourth.id}';
          UPDATE vote SET voter_id = NULL WHERE id = '${vote.id}';
          UPDATE appearance SET age = NULL, occupation = NULL WHERE id = '${rachel}';
        `,
          ),
        );
        const episodeResponse = yield* get(localWeb, `/api/v1/episodes/${second.id}`);
        expect(episodeResponse.status).toBe(200);

        const episodeBody = yield* Schema.decodeUnknownEffect(EpisodeDetail)(
          yield* json(episodeResponse),
        );

        expect(episodeBody).toMatchObject({ title: null, airDate: null });
        const listResponse = yield* get(localWeb, `${path}/episodes`);
        const list = yield* Schema.decodeUnknownEffect(EpisodeList)(yield* json(listResponse));
        expect(list.data[1]).toEqual(episodeBody);

        const councilResponse = yield* get(localWeb, `/api/v1/tribal-councils/${fourth.id}`);
        expect(councilResponse.status).toBe(200);

        const councilBody = yield* Schema.decodeUnknownEffect(TribalCouncilDetail)(
          yield* json(councilResponse),
        );

        expect(councilBody.day).toBeNull();
        expect(councilBody.exits).toMatchObject([
          { day: null, appearance: { billedName: "Rachel" } },
        ]);
        expect(councilBody.votes.find(({ id }) => id === vote.id)?.voter).toBeNull();

        const appearanceResponse = yield* get(localWeb, `/api/v1/appearances/${rachel}`);
        expect(appearanceResponse.status).toBe(200);
        expect(yield* json(appearanceResponse)).toMatchObject({ age: null, occupation: null });
      }).pipe(
        Effect.ensuring(
          Effect.promise(async () => {
            await localWeb.dispose();
            await local.mf.dispose();
          }),
        ),
      );
    }),
  );
});
