import { describe, expect, it } from "@effect/vitest";
import { Result } from "effect";
import {
  castawaysJsonSchema,
  deriveSeasonGameStates,
  ExitKind,
  ReturnKind,
  seasonJsonSchema,
  validateDataset,
  type DatasetViolation,
  type RawDatasetFile,
} from "../src/index.ts";
import {
  at,
  createBaseDatasetFixture,
  makeId,
  type MutableFinalTribalCouncil,
} from "./fixtures.ts";

function expectViolations(files: ReadonlyArray<RawDatasetFile>): ReadonlyArray<DatasetViolation> {
  const result = validateDataset(files);

  expect(Result.isFailure(result)).toBe(true);

  if (Result.isSuccess(result)) {
    return [];
  }

  return result.failure.violations;
}

function requireFtc(ftc: MutableFinalTribalCouncil | null): MutableFinalTribalCouncil {
  if (ftc === null) {
    throw new Error("Expected Final Tribal Council in fixture");
  }

  return ftc;
}

describe("validateDataset", () => {
  it("accepts a valid multi-season dataset, strips $schema, and sorts seasons by number", () => {
    const fixture = createBaseDatasetFixture();
    const result = validateDataset(fixture.toFiles());

    expect(Result.isSuccess(result)).toBe(true);

    if (Result.isFailure(result)) {
      return;
    }

    expect(result.success.seasons.map((season) => season.number)).toEqual([1, 2]);
    expect(result.success.seasons[0]).not.toHaveProperty("$schema");
    expect(result.success.seasons[1]?.title).toBeNull();
    expect(result.success.castaways).toHaveLength(9);
  });

  it("accepts a valid empty dataset with no Castaways and no Seasons", () => {
    const result = validateDataset([
      {
        path: "castaways.json",
        content: {
          $schema: "./schema/castaways.schema.json",
          castaways: [],
        },
      },
    ]);

    expect(Result.isSuccess(result)).toBe(true);

    if (Result.isFailure(result)) {
      return;
    }

    expect(result.success).toEqual({ castaways: [], seasons: [] });
  });

  describe("files and schema decoding", () => {
    it("reports missing castaways.json at path castaways.json", () => {
      const fixture = createBaseDatasetFixture();
      const violations = expectViolations([{ path: "seasons/1.json", content: fixture.season1 }]);

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "castaways.json",
          message: expect.stringContaining("Missing required file"),
        }),
      );
    });

    it("reports duplicate castaways.json files", () => {
      const fixture = createBaseDatasetFixture();

      const violations = expectViolations([
        ...fixture.toFiles(),
        { path: "castaways.json", content: fixture.castawaysFile },
      ]);

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "castaways.json",
          message: expect.stringContaining("Duplicate file"),
        }),
      );
    });

    it("reports a bad ID prefix with its field path", () => {
      const fixture = createBaseDatasetFixture();

      fixture.season1.id = "cst_01M9BT4N54Y11B9EKFDRC461MT";

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › id",
          message: expect.stringContaining("szn_"),
        }),
      );
    });

    it("reports file-number mismatch and duplicate season numbers", () => {
      const fixture = createBaseDatasetFixture();

      fixture.season2.number = 1;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › number",
          message: expect.stringContaining("does not match file path"),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › number",
          message: expect.stringContaining("Duplicate season number 1"),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › number",
          message: expect.stringContaining("Duplicate season number 1"),
        }),
      );
    });

    it("reports non-object root content at the file path", () => {
      const violations = expectViolations([
        { path: "castaways.json", content: { castaways: [] } },
        { path: "seasons/1.json", content: "not an object" },
      ]);

      expect(violations[0]?.path).toBe("seasons/1.json");
    });

    it("collects schema and cross-row violations across multiple files in a single pass", () => {
      const fixture = createBaseDatasetFixture();

      // Schema errors in season 1
      const badSeason1 = {
        ...fixture.season1,
        id: "cst_01M9BT4N54Y11B9EKFDRC461MT",
        number: 0,
        premiereDate: "not-a-date",
        unexpectedField: true,
      };

      // Cross-row errors in castaways.json + season 2
      fixture.castawaysFile.castaways.push({
        id: makeId("cst", 999),
        name: "Orphan Player",
        birthDate: null,
        wikiPageId: 10999,
      });

      const exitedInTc1 = at(fixture.season2.appearances, 2).id;

      at(at(fixture.season2.tribalCouncils, 1).votes, 0).targetIds = [exitedInTc1];

      const violations = expectViolations([
        { path: "castaways.json", content: fixture.castawaysFile },
        { path: "seasons/1.json", content: badSeason1 },
        { path: "seasons/2.json", content: fixture.season2 },
        { path: "seasons/not-a-number.json", content: fixture.season2 },
        { path: "other.json", content: {} },
      ]);

      const paths = violations.map((violation) => violation.path);

      expect(paths).toContain("seasons/1.json › id");
      expect(paths).toContain("seasons/1.json › number");
      expect(paths).toContain("seasons/1.json › premiereDate");
      expect(paths).toContain("seasons/1.json › unexpectedField");
      expect(paths).toContain("seasons/2.json › tribalCouncils[1].votes[0].targetIds[0]");
      expect(paths).toContain("castaways.json › castaways[9].id");
      expect(paths).toContain("seasons/not-a-number.json");
      expect(paths).toContain("other.json");
    });
  });

  describe("identity rules", () => {
    it("reports duplicate IDs across castaways, seasons, and nested entities", () => {
      const fixture = createBaseDatasetFixture();
      const duplicateCastawayId = at(fixture.castawaysFile.castaways, 0).id;

      at(fixture.castawaysFile.castaways, 1).id = duplicateCastawayId;

      const duplicateVoteId = at(at(fixture.season1.tribalCouncils, 0).votes, 0).id;

      at(at(fixture.season2.tribalCouncils, 0).votes, 0).id = duplicateVoteId;

      const duplicateSeasonId = fixture.season1.id;

      fixture.season2.id = duplicateSeasonId;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "castaways.json › castaways[0].id",
          message: expect.stringContaining(duplicateCastawayId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "castaways.json › castaways[1].id",
          message: expect.stringContaining(duplicateCastawayId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › id",
          message: expect.stringContaining(duplicateSeasonId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › id",
          message: expect.stringContaining(duplicateSeasonId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].votes[0].id",
          message: expect.stringContaining(duplicateVoteId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › tribalCouncils[0].votes[0].id",
          message: expect.stringContaining(duplicateVoteId),
        }),
      );
    });

    it("reports unresolved references including cross-season references", () => {
      const fixture = createBaseDatasetFixture();
      const unknownCastaway = makeId("cst", 888);
      const unknownTribe = makeId("trb", 888);
      const unknownCouncil = makeId("tc", 888);
      const season1EpisodeId = at(fixture.season1.episodes, 0).id;
      const season1AppearanceId = at(fixture.season1.appearances, 0).id;
      const season2AppearanceId = at(fixture.season2.appearances, 0).id;

      at(fixture.season2.appearances, 1).castawayId = unknownCastaway;
      at(fixture.season2.tribalCouncils, 0).episodeId = season1EpisodeId;
      at(at(fixture.season2.tribalCouncils, 0).votes, 0).targetIds = [season1AppearanceId];
      at(fixture.season2.tribeMemberships, 0).tribeId = unknownTribe;
      at(fixture.season2.exits, 0).tribalCouncilId = unknownCouncil;
      at(requireFtc(fixture.season1.finalTribalCouncil).juryVotes, 0).jurorId = season2AppearanceId;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › appearances[1].castawayId",
          message: expect.stringContaining(unknownCastaway),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › tribalCouncils[0].episodeId",
          message: expect.stringContaining(season1EpisodeId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › tribalCouncils[0].votes[0].targetIds[0]",
          message: expect.stringContaining(season1AppearanceId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › tribeMemberships[0].tribeId",
          message: expect.stringContaining(unknownTribe),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › exits[0].tribalCouncilId",
          message: expect.stringContaining(unknownCouncil),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › finalTribalCouncil.juryVotes[0].jurorId",
          message: expect.stringContaining(season2AppearanceId),
        }),
      );
    });

    it("reports duplicate Appearance per (Season, Castaway)", () => {
      const fixture = createBaseDatasetFixture();
      const duplicateCastawayId = at(fixture.season2.appearances, 0).castawayId;

      at(fixture.season2.appearances, 1).castawayId = duplicateCastawayId;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › appearances[0].castawayId",
          message: expect.stringContaining(duplicateCastawayId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › appearances[1].castawayId",
          message: expect.stringContaining(duplicateCastawayId),
        }),
      );
    });

    it("reports duplicate Tribe name within a Season", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season1.tribes, 1).name = "Coral";

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribes[0].name",
          message: expect.stringContaining("Coral"),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribes[1].name",
          message: expect.stringContaining("Coral"),
        }),
      );
    });

    it("allows several Exits for one Appearance when the sequence fits ADR 0006", () => {
      const fixture = createBaseDatasetFixture();
      const zaraId = at(fixture.season1.appearances, 5).id; // Exit 1 (order 1, Ep 1, TC 1)
      const ep2Id = at(fixture.season1.episodes, 1).id;

      // Shift orders >= 2 up by 1 to make room for Zara's RI duel loss at order 2 in Ep 2.
      for (const exit of fixture.season1.exits) {
        if (exit.order >= 2) {
          exit.order += 1;
        }
      }

      fixture.season1.exits.push({
        id: makeId("ext", 950),
        appearanceId: zaraId,
        order: 2,
        kind: "duel",
        episodeId: ep2Id,
        day: 5,
        tribalCouncilId: null,
      });

      const result = validateDataset(fixture.toFiles());

      expect(Result.isSuccess(result)).toBe(true);
    });

    it("reports duplicate Jury Vote per Juror", () => {
      const fixture = createBaseDatasetFixture();
      const ftc = requireFtc(fixture.season1.finalTribalCouncil);
      const jurorId = at(ftc.juryVotes, 0).jurorId;

      at(ftc.juryVotes, 1).jurorId = jurorId;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › finalTribalCouncil.juryVotes[0].jurorId",
          message: expect.stringContaining(jurorId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › finalTribalCouncil.juryVotes[1].jurorId",
          message: expect.stringContaining(jurorId),
        }),
      );
    });

    it("reports duplicate tribeIds on a Tribal Council", () => {
      const fixture = createBaseDatasetFixture();
      const council = at(fixture.season1.tribalCouncils, 0);
      const tribeId = at(council.tribeIds, 0);

      council.tribeIds.push(tribeId);

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].tribeIds[0]",
          message: expect.stringContaining(tribeId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].tribeIds[1]",
          message: expect.stringContaining(tribeId),
        }),
      );
    });
  });

  describe("episode rules", () => {
    it("reports gaps in Episode numbers", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season1.episodes, 3).number = 5;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › episodes",
          message: expect.stringContaining("missing: 4"),
        }),
      );
    });

    it("rejects removed unsourced Day fields on Episode, Phase, and TribeMembership", () => {
      const fixture = createBaseDatasetFixture();

      Object.assign(at(fixture.season1.episodes, 0), { firstDay: 1, lastDay: 3 });
      Object.assign(at(fixture.season1.phases, 0), { startDay: 1 });
      Object.assign(at(fixture.season1.tribeMemberships, 0), { startDay: 1 });

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({ path: "seasons/1.json › episodes[0].firstDay" }),
      );
      expect(violations).toContainEqual(
        expect.objectContaining({ path: "seasons/1.json › episodes[0].lastDay" }),
      );
      expect(violations).toContainEqual(
        expect.objectContaining({ path: "seasons/1.json › phases[0].startDay" }),
      );
      expect(violations).toContainEqual(
        expect.objectContaining({ path: "seasons/1.json › tribeMemberships[0].startDay" }),
      );
    });

    it("accepts a mid-season recap Episode with no game events in contiguous 1…n numbering", () => {
      const fixture = createBaseDatasetFixture();
      const recapId = makeId("epi", 199);

      // Insert a mid-season recap as Episode 3 and shift Episodes 3 and 4 to 4 and 5.
      at(fixture.season1.episodes, 2).number = 4;
      at(fixture.season1.episodes, 3).number = 5;
      fixture.season1.episodes.splice(2, 0, {
        id: recapId,
        number: 3,
        kind: "recap",
        title: "Closer Look",
        airDate: "2024-09-29",
      });

      const result = validateDataset(fixture.toFiles());

      expect(Result.isSuccess(result)).toBe(true);
    });

    it("rejects missing or unknown Episode kind with field path", () => {
      const fixture = createBaseDatasetFixture();
      const [first, second, ...rest] = fixture.season1.episodes;

      if (first === undefined || second === undefined) {
        throw new Error("Expected at least two episodes in fixture");
      }

      const seasonWithBadKinds = {
        ...fixture.season1,
        episodes: [
          { id: first.id, number: first.number, title: first.title, airDate: first.airDate },
          { ...second, kind: "reunion" },
          ...rest,
        ],
      };

      const violations = expectViolations([
        { path: "castaways.json", content: fixture.castawaysFile },
        { path: "seasons/1.json", content: seasonWithBadKinds },
        { path: "seasons/2.json", content: fixture.season2 },
      ]);

      expect(violations).toContainEqual(
        expect.objectContaining({ path: "seasons/1.json › episodes[0].kind" }),
      );
      expect(violations).toContainEqual(
        expect.objectContaining({ path: "seasons/1.json › episodes[1].kind" }),
      );
    });

    it("rejects a recap Episode referenced by a Tribal Council, Exit, Final Tribal Council, Phase start, or Tribe Membership start", () => {
      const fixture = createBaseDatasetFixture();

      // Ep 1: Phase 1 start, TC 1, Exit 1
      // Ep 2: Phase 2 start, Tribe Membership within-phase move start, Exit 2
      // Ep 4: Final Tribal Council
      at(fixture.season1.episodes, 0).kind = "recap";
      at(fixture.season1.episodes, 1).kind = "recap";
      at(fixture.season1.episodes, 3).kind = "recap";

      const moveIndex = fixture.season1.tribeMemberships.findIndex(
        (m) => m.startEpisodeId !== null,
      );

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › phases[0].startEpisodeId",
          message: expect.stringContaining("recap Episode 1"),
        }),
      );
      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › phases[1].startEpisodeId",
          message: expect.stringContaining("recap Episode 2"),
        }),
      );
      expect(violations).toContainEqual(
        expect.objectContaining({
          path: `seasons/1.json › tribeMemberships[${moveIndex}].startEpisodeId`,
          message: expect.stringContaining("recap Episode 2"),
        }),
      );
      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].episodeId",
          message: expect.stringContaining("recap Episode 1"),
        }),
      );
      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › exits[0].episodeId",
          message: expect.stringContaining("recap Episode 1"),
        }),
      );
      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › exits[1].episodeId",
          message: expect.stringContaining("recap Episode 2"),
        }),
      );
      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › finalTribalCouncil.episodeId",
          message: expect.stringContaining("recap Episode 4"),
        }),
      );
    });
  });

  describe("phase rules", () => {
    it("reports gaps in Phase ordinals", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season1.phases, 2).ordinal = 4;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › phases",
          message: expect.stringContaining("missing: 3"),
        }),
      );
    });

    it("reports when ordinal-1 Phase is not original or does not start at Episode 1", () => {
      const fixture = createBaseDatasetFixture();
      const firstPhase = at(fixture.season2.phases, 0);

      firstPhase.kind = "swap";
      firstPhase.startEpisodeId = at(fixture.season2.episodes, 1).id;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › phases[0].kind",
          message: expect.stringContaining('must have kind "original"'),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › phases[0].startEpisodeId",
          message: expect.stringContaining("must start at Episode 1"),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › phases",
          message: expect.stringContaining('must have an "original" Phase'),
        }),
      );
    });

    it("reports multiple original Phases", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season1.phases, 1).kind = "original";

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › phases[1].kind",
          message: expect.stringContaining('exactly one "original" Phase'),
        }),
      );
    });

    it("reports Phase start Episodes that do not strictly increase with ordinal", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season1.phases, 2).startEpisodeId = at(fixture.season1.episodes, 1).id;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › phases[2].startEpisodeId",
          message: expect.stringContaining("must be after Phase 2 start Episode (2)"),
        }),
      );
    });

    it("reports merged Phase that is not last and multiple merged Phases", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season1.phases, 1).kind = "merged";

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › phases[1].kind",
          message: expect.stringContaining('at most one "merged" Phase'),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › phases[1].kind",
          message: expect.stringContaining("must be the last Phase"),
        }),
      );
    });

    it("reports merged Phase whose memberships do not use exactly one Tribe", () => {
      const fixture = createBaseDatasetFixture();
      const coralTribeId = at(fixture.season1.tribes, 0).id;
      const mergedPhaseId = at(fixture.season1.phases, 2).id;

      const mergedMembership = fixture.season1.tribeMemberships.find(
        (m) => m.phaseId === mergedPhaseId,
      );

      if (mergedMembership === undefined) {
        throw new Error("Expected merged phase membership");
      }

      mergedMembership.tribeId = coralTribeId;

      const twoTribeViolations = expectViolations(fixture.toFiles());

      expect(twoTribeViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › phases[2]",
          message: expect.stringContaining("must use exactly one Tribe (found 2"),
        }),
      );

      // Remove all merged phase memberships -> found 0
      fixture.season1.tribeMemberships = fixture.season1.tribeMemberships.filter(
        (m) => m.phaseId !== mergedPhaseId,
      );

      const zeroTribeViolations = expectViolations(fixture.toFiles());

      expect(zeroTribeViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › phases[2]",
          message: expect.stringContaining("must use exactly one Tribe (found 0)"),
        }),
      );
    });
  });

  describe("tribe membership rules", () => {
    it("reports an Appearance missing a membership in the first Phase", () => {
      const fixture = createBaseDatasetFixture();
      const missingAppearance = at(fixture.season2.appearances, 0);

      fixture.season2.tribeMemberships = fixture.season2.tribeMemberships.filter(
        (m) => m.appearanceId !== missingAppearance.id,
      );

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › appearances[0].id",
          message: expect.stringContaining(missingAppearance.id),
        }),
      );
    });

    it("reports an Appearance that merely lacks its Phase 1 membership while having later memberships", () => {
      const fixture = createBaseDatasetFixture();
      const alice = at(fixture.season1.appearances, 0);
      const firstPhaseId = at(fixture.season1.phases, 0).id;

      fixture.season1.tribeMemberships = fixture.season1.tribeMemberships.filter(
        (m) => !(m.appearanceId === alice.id && m.phaseId === firstPhaseId),
      );

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › appearances[0].id",
          message: expect.stringContaining(alice.id),
        }),
      );
    });

    it("allows an Appearance with no Tribe Memberships when it exits in Phase 1 with no Tribal Council", () => {
      const fixture = createBaseDatasetFixture();
      const unpickedCastawayId = makeId("cst", 910);
      const unpickedAppearanceId = makeId("apr", 910);
      const s1Ep1Id = at(fixture.season1.episodes, 0).id;

      fixture.castawaysFile.castaways.push({
        id: unpickedCastawayId,
        name: "Wanda Unpicked",
        birthDate: null,
        wikiPageId: 10910,
      });

      fixture.season1.appearances.push({
        id: unpickedAppearanceId,
        castawayId: unpickedCastawayId,
        billedName: "Wanda",
        age: 55,
        hometown: "Ulysses, PA",
        occupation: "English Teacher",
      });

      for (const exit of fixture.season1.exits) {
        exit.order += 1;
      }

      fixture.season1.exits.unshift({
        id: makeId("ext", 910),
        appearanceId: unpickedAppearanceId,
        order: 1,
        kind: "unpicked",
        episodeId: s1Ep1Id,
        day: 2,
        tribalCouncilId: null,
      });

      const multiPhaseResult = validateDataset(fixture.toFiles());

      expect(Result.isSuccess(multiPhaseResult)).toBe(true);

      // Also passes in a single-phase airing Season (no Phase 2 yet).
      const singlePhaseCastawayId = makeId("cst", 911);
      const singlePhaseAppearanceId = makeId("apr", 911);
      const s2Ep1Id = at(fixture.season2.episodes, 0).id;

      fixture.castawaysFile.castaways.push({
        id: singlePhaseCastawayId,
        name: "Jonathan Unpicked",
        birthDate: null,
        wikiPageId: 10911,
      });

      fixture.season2.appearances.push({
        id: singlePhaseAppearanceId,
        castawayId: singlePhaseCastawayId,
        billedName: "Jonathan",
        age: 23,
        hometown: "Dallas, TX",
        occupation: "Sales",
      });

      for (const exit of fixture.season2.exits) {
        exit.order += 1;
      }

      fixture.season2.exits.unshift({
        id: makeId("ext", 911),
        appearanceId: singlePhaseAppearanceId,
        order: 1,
        kind: "unpicked",
        episodeId: s2Ep1Id,
        day: 2,
        tribalCouncilId: null,
      });

      const singlePhaseResult = validateDataset(fixture.toFiles());

      expect(Result.isSuccess(singlePhaseResult)).toBe(true);
    });

    it("rejects an Appearance with no Tribe Memberships whose Phase 1 Exit has a Tribal Council", () => {
      const fixture = createBaseDatasetFixture();
      // Zara exited in Phase 1 (Ep 1) at TC 1.
      const zara = at(fixture.season1.appearances, 5);

      fixture.season1.tribeMemberships = fixture.season1.tribeMemberships.filter(
        (m) => m.appearanceId !== zara.id,
      );

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › appearances[5].id",
          message: expect.stringContaining(zara.id),
        }),
      );
    });

    it("rejects an Appearance with no Tribe Memberships whose non-council Exit is in Phase 2", () => {
      const fixture = createBaseDatasetFixture();
      // Eli was medevac'd with no Tribal Council in Ep 2, which starts Phase 2.
      const eli = at(fixture.season1.appearances, 4);

      fixture.season1.tribeMemberships = fixture.season1.tribeMemberships.filter(
        (m) => m.appearanceId !== eli.id,
      );

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › appearances[4].id",
          message: expect.stringContaining(eli.id),
        }),
      );
    });

    it("reports a membership starting after its Appearance's Exit by Episode", () => {
      const fixture = createBaseDatasetFixture();
      const zaraId = at(fixture.season1.appearances, 5).id; // exited in Ep 1
      const swapPhaseId = at(fixture.season1.phases, 1).id; // starts Ep 2
      const coralTribeId = at(fixture.season1.tribes, 0).id;

      fixture.season1.tribeMemberships.push({
        id: makeId("mbr", 901),
        appearanceId: zaraId,
        phaseId: swapPhaseId,
        tribeId: coralTribeId,
        startEpisodeId: null,
      });

      const membershipIndex = fixture.season1.tribeMemberships.length - 1;
      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: `seasons/1.json › tribeMemberships[${membershipIndex}].phaseId`,
          message: expect.stringContaining("starts at Episode 2, after its Exit in Episode 1"),
        }),
      );
    });

    it("reports a membership with startEpisodeId after its Appearance's Exit Episode", () => {
      const fixture = createBaseDatasetFixture();
      const zaraId = at(fixture.season1.appearances, 5).id; // exited in Ep 1
      const swapPhaseId = at(fixture.season1.phases, 1).id; // starts Ep 2
      const coralTribeId = at(fixture.season1.tribes, 0).id;
      const ep2Id = at(fixture.season1.episodes, 1).id;

      fixture.season1.tribeMemberships.push({
        id: makeId("mbr", 902),
        appearanceId: zaraId,
        phaseId: swapPhaseId,
        tribeId: coralTribeId,
        startEpisodeId: ep2Id,
      });

      const membershipIndex = fixture.season1.tribeMemberships.length - 1;
      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: `seasons/1.json › tribeMemberships[${membershipIndex}].startEpisodeId`,
          message: expect.stringContaining("starts at Episode 2, after its Exit in Episode 1"),
        }),
      );
    });

    it("allows a membership starting in the same Episode as its Appearance's Exit", () => {
      const fixture = createBaseDatasetFixture();
      const eliId = at(fixture.season1.appearances, 4).id; // exited in Ep 2
      const swapPhaseId = at(fixture.season1.phases, 1).id; // Ep 2
      const coralTribeId = at(fixture.season1.tribes, 0).id;
      const ep2Id = at(fixture.season1.episodes, 1).id;

      fixture.season1.tribeMemberships.push({
        id: makeId("mbr", 903),
        appearanceId: eliId,
        phaseId: swapPhaseId,
        tribeId: coralTribeId,
        startEpisodeId: ep2Id,
      });

      const result = validateDataset(fixture.toFiles());

      expect(Result.isSuccess(result)).toBe(true);
    });

    it("allows a single Phase 1 membership with a non-null startEpisodeId for a late join", () => {
      const fixture = createBaseDatasetFixture();
      const ep2Id = at(fixture.season2.episodes, 1).id;

      // Season 2 has only Phase 1 (Ep 1..Ep 2), so starting in Ep 2 is a late join (e.g. from Exile).
      at(fixture.season2.tribeMemberships, 0).startEpisodeId = ep2Id;

      const result = validateDataset(fixture.toFiles());

      expect(Result.isSuccess(result)).toBe(true);
    });

    it("reports a within-Phase move starting outside its Phase bounds", () => {
      const fixture = createBaseDatasetFixture();
      const ep1Id = at(fixture.season1.episodes, 0).id;
      const ep3Id = at(fixture.season1.episodes, 2).id;

      // Move in Phase 2 (Ep 2..before Ep 3): set to Ep 1 (too early)
      const moveIndex = fixture.season1.tribeMemberships.findIndex(
        (m) => m.startEpisodeId !== null,
      );

      at(fixture.season1.tribeMemberships, moveIndex).startEpisodeId = ep1Id;

      const earlyViolations = expectViolations(fixture.toFiles());

      expect(earlyViolations).toContainEqual(
        expect.objectContaining({
          path: `seasons/1.json › tribeMemberships[${moveIndex}].startEpisodeId`,
          message: expect.stringContaining("before Phase 2 start Episode 2"),
        }),
      );

      // Set to Ep 3 (at/after next Phase 3 start Episode 3)
      at(fixture.season1.tribeMemberships, moveIndex).startEpisodeId = ep3Id;

      const lateViolations = expectViolations(fixture.toFiles());

      expect(lateViolations).toContainEqual(
        expect.objectContaining({
          path: `seasons/1.json › tribeMemberships[${moveIndex}].startEpisodeId`,
          message: expect.stringContaining("before Phase 3 start Episode 3"),
        }),
      );
    });

    it("reports a Tribe with no Tribe Memberships", () => {
      const fixture = createBaseDatasetFixture();
      const unusedTribeId = makeId("trb", 999);

      fixture.season2.tribes.push({
        id: unusedTribeId,
        name: "Unused",
        color: null,
      });

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › tribes[2].id",
          message: expect.stringContaining(unusedTribeId),
        }),
      );
    });
  });

  describe("tribal council and vote rules", () => {
    it("reports gaps in Tribal Council numbers", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season1.tribalCouncils, 1).number = 3;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils",
          message: expect.stringContaining("missing: 2"),
        }),
      );
    });

    it("reports a Tribal Council with no attending Tribes", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season1.tribalCouncils, 0).tribeIds = [];

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].tribeIds",
          message: expect.stringContaining("must have at least one Tribe"),
        }),
      );
    });

    it("reports a Tribal Council with no linked Exit", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season1.exits, 0).tribalCouncilId = null;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].id",
          message: expect.stringContaining("has no linked Exit"),
        }),
      );
    });

    it("reports an attending Tribe with no members in the council's active Phase", () => {
      const fixture = createBaseDatasetFixture();
      // TC 2 is in Ep 3 (Phase 3 = merged, only Atoll has members); Reef has no members in Phase 3
      const reefTribeId = at(fixture.season1.tribes, 1).id;

      at(fixture.season1.tribalCouncils, 1).tribeIds = [reefTribeId];

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[1].tribeIds[0]",
          message: expect.stringContaining("has no members in Phase 3"),
        }),
      );
    });

    it("reports gaps in Vote rounds per Tribal Council", () => {
      const fixture = createBaseDatasetFixture();

      at(at(fixture.season1.tribalCouncils, 0).votes, 3).round = 3;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].votes",
          message: expect.stringContaining("missing: 2"),
        }),
      );
    });

    it("reports a Vote cast by or targeting an Appearance that exited in an earlier Episode", () => {
      const fixture = createBaseDatasetFixture();
      const zaraId = at(fixture.season1.appearances, 5).id; // exited Ep 1
      const eliId = at(fixture.season1.appearances, 4).id; // exited Ep 2

      // TC 2 is in Ep 3
      const tc2Votes = at(fixture.season1.tribalCouncils, 1).votes;

      at(tc2Votes, 0).voterId = zaraId;
      at(tc2Votes, 1).targetIds = [eliId];

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[1].votes[0].voterId",
          message: expect.stringContaining(zaraId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[1].votes[1].targetIds[0]",
          message: expect.stringContaining(eliId),
        }),
      );
    });

    it("reports a Vote cast by an Appearance that exited at a lower-numbered council in the same Episode", () => {
      const fixture = createBaseDatasetFixture();
      // Season 2 Ep 2 has TC 1 (Owen exits) and TC 2 (Priya exits)
      const owenId = at(fixture.season2.appearances, 2).id;

      at(at(fixture.season2.tribalCouncils, 1).votes, 0).voterId = owenId;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › tribalCouncils[1].votes[0].voterId",
          message: expect.stringContaining(owenId),
        }),
      );
    });

    it("reports a Vote by an Appearance that left earlier in the same Episode without a council (camp medevac)", () => {
      const fixture = createBaseDatasetFixture();
      // Season 2 Ep 2: Exit order 1 becomes a camp medevac before TC 2 (whose Exit is order 2).
      const medevacked = at(fixture.season2.exits, 0);

      medevacked.kind = "medevac";
      medevacked.tribalCouncilId = null;
      at(at(fixture.season2.tribalCouncils, 1).votes, 0).voterId = medevacked.appearanceId;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › tribalCouncils[1].votes[0].voterId",
          message: expect.stringContaining(medevacked.appearanceId),
        }),
      );
    });

    it("does not check Vote tallies or require Votes on a fire-making Tribal Council", () => {
      const fixture = createBaseDatasetFixture();

      // Season 2 TC 2 is a fire_making exit -> empty votes allowed
      at(fixture.season2.tribalCouncils, 1).votes = [];

      // Season 1 TC 1 has votes not targeting the exited player -> tallies not checked
      const aliceId = at(fixture.season1.appearances, 0).id;

      for (const vote of at(fixture.season1.tribalCouncils, 0).votes) {
        vote.targetIds = [aliceId];
      }

      const result = validateDataset(fixture.toFiles());

      expect(Result.isSuccess(result)).toBe(true);
    });

    it("accepts Double Duo pair ballots with two distinct in-game targets (including nullified)", () => {
      const fixture = createBaseDatasetFixture();
      const aliceId = at(fixture.season1.appearances, 0).id;
      const bobId = at(fixture.season1.appearances, 1).id;
      const devonId = at(fixture.season1.appearances, 3).id;
      const tc2Votes = at(fixture.season1.tribalCouncils, 1).votes;

      at(tc2Votes, 0).targetIds = [devonId, bobId];
      at(tc2Votes, 3).targetIds = [aliceId, bobId]; // nullified: true

      const result = validateDataset(fixture.toFiles());

      expect(Result.isSuccess(result)).toBe(true);
    });

    it("rejects empty, over-long (>2), and duplicate Vote.targetIds", () => {
      const fixture = createBaseDatasetFixture();
      const aliceId = at(fixture.season1.appearances, 0).id;
      const bobId = at(fixture.season1.appearances, 1).id;
      const caraId = at(fixture.season1.appearances, 2).id;
      const tc1Votes = at(fixture.season1.tribalCouncils, 0).votes;

      at(tc1Votes, 0).targetIds = [];
      at(tc1Votes, 1).targetIds = [aliceId, bobId, caraId];
      at(tc1Votes, 2).targetIds = [aliceId, aliceId];

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].votes[0].targetIds",
          message: expect.stringContaining("at least 1"),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].votes[1].targetIds",
          message: expect.stringContaining("at most 2"),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].votes[2].targetIds",
          message: expect.stringContaining("unique"),
        }),
      );
    });

    it("checks existence, same-season membership, and attendance on the second target with its element path", () => {
      const fixture = createBaseDatasetFixture();
      const unknownAppearance = makeId("apr", 888);
      const season1AppearanceId = at(fixture.season1.appearances, 0).id;
      const s1DevonId = at(fixture.season1.appearances, 3).id;
      const s1EliId = at(fixture.season1.appearances, 4).id; // exited Ep 2 (before TC 2 in Ep 3)
      const s2OwenId = at(fixture.season2.appearances, 2).id; // exited TC 1 in Ep 2 (before TC 2 in Ep 2)
      const s2PriyaId = at(fixture.season2.appearances, 3).id;

      // Unknown target in second slot (Season 1 TC 1)
      at(at(fixture.season1.tribalCouncils, 0).votes, 0).targetIds.push(unknownAppearance);
      // Cross-season target in second slot (Season 2 TC 1)
      at(at(fixture.season2.tribalCouncils, 0).votes, 0).targetIds.push(season1AppearanceId);
      // Earlier-Episode exit in second slot (Season 1 TC 2)
      at(at(fixture.season1.tribalCouncils, 1).votes, 0).targetIds = [s1DevonId, s1EliId];
      // Earlier-same-Episode exit in second slot (Season 2 TC 2)
      at(at(fixture.season2.tribalCouncils, 1).votes, 0).targetIds = [s2PriyaId, s2OwenId];

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].votes[0].targetIds[1]",
          message: expect.stringContaining(unknownAppearance),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › tribalCouncils[0].votes[0].targetIds[1]",
          message: expect.stringContaining(season1AppearanceId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[1].votes[0].targetIds[1]",
          message: expect.stringContaining(s1EliId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › tribalCouncils[1].votes[0].targetIds[1]",
          message: expect.stringContaining(s2OwenId),
        }),
      );
    });
    it("rejects a target on a Tribe that did not attend the Tribal Council, in either slot", () => {
      const fixture = createBaseDatasetFixture();
      const coralZaraId = at(fixture.season1.appearances, 5).id;
      const reefCaraId = at(fixture.season1.appearances, 2).id;
      const reefDevonId = at(fixture.season1.appearances, 3).id;
      const council = at(fixture.season1.tribalCouncils, 0); // Coral only, Episode 1

      at(council.votes, 0).targetIds = [reefDevonId];
      at(council.votes, 1).targetIds = [coralZaraId, reefCaraId];

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].votes[0].targetIds[0]",
          message: expect.stringContaining("did not attend"),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].votes[1].targetIds[1]",
          message: expect.stringContaining("did not attend"),
        }),
      );

      expect(violations).not.toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[0].votes[1].targetIds[0]",
        }),
      );
    });
  });

  describe("exit rules", () => {
    it("accepts every closed ExitKind and rejects 'other' and unknown kinds", () => {
      const expectedKinds = [
        "voted_out",
        "rock_draw",
        "fire_making",
        "medevac",
        "quit",
        "removed",
        "past_votes",
        "tiebreaker_challenge",
        "coin_flip",
        "default",
        "unpicked",
        "duel",
        "return_challenge",
        "switched",
      ] as const;

      expect(ExitKind.literals).toEqual(expectedKinds);

      for (const kind of expectedKinds) {
        const fixture = createBaseDatasetFixture();

        at(fixture.season1.exits, 1).kind = kind;

        // Every kind decodes; the two that only leave RI/EoE are then rejected as an Exit from the game.
        if (kind === "duel" || kind === "return_challenge") {
          expect(expectViolations(fixture.toFiles())).toEqual([
            expect.objectContaining({
              path: "seasons/1.json › exits[1].kind",
              message: expect.stringContaining("is an Exit from the game"),
            }),
          ]);
        } else {
          expect(Result.isSuccess(validateDataset(fixture.toFiles()))).toBe(true);
        }
      }

      for (const badKind of ["other", "evacuated"]) {
        const fixture = createBaseDatasetFixture();
        const [firstExit, ...restExits] = fixture.season1.exits;

        if (firstExit === undefined) {
          throw new Error("Expected at least one exit in fixture");
        }

        const seasonWithBadKind = {
          ...fixture.season1,
          exits: [{ ...firstExit, kind: badKind }, ...restExits],
        };

        const violations = expectViolations([
          { path: "castaways.json", content: fixture.castawaysFile },
          { path: "seasons/1.json", content: seasonWithBadKind },
          { path: "seasons/2.json", content: fixture.season2 },
        ]);

        expect(violations).toContainEqual(
          expect.objectContaining({ path: "seasons/1.json › exits[0].kind" }),
        );
      }
    });

    it("reports gaps in Exit/Return orders", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season1.exits, 2).order = 4;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json",
          message: expect.stringContaining("missing: 3"),
        }),
      );
    });

    it("reports Exit order disagreeing with Episode order", () => {
      const fixture = createBaseDatasetFixture();

      // Order 2 is Ep 2, order 3 is Ep 3 -> swap orders so order 3 is in Ep 2 (earlier than order 2 in Ep 3)
      at(fixture.season1.exits, 1).order = 3;
      at(fixture.season1.exits, 2).order = 2;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › exits[1].episodeId",
          message: expect.stringContaining("Exit order 3"),
        }),
      );
    });

    it("reports Exit whose linked Tribal Council is in a different Episode", () => {
      const fixture = createBaseDatasetFixture();

      // Exit 2 (medevac in Ep 2) linked to TC 1 (in Ep 1)
      at(fixture.season1.exits, 1).tribalCouncilId = at(fixture.season1.tribalCouncils, 0).id;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › exits[1].tribalCouncilId",
          message: expect.stringContaining("linked Tribal Council 1"),
        }),
      );
    });

    it("lets a tie be settled in the Episode after its Tribal Council, and no later", () => {
      const fixture = createBaseDatasetFixture();
      const council = at(fixture.season1.tribalCouncils, 0);

      // Tribal Council 1 is in Ep 1; Exits 2 and 3 are in Eps 2 and 3.
      for (const exit of [at(fixture.season1.exits, 1), at(fixture.season1.exits, 2)]) {
        exit.kind = "fire_making";
        exit.tribalCouncilId = council.id;
      }

      const mismatchedPaths = expectViolations(fixture.toFiles())
        .filter((violation) => violation.message.includes("linked Tribal Council 1"))
        .filter((violation) => violation.path.endsWith(".tribalCouncilId"))
        .map((violation) => violation.path);

      expect(mismatchedPaths).toEqual(["seasons/1.json › exits[2].tribalCouncilId"]);
    });
  });

  describe("returns and multi-exit rules (ADR 0006)", () => {
    it("accepts every closed ReturnKind and rejects unknown Return kinds", () => {
      const expectedKinds = ["duel", "return_challenge", "voted_back", "switched"] as const;

      expect(ReturnKind.literals).toEqual(expectedKinds);

      for (const kind of expectedKinds) {
        const fixture = createBaseDatasetFixture();
        const zaraId = at(fixture.season1.appearances, 5).id; // Exited Ep 1 (order 1)
        const ep3Id = at(fixture.season1.episodes, 2).id;
        const mergePhaseId = at(fixture.season1.phases, 2).id;
        const atollTribeId = at(fixture.season1.tribes, 3).id;

        // Zara returns at order 3 in Ep 3 (pushing Devon's Ep 3 exit to order 4) and joins merged tribe.
        at(fixture.season1.exits, 2).order = 4;
        fixture.season1.returns.push({
          id: makeId("ret", 101),
          appearanceId: zaraId,
          order: 3,
          kind,
          episodeId: ep3Id,
          day: 9,
        });
        fixture.season1.tribeMemberships.push({
          id: makeId("mbr", 951),
          appearanceId: zaraId,
          phaseId: mergePhaseId,
          tribeId: atollTribeId,
          startEpisodeId: null,
        });

        const result = validateDataset(fixture.toFiles());

        expect(Result.isSuccess(result)).toBe(true);
      }

      const fixture = createBaseDatasetFixture();
      const zaraId = at(fixture.season1.appearances, 5).id;
      const ep3Id = at(fixture.season1.episodes, 2).id;

      at(fixture.season1.exits, 2).order = 4;

      const seasonWithBadReturnKind = {
        ...fixture.season1,
        returns: [
          {
            id: makeId("ret", 102),
            appearanceId: zaraId,
            order: 3,
            kind: "reentry",
            episodeId: ep3Id,
            day: 9,
          },
        ],
      };

      const violations = expectViolations([
        { path: "castaways.json", content: fixture.castawaysFile },
        { path: "seasons/1.json", content: seasonWithBadReturnKind },
        { path: "seasons/2.json", content: fixture.season2 },
      ]);

      expect(violations).toContainEqual(
        expect.objectContaining({ path: "seasons/1.json › returns[0].kind" }),
      );
    });

    it("rejects Return without a prior Exit, consecutive Returns, third Exit, and Return after RI/EoE Exit", () => {
      // 1. Return while already in the game (no prior Exit)
      const noPriorExit = createBaseDatasetFixture();
      const aliceId = at(noPriorExit.season1.appearances, 0).id;
      const ep2Id = at(noPriorExit.season1.episodes, 1).id;

      at(noPriorExit.season1.exits, 2).order = 4;
      noPriorExit.season1.returns.push({
        id: makeId("ret", 201),
        appearanceId: aliceId,
        order: 3,
        kind: "duel",
        episodeId: ep2Id,
        day: 7,
      });

      expect(expectViolations(noPriorExit.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › returns[0]",
          message: expect.stringContaining("requires a prior Exit"),
        }),
      );

      // 2. Two Returns in a row (Exit -> Return -> Return)
      const doubleReturn = createBaseDatasetFixture();
      const zaraId = at(doubleReturn.season1.appearances, 5).id; // Exit order 1 in Ep 1
      const drEp2Id = at(doubleReturn.season1.episodes, 1).id;
      const drEp3Id = at(doubleReturn.season1.episodes, 2).id;

      at(doubleReturn.season1.exits, 2).order = 5;
      doubleReturn.season1.returns.push(
        {
          id: makeId("ret", 202),
          appearanceId: zaraId,
          order: 3,
          kind: "duel",
          episodeId: drEp2Id,
          day: 7,
        },
        {
          id: makeId("ret", 203),
          appearanceId: zaraId,
          order: 4,
          kind: "duel",
          episodeId: drEp3Id,
          day: 9,
        },
      );

      expect(expectViolations(doubleReturn.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › returns[1]",
          message: expect.stringContaining("requires a prior Exit"),
        }),
      );

      // 3. Three Exits without a Return (Exit -> Exit from RI/EoE -> Exit)
      const tripleExit = createBaseDatasetFixture();
      const teZaraId = at(tripleExit.season1.appearances, 5).id;
      const teEp2Id = at(tripleExit.season1.episodes, 1).id;
      const teEp3Id = at(tripleExit.season1.episodes, 2).id;

      at(tripleExit.season1.exits, 2).order = 5;
      tripleExit.season1.exits.push(
        {
          id: makeId("ext", 204),
          appearanceId: teZaraId,
          order: 3,
          kind: "duel",
          episodeId: teEp2Id,
          day: 7,
          tribalCouncilId: null,
        },
        {
          id: makeId("ext", 205),
          appearanceId: teZaraId,
          order: 4,
          kind: "quit",
          episodeId: teEp3Id,
          day: 9,
          tribalCouncilId: null,
        },
      );

      expect(expectViolations(tripleExit.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › exits[4]",
          message: expect.stringContaining("cannot follow an Exit from Redemption Island"),
        }),
      );

      // 4. Return after an Exit from RI/EoE (Exit -> Exit -> Return)
      const returnAfterSideExit = createBaseDatasetFixture();
      const raZaraId = at(returnAfterSideExit.season1.appearances, 5).id;
      const raEp2Id = at(returnAfterSideExit.season1.episodes, 1).id;
      const raEp3Id = at(returnAfterSideExit.season1.episodes, 2).id;

      at(returnAfterSideExit.season1.exits, 2).order = 5;
      returnAfterSideExit.season1.exits.push({
        id: makeId("ext", 206),
        appearanceId: raZaraId,
        order: 3,
        kind: "duel",
        episodeId: raEp2Id,
        day: 7,
        tribalCouncilId: null,
      });
      returnAfterSideExit.season1.returns.push({
        id: makeId("ret", 207),
        appearanceId: raZaraId,
        order: 4,
        kind: "duel",
        episodeId: raEp3Id,
        day: 9,
      });

      expect(expectViolations(returnAfterSideExit.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › returns[0]",
          message: expect.stringContaining("cannot follow an Exit from Redemption Island"),
        }),
      );
    });

    it("rejects a Tribal Council linked to an Exit from RI/EoE", () => {
      const fixture = createBaseDatasetFixture();
      // Season 2 Ep 2: Owen exits at TC 1 (order 1); make TC 2's Exit (order 2) also Owen (an Exit from RI/EoE).
      const owenId = at(fixture.season2.exits, 0).appearanceId;

      at(fixture.season2.exits, 1).appearanceId = owenId;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › exits[1].tribalCouncilId",
          message: expect.stringContaining("not an Exit from the game"),
        }),
      );
    });

    it("rejects an Exit kind that contradicts its place in the sequence and accepts quitting from either side", () => {
      const councilDuel = createBaseDatasetFixture();

      at(councilDuel.season2.exits, 0).kind = "duel";

      expect(expectViolations(councilDuel.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › exits[0].kind",
          message: expect.stringContaining("is an Exit from the game"),
        }),
      );

      const secondVoteOut = createBaseDatasetFixture();
      const zaraId = at(secondVoteOut.season1.appearances, 5).id;
      const ep4Id = at(secondVoteOut.season1.episodes, 3).id;

      secondVoteOut.season1.exits.push({
        id: makeId("ext", 210),
        appearanceId: zaraId,
        order: 4,
        kind: "voted_out",
        episodeId: ep4Id,
        day: 11,
        tribalCouncilId: null,
      });

      expect(expectViolations(secondVoteOut.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › exits[3].kind",
          message: expect.stringContaining("leaves Redemption Island / Edge of Extinction"),
        }),
      );

      const quitFromSide = createBaseDatasetFixture();

      quitFromSide.season1.exits.push({
        id: makeId("ext", 211),
        appearanceId: at(quitFromSide.season1.appearances, 5).id,
        order: 4,
        kind: "quit",
        episodeId: at(quitFromSide.season1.episodes, 3).id,
        day: 11,
        tribalCouncilId: null,
      });

      expect(Result.isSuccess(validateDataset(quitFromSide.toFiles()))).toBe(true);
    });

    it("rejects an Exit or Return after the Final Tribal Council, by Episode or by a known Day", () => {
      const laterEpisode = createBaseDatasetFixture();
      const ftc = requireFtc(laterEpisode.season1.finalTribalCouncil);

      ftc.episodeId = at(laterEpisode.season1.episodes, 2).id;
      laterEpisode.season1.returns.push({
        id: makeId("ret", 210),
        appearanceId: at(laterEpisode.season1.appearances, 5).id,
        order: 4,
        kind: "duel",
        episodeId: at(laterEpisode.season1.episodes, 3).id,
        day: null,
      });

      expect(expectViolations(laterEpisode.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › returns[0].episodeId",
          message: expect.stringContaining("after the Final Tribal Council in Episode 3"),
        }),
      );

      const laterDay = createBaseDatasetFixture();

      laterDay.season1.returns.push({
        id: makeId("ret", 211),
        appearanceId: at(laterDay.season1.appearances, 5).id,
        order: 4,
        kind: "duel",
        episodeId: at(laterDay.season1.episodes, 3).id,
        day: 13,
      });

      expect(expectViolations(laterDay.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › returns[0].day",
          message: expect.stringContaining("after the Final Tribal Council on Day 12"),
        }),
      );

      // A known Day after the Final Tribal Council's counts even in an earlier Episode.
      const laterDayEarlierEpisode = createBaseDatasetFixture();

      laterDayEarlierEpisode.season1.returns.push({
        id: makeId("ret", 215),
        appearanceId: at(laterDayEarlierEpisode.season1.appearances, 5).id,
        order: 4,
        kind: "duel",
        episodeId: at(laterDayEarlierEpisode.season1.episodes, 2).id,
        day: 13,
      });

      expect(expectViolations(laterDayEarlierEpisode.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › returns[0].day",
          message: expect.stringContaining("after the Final Tribal Council on Day 12"),
        }),
      );
    });

    it("rejects a known Day that runs backwards along the Season's shared Exit/Return order", () => {
      const fixture = createBaseDatasetFixture();
      const owenId = at(fixture.season2.appearances, 2).id;

      fixture.season2.returns.push({
        id: makeId("ret", 212),
        appearanceId: owenId,
        order: 3,
        kind: "duel",
        episodeId: at(fixture.season2.episodes, 1).id,
        day: 2,
      });

      expect(expectViolations(fixture.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › returns[0].day",
          message: expect.stringContaining("before Day 5"),
        }),
      );

      // Across Appearances: Owen returns on Day 6 (order 2), then votes at Priya's Day 5 council (order 3).
      const crossAppearance = createBaseDatasetFixture();
      const season = crossAppearance.season2;

      at(season.exits, 1).order = 3;
      season.returns.push({
        id: makeId("ret", 214),
        appearanceId: at(season.appearances, 2).id,
        order: 2,
        kind: "duel",
        episodeId: at(season.episodes, 1).id,
        day: 6,
      });

      expect(expectViolations(crossAppearance.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › exits[1].day",
          message: expect.stringContaining("before Day 6"),
        }),
      );
    });

    it("takes a council-linked Exit's Day from its Tribal Council when the Exit has none", () => {
      // Owen returns on Day 6 (order 2) and votes at Priya's Day 5 council (order 3); the Exit has no Day.
      const voteBeforeReturn = createBaseDatasetFixture();
      const season = voteBeforeReturn.season2;

      at(season.exits, 1).order = 3;
      at(season.exits, 1).day = null;
      season.returns.push({
        id: makeId("ret", 216),
        appearanceId: at(season.appearances, 2).id,
        order: 2,
        kind: "duel",
        episodeId: at(season.episodes, 1).id,
        day: 6,
      });

      expect(expectViolations(voteBeforeReturn.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › exits[1].day",
          message: expect.stringContaining("Day 5, before Day 6"),
        }),
      );

      const afterFtc = createBaseDatasetFixture();
      const devonExit = at(afterFtc.season1.exits, 2);
      const devonCouncil = at(afterFtc.season1.tribalCouncils, 1);

      devonExit.day = null;
      devonCouncil.day = 13;

      expect(expectViolations(afterFtc.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › exits[2].day",
          message: expect.stringContaining("after the Final Tribal Council on Day 12"),
        }),
      );

      const conflicting = createBaseDatasetFixture();

      at(conflicting.season1.exits, 2).day = 11;

      expect(expectViolations(conflicting.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › exits[2].day",
          message: expect.stringContaining("linked Tribal Council 2"),
        }),
      );
    });

    it("rejects one Tribal Council sending the same Appearance out twice", () => {
      const fixture = createBaseDatasetFixture();
      const season = fixture.season2;
      const owenId = at(season.appearances, 2).id;
      const ep2Id = at(season.episodes, 1).id;

      at(season.exits, 1).order = 4;
      season.returns.push({
        id: makeId("ret", 217),
        appearanceId: owenId,
        order: 2,
        kind: "duel",
        episodeId: ep2Id,
        day: 4,
      });
      season.exits.push({
        id: makeId("ext", 217),
        appearanceId: owenId,
        order: 3,
        kind: "voted_out",
        episodeId: ep2Id,
        day: 4,
        tribalCouncilId: at(season.tribalCouncils, 0).id,
      });

      expect(expectViolations(fixture.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › exits[2].tribalCouncilId",
          message: expect.stringContaining("can't send the same Appearance out twice"),
        }),
      );
    });

    it("rejects linked Exit orders that contradict Tribal Council numbering, even with unknown Days", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season2.exits, 0).order = 2;
      at(fixture.season2.exits, 1).order = 1;

      for (const exit of fixture.season2.exits) {
        exit.day = null;
      }

      expect(expectViolations(fixture.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › tribalCouncils[1].number",
          message: expect.stringContaining("not after Tribal Council 1"),
        }),
      );
    });

    it("does not let a later Exit from RI/EoE excuse a missing Phase 1 Tribe Membership", () => {
      const fixture = createBaseDatasetFixture();
      const owenId = at(fixture.season2.appearances, 2).id;

      fixture.season2.tribeMemberships = fixture.season2.tribeMemberships.filter(
        (membership) => membership.appearanceId !== owenId,
      );
      fixture.season2.exits.push({
        id: makeId("ext", 212),
        appearanceId: owenId,
        order: 3,
        kind: "duel",
        episodeId: at(fixture.season2.episodes, 1).id,
        day: 5,
        tribalCouncilId: null,
      });

      expect(expectViolations(fixture.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › appearances[2].id",
          message: expect.stringContaining("has no Tribe Membership in Phase 1"),
        }),
      );
    });

    it("judges a returnee's Tribe at a council by the Return's order within its Episode", () => {
      // Owen (North) is voted out at council 1 (order 1), returns and moves to South in the same
      // Episode (order 2), and is voted out again at council 2 (order 3). Each council is attended by
      // the Tribe given; North is 0 and South is 1. Episode 0 is the Phase's start Episode (S27-style).
      const buildSwitchedReturnee = (
        episodeIndex: number,
        firstTribeIndex: number,
        secondTribeIndex: number,
      ) => {
        const fixture = createBaseDatasetFixture();
        const season = fixture.season2;
        const aliceId = at(season.appearances, 0).id;
        const nadiaId = at(season.appearances, 1).id;
        const owenId = at(season.appearances, 2).id;
        const episodeId = at(season.episodes, episodeIndex).id;
        const councils = [at(season.tribalCouncils, 0), at(season.tribalCouncils, 1)];

        season.tribeMemberships.push({
          id: makeId("mbr", 210),
          appearanceId: owenId,
          phaseId: at(season.phases, 0).id,
          tribeId: at(season.tribes, 1).id,
          startEpisodeId: episodeId,
        });
        season.returns.push({
          id: makeId("ret", 213),
          appearanceId: owenId,
          order: 2,
          kind: "duel",
          episodeId,
          day: 2,
        });
        season.exits = councils.map((council, c) => {
          const tribeIndex = c === 0 ? firstTribeIndex : secondTribeIndex;

          council.episodeId = episodeId;
          council.day = 2 + c;
          council.tribeIds = [at(season.tribes, tribeIndex).id];
          council.votes = [
            {
              id: makeId("vot", 210 + c),
              round: 1,
              voterId: tribeIndex === 0 ? aliceId : nadiaId,
              targetIds: [owenId],
              nullified: false,
            },
          ];

          return {
            id: makeId("ext", 213 + c),
            appearanceId: owenId,
            order: c === 0 ? 1 : 3,
            kind: "voted_out" as const,
            episodeId,
            day: 2 + c,
            tribalCouncilId: council.id,
          };
        });

        return fixture;
      };

      for (const episodeIndex of [0, 1]) {
        expect(
          Result.isSuccess(validateDataset(buildSwitchedReturnee(episodeIndex, 0, 1).toFiles())),
        ).toBe(true);
        expect(
          expectViolations(buildSwitchedReturnee(episodeIndex, 1, 1).toFiles()),
        ).toContainEqual(
          expect.objectContaining({
            path: "seasons/2.json › tribalCouncils[0].votes[0].targetIds[0]",
            message: expect.stringContaining("did not attend Tribal Council 1"),
          }),
        );
        expect(
          expectViolations(buildSwitchedReturnee(episodeIndex, 0, 0).toFiles()),
        ).toContainEqual(
          expect.objectContaining({
            path: "seasons/2.json › tribalCouncils[1].votes[0].targetIds[0]",
            message: expect.stringContaining("did not attend Tribal Council 2"),
          }),
        );
      }
    });

    it("allows a returned Appearance to vote, be targeted, and join a Tribe in the Return Episode, and rejects participation before the Return or after a second Exit", () => {
      // Case 1: Same-Episode Return before TC (e.g. S7 merge / S27 Day 1 switch)
      const validReturn = createBaseDatasetFixture();
      const zaraId = at(validReturn.season1.appearances, 5).id; // Exited Ep 1 (order 1)
      const ep3Id = at(validReturn.season1.episodes, 2).id;
      const mergePhaseId = at(validReturn.season1.phases, 2).id;
      const atollTribeId = at(validReturn.season1.tribes, 3).id;
      const tc2 = at(validReturn.season1.tribalCouncils, 1); // Ep 3

      // Zara returns at order 3 in Ep 3 (before TC 2's Exit at order 4), joins Atoll (Phase 3 starts Ep 3),
      // votes and is targeted at TC 2.
      at(validReturn.season1.exits, 2).order = 4;
      validReturn.season1.returns.push({
        id: makeId("ret", 301),
        appearanceId: zaraId,
        order: 3,
        kind: "voted_back",
        episodeId: ep3Id,
        day: 9,
      });
      validReturn.season1.tribeMemberships.push({
        id: makeId("mbr", 301),
        appearanceId: zaraId,
        phaseId: mergePhaseId,
        tribeId: atollTribeId,
        startEpisodeId: null,
      });
      tc2.votes.push({
        id: makeId("vot", 301),
        round: 1,
        voterId: zaraId,
        targetIds: [at(validReturn.season1.appearances, 3).id],
        nullified: false,
      });
      at(tc2.votes, 3).targetIds = [zaraId];

      expect(Result.isSuccess(validateDataset(validReturn.toFiles()))).toBe(true);

      // Case 2: Return happens AFTER TC 2 (order 4) in the same Episode -> voting & targeting at TC 2 (order 3) rejected!
      const returnAfterCouncil = createBaseDatasetFixture();
      const racZaraId = at(returnAfterCouncil.season1.appearances, 5).id;
      const racEp3Id = at(returnAfterCouncil.season1.episodes, 2).id;
      const racMergePhaseId = at(returnAfterCouncil.season1.phases, 2).id;
      const racAtollTribeId = at(returnAfterCouncil.season1.tribes, 3).id;
      const racTc2 = at(returnAfterCouncil.season1.tribalCouncils, 1); // Exit order 3

      returnAfterCouncil.season1.returns.push({
        id: makeId("ret", 302),
        appearanceId: racZaraId,
        order: 4,
        kind: "duel",
        episodeId: racEp3Id,
        day: 10,
      });
      returnAfterCouncil.season1.tribeMemberships.push({
        id: makeId("mbr", 302),
        appearanceId: racZaraId,
        phaseId: racMergePhaseId,
        tribeId: racAtollTribeId,
        startEpisodeId: null,
      });
      racTc2.votes.push({
        id: makeId("vot", 302),
        round: 1,
        voterId: racZaraId,
        targetIds: [at(returnAfterCouncil.season1.appearances, 3).id],
        nullified: false,
      });
      at(racTc2.votes, 3).targetIds = [racZaraId];

      const racViolations = expectViolations(returnAfterCouncil.toFiles());

      expect(racViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[1].votes[4].voterId",
          message: expect.stringContaining(racZaraId),
        }),
      );
      expect(racViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[1].votes[3].targetIds[0]",
          message: expect.stringContaining(racZaraId),
        }),
      );

      // Case 3: Membership starting while out of the game (between Exit in Ep 1 and Return in Ep 3) rejected!
      const midOutMembership = createBaseDatasetFixture();
      const moZaraId = at(midOutMembership.season1.appearances, 5).id;
      const moEp3Id = at(midOutMembership.season1.episodes, 2).id;
      const moSwapPhaseId = at(midOutMembership.season1.phases, 1).id; // Ep 2
      const moCoralTribeId = at(midOutMembership.season1.tribes, 0).id;

      at(midOutMembership.season1.exits, 2).order = 4;
      midOutMembership.season1.returns.push({
        id: makeId("ret", 303),
        appearanceId: moZaraId,
        order: 3,
        kind: "duel",
        episodeId: moEp3Id,
        day: 9,
      });
      midOutMembership.season1.tribeMemberships.push({
        id: makeId("mbr", 303),
        appearanceId: moZaraId,
        phaseId: moSwapPhaseId,
        tribeId: moCoralTribeId,
        startEpisodeId: null,
      });

      const moIndex = midOutMembership.season1.tribeMemberships.length - 1;

      expect(expectViolations(midOutMembership.toFiles())).toContainEqual(
        expect.objectContaining({
          path: `seasons/1.json › tribeMemberships[${moIndex}].phaseId`,
          message: expect.stringContaining("while out of the game"),
        }),
      );

      // Case 4: Same-Episode switch (S27 Laura B. style): Exit (order 1, Ep 1, TC 1 on Coral) ->
      // Return (order 2, Ep 1, switched) -> new membership on Reef (startEpisodeId: Ep 1) -> stays in game!
      const sameEpSwitch = createBaseDatasetFixture();
      const swZaraId = at(sameEpSwitch.season1.appearances, 5).id;
      const swEp1Id = at(sameEpSwitch.season1.episodes, 0).id;
      const swOrigPhaseId = at(sameEpSwitch.season1.phases, 0).id;
      const swSwapPhaseId = at(sameEpSwitch.season1.phases, 1).id;
      const swReefTribeId = at(sameEpSwitch.season1.tribes, 1).id;
      const swTideTribeId = at(sameEpSwitch.season1.tribes, 2).id;

      for (const exit of sameEpSwitch.season1.exits) {
        if (exit.order >= 2) {
          exit.order += 1;
        }
      }

      sameEpSwitch.season1.returns.push({
        id: makeId("ret", 304),
        appearanceId: swZaraId,
        order: 2,
        kind: "switched",
        episodeId: swEp1Id,
        day: 3,
      });
      sameEpSwitch.season1.tribeMemberships.push(
        {
          id: makeId("mbr", 304),
          appearanceId: swZaraId,
          phaseId: swOrigPhaseId,
          tribeId: swReefTribeId,
          startEpisodeId: swEp1Id,
        },
        {
          id: makeId("mbr", 305),
          appearanceId: swZaraId,
          phaseId: swSwapPhaseId,
          tribeId: swTideTribeId,
          startEpisodeId: null,
        },
      );

      expect(Result.isSuccess(validateDataset(sameEpSwitch.toFiles()))).toBe(true);

      // Case 5: Returnee voted out a second time cannot vote/be targeted at a later council,
      // and an RI/EoE loser cannot start a membership in the Episode of their RI/EoE Exit.
      const reExitedCouncil = createBaseDatasetFixture();
      const rxZaraId = at(reExitedCouncil.season1.appearances, 5).id; // Exited Ep 1 (order 1)
      const rxEp2Id = at(reExitedCouncil.season1.episodes, 1).id;
      const rxTc2 = at(reExitedCouncil.season1.tribalCouncils, 1); // Ep 3

      // Order 1: Zara Exit (Ep 1), 2: Eli Exit (Ep 2), 3: Zara Return (Ep 2),
      // 4: Zara Exit again (Ep 2, medevac), 5: Devon Exit (Ep 3, TC 2).
      at(reExitedCouncil.season1.exits, 2).order = 5;
      reExitedCouncil.season1.returns.push({
        id: makeId("ret", 305),
        appearanceId: rxZaraId,
        order: 3,
        kind: "duel",
        episodeId: rxEp2Id,
        day: 7,
      });
      reExitedCouncil.season1.exits.push({
        id: makeId("ext", 305),
        appearanceId: rxZaraId,
        order: 4,
        kind: "medevac",
        episodeId: rxEp2Id,
        day: 8,
        tribalCouncilId: null,
      });
      rxTc2.votes.push({
        id: makeId("vot", 305),
        round: 1,
        voterId: rxZaraId,
        targetIds: [at(reExitedCouncil.season1.appearances, 3).id],
        nullified: false,
      });
      at(rxTc2.votes, 3).targetIds = [rxZaraId];

      const rxViolations = expectViolations(reExitedCouncil.toFiles());

      expect(rxViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[1].votes[4].voterId",
          message: expect.stringContaining(rxZaraId),
        }),
      );
      expect(rxViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › tribalCouncils[1].votes[3].targetIds[0]",
          message: expect.stringContaining(rxZaraId),
        }),
      );

      // Case 6: RI/EoE loser (Exit Ep 1 -> duel Exit Ep 2) cannot start a Tribe Membership in Ep 2.
      const sideExitMembership = createBaseDatasetFixture();
      const seZaraId = at(sideExitMembership.season1.appearances, 5).id;
      const seEp2Id = at(sideExitMembership.season1.episodes, 1).id;
      const seSwapPhaseId = at(sideExitMembership.season1.phases, 1).id;
      const seCoralTribeId = at(sideExitMembership.season1.tribes, 0).id;

      at(sideExitMembership.season1.exits, 2).order = 4;
      sideExitMembership.season1.exits.push({
        id: makeId("ext", 306),
        appearanceId: seZaraId,
        order: 3,
        kind: "duel",
        episodeId: seEp2Id,
        day: 7,
        tribalCouncilId: null,
      });
      sideExitMembership.season1.tribeMemberships.push({
        id: makeId("mbr", 306),
        appearanceId: seZaraId,
        phaseId: seSwapPhaseId,
        tribeId: seCoralTribeId,
        startEpisodeId: null,
      });

      const seIndex = sideExitMembership.season1.tribeMemberships.length - 1;

      expect(expectViolations(sideExitMembership.toFiles())).toContainEqual(
        expect.objectContaining({
          path: `seasons/1.json › tribeMemberships[${seIndex}].phaseId`,
          message: expect.stringContaining("while out of the game"),
        }),
      );
    });

    it("enforces Finalist rules for returnees at the Final Tribal Council", () => {
      // Returnee who stays in the game (Exit -> Return) is a valid Finalist and Winner.
      const returneeWinner = createBaseDatasetFixture();
      const zaraId = at(returneeWinner.season1.appearances, 5).id; // Exited Ep 1 (order 1)
      const ep3Id = at(returneeWinner.season1.episodes, 2).id;
      const mergePhaseId = at(returneeWinner.season1.phases, 2).id;
      const atollTribeId = at(returneeWinner.season1.tribes, 3).id;
      const ftc = requireFtc(returneeWinner.season1.finalTribalCouncil);

      at(returneeWinner.season1.exits, 2).order = 4;
      returneeWinner.season1.returns.push({
        id: makeId("ret", 401),
        appearanceId: zaraId,
        order: 3,
        kind: "return_challenge",
        episodeId: ep3Id,
        day: 9,
      });
      returneeWinner.season1.tribeMemberships.push({
        id: makeId("mbr", 401),
        appearanceId: zaraId,
        phaseId: mergePhaseId,
        tribeId: atollTribeId,
        startEpisodeId: null,
      });
      ftc.winnerId = zaraId;
      ftc.juryVotes = [
        {
          id: makeId("jvt", 401),
          jurorId: at(returneeWinner.season1.appearances, 3).id,
          finalistId: zaraId,
        },
        {
          id: makeId("jvt", 402),
          jurorId: at(returneeWinner.season1.appearances, 4).id,
          finalistId: zaraId,
        },
      ];

      expect(Result.isSuccess(validateDataset(returneeWinner.toFiles()))).toBe(true);

      // Returnee who exited again (Exit -> Return -> Exit) is NOT a Finalist.
      const reExited = createBaseDatasetFixture();
      const reZaraId = at(reExited.season1.appearances, 5).id;
      const reEp2Id = at(reExited.season1.episodes, 1).id;
      const reEp3Id = at(reExited.season1.episodes, 2).id;
      const reFtc = requireFtc(reExited.season1.finalTribalCouncil);

      at(reExited.season1.exits, 2).order = 4;
      reExited.season1.returns.push({
        id: makeId("ret", 402),
        appearanceId: reZaraId,
        order: 3,
        kind: "duel",
        episodeId: reEp2Id,
        day: 7,
      });
      reExited.season1.exits.push({
        id: makeId("ext", 402),
        appearanceId: reZaraId,
        order: 5,
        kind: "medevac",
        episodeId: reEp3Id,
        day: 11,
        tribalCouncilId: null,
      });
      reFtc.winnerId = reZaraId;
      at(reFtc.juryVotes, 0).finalistId = reZaraId;

      const reViolations = expectViolations(reExited.toFiles());

      expect(reViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › finalTribalCouncil.winnerId",
          message: expect.stringContaining("not a Finalist"),
        }),
      );
      expect(reViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › finalTribalCouncil.juryVotes[0].finalistId",
          message: expect.stringContaining("not a Finalist"),
        }),
      );
    });

    it("rejects duplicate order across Exits and Returns and Episode-order inversions", () => {
      const fixture = createBaseDatasetFixture();
      const zaraId = at(fixture.season1.appearances, 5).id;
      const ep1Id = at(fixture.season1.episodes, 0).id;

      // Return collides with Exit order 2 (Eli, Ep 2) AND sits in Ep 1 (earlier than order 2? Wait: test both!)
      fixture.season1.returns.push({
        id: makeId("ret", 501),
        appearanceId: zaraId,
        order: 2,
        kind: "duel",
        episodeId: ep1Id,
        day: 4,
      });

      const dupViolations = expectViolations(fixture.toFiles());

      expect(dupViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › exits[1].order",
          message: expect.stringContaining("Duplicate Exit/Return order 2"),
        }),
      );
      expect(dupViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › returns[0].order",
          message: expect.stringContaining("Duplicate Exit/Return order 2"),
        }),
      );

      // Move Return to order 3 (Ep 1, earlier than Exit order 2 in Ep 2) and push Exit 3 to order 4.
      at(fixture.season1.returns, 0).order = 3;
      at(fixture.season1.exits, 2).order = 4;

      const epOrderViolations = expectViolations(fixture.toFiles());

      expect(epOrderViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › returns[0].episodeId",
          message: expect.stringContaining("Return order 3"),
        }),
      );
    });

    it("rejects a Return referencing a recap Episode and unknown Return references", () => {
      const fixture = createBaseDatasetFixture();
      const zaraId = at(fixture.season1.appearances, 5).id;
      const recapEpId = makeId("epi", 599);

      // Insert recap Episode 3, shifting Ep 3 & 4 to 4 & 5.
      at(fixture.season1.episodes, 2).number = 4;
      at(fixture.season1.episodes, 3).number = 5;
      fixture.season1.episodes.splice(2, 0, {
        id: recapEpId,
        number: 3,
        kind: "recap",
        title: "Recap",
        airDate: "2024-09-29",
      });

      at(fixture.season1.exits, 2).order = 4;
      fixture.season1.returns.push({
        id: makeId("ret", 601),
        appearanceId: zaraId,
        order: 3,
        kind: "duel",
        episodeId: recapEpId,
        day: 8,
      });

      expect(expectViolations(fixture.toFiles())).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › returns[0].episodeId",
          message: expect.stringContaining("recap Episode 3"),
        }),
      );

      // Unknown appearanceId and episodeId on a Return
      const badRefs = createBaseDatasetFixture();
      const unknownAppearance = makeId("apr", 899);
      const unknownEpisode = makeId("epi", 899);

      at(badRefs.season1.exits, 2).order = 4;
      badRefs.season1.returns.push({
        id: makeId("ret", 602),
        appearanceId: unknownAppearance,
        order: 3,
        kind: "duel",
        episodeId: unknownEpisode,
        day: 8,
      });

      const refViolations = expectViolations(badRefs.toFiles());

      expect(refViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › returns[0].appearanceId",
          message: expect.stringContaining(unknownAppearance),
        }),
      );
      expect(refViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › returns[0].episodeId",
          message: expect.stringContaining(unknownEpisode),
        }),
      );
    });
  });

  describe("final tribal council rules", () => {
    it("reports Winner who has an Exit (not a Finalist)", () => {
      const fixture = createBaseDatasetFixture();
      const exitedDevonId = at(fixture.season1.appearances, 3).id;

      requireFtc(fixture.season1.finalTribalCouncil).winnerId = exitedDevonId;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › finalTribalCouncil.winnerId",
          message: expect.stringContaining("not a Finalist"),
        }),
      );
    });

    it("reports Jury Vote targeting an Appearance who has an Exit", () => {
      const fixture = createBaseDatasetFixture();
      const exitedDevonId = at(fixture.season1.appearances, 3).id;

      at(requireFtc(fixture.season1.finalTribalCouncil).juryVotes, 0).finalistId = exitedDevonId;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › finalTribalCouncil.juryVotes[0].finalistId",
          message: expect.stringContaining("not a Finalist"),
        }),
      );
    });

    it("reports Winner who is beaten or tied in Jury Votes", () => {
      const fixture = createBaseDatasetFixture();
      const ftc = requireFtc(fixture.season1.finalTribalCouncil);
      const bobId = at(fixture.season1.appearances, 1).id;
      const caraId = at(fixture.season1.appearances, 2).id;

      // 1-1-1 three-way tie -> Alice (winner) does not have strictly the most
      at(ftc.juryVotes, 1).finalistId = bobId;
      at(ftc.juryVotes, 2).finalistId = caraId;

      const tieViolations = expectViolations(fixture.toFiles());

      expect(tieViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › finalTribalCouncil.winnerId",
          message: expect.stringContaining("strictly more Jury Votes"),
        }),
      );

      // Bob 2 votes, Alice 1 vote -> Alice beaten
      at(ftc.juryVotes, 2).finalistId = bobId;

      const beatenViolations = expectViolations(fixture.toFiles());

      expect(beatenViolations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › finalTribalCouncil.winnerId",
          message: expect.stringContaining("strictly more Jury Votes"),
        }),
      );
    });

    it("allows a Finalist to cast a tie-breaking Jury Vote", () => {
      const fixture = createBaseDatasetFixture();
      const aliceId = at(fixture.season1.appearances, 0).id;
      const bobId = at(fixture.season1.appearances, 1).id;
      const caraId = at(fixture.season1.appearances, 2).id;

      // 1-1 tie between Alice and Bob from two exited jurors, broken by Finalist Cara for Alice
      requireFtc(fixture.season1.finalTribalCouncil).juryVotes = [
        {
          id: makeId("jvt", 101),
          jurorId: at(fixture.season1.appearances, 3).id,
          finalistId: aliceId,
        },
        {
          id: makeId("jvt", 102),
          jurorId: at(fixture.season1.appearances, 4).id,
          finalistId: bobId,
        },
        { id: makeId("jvt", 103), jurorId: caraId, finalistId: aliceId },
      ];

      const result = validateDataset(fixture.toFiles());

      expect(Result.isSuccess(result)).toBe(true);
    });

    it("accepts a last-Episode Game State that holds exactly the Finalists", () => {
      const fixture = createBaseDatasetFixture();
      const result = validateDataset(fixture.toFiles());

      expect(Result.isSuccess(result)).toBe(true);

      if (Result.isFailure(result)) {
        return;
      }

      const season1 = at(result.success.seasons, 0);
      const lastGameState = deriveSeasonGameStates(season1).at(-1);

      expect(lastGameState?.inGame.map((entry) => entry.appearanceId).toSorted()).toEqual(
        [
          at(fixture.season1.appearances, 0).id,
          at(fixture.season1.appearances, 1).id,
          at(fixture.season1.appearances, 2).id,
        ].toSorted(),
      );
    });

    it("reports a last-Episode Game State that disagrees with the Finalists", () => {
      const fixture = createBaseDatasetFixture();
      const zaraId = at(fixture.season1.appearances, 5).id;
      const ep2 = at(fixture.season1.episodes, 1).id;
      const ep3 = at(fixture.season1.episodes, 2).id;

      // Zara loses a duel after her vote-out, then "returns": the validator's replay keeps her out
      // after an Exit from Redemption Island, while a Game State replay puts her back in the game.
      fixture.season1.exits = [
        at(fixture.season1.exits, 0),
        at(fixture.season1.exits, 1),
        {
          id: makeId("ext", 150),
          appearanceId: zaraId,
          order: 3,
          kind: "duel",
          episodeId: ep2,
          day: null,
          tribalCouncilId: null,
        },
        { ...at(fixture.season1.exits, 2), order: 5 },
      ];

      fixture.season1.returns = [
        {
          id: makeId("ret", 150),
          appearanceId: zaraId,
          order: 4,
          kind: "duel",
          episodeId: ep3,
          day: null,
        },
      ];

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › finalTribalCouncil",
          message: expect.stringContaining(
            `Game State at the end of the last Episode (4) must hold exactly the Finalists (in the game but not a Finalist: "${zaraId}")`,
          ),
        }),
      );
    });
  });

  describe("castaway rules", () => {
    it("reports a Castaway with no Appearances in any Season", () => {
      const fixture = createBaseDatasetFixture();
      const orphanId = makeId("cst", 777);

      fixture.castawaysFile.castaways.push({
        id: orphanId,
        name: "No Season",
        birthDate: null,
        wikiPageId: 10777,
      });

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "castaways.json › castaways[9].id",
          message: expect.stringContaining(orphanId),
        }),
      );
    });

    it("rejects two Castaways with the same wikiPageId", () => {
      const fixture = createBaseDatasetFixture();
      const duplicateWikiPageId = at(fixture.castawaysFile.castaways, 0).wikiPageId;

      at(fixture.castawaysFile.castaways, 1).wikiPageId = duplicateWikiPageId;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "castaways.json › castaways[0].wikiPageId",
          message: expect.stringContaining(String(duplicateWikiPageId)),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "castaways.json › castaways[1].wikiPageId",
          message: expect.stringContaining(String(duplicateWikiPageId)),
        }),
      );
    });

    it("rejects missing or non-positive-integer wikiPageId on a Castaway", () => {
      const fixture = createBaseDatasetFixture();
      const [first, second, third, fourth, ...rest] = fixture.castawaysFile.castaways;

      if (
        first === undefined ||
        second === undefined ||
        third === undefined ||
        fourth === undefined
      ) {
        throw new Error("Expected at least four castaways in fixture");
      }

      const castawaysWithInvalidWikiPageIds = [
        { id: first.id, name: first.name, birthDate: first.birthDate },
        { ...second, wikiPageId: 0 },
        { ...third, wikiPageId: -42 },
        { ...fourth, wikiPageId: 12.5 },
        ...rest,
      ];

      const violations = expectViolations([
        { path: "castaways.json", content: { castaways: castawaysWithInvalidWikiPageIds } },
        { path: "seasons/1.json", content: fixture.season1 },
        { path: "seasons/2.json", content: fixture.season2 },
      ]);

      const paths = violations.map((violation) => violation.path);

      expect(paths).toContain("castaways.json › castaways[0].wikiPageId");
      expect(paths).toContain("castaways.json › castaways[1].wikiPageId");
      expect(paths).toContain("castaways.json › castaways[2].wikiPageId");
      expect(paths).toContain("castaways.json › castaways[3].wikiPageId");
    });
  });
});

