import { describe, expect, it } from "@effect/vitest";
import { Result } from "effect";
import {
  castawaysJsonSchema,
  ExitKind,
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

    it("reports duplicate Exit per Appearance", () => {
      const fixture = createBaseDatasetFixture();
      const duplicateAppearanceId = at(fixture.season2.exits, 0).appearanceId;

      at(fixture.season2.exits, 1).appearanceId = duplicateAppearanceId;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › exits[0].appearanceId",
          message: expect.stringContaining(duplicateAppearanceId),
        }),
      );

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/2.json › exits[1].appearanceId",
          message: expect.stringContaining(duplicateAppearanceId),
        }),
      );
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

        const result = validateDataset(fixture.toFiles());

        expect(Result.isSuccess(result)).toBe(true);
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

    it("reports gaps in Exit orders", () => {
      const fixture = createBaseDatasetFixture();

      at(fixture.season1.exits, 2).order = 4;

      const violations = expectViolations(fixture.toFiles());

      expect(violations).toContainEqual(
        expect.objectContaining({
          path: "seasons/1.json › exits",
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
