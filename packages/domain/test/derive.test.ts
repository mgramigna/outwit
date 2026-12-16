import { describe, expect, it } from "@effect/vitest";
import { Result, Schema } from "effect";
import {
  deriveDataset,
  deriveSeasonGameStates,
  foldForSearch,
  SeasonDataset,
  validateDataset,
  type Dataset,
  type DerivedEpisodeGameState,
  type ExitKind,
  type ReturnKind,
} from "../src/index.ts";
import {
  at,
  createBaseDatasetFixture,
  makeId,
  type MutableAppearance,
  type MutableEpisode,
  type MutableExit,
  type MutablePhase,
  type MutableReturn,
  type MutableTribalCouncil,
  type MutableTribe,
  type MutableTribeMembership,
} from "./fixtures.ts";

function validatedDatasetFrom(
  files: ReturnType<ReturnType<typeof createBaseDatasetFixture>["toFiles"]>,
): Dataset {
  const result = validateDataset(files);

  if (Result.isFailure(result)) {
    throw new Error(
      `Expected valid fixture, got violations: ${result.failure.violations.map((v) => `${v.path}: ${v.message}`).join("; ")}`,
    );
  }

  return result.success;
}

describe("deriveDataset", () => {
  it("sorts castaways by (name, id) and seasons by number", () => {
    const fixture = createBaseDatasetFixture();
    const dataset = validatedDatasetFrom(fixture.toFiles());
    const derived = deriveDataset(dataset);

    expect(derived.seasons.map((season) => season.number)).toEqual([1, 2]);
    expect(derived.castaways.map((castaway) => castaway.name)).toEqual([
      "Alice Chen",
      "Bob Ortiz",
      "Cara Patel",
      "Devon Brooks",
      "Eli Vance",
      "Nadia Park",
      "Owen Reed",
      "Priya Nair",
      "Zara Lin",
    ]);
  });

  it("derives folded search text for Castaway names and Season titles", () => {
    const dataset = validatedDatasetFrom(createBaseDatasetFixture().toFiles());
    const [season, ...otherSeasons] = dataset.seasons;

    if (season === undefined) {
      throw new Error("Expected the fixture to have a Season");
    }

    const derived = deriveDataset({
      castaways: dataset.castaways.map((castaway) => ({ ...castaway, name: "Ricard Foyé" })),
      seasons: [
        { ...season, title: "Kaôh Rōng" },
        ...otherSeasons.map((other) => ({ ...other, title: null })),
      ],
    });

    expect(derived.castaways[0]).toMatchObject({ name: "Ricard Foyé", searchName: "ricard foye" });
    expect(derived.seasons.map((entry) => entry.searchTitle)).toEqual(["kaoh rong", null]);
  });

  it.each([
    ["precomposed", "\u00c9MILIE"],
    ["decomposed", "E\u0301milie"],
  ])("folds %s accents to the same search text", (_, name) => {
    expect(foldForSearch(name)).toBe("emilie");
  });

  it("derives exit placements, shared tied-Finalist placements, Winner bootOrder last, and flags", () => {
    const fixture = createBaseDatasetFixture();
    // Base Season 1: cast of 6, 3 exits (Zara #1, Eli #2, Devon #3), Final 3 (Alice 3 votes, Bob 0, Cara 0)
    const derived = deriveDataset(validatedDatasetFrom(fixture.toFiles()));
    const season1 = derived.seasons[0];

    expect(season1).toBeDefined();

    if (season1 === undefined) {
      return;
    }

    const byName = new Map(season1.appearances.map((a) => [a.billedName, a]));

    // Exits fill placements from last up (cast of 6 -> 6, 5, 4) and bootOrder 1, 2, 3
    expect(byName.get("Zara Lin")).toMatchObject({
      placement: 6,
      bootOrder: 1,
      isFinalist: false,
      isWinner: false,
      isJuror: true,
      isReturnee: false,
    });

    expect(byName.get("Eli Vance")).toMatchObject({
      placement: 5,
      bootOrder: 2,
      isFinalist: false,
      isWinner: false,
      isJuror: true,
      isReturnee: false,
    });

    expect(byName.get("Devon Brooks")).toMatchObject({
      placement: 4,
      bootOrder: 3,
      isFinalist: false,
      isWinner: false,
      isJuror: true,
      isReturnee: false,
    });

    // Tied runners-up share placement 2, bootOrder ties broken by billedName ("Bob Ortiz" before "Cara Patel")
    expect(byName.get("Bob Ortiz")).toMatchObject({
      placement: 2,
      bootOrder: 4,
      isFinalist: true,
      isWinner: false,
      isJuror: false,
      isReturnee: false,
    });

    expect(byName.get("Cara Patel")).toMatchObject({
      placement: 2,
      bootOrder: 5,
      isFinalist: true,
      isWinner: false,
      isJuror: false,
      isReturnee: false,
    });

    // Winner has placement 1 and bootOrder last (6)
    expect(byName.get("Alice Chen")).toMatchObject({
      placement: 1,
      bootOrder: 6,
      isFinalist: true,
      isWinner: true,
      isJuror: false,
      isReturnee: false,
    });
  });

  it("orders distinct Finalist placements worst-first and marks a tie-breaking Finalist as isJuror", () => {
    const fixture = createBaseDatasetFixture();
    const alice = fixture.season1.appearances[0];
    const bob = fixture.season1.appearances[1];
    const cara = fixture.season1.appearances[2];
    const devon = fixture.season1.appearances[3];
    const eli = fixture.season1.appearances[4];

    if (
      alice === undefined ||
      bob === undefined ||
      cara === undefined ||
      devon === undefined ||
      eli === undefined ||
      fixture.season1.finalTribalCouncil === null
    ) {
      throw new Error("Unexpected missing fixture entries");
    }

    // 1-1 tie between Alice and Bob from Devon & Eli; 0-vote Finalist Cara casts tie-breaking Jury Vote for Alice
    // Final tally: Alice 2, Bob 1, Cara 0 -> placements 1, 2, 3; bootOrder: Cara (4), Bob (5), Alice (6)
    fixture.season1.finalTribalCouncil.juryVotes = [
      { id: makeId("jvt", 101), jurorId: devon.id, finalistId: alice.id },
      { id: makeId("jvt", 102), jurorId: eli.id, finalistId: bob.id },
      { id: makeId("jvt", 103), jurorId: cara.id, finalistId: alice.id },
    ];

    const derived = deriveDataset(validatedDatasetFrom(fixture.toFiles()));
    const season1 = derived.seasons[0];

    expect(season1).toBeDefined();

    if (season1 === undefined) {
      return;
    }

    const byName = new Map(season1.appearances.map((a) => [a.billedName, a]));

    expect(byName.get("Cara Patel")).toMatchObject({
      placement: 3,
      bootOrder: 4,
      isFinalist: true,
      isWinner: false,
      isJuror: true,
    });

    expect(byName.get("Bob Ortiz")).toMatchObject({
      placement: 2,
      bootOrder: 5,
      isFinalist: true,
      isWinner: false,
      isJuror: false,
    });

    expect(byName.get("Alice Chen")).toMatchObject({
      placement: 1,
      bootOrder: 6,
      isFinalist: true,
      isWinner: true,
      isJuror: false,
    });

    // Zara did not cast a Jury Vote in this scenario
    expect(byName.get("Zara Lin")?.isJuror).toBe(false);
  });

  it("handles an airing Season (no FTC) and sets isReturnee only in later Seasons", () => {
    const fixture = createBaseDatasetFixture();
    const derived = deriveDataset(validatedDatasetFrom(fixture.toFiles()));
    const season1 = derived.seasons[0];
    const season2 = derived.seasons[1];

    expect(season1).toBeDefined();
    expect(season2).toBeDefined();

    if (season1 === undefined || season2 === undefined) {
      return;
    }

    // Alice appears in Season 1 (not returnee) and Season 2 (returnee)
    const aliceS1 = season1.appearances.find((a) => a.billedName === "Alice Chen");
    const byNameS2 = new Map(season2.appearances.map((a) => [a.billedName, a]));

    expect(aliceS1?.isReturnee).toBe(false);

    // Exited appearances in Season 2 (cast of 4): Owen (order 1 -> placement 4, bootOrder 1), Priya (order 2 -> placement 3, bootOrder 2)
    expect(byNameS2.get("Owen Reed")).toMatchObject({
      placement: 4,
      bootOrder: 1,
      isFinalist: false,
      isWinner: false,
      isJuror: false,
      isReturnee: false,
    });

    expect(byNameS2.get("Priya Nair")).toMatchObject({
      placement: 3,
      bootOrder: 2,
      isFinalist: false,
      isWinner: false,
      isJuror: false,
      isReturnee: false,
    });

    // Still in game in airing Season: placement null, flags false, bootOrder after exited ones by billedName ("Alice Chen" before "Nadia Park")
    expect(byNameS2.get("Alice Chen")).toMatchObject({
      placement: null,
      bootOrder: 3,
      isFinalist: false,
      isWinner: false,
      isJuror: false,
      isReturnee: true,
    });

    expect(byNameS2.get("Nadia Park")).toMatchObject({
      placement: null,
      bootOrder: 4,
      isFinalist: false,
      isWinner: false,
      isJuror: false,
      isReturnee: false,
    });
  });

  it("breaks bootOrder ties by billedName then id when billedName is identical", () => {
    const fixture = createBaseDatasetFixture();
    // Give both still-in-game Season 2 appearances the same billedName
    const alice = fixture.season2.appearances[0];
    const nadia = fixture.season2.appearances[1];

    if (alice === undefined || nadia === undefined) {
      throw new Error("Unexpected missing fixture entries");
    }

    alice.billedName = "Alex";
    nadia.billedName = "Alex";
    // Swap IDs so nadia has lexicographically smaller ID than alice
    const higherId = makeId("apr", 902);
    const lowerId = makeId("apr", 901);

    const oldAliceId = alice.id;
    const oldNadiaId = nadia.id;

    alice.id = higherId;
    nadia.id = lowerId;

    for (const membership of fixture.season2.tribeMemberships) {
      if (membership.appearanceId === oldAliceId) {
        membership.appearanceId = higherId;
      } else if (membership.appearanceId === oldNadiaId) {
        membership.appearanceId = lowerId;
      }
    }

    for (const council of fixture.season2.tribalCouncils) {
      for (const vote of council.votes) {
        if (vote.voterId === oldAliceId) {
          vote.voterId = higherId;
        } else if (vote.voterId === oldNadiaId) {
          vote.voterId = lowerId;
        }

        vote.targetIds = vote.targetIds.map((targetId) => {
          if (targetId === oldAliceId) {
            return higherId;
          }

          if (targetId === oldNadiaId) {
            return lowerId;
          }

          return targetId;
        });
      }
    }

    const derived = deriveDataset(validatedDatasetFrom(fixture.toFiles()));
    const season2 = derived.seasons[1];

    expect(season2).toBeDefined();

    if (season2 === undefined) {
      return;
    }

    const lower = season2.appearances.find((a) => a.id === lowerId);
    const higher = season2.appearances.find((a) => a.id === higherId);

    expect(lower?.bootOrder).toBe(3);
    expect(higher?.bootOrder).toBe(4);
  });

  it("derives firstPhaseOrdinal for original, swap, and merged Tribes", () => {
    const fixture = createBaseDatasetFixture();
    const derived = deriveDataset(validatedDatasetFrom(fixture.toFiles()));
    const season1 = derived.seasons[0];

    expect(season1).toBeDefined();

    if (season1 === undefined) {
      return;
    }

    const byName = new Map(season1.tribes.map((tribe) => [tribe.name, tribe.firstPhaseOrdinal]));

    // Coral is in Phase 1 (original) and Phase 2 (swap) -> lowest is 1
    expect(byName.get("Coral")).toBe(1);
    // Reef is in Phase 1 only -> 1
    expect(byName.get("Reef")).toBe(1);
    // Tide first appears in Phase 2 (swap) -> 2
    expect(byName.get("Tide")).toBe(2);
    // Atoll first appears in Phase 3 (merged) -> 3
    expect(byName.get("Atoll")).toBe(3);
  });

  it("places a Redemption Island returnee voted out again by their later vote-out and ignores a subsequent duel loss", () => {
    const fixture = createBaseDatasetFixture();
    // Base Season 1 (cast of 6): Zara (order 1, Ep 1), Eli (order 2, Ep 2), Devon (order 3, Ep 3).
    // Zara wins a duel and Returns in Ep 3 (order 3), Devon is voted out at TC 2 (order 4),
    // Zara is voted out again at a new TC 3 in Ep 3 (order 5), and later loses an RI duel in Ep 4 (order 6).
    const zara = at(fixture.season1.appearances, 5);
    const devon = at(fixture.season1.appearances, 3);
    const eli = at(fixture.season1.appearances, 4);
    const alice = at(fixture.season1.appearances, 0);
    const ep3 = at(fixture.season1.episodes, 2);
    const ep4 = at(fixture.season1.episodes, 3);
    const mergePhase = at(fixture.season1.phases, 2);
    const atollTribe = at(fixture.season1.tribes, 3);
    const tc3Id = makeId("tc", 199);

    at(fixture.season1.exits, 2).order = 4; // Devon voted out at order 4
    fixture.season1.returns.push({
      id: makeId("ret", 101),
      appearanceId: zara.id,
      order: 3,
      kind: "duel",
      episodeId: ep3.id,
      day: 9,
    });
    fixture.season1.tribeMemberships.push({
      id: makeId("mbr", 199),
      appearanceId: zara.id,
      phaseId: mergePhase.id,
      tribeId: atollTribe.id,
      startEpisodeId: null,
    });
    fixture.season1.tribalCouncils.push({
      id: tc3Id,
      number: 3,
      episodeId: ep3.id,
      day: 11,
      tribeIds: [atollTribe.id],
      votes: [
        {
          id: makeId("vot", 199),
          round: 1,
          voterId: alice.id,
          targetIds: [zara.id],
          nullified: false,
        },
      ],
    });
    fixture.season1.exits.push(
      {
        id: makeId("ext", 198),
        appearanceId: zara.id,
        order: 5,
        kind: "voted_out",
        episodeId: ep3.id,
        day: 11,
        tribalCouncilId: tc3Id,
      },
      {
        id: makeId("ext", 199),
        appearanceId: zara.id,
        order: 6,
        kind: "duel",
        episodeId: ep4.id,
        day: 12,
        tribalCouncilId: null,
      },
    );

    const derived = deriveDataset(validatedDatasetFrom(fixture.toFiles()));
    const season1 = at(derived.seasons, 0);
    const byName = new Map(season1.appearances.map((a) => [a.billedName, a]));

    // Last game-Exit order: Eli (2) -> Devon (4) -> Zara (5). Zara's duel loss (6) is ignored.
    expect(byName.get(eli.billedName)).toMatchObject({
      placement: 6,
      bootOrder: 1,
      isFinalist: false,
    });
    expect(byName.get(devon.billedName)).toMatchObject({
      placement: 5,
      bootOrder: 2,
      isFinalist: false,
    });
    expect(byName.get(zara.billedName)).toMatchObject({
      placement: 4,
      bootOrder: 3,
      isFinalist: false,
    });
    expect(byName.get("Alice Chen")).toMatchObject({
      placement: 1,
      bootOrder: 6,
      isFinalist: true,
      isWinner: true,
    });
  });

  it("places an Edge of Extinction loser by their original vote-out, not their return_challenge Exit", () => {
    const fixture = createBaseDatasetFixture();
    // Zara voted out at order 1 (Ep 1), Eli medevac'd at order 2 (Ep 2), Devon voted out at order 3 (Ep 3).
    // Zara loses the EoE return challenge at order 4 (Ep 4) -> still places 6th (bootOrder 1)!
    const zara = at(fixture.season1.appearances, 5);
    const eli = at(fixture.season1.appearances, 4);
    const devon = at(fixture.season1.appearances, 3);
    const ep4 = at(fixture.season1.episodes, 3);

    fixture.season1.exits.push({
      id: makeId("ext", 299),
      appearanceId: zara.id,
      order: 4,
      kind: "return_challenge",
      episodeId: ep4.id,
      day: 11,
      tribalCouncilId: null,
    });

    const derived = deriveDataset(validatedDatasetFrom(fixture.toFiles()));
    const season1 = at(derived.seasons, 0);
    const byName = new Map(season1.appearances.map((a) => [a.billedName, a]));

    expect(byName.get(zara.billedName)).toMatchObject({
      placement: 6,
      bootOrder: 1,
      isFinalist: false,
    });
    expect(byName.get(eli.billedName)).toMatchObject({
      placement: 5,
      bootOrder: 2,
      isFinalist: false,
    });
    expect(byName.get(devon.billedName)).toMatchObject({
      placement: 4,
      bootOrder: 3,
      isFinalist: false,
    });
  });

  it("treats a returned Appearance with no later Exit as a Finalist placed by Jury Votes", () => {
    const fixture = createBaseDatasetFixture();
    // Zara voted out at order 1 (Ep 1), returns via voted_back at order 3 (Ep 3), joins Atoll.
    // Devon is voted out at order 4 (Ep 3). Now Final 4: Alice (2 votes), Zara (1 vote), Bob (0), Cara (0).
    // Only Eli (order 2) and Devon (order 4) end out of the game -> placements 6 & 5 (bootOrder 1 & 2).
    const zara = at(fixture.season1.appearances, 5);
    const alice = at(fixture.season1.appearances, 0);
    const bob = at(fixture.season1.appearances, 1);
    const cara = at(fixture.season1.appearances, 2);
    const devon = at(fixture.season1.appearances, 3);
    const eli = at(fixture.season1.appearances, 4);
    const ep3 = at(fixture.season1.episodes, 2);
    const mergePhase = at(fixture.season1.phases, 2);
    const atollTribe = at(fixture.season1.tribes, 3);

    at(fixture.season1.exits, 2).order = 4;
    fixture.season1.returns.push({
      id: makeId("ret", 301),
      appearanceId: zara.id,
      order: 3,
      kind: "voted_back",
      episodeId: ep3.id,
      day: 9,
    });
    fixture.season1.tribeMemberships.push({
      id: makeId("mbr", 301),
      appearanceId: zara.id,
      phaseId: mergePhase.id,
      tribeId: atollTribe.id,
      startEpisodeId: null,
    });

    if (fixture.season1.finalTribalCouncil === null) {
      throw new Error("Expected FTC");
    }

    // Vote out Bob at TC 3 so we have Final 3 (Alice, Zara, Cara) with 3 Jurors (Eli, Devon, Bob).
    const tc3Id = makeId("tc", 301);

    fixture.season1.tribalCouncils.push({
      id: tc3Id,
      number: 3,
      episodeId: ep3.id,
      day: 11,
      tribeIds: [atollTribe.id],
      votes: [
        {
          id: makeId("vot", 301),
          round: 1,
          voterId: zara.id,
          targetIds: [bob.id],
          nullified: false,
        },
      ],
    });
    fixture.season1.exits.push({
      id: makeId("ext", 301),
      appearanceId: bob.id,
      order: 5,
      kind: "voted_out",
      episodeId: ep3.id,
      day: 11,
      tribalCouncilId: tc3Id,
    });
    fixture.season1.finalTribalCouncil.juryVotes = [
      { id: makeId("jvt", 301), jurorId: eli.id, finalistId: alice.id },
      { id: makeId("jvt", 302), jurorId: devon.id, finalistId: alice.id },
      { id: makeId("jvt", 303), jurorId: bob.id, finalistId: zara.id },
    ];

    const derived = deriveDataset(validatedDatasetFrom(fixture.toFiles()));
    const season1 = at(derived.seasons, 0);
    const byName = new Map(season1.appearances.map((a) => [a.billedName, a]));

    expect(byName.get(eli.billedName)).toMatchObject({ placement: 6, bootOrder: 1 });
    expect(byName.get(devon.billedName)).toMatchObject({ placement: 5, bootOrder: 2 });
    expect(byName.get(bob.billedName)).toMatchObject({ placement: 4, bootOrder: 3 });
    expect(byName.get(cara.billedName)).toMatchObject({
      placement: 3,
      bootOrder: 4,
      isFinalist: true,
      isWinner: false,
    });
    expect(byName.get(zara.billedName)).toMatchObject({
      placement: 2,
      bootOrder: 5,
      isFinalist: true,
      isWinner: false,
    });
    expect(byName.get(alice.billedName)).toMatchObject({
      placement: 1,
      bootOrder: 6,
      isFinalist: true,
      isWinner: true,
    });
  });

  it("derives placement 1, bootOrder last, isFinalist, and isWinner for a returnee Winner", () => {
    const fixture = createBaseDatasetFixture();
    // Zara voted out at order 1 (Ep 1), returns via return_challenge at order 3 (Ep 3), wins FTC!
    // Vote out Bob at order 5 so Final 3 is Zara (2 votes, Winner), Alice (1 vote, 2nd), Cara (0 votes, 3rd).
    const zara = at(fixture.season1.appearances, 5);
    const alice = at(fixture.season1.appearances, 0);
    const bob = at(fixture.season1.appearances, 1);
    const cara = at(fixture.season1.appearances, 2);
    const devon = at(fixture.season1.appearances, 3);
    const eli = at(fixture.season1.appearances, 4);
    const ep3 = at(fixture.season1.episodes, 2);
    const mergePhase = at(fixture.season1.phases, 2);
    const atollTribe = at(fixture.season1.tribes, 3);
    const tc3Id = makeId("tc", 401);

    at(fixture.season1.exits, 2).order = 4;
    fixture.season1.returns.push({
      id: makeId("ret", 401),
      appearanceId: zara.id,
      order: 3,
      kind: "return_challenge",
      episodeId: ep3.id,
      day: 9,
    });
    fixture.season1.tribeMemberships.push({
      id: makeId("mbr", 401),
      appearanceId: zara.id,
      phaseId: mergePhase.id,
      tribeId: atollTribe.id,
      startEpisodeId: null,
    });
    fixture.season1.tribalCouncils.push({
      id: tc3Id,
      number: 3,
      episodeId: ep3.id,
      day: 11,
      tribeIds: [atollTribe.id],
      votes: [
        {
          id: makeId("vot", 401),
          round: 1,
          voterId: zara.id,
          targetIds: [bob.id],
          nullified: false,
        },
      ],
    });
    fixture.season1.exits.push({
      id: makeId("ext", 401),
      appearanceId: bob.id,
      order: 5,
      kind: "voted_out",
      episodeId: ep3.id,
      day: 11,
      tribalCouncilId: tc3Id,
    });

    if (fixture.season1.finalTribalCouncil === null) {
      throw new Error("Expected FTC");
    }

    fixture.season1.finalTribalCouncil.winnerId = zara.id;
    fixture.season1.finalTribalCouncil.juryVotes = [
      { id: makeId("jvt", 401), jurorId: eli.id, finalistId: zara.id },
      { id: makeId("jvt", 402), jurorId: devon.id, finalistId: zara.id },
      { id: makeId("jvt", 403), jurorId: bob.id, finalistId: alice.id },
    ];

    const derived = deriveDataset(validatedDatasetFrom(fixture.toFiles()));
    const season1 = at(derived.seasons, 0);
    const byName = new Map(season1.appearances.map((a) => [a.billedName, a]));

    expect(byName.get(eli.billedName)).toMatchObject({ placement: 6, bootOrder: 1 });
    expect(byName.get(devon.billedName)).toMatchObject({ placement: 5, bootOrder: 2 });
    expect(byName.get(bob.billedName)).toMatchObject({ placement: 4, bootOrder: 3 });
    expect(byName.get(cara.billedName)).toMatchObject({
      placement: 3,
      bootOrder: 4,
      isFinalist: true,
      isWinner: false,
    });
    expect(byName.get(alice.billedName)).toMatchObject({
      placement: 2,
      bootOrder: 5,
      isFinalist: true,
      isWinner: false,
    });
    expect(byName.get(zara.billedName)).toMatchObject({
      placement: 1,
      bootOrder: 6,
      isFinalist: true,
      isWinner: true,
      isJuror: false,
    });
  });
});

