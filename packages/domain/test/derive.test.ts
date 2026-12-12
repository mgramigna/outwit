import { describe, expect, it } from "@effect/vitest";
import { Result } from "effect";
import { deriveDataset, foldForSearch, validateDataset, type Dataset } from "../src/index.ts";
import { at, createBaseDatasetFixture, makeId } from "./fixtures.ts";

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
