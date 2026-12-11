import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";
import {
  Acknowledgement,
  type AssembleSeasonInput,
  type CheckFinding,
  makeIdLedger,
  MidPhaseMoveSupplement,
  runSeasonPipeline,
  type SeasonOverride,
  SeasonOverrides,
  type SeasonPipelineResult,
} from "../src/index.ts";
import {
  makeExtinctionSeasonInput,
  makeRedemptionSeasonInput,
  makeSwitchSeasonInput,
} from "./support/side-season.ts";

type Published = Extract<SeasonPipelineResult, { readonly status: "published" }>;

const run = (input: AssembleSeasonInput) =>
  runSeasonPipeline(input).pipe(Effect.provide(SecureRandom.layerWebCrypto));

const runPublished = Effect.fn("Test.runPublished")(function* (input: AssembleSeasonInput) {
  const result = yield* run(input);

  if (result.status !== "published") {
    return yield* Effect.die(`Expected a published Season, got ${JSON.stringify(result.issues)}`);
  }

  return result;
});

const shortName = (result: Published, appearanceId: string): string => {
  const appearance = result.season.appearances.find((entry) => entry.id === appearanceId);
  const castaway = result.castaways.find((entry) => entry.id === appearance?.castawayId);

  return castaway?.name.split(" ")[0] ?? "?";
};

const appearanceIdOf = (result: Published, short: string): string => {
  const appearance = result.season.appearances.find(
    (entry) => shortName(result, entry.id) === short,
  );

  if (appearance === undefined) {
    throw new Error(`No Appearance for ${short}`);
  }

  return appearance.id;
};

const episodeNumber = (result: Published, episodeId: string): number =>
  result.season.episodes.find((episode) => episode.id === episodeId)?.number ?? 0;

// Exits and Returns in their shared order, as "<who> <exit|return> <kind> e<episode> d<day>",
// with "tc" on an Exit linked to its Tribal Council.
const timelineOf = (result: Published): ReadonlyArray<string> =>
  [
    ...result.season.exits.map((exit) => ({
      order: exit.order,
      text: `${shortName(result, exit.appearanceId)} exit ${exit.kind} e${episodeNumber(result, exit.episodeId)} d${exit.day}${exit.tribalCouncilId === null ? "" : " tc"}`,
    })),
    ...result.season.returns.map((entry) => ({
      order: entry.order,
      text: `${shortName(result, entry.appearanceId)} return ${entry.kind} e${episodeNumber(result, entry.episodeId)} d${entry.day}`,
    })),
  ]
    .toSorted((left, right) => left.order - right.order)
    .map((entry) => entry.text);

// One Appearance's Tribe Memberships in Phase order as "<phase kind>:<tribe>" plus "@e<n>" when mid-Phase.
const membershipsOf = (result: Published, short: string): ReadonlyArray<string> => {
  const appearanceId = appearanceIdOf(result, short);

  return result.season.tribeMemberships
    .filter((membership) => membership.appearanceId === appearanceId)
    .map((membership) => {
      const phase = result.season.phases.find((entry) => entry.id === membership.phaseId);
      const tribe = result.season.tribes.find((entry) => entry.id === membership.tribeId);

      const start =
        membership.startEpisodeId === null ? 0 : episodeNumber(result, membership.startEpisodeId);

      return {
        sortKey: (phase?.ordinal ?? 0) * 100 + start,
        text: `${phase?.kind}:${tribe?.name}${start === 0 ? "" : `@e${start}`}`,
      };
    })
    .toSorted((left, right) => left.sortKey - right.sortKey)
    .map((entry) => entry.text);
};

const derivedOf = (result: Published, short: string) => {
  const appearanceId = appearanceIdOf(result, short);

  return result.derivedSeason.appearances.find((entry) => entry.id === appearanceId);
};

const findingsOf = (result: SeasonPipelineResult): ReadonlyArray<CheckFinding> =>
  result.status === "blocked"
    ? result.issues.filter((issue): issue is CheckFinding => issue.kind === "finding")
    : [];

const overrideIssuesOf = (result: SeasonPipelineResult): ReadonlyArray<readonly [string, string]> =>
  result.status === "blocked"
    ? result.issues.flatMap((issue) =>
        issue.kind === "source" && issue.stage === "override"
          ? [[issue.errorKind, issue.cell] as const]
          : [],
      )
    : [];