const decodeSeasonDataset = Schema.decodeUnknownSync(SeasonDataset);

// A Season built only from what the Game State reads: Episodes, Phases, Tribes, Appearances, Tribe
// Memberships, Exits and Returns. Exits and Returns take the next shared `order` in call order.
function gameStateScenario() {
  let seed = 0;
  let order = 0;

  const nextSeed = (): number => {
    seed += 1;

    return 900 + seed;
  };

  const episodes: Array<MutableEpisode> = [];
  const tribes: Array<MutableTribe> = [];
  const phases: Array<MutablePhase> = [];
  const appearances: Array<MutableAppearance> = [];
  const tribeMemberships: Array<MutableTribeMembership> = [];
  const tribalCouncils: Array<MutableTribalCouncil> = [];
  const exits: Array<MutableExit> = [];
  const returns: Array<MutableReturn> = [];

  return {
    episode(kind: MutableEpisode["kind"] = "regular"): string {
      const id = makeId("epi", nextSeed());
      episodes.push({ id, number: episodes.length + 1, kind, title: null, airDate: null });

      return id;
    },
    tribe(name: string): string {
      const id = makeId("trb", nextSeed());
      tribes.push({ id, name, color: null });

      return id;
    },
    phase(kind: MutablePhase["kind"], startEpisodeId: string, ordinal = phases.length + 1): string {
      const id = makeId("phs", nextSeed());
      phases.push({ id, ordinal, kind, startEpisodeId });

      return id;
    },
    appearance(billedName: string): string {
      const id = makeId("apr", nextSeed());
      appearances.push({
        id,
        castawayId: makeId("cst", nextSeed()),
        billedName,
        age: null,
        hometown: null,
        occupation: null,
      });

      return id;
    },
    member(
      appearanceId: string,
      phaseId: string,
      tribeId: string,
      startEpisodeId: string | null = null,
    ): void {
      tribeMemberships.push({
        id: makeId("mbr", nextSeed()),
        appearanceId,
        phaseId,
        tribeId,
        startEpisodeId,
      });
    },
    council(episodeId: string, tribeIds: Array<string>): string {
      const id = makeId("tc", nextSeed());
      tribalCouncils.push({
        id,
        number: tribalCouncils.length + 1,
        episodeId,
        day: null,
        tribeIds,
        votes: [],
      });

      return id;
    },
    exit(
      appearanceId: string,
      episodeId: string,
      kind: ExitKind = "voted_out",
      tribalCouncilId: string | null = null,
    ): void {
      order += 1;
      exits.push({
        id: makeId("ext", nextSeed()),
        appearanceId,
        order,
        kind,
        episodeId,
        day: null,
        tribalCouncilId,
      });
    },
    returnTo(appearanceId: string, episodeId: string, kind: ReturnKind): void {
      order += 1;
      returns.push({
        id: makeId("ret", nextSeed()),
        appearanceId,
        order,
        kind,
        episodeId,
        day: null,
      });
    },
    build(options: { readonly reverseEpisodes?: boolean } = {}): SeasonDataset {
      return decodeSeasonDataset({
        id: makeId("szn", 900),
        number: 90,
        title: null,
        location: null,
        filmingStart: null,
        filmingEnd: null,
        premiereDate: null,
        finaleDate: null,
        dayCount: null,
        episodes: options.reverseEpisodes === true ? episodes.toReversed() : episodes,
        tribes,
        phases,
        appearances,
        tribeMemberships,
        tribalCouncils,
        exits,
        returns,
        finalTribalCouncil: null,
      });
    },
  };
}

