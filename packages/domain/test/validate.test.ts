import { describe, expect, it } from "@effect/vitest";
import { Result } from "effect";
import {
  deriveDataset,
  seasonJsonSchema,
  validateDataset,
  type RawDatasetFile,
} from "../src/index.ts";

const SEASON_1_ID = "szn_01M9BT4N54Y11B9EKFDRC461MT";
const SEASON_2_ID = "szn_01M9BT4N6HYTPMQXV0PV6DN1W2";
const SEASON_3_ID = "szn_01M9BT4N80K58AGX1BBTRWXCB8";

interface SeasonFixtureInput {
  readonly $schema?: string;
  readonly id?: string;
  readonly number?: number;
  readonly title?: string | null;
  readonly location?: string | null;
  readonly filmingStart?: string | null;
  readonly filmingEnd?: string | null;
  readonly premiereDate?: string | null;
  readonly finaleDate?: string | null;
  readonly dayCount?: number | null;
}

function seasonFixture(overrides: SeasonFixtureInput = {}) {
  return {
    $schema: "../schema/season.schema.json",
    id: SEASON_1_ID,
    number: 1,
    title: "Coral Shoals",
    location: "Isla Corales, Panama",
    filmingStart: "2024-03-04",
    filmingEnd: "2024-04-11",
    premiereDate: "2024-09-18",
    finaleDate: "2024-12-11",
    dayCount: 39,
    ...overrides,
  };
}

describe("validateDataset", () => {
  it("accepts a valid dataset, strips $schema, and sorts seasons by number", () => {
    const files: ReadonlyArray<RawDatasetFile> = [
      {
        path: "seasons/3.json",
        content: seasonFixture({
          id: SEASON_3_ID,
          number: 3,
          title: null,
          finaleDate: null,
          dayCount: null,
        }),
      },
      {
        path: "seasons/1.json",
        content: seasonFixture({
          id: SEASON_1_ID,
          number: 1,
        }),
      },
    ];

    const result = validateDataset(files);

    expect(Result.isSuccess(result)).toBe(true);

    if (Result.isFailure(result)) {
      return;
    }

    expect(result.success.seasons.map((season) => season.number)).toEqual([1, 3]);
    expect(result.success.seasons[0]).not.toHaveProperty("$schema");
    expect(result.success.seasons[1]?.title).toBeNull();

    const derived = deriveDataset(result.success);

    expect(derived.seasons).toEqual(result.success.seasons);
  });

  it("reports a duplicate ID across two seasons with both paths", () => {
    const files: ReadonlyArray<RawDatasetFile> = [
      {
        path: "seasons/1.json",
        content: seasonFixture({ id: SEASON_1_ID, number: 1 }),
      },
      {
        path: "seasons/2.json",
        content: seasonFixture({ id: SEASON_1_ID, number: 2 }),
      },
    ];

    const result = validateDataset(files);

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isSuccess(result)) {
      return;
    }

    const paths = result.failure.violations.map((violation) => violation.path);

    expect(paths).toContain("seasons/1.json › id");
    expect(paths).toContain("seasons/2.json › id");
    expect(result.failure.violations).toHaveLength(2);
  });

  it("reports a bad ID prefix with its field path", () => {
    const files: ReadonlyArray<RawDatasetFile> = [
      {
        path: "seasons/1.json",
        content: seasonFixture({
          id: "cst_01M9BT4N54Y11B9EKFDRC461MT",
          number: 1,
        }),
      },
    ];

    const result = validateDataset(files);

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isSuccess(result)) {
      return;
    }

    expect(result.failure.violations).toEqual([
      expect.objectContaining({
        path: "seasons/1.json › id",
        message: expect.stringContaining("szn_"),
      }),
    ]);
  });

  it("reports file-number mismatch and duplicate season numbers", () => {
    const files: ReadonlyArray<RawDatasetFile> = [
      {
        path: "seasons/1.json",
        content: seasonFixture({ id: SEASON_1_ID, number: 1 }),
      },
      {
        path: "seasons/2.json",
        content: seasonFixture({ id: SEASON_2_ID, number: 1 }),
      },
    ];

    const result = validateDataset(files);

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isSuccess(result)) {
      return;
    }

    const paths = result.failure.violations.map((violation) => violation.path);

    expect(paths).toContain("seasons/1.json › number");
    expect(paths).toContain("seasons/2.json › number");
    expect(
      result.failure.violations.some(
        (violation) =>
          violation.path === "seasons/2.json › number" &&
          violation.message.includes("does not match file path"),
      ),
    ).toBe(true);
  });

  it("collects every schema and cross-row violation in a single pass", () => {
    const files: ReadonlyArray<RawDatasetFile> = [
      {
        path: "seasons/1.json",
        content: {
          ...seasonFixture({
            id: "cst_01M9BT4N54Y11B9EKFDRC461MT",
            number: 0,
            premiereDate: "not-a-date",
          }),
          unexpectedField: true,
        },
      },
      {
        path: "seasons/2.json",
        content: seasonFixture({ id: SEASON_2_ID, number: 2 }),
      },
      {
        path: "seasons/3.json",
        content: seasonFixture({ id: SEASON_2_ID, number: 4 }),
      },
      {
        path: "seasons/not-a-number.json",
        content: seasonFixture({ id: SEASON_3_ID, number: 5 }),
      },
    ];

    const result = validateDataset(files);

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isSuccess(result)) {
      return;
    }

    const paths = result.failure.violations.map((violation) => violation.path);

    expect(paths).toContain("seasons/1.json › id");
    expect(paths).toContain("seasons/1.json › number");
    expect(paths).toContain("seasons/1.json › premiereDate");
    expect(paths).toContain("seasons/1.json › unexpectedField");
    expect(paths).toContain("seasons/2.json › id");
    expect(paths).toContain("seasons/3.json › id");
    expect(paths).toContain("seasons/3.json › number");
    expect(paths).toContain("seasons/not-a-number.json");
  });

  it("reports non-object root content at the file path", () => {
    const result = validateDataset([{ path: "seasons/1.json", content: "not an object" }]);

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isSuccess(result)) {
      return;
    }

    expect(result.failure.violations[0]?.path).toBe("seasons/1.json");
  });
});

describe("seasonJsonSchema", () => {
  it("generates a Draft 2020-12 schema allowing $schema and rejecting excess keys", () => {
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
    ]);
  });
});