describe("Redemption Island Seasons at the Season pipeline seam", () => {
  it.effect(
    "orders vote-outs, duels and duel Returns on one timeline, each vote-out linked to its council",
    () =>
      Effect.gen(function* () {
        const result = yield* runPublished(makeRedemptionSeasonInput());

        expect(timelineOf(result)).toEqual([
          "Ava exit voted_out e1 d3 tc",
          "Ben exit voted_out e2 d6 tc",
          "Cora exit voted_out e3 d8 tc",
          "Ben exit duel e4 d9",
          "Cora exit duel e4 d9",
          "Ava return duel e4 d9",
          "Ava exit voted_out e4 d11 tc",
          "Dev exit voted_out e5 d13 tc",
          "Ava exit duel e6 d14",
          "Dev return duel e6 d14",
          "Eli exit voted_out e6 d15 tc",
          "Hana exit voted_out e6 d16 tc",
        ]);
      }),
  );

  it.effect(
    "a returnee voted out again gets a second Exit linked to its own Tribal Council and rejoins the Phase it returned into",
    () =>
      Effect.gen(function* () {
        const result = yield* runPublished(makeRedemptionSeasonInput());
        const ava = appearanceIdOf(result, "Ava");
        const avaExits = result.season.exits.filter((exit) => exit.appearanceId === ava);

        expect(avaExits.map((exit) => exit.kind)).toEqual(["voted_out", "voted_out", "duel"]);

        const secondCouncil = result.season.tribalCouncils.find(
          (council) => council.id === avaExits[1]?.tribalCouncilId,
        );

        expect(secondCouncil?.episodeId).toBe(result.season.episodes[3]?.id);
        expect(avaExits[0]?.tribalCouncilId).not.toBe(avaExits[1]?.tribalCouncilId);

        // Ava returns in the merge's first Episode, so her merged membership spans the whole Phase.
        expect(membershipsOf(result, "Ava")).toEqual(["original:Kestrel", "merged:Vespera"]);
        expect(derivedOf(result, "Ava")).toMatchObject({ isJuror: true, isFinalist: false });
      }),
  );

  it.effect(
    "a duel with several losers gives each loser a duel Exit, ordered by their previous Exit, before the winner's Return",
    () =>
      Effect.gen(function* () {
        const result = yield* runPublished(makeRedemptionSeasonInput());
        const day9 = timelineOf(result).filter((entry) => entry.endsWith("e4 d9"));

        expect(day9).toEqual([
          "Ben exit duel e4 d9",
          "Cora exit duel e4 d9",
          "Ava return duel e4 d9",
        ]);
        expect(derivedOf(result, "Ben")).toMatchObject({ placement: 8, isJuror: false });
        expect(derivedOf(result, "Cora")).toMatchObject({ placement: 7, isJuror: false });
      }),
  );

  it.effect("a returnee Finalist reaches the Final Tribal Council after a duel Return", () =>
    Effect.gen(function* () {
      const result = yield* runPublished(makeRedemptionSeasonInput());

      expect(membershipsOf(result, "Dev")).toEqual(["original:Osprey", "merged:Vespera"]);
      expect(derivedOf(result, "Dev")).toMatchObject({ isFinalist: true, placement: 2 });
      expect(derivedOf(result, "Fay")).toMatchObject({ isFinalist: true, placement: 1 });
      expect(derivedOf(result, "Gus")).toMatchObject({ isFinalist: true, placement: 3 });
    }),
  );
});

describe("Edge of Extinction Seasons at the Season pipeline seam", () => {
  it.effect(
    "a mass return-challenge loss gives every loser a return_challenge Exit before the winner's Return",
    () =>
      Effect.gen(function* () {
        const result = yield* runPublished(makeExtinctionSeasonInput());

        expect(timelineOf(result)).toEqual([
          "Ava exit voted_out e1 d3 tc",
          "Ben exit voted_out e2 d6 tc",
          "Ben exit quit e3 d7",
          "Cora exit voted_out e3 d8 tc",
          "Dev exit voted_out e4 d10 tc",
          "Cora exit return_challenge e5 d11",
          "Dev exit return_challenge e5 d11",
          "Ava return return_challenge e5 d11",
          "Eli exit voted_out e5 d12 tc",
          "Hana exit voted_out e5 d13 tc",
        ]);

        expect(derivedOf(result, "Cora")).toMatchObject({ isJuror: true });
        expect(derivedOf(result, "Dev")).toMatchObject({ isJuror: true });
      }),
  );

  it.effect("a quit from the Edge of Extinction is a side Exit with no Tribal Council", () =>
    Effect.gen(function* () {
      const result = yield* runPublished(makeExtinctionSeasonInput());
      const ben = appearanceIdOf(result, "Ben");
      const benExits = result.season.exits.filter((exit) => exit.appearanceId === ben);

      expect(benExits.map((exit) => [exit.kind, exit.tribalCouncilId === null])).toEqual([
        ["voted_out", false],
        ["quit", true],
      ]);
      expect(derivedOf(result, "Ben")).toMatchObject({ placement: 8, isJuror: false });
    }),
  );

  it.effect(
    "a returnee who wins rejoins the merged Tribe from the Episode of her Return and wins the Season",
    () =>
      Effect.gen(function* () {
        const result = yield* runPublished(makeExtinctionSeasonInput());

        expect(membershipsOf(result, "Ava")).toEqual(["original:Kestrel", "merged:Vespera@e5"]);
        expect(derivedOf(result, "Ava")).toMatchObject({ isFinalist: true, placement: 1 });
      }),
  );
});