interface GameStateSummary {
  readonly episode: number;
  readonly phase: number;
  readonly inGame: ReadonlyArray<string>;
}

// Each Episode's Game State as `Episode number, Phase ordinal, ["Billed name@Tribe name"]`, with `-`
// for no Tribe, so expectations read like a cast table.
function summarizeGameStates(
  season: SeasonDataset,
  gameStates: ReadonlyArray<DerivedEpisodeGameState>,
): ReadonlyArray<GameStateSummary> {
  const episodeNumberById = new Map(season.episodes.map((episode) => [episode.id, episode.number]));
  const phaseOrdinalById = new Map(season.phases.map((phase) => [phase.id, phase.ordinal]));
  const tribeNameById = new Map(season.tribes.map((tribe) => [tribe.id, tribe.name]));

  const billedNameById = new Map(
    season.appearances.map((appearance) => [appearance.id, appearance.billedName]),
  );

  return gameStates.map((gameState) => ({
    episode: episodeNumberById.get(gameState.episodeId) ?? 0,
    phase: phaseOrdinalById.get(gameState.phaseId) ?? 0,
    inGame: gameState.inGame.map(
      (entry) =>
        `${billedNameById.get(entry.appearanceId) ?? "?"}@${entry.tribeId === null ? "-" : (tribeNameById.get(entry.tribeId) ?? "?")}`,
    ),
  }));
}

