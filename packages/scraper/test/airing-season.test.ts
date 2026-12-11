import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";
import {
  type AssembleSeasonInput,
  CastRow,
  FinishBlock,
  FinishEvent,
  runSeasonPipeline,
  type SeasonExtractedTables,
  type SeasonPipelineResult,
  type SourceIssue,
} from "../src/index.ts";
import {
  findingsOf,
  makeAiringSeasonInput,
  makePlainSeasonInput,
  withInfobox,
} from "./support/plain-season.ts";

// The airing Season at the Season pipeline seam (Seam 2, #77) without survivoR: what it publishes,
// which internal checks still block, and the guards that keep a finished Season from reading as one.
const runPipeline = (input: AssembleSeasonInput) =>
  runSeasonPipeline(input).pipe(Effect.provide(SecureRandom.layerWebCrypto));

const sourceIssuesOf = (result: SeasonPipelineResult): ReadonlyArray<SourceIssue> =>
  result.status === "blocked"
    ? result.issues.filter((issue): issue is SourceIssue => issue.kind === "source")
    : [];

const blankFinish = (
  cast: SeasonExtractedTables["cast"],
  page: string,
): SeasonExtractedTables["cast"] =>
  cast.map((row) => (row.page === page ? CastRow.make({ ...row, finish: [] }) : row));

describe("the airing Season at the Season pipeline seam (#77)", () => {
  it.effect(
    "publishes with no Final Tribal Council, a null finale, and the finished-Season checks skipped",
    () =>
      Effect.gen(function* () {
        // The infobox's scheduled finale (2025-05-22) is not the last aired Episode's air date
        // (2025-05-15), and its planned count of 5 is not 3 Episodes plus the Aftershow: neither
        // comparison applies until the finale airs.
        const result = yield* runPipeline(makeAiringSeasonInput());

        expect(result.status).toBe("published");

        if (result.status === "published") {
          expect(result.season.finalTribalCouncil).toBeNull();
          expect(result.season.finaleDate).toBeNull();
          expect(result.derivedSeason.appearances.filter((entry) => entry.isFinalist)).toEqual([]);
          expect(result.derivedSeason.appearances.filter((entry) => entry.isWinner)).toEqual([]);
        }
      }),
  );

  it.effect("still blocks on an internal check that applies while airing", () =>
    Effect.gen(function* () {
      // Owen's Finish prints Day 12, past an infobox length of 10 Days.
      const pastDayCount = yield* runPipeline(
        makeAiringSeasonInput({
          seasonInfobox: (infobox) => withInfobox(infobox, { dayCount: 10 }),
        }),
      );

      expect(findingsOf(pastDayCount)).toMatchObject([
        { check: "day_count_vs_last_finish_day", ours: 10, other: 12 },
      ]);

      // A blank Finish reads as still in the game, so it must agree with the vote table's Exits.
      const blankOwen = yield* runPipeline(
        makeAiringSeasonInput({ cast: (cast) => blankFinish(cast, "Owen Brooks") }),
      );

      expect(sourceIssuesOf(blankOwen)).toMatchObject([
        {
          errorKind: "inconsistent_data",
          cell: "cast row 4 (Owen Brooks) Finish",
          detail: "Finish has 0 block(s) but the vote table shows departure #1",
        },
      ]);
    }),
  );

  it.effect("fails an airing Season whose cast table names a Finalist", () =>
    Effect.gen(function* () {
      const result = yield* runPipeline(
        makeAiringSeasonInput({
          cast: (cast) =>
            cast.map((row) =>
              row.page === "Maya Lin"
                ? CastRow.make({
                    ...row,
                    finish: [
                      FinishBlock.make({
                        events: [FinishEvent.cases.sole_survivor.make({})],
                        juryOrdinal: null,
                        day: null,
                        raw: "Sole Survivor",
                      }),
                    ],
                  })
                : row,
            ),
        }),
      );

      expect(sourceIssuesOf(result)).toMatchObject([
        {
          stage: "assemble",
          errorKind: "inconsistent_data",
          cell: "cast row 7 (Maya Lin) Finish",
          detail:
            'Finish "Sole Survivor" names a Finalist, but the vote table has no Jury Vote block',
        },
      ]);
    }),
  );

  it.effect("fails a blank Finish or an unaired Episode in a Season with a Jury Vote block", () =>
    Effect.gen(function* () {
      const complete = makePlainSeasonInput();

      const blank = yield* runPipeline(
        makePlainSeasonInput({ cast: blankFinish(complete.tables.cast, "Devon Park") }),
      );

      expect(sourceIssuesOf(blank)).toMatchObject([
        { errorKind: "missing_data", cell: "cast row 6 (Devon Park) Finish" },
      ]);

      const unaired = yield* runPipeline(makePlainSeasonInput({ unairedEpisodes: [5] }));

      expect(sourceIssuesOf(unaired)).toMatchObject([
        { errorKind: "inconsistent_data", cell: "ep 5", page: "Template:S99epguide" },
      ]);
    }),
  );
});