const postSwapMove = MidPhaseMoveSupplement.make({
  phaseLabel: "Post-Swap",
  revision: 980001,
  reason: "Ava joins Osprey on Day 1 after Ben switches with her; no tribes are reshuffled.",
});

const avaSwitchedAck = Acknowledgement.make({
  check: "cast_status_vs_side_events",
  subject: { kind: "castaway", wikiPageId: 201 },
  ours: [{ kind: "returnee", ordinals: [] }],
  other: [{ kind: "switched", ordinals: [] }],
  revision: 980001,
  reason: "The cast table records Ava's switched Return as Switched.",
});

const switchOverrides = (
  overrides: ReadonlyArray<SeasonOverride>,
  acknowledgements: ReadonlyArray<Acknowledgement> = [avaSwitchedAck],
) => SeasonOverrides.make({ overrides, acknowledgements });

describe("a Day 1 switch at the Season pipeline seam", () => {
  it.effect(
    "gives the voted-out castaway an Exit, a switched Return and a mid-Phase membership, and her partner a switched Exit then a duel Exit",
    () =>
      Effect.gen(function* () {
        const result = yield* runPublished(
          makeSwitchSeasonInput({ overrides: switchOverrides([postSwapMove]) }),
        );

        expect(timelineOf(result).slice(0, 6)).toEqual([
          "Ava exit voted_out e1 d1 tc",
          "Ben exit switched e1 d1",
          "Ava return switched e1 d1",
          "Cora exit voted_out e1 d3 tc",
          "Ben exit duel e2 d4",
          "Dev exit voted_out e2 d6 tc",
        ]);

        expect(result.season.phases.map((phase) => phase.kind)).toEqual(["original", "merged"]);
        expect(membershipsOf(result, "Ava")).toEqual([
          "original:Kestrel",
          "original:Osprey@e1",
          "merged:Vespera",
        ]);
        expect(membershipsOf(result, "Ben")).toEqual(["original:Osprey"]);
        expect(derivedOf(result, "Ava")).toMatchObject({ isFinalist: true, placement: 2 });
        expect(derivedOf(result, "Cora")).toMatchObject({ isFinalist: true, placement: 3 });
      }),
  );

  it.effect("flags the cast table's Switched status until it is acknowledged", () =>
    Effect.gen(function* () {
      const result = yield* run(
        makeSwitchSeasonInput({ overrides: switchOverrides([postSwapMove], []) }),
      );

      expect(
        findingsOf(result).map((finding) => [finding.check, finding.ours, finding.other]),
      ).toEqual([
        [
          "cast_status_vs_side_events",
          [{ kind: "returnee", ordinals: [] }],
          [{ kind: "switched", ordinals: [] }],
        ],
      ]);
    }),
  );

  it.effect("blocks the Season when no midPhaseMove Supplement names the Post-Swap column", () =>
    Effect.gen(function* () {
      const result = yield* run(makeSwitchSeasonInput({ overrides: switchOverrides([]) }));

      // Read as a swap, Post-Swap would start a second Phase in Episode 1, alongside the first.
      expect(result.status === "blocked" ? result.issues[0] : undefined).toMatchObject({
        kind: "validation",
        message: expect.stringMatching(
          /^Phase 2 start Episode \(1, .*\) must be after Phase 1 start Episode \(1\)$/,
        ),
      });
    }),
  );

  it.effect("flags unused, conflicting and redundant midPhaseMove Supplements", () =>
    Effect.gen(function* () {
      const unusedAndMerged = yield* run(
        makeSwitchSeasonInput({
          overrides: switchOverrides([
            postSwapMove,
            MidPhaseMoveSupplement.make({
              phaseLabel: "Exile Swap",
              revision: 980001,
              reason: "No such column.",
            }),
            MidPhaseMoveSupplement.make({
              phaseLabel: "Merged",
              revision: 980001,
              reason: "Mistaken Supplement on the merge.",
            }),
          ]),
        }),
      );

      expect(overrideIssuesOf(unusedAndMerged)).toEqual(
        expect.arrayContaining([
          ["override_unused", 'supplement:midPhaseMove:"Exile Swap"'],
          ["override_conflict", 'supplement:midPhaseMove:"Merged"'],
        ]),
      );

      // With Ava still on Kestrel in the Post-Swap column, nobody moves.
      const noMove = yield* run(
        makeSwitchSeasonInput({
          avaPostSwapTribe: "kestrel",
          overrides: switchOverrides([postSwapMove]),
        }),
      );

      expect(overrideIssuesOf(noMove)).toContainEqual([
        "override_conflict",
        'supplement:midPhaseMove:"Post-Swap"',
      ]);

      // A Mutiny column already reads as a move within its Phase.
      const mutiny = yield* run(
        makeSwitchSeasonInput({
          moveLabel: "Mutiny",
          overrides: switchOverrides([
            MidPhaseMoveSupplement.make({
              phaseLabel: "Mutiny",
              revision: 980001,
              reason: "Redundant on a Mutiny column.",
            }),
          ]),
        }),
      );

      expect(overrideIssuesOf(mutiny)).toEqual([
        ["override_redundant", 'supplement:midPhaseMove:"Mutiny"'],
      ]);
    }),
  );
});