function summarize(season: SeasonDataset): ReadonlyArray<GameStateSummary> {
  return summarizeGameStates(season, deriveSeasonGameStates(season));
}

describe("deriveSeasonGameStates", () => {
  it("follows a classic Season from the original Tribes through a Swap and the Merge to the Finalists", () => {
    const dataset = validatedDatasetFrom(createBaseDatasetFixture().toFiles());
    const derived = deriveDataset(dataset);
    const season1 = at(derived.seasons, 0);

    expect(season1.episodeGameStates).toEqual(deriveSeasonGameStates(at(dataset.seasons, 0)));

    // Zara is voted out in Episode 1, Eli medevacs in Episode 2, Devon is voted out in Episode 3.
    // Alice's move to Tide starts in the Swap's own start Episode, so it wins over her Phase-start
    // membership on Coral.
    expect(summarizeGameStates(season1, season1.episodeGameStates)).toEqual([
      {
        episode: 1,
        phase: 1,
        inGame: [
          "Alice Chen@Coral",
          "Bob Ortiz@Coral",
          "Cara Patel@Reef",
          "Devon Brooks@Reef",
          "Eli Vance@Reef",
        ],
      },
      {
        episode: 2,
        phase: 2,
        inGame: ["Cara Patel@Coral", "Alice Chen@Tide", "Bob Ortiz@Tide", "Devon Brooks@Tide"],
      },
      { episode: 3, phase: 3, inGame: ["Alice Chen@Atoll", "Bob Ortiz@Atoll", "Cara Patel@Atoll"] },
      { episode: 4, phase: 3, inGame: ["Alice Chen@Atoll", "Bob Ortiz@Atoll", "Cara Patel@Atoll"] },
    ]);

    const finalistIds = season1.appearances
      .filter((appearance) => appearance.isFinalist)
      .map((appearance) => appearance.id);

    expect(
      season1.episodeGameStates
        .at(-1)
        ?.inGame.map((entry) => entry.appearanceId)
        .toSorted(),
    ).toEqual(finalistIds.toSorted());
  });

  it("derives every aired Episode of an airing Season with no Final Tribal Council", () => {
    const derived = deriveDataset(validatedDatasetFrom(createBaseDatasetFixture().toFiles()));
    const season2 = at(derived.seasons, 1);

    expect(summarizeGameStates(season2, season2.episodeGameStates)).toEqual([
      {
        episode: 1,
        phase: 1,
        inGame: ["Alice Chen@North", "Owen Reed@North", "Nadia Park@South", "Priya Nair@South"],
      },
      { episode: 2, phase: 1, inGame: ["Alice Chen@North", "Nadia Park@South"] },
    ]);
  });

  it("keeps a Redemption Island castaway out until their Return and out again after a second vote-out", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    const ep2 = scenario.episode();
    const ep3 = scenario.episode();
    const ep4 = scenario.episode();
    const ep5 = scenario.episode();
    const tribe = scenario.tribe("Ometepe");
    const original = scenario.phase("original", ep1);
    const matt = scenario.appearance("Matt");
    const kristina = scenario.appearance("Kristina");
    const rob = scenario.appearance("Rob");

    for (const appearance of [matt, kristina, rob]) {
      scenario.member(appearance, original, tribe);
    }

    scenario.exit(matt, ep1);
    scenario.exit(kristina, ep2);
    scenario.exit(kristina, ep3, "duel");
    scenario.returnTo(matt, ep4, "duel");
    scenario.exit(matt, ep5);
    scenario.exit(matt, ep5, "duel");

    expect(summarize(scenario.build())).toEqual([
      { episode: 1, phase: 1, inGame: ["Kristina@Ometepe", "Rob@Ometepe"] },
      { episode: 2, phase: 1, inGame: ["Rob@Ometepe"] },
      { episode: 3, phase: 1, inGame: ["Rob@Ometepe"] },
      { episode: 4, phase: 1, inGame: ["Matt@Ometepe", "Rob@Ometepe"] },
      { episode: 5, phase: 1, inGame: ["Rob@Ometepe"] },
    ]);
  });

  it("keeps Edge of Extinction castaways out until one Returns, and those who lose the return challenge out", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    const ep2 = scenario.episode();
    const ep3 = scenario.episode();
    const ep4 = scenario.episode();
    const original = scenario.phase("original", ep1);
    const merged = scenario.phase("merged", ep4);
    const manu = scenario.tribe("Manu");
    const vata = scenario.tribe("Vata");
    const chris = scenario.appearance("Chris");
    const reem = scenario.appearance("Reem");
    const keith = scenario.appearance("Keith");
    const rick = scenario.appearance("Rick");

    for (const appearance of [chris, reem, keith, rick]) {
      scenario.member(appearance, original, manu);
    }

    scenario.member(chris, merged, vata);
    scenario.member(rick, merged, vata);
    scenario.exit(reem, ep1);
    scenario.exit(keith, ep2);
    scenario.exit(chris, ep3);
    scenario.returnTo(chris, ep4, "return_challenge");
    scenario.exit(reem, ep4, "return_challenge");
    scenario.exit(keith, ep4, "return_challenge");

    expect(summarize(scenario.build())).toEqual([
      { episode: 1, phase: 1, inGame: ["Chris@Manu", "Keith@Manu", "Rick@Manu"] },
      { episode: 2, phase: 1, inGame: ["Chris@Manu", "Rick@Manu"] },
      { episode: 3, phase: 1, inGame: ["Rick@Manu"] },
      { episode: 4, phase: 2, inGame: ["Chris@Vata", "Rick@Vata"] },
    ]);
  });

  it("counts an Exit and Return in the same Episode by shared order", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    const ep2 = scenario.episode();
    const original = scenario.phase("original", ep1);
    const galang = scenario.tribe("Galang");
    const tadhana = scenario.tribe("Tadhana");
    const lauraB = scenario.appearance("Laura B.");
    const rupert = scenario.appearance("Rupert");
    const colton = scenario.appearance("Colton");

    scenario.member(lauraB, original, tadhana);
    scenario.member(lauraB, original, galang, ep1);
    scenario.member(rupert, original, galang);
    scenario.member(colton, original, tadhana);

    // Laura B. is voted out and takes Rupert's place on Day 1; Colton comes back and leaves again
    // within Episode 2, so he is out at the end of both Episodes.
    scenario.exit(lauraB, ep1);
    scenario.returnTo(lauraB, ep1, "switched");
    scenario.exit(rupert, ep1, "switched");
    scenario.exit(colton, ep1);
    scenario.returnTo(colton, ep2, "duel");
    scenario.exit(colton, ep2, "quit");

    expect(summarize(scenario.build())).toEqual([
      { episode: 1, phase: 1, inGame: ["Laura B.@Galang"] },
      { episode: 2, phase: 1, inGame: ["Laura B.@Galang"] },
    ]);
  });

  it("moves an Appearance to a new Tribe within a Phase from its start Episode", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    const ep2 = scenario.episode();
    const ep3 = scenario.episode();
    const original = scenario.phase("original", ep1);
    const swap = scenario.phase("swap", ep2);
    const aitutaki = scenario.tribe("Aitutaki");
    const rarotonga = scenario.tribe("Rarotonga");
    const candice = scenario.appearance("Candice");
    const ozzy = scenario.appearance("Ozzy");

    scenario.member(candice, original, aitutaki);
    scenario.member(ozzy, original, aitutaki);
    scenario.member(candice, swap, aitutaki);
    scenario.member(ozzy, swap, aitutaki);
    scenario.member(candice, swap, rarotonga, ep3);

    expect(summarize(scenario.build())).toEqual([
      { episode: 1, phase: 1, inGame: ["Candice@Aitutaki", "Ozzy@Aitutaki"] },
      { episode: 2, phase: 2, inGame: ["Candice@Aitutaki", "Ozzy@Aitutaki"] },
      { episode: 3, phase: 2, inGame: ["Ozzy@Aitutaki", "Candice@Rarotonga"] },
    ]);
  });

  it("keeps a late joiner in the game with no Tribe until their membership starts", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    const ep2 = scenario.episode();
    const ep3 = scenario.episode();
    const original = scenario.phase("original", ep1);
    const swap = scenario.phase("swap", ep2);
    const casaya = scenario.tribe("Casaya");
    const bruce = scenario.appearance("Bruce");
    const cirie = scenario.appearance("Cirie");

    scenario.member(bruce, original, casaya);
    scenario.member(cirie, original, casaya);
    scenario.member(cirie, swap, casaya);
    scenario.member(bruce, swap, casaya, ep3);

    expect(summarize(scenario.build())).toEqual([
      { episode: 1, phase: 1, inGame: ["Bruce@Casaya", "Cirie@Casaya"] },
      { episode: 2, phase: 2, inGame: ["Cirie@Casaya", "Bruce@-"] },
      { episode: 3, phase: 2, inGame: ["Bruce@Casaya", "Cirie@Casaya"] },
    ]);
  });

  it("puts Earn the Merge castaways in the merged Phase with no Tribe until they join it", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    const ep2 = scenario.episode();
    const ep3 = scenario.episode();
    const original = scenario.phase("original", ep1);
    const merged = scenario.phase("merged", ep2);
    const ratu = scenario.tribe("Ratu");
    const vaVa = scenario.tribe("Va Va");
    const carolyn = scenario.appearance("Carolyn");
    const josh = scenario.appearance("Josh");
    const yamYam = scenario.appearance("Yam Yam");

    for (const appearance of [carolyn, josh, yamYam]) {
      scenario.member(appearance, original, ratu);
    }

    scenario.member(carolyn, merged, vaVa, ep3);
    scenario.member(yamYam, merged, vaVa, ep3);
    scenario.exit(josh, ep3);

    expect(summarize(scenario.build())).toEqual([
      { episode: 1, phase: 1, inGame: ["Carolyn@Ratu", "Josh@Ratu", "Yam Yam@Ratu"] },
      { episode: 2, phase: 2, inGame: ["Carolyn@-", "Josh@-", "Yam Yam@-"] },
      { episode: 3, phase: 2, inGame: ["Carolyn@Va Va", "Yam Yam@Va Va"] },
    ]);
  });

  it("reaches the merged Phase by absorption on the surviving Tribe", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    const ep2 = scenario.episode();
    const original = scenario.phase("original", ep1);
    const merged = scenario.phase("merged", ep2);
    const koror = scenario.tribe("Koror");
    const ulong = scenario.tribe("Ulong");
    const tom = scenario.appearance("Tom");
    const stephenie = scenario.appearance("Stephenie");

    scenario.member(tom, original, koror);
    scenario.member(stephenie, original, ulong);
    scenario.member(tom, merged, koror);
    scenario.member(stephenie, merged, koror);

    expect(summarize(scenario.build())).toEqual([
      { episode: 1, phase: 1, inGame: ["Tom@Koror", "Stephenie@Ulong"] },
      { episode: 2, phase: 2, inGame: ["Stephenie@Koror", "Tom@Koror"] },
    ]);
  });

  it("leaves unpicked castaways out after Episode 1 and an unassigned one in the game with no Tribe", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    scenario.episode();
    const original = scenario.phase("original", ep1);
    const koror = scenario.tribe("Koror");
    const willard = scenario.appearance("Willard");
    const jonathan = scenario.appearance("Jonathan");
    const wanda = scenario.appearance("Wanda");
    scenario.appearance("Zeke");

    scenario.member(willard, original, koror);
    scenario.exit(jonathan, ep1, "unpicked");
    scenario.exit(wanda, ep1, "unpicked");

    expect(summarize(scenario.build())).toEqual([
      { episode: 1, phase: 1, inGame: ["Willard@Koror", "Zeke@-"] },
      { episode: 2, phase: 1, inGame: ["Willard@Koror", "Zeke@-"] },
    ]);
  });

  it("repeats the previous Episode's Game State in a Recap Episode", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    const ep2 = scenario.episode();
    const recap = scenario.episode("recap");
    const ep4 = scenario.episode();
    const original = scenario.phase("original", ep1);
    const swap = scenario.phase("swap", ep4);
    const north = scenario.tribe("North");
    const south = scenario.tribe("South");
    const ana = scenario.appearance("Ana");
    const ben = scenario.appearance("Ben");
    const cal = scenario.appearance("Cal");

    for (const appearance of [ana, ben, cal]) {
      scenario.member(appearance, original, north);
      scenario.member(appearance, swap, south);
    }

    scenario.exit(cal, ep2);

    const gameStates = deriveSeasonGameStates(scenario.build());
    const previous = at(gameStates, 1);
    const recapState = at(gameStates, 2);

    expect(recapState.episodeId).toBe(recap);
    expect(recapState.phaseId).toBe(previous.phaseId);
    expect(recapState.inGame).toEqual(previous.inGame);
    expect(at(gameStates, 3).phaseId).toBe(swap);
  });

  it("counts a tied council's Exit in the next Episode, where it airs", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    const ep2 = scenario.episode();
    const original = scenario.phase("original", ep1);
    const gitanos = scenario.tribe("Gitanos");
    const aras = scenario.appearance("Aras");
    const cirie = scenario.appearance("Cirie");
    const danielle = scenario.appearance("Danielle");
    const terry = scenario.appearance("Terry");

    for (const appearance of [aras, cirie, danielle, terry]) {
      scenario.member(appearance, original, gitanos);
    }

    // The final four's vote ties in Episode 1; the tiebreaker that sends Cirie out airs in Episode 2.
    const council = scenario.council(ep1, [gitanos]);
    scenario.exit(cirie, ep2, "fire_making", council);

    expect(summarize(scenario.build())).toEqual([
      {
        episode: 1,
        phase: 1,
        inGame: ["Aras@Gitanos", "Cirie@Gitanos", "Danielle@Gitanos", "Terry@Gitanos"],
      },
      { episode: 2, phase: 1, inGame: ["Aras@Gitanos", "Danielle@Gitanos", "Terry@Gitanos"] },
    ]);
  });

  it("orders Episodes by number and each Game State by Tribe name, billed name, then Appearance id", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    const ep2 = scenario.episode();
    const ep3 = scenario.episode();
    const original = scenario.phase("original", ep1);
    const zulu = scenario.tribe("Zulu");
    const alpha = scenario.tribe("Alpha");
    const firstSam = scenario.appearance("Sam");
    const secondSam = scenario.appearance("Sam");
    const amy = scenario.appearance("Amy");
    const zed = scenario.appearance("Zed");
    const ned = scenario.appearance("Ned");

    scenario.member(zed, original, alpha);
    scenario.member(secondSam, original, zulu);
    scenario.member(firstSam, original, zulu);
    scenario.member(amy, original, zulu);

    const gameStates = deriveSeasonGameStates(scenario.build({ reverseEpisodes: true }));

    expect(gameStates.map((gameState) => gameState.episodeId)).toEqual([ep1, ep2, ep3]);
    expect(at(gameStates, 0).inGame).toEqual([
      { appearanceId: zed, tribeId: alpha },
      { appearanceId: amy, tribeId: zulu },
      { appearanceId: firstSam, tribeId: zulu },
      { appearanceId: secondSam, tribeId: zulu },
      { appearanceId: ned, tribeId: null },
    ]);
  });

  it("uses the Phase with the latest start Episode, then the highest ordinal", () => {
    const scenario = gameStateScenario();
    const ep1 = scenario.episode();
    const ep2 = scenario.episode();
    scenario.episode();
    const original = scenario.phase("original", ep1);
    scenario.phase("swap", ep2);
    const laterSwap = scenario.phase("swap", ep2);
    scenario.appearance("Ana");

    const gameStates = deriveSeasonGameStates(scenario.build());

    expect(gameStates.map((gameState) => gameState.phaseId)).toEqual([
      original,
      laterSwap,
      laterSwap,
    ]);
  });
});