describe("JSON schema generators", () => {
  it("generates seasonJsonSchema as Draft 2020-12 allowing $schema and rejecting excess keys", () => {
    const schema = seasonJsonSchema();

    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual([
      "id",
      "number",
      "title",
      "location",
      "filmingStart",
      "filmingEnd",
      "premiereDate",
      "finaleDate",
      "dayCount",
      "episodes",
      "tribes",
      "phases",
      "appearances",
      "tribeMemberships",
      "tribalCouncils",
      "exits",
      "returns",
      "finalTribalCouncil",
    ]);
    expect(schema.properties).toMatchObject({
      episodes: {
        items: {
          required: ["id", "number", "kind", "title", "airDate"],
          properties: {
            kind: {
              enum: ["regular", "recap"],
            },
          },
        },
      },
      exits: {
        items: {
          properties: {
            kind: {
              enum: [
                "voted_out",
                "rock_draw",
                "fire_making",
                "medevac",
                "quit",
                "removed",
                "past_votes",
                "tiebreaker_challenge",
                "coin_flip",
                "default",
                "unpicked",
                "duel",
                "return_challenge",
                "switched",
              ],
            },
          },
        },
      },
      returns: {
        items: {
          required: ["id", "appearanceId", "order", "kind", "episodeId", "day"],
          properties: {
            kind: {
              enum: ["duel", "return_challenge", "voted_back", "switched"],
            },
          },
        },
      },
    });
  });

  it("generates castawaysJsonSchema as Draft 2020-12 allowing $schema and rejecting excess keys", () => {
    const schema = castawaysJsonSchema();

    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(["castaways"]);
    expect(schema.properties).toMatchObject({
      castaways: {
        items: {
          required: ["id", "name", "birthDate", "wikiPageId"],
          properties: {
            wikiPageId: {
              type: "integer",
              allOf: [expect.objectContaining({ minimum: 1 })],
            },
          },
        },
      },
    });
  });
});