describe("ADR 0007 ID stability for Returns and repeat Exits at the Season pipeline seam", () => {
  it.effect("rebuilding an unchanged Season keeps every Return and second Exit ID", () =>
    Effect.gen(function* () {
      const first = yield* runPublished(makeRedemptionSeasonInput());
      const ledger = makeIdLedger({ castaways: first.castaways, seasons: [first.season] });
      const second = yield* runPublished(makeRedemptionSeasonInput({ ledger }));

      expect(second.season.returns).toEqual(first.season.returns);
      expect(second.season.exits).toEqual(first.season.exits);
      expect(second.season).toEqual(first.season);
    }),
  );

  it.effect(
    "a changed duel keeps unchanged Returns and Exits, mints new ones and drops the rest",
    () =>
      Effect.gen(function* () {
        const first = yield* runPublished(makeRedemptionSeasonInput());
        const ledger = makeIdLedger({ castaways: first.castaways, seasons: [first.season] });

        // Ava now wins the Day 14 duel instead of Dev.
        const second = yield* runPublished(
          makeRedemptionSeasonInput({ day14Winner: "Ava", ledger }),
        );

        const idsByWho = (result: Published, kind: "exits" | "returns", short: string) => {
          const appearanceId = appearanceIdOf(result, short);

          return result.season[kind]
            .filter((entry) => entry.appearanceId === appearanceId)
            .map((entry) => entry.id);
        };

        const firstIds = new Set<string>([
          ...first.season.exits.map((exit) => exit.id),
          ...first.season.returns.map((entry) => entry.id),
        ]);

        const [avaFirstReturn, avaSecondReturn] = idsByWho(second, "returns", "Ava");

        expect(avaFirstReturn).toBe(idsByWho(first, "returns", "Ava")[0]);
        expect(firstIds.has(avaSecondReturn!)).toBe(false);

        // Ava's second vote-out keeps its ID; her Day 14 duel Exit is gone.
        expect(idsByWho(second, "exits", "Ava")).toEqual(
          idsByWho(first, "exits", "Ava").slice(0, 2),
        );

        // Dev's Return is dropped and his new duel Exit gets a fresh ID.
        const devReturn = idsByWho(first, "returns", "Dev")[0]!;
        const [devVoteOut, devDuel] = idsByWho(second, "exits", "Dev");

        expect(second.season.returns.map((entry) => entry.id)).not.toContain(devReturn);
        expect(devVoteOut).toBe(idsByWho(first, "exits", "Dev")[0]);
        expect(firstIds.has(devDuel!)).toBe(false);
      }),
  );
});
