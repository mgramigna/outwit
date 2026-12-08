import { Predicate, Result, Schema, SchemaIssue } from "effect";
import type { StandardSchemaV1 } from "effect/StandardSchema";
import { AuthoredSeason, type Dataset } from "./dataset.ts";
import type { Season } from "./season.ts";

export interface RawDatasetFile {
  readonly path: string;
  readonly content: unknown;
}

export const DatasetViolation = Schema.Struct({
  path: Schema.String,
  message: Schema.String,
});

export interface DatasetViolation extends Schema.Schema.Type<typeof DatasetViolation> {}

export class DatasetValidationError extends Schema.TaggedError<
  DatasetValidationError,
  { readonly brand: unique symbol }
>()("DatasetValidationError", {
  violations: Schema.Array(DatasetViolation),
}) {}

const SEASON_FILE_PATTERN = /^seasons\/([1-9]\d*)\.json$/;
const IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const decodeAuthoredSeason = Schema.decodeUnknownResult(AuthoredSeason);
const formatStandardIssues = SchemaIssue.makeFormatterStandardSchemaV1();

interface DecodedSeasonFile {
  readonly path: string;
  readonly fileNumber: number | undefined;
  readonly season: Season;
}

function toSeason(authored: AuthoredSeason): Season {
  return {
    id: authored.id,
    number: authored.number,
    title: authored.title,
    location: authored.location,
    filmingStart: authored.filmingStart,
    filmingEnd: authored.filmingEnd,
    premiereDate: authored.premiereDate,
    finaleDate: authored.finaleDate,
    dayCount: authored.dayCount,
  };
}

function formatFieldPath(
  segments: ReadonlyArray<PropertyKey | StandardSchemaV1.PathSegment> | undefined,
): string {
  if (segments === undefined || segments.length === 0) {
    return "";
  }

  let formatted = "";

  for (const segment of segments) {
    const key = Predicate.isObject(segment) ? segment.key : segment;

    if (Predicate.isNumber(key)) {
      formatted += `[${key}]`;
    } else if (Predicate.isString(key)) {
      if (formatted === "") {
        formatted = key;
      } else if (IDENTIFIER_PATTERN.test(key)) {
        formatted += `.${key}`;
      } else {
        formatted += `[${JSON.stringify(key)}]`;
      }
    } else {
      formatted += `[${String(key)}]`;
    }
  }

  return formatted;
}

function formatViolationPath(filePath: string, fieldPath: string): string {
  return fieldPath === "" ? filePath : `${filePath} › ${fieldPath}`;
}

function recordOccurrence<K>(map: Map<K, Array<string>>, key: K, path: string): void {
  const existing = map.get(key);

  if (existing === undefined) {
    map.set(key, [path]);
  } else {
    existing.push(path);
  }
}

function collectDuplicateViolations<K>(
  occurrences: ReadonlyMap<K, ReadonlyArray<string>>,
  describe: (key: K, otherPaths: ReadonlyArray<string>) => string,
  violations: Array<DatasetViolation>,
): void {
  for (const [key, paths] of occurrences) {
    if (paths.length <= 1) {
      continue;
    }

    for (let index = 0; index < paths.length; index++) {
      const currentPath = paths[index];

      if (currentPath === undefined) {
        continue;
      }

      const otherPaths = paths.filter((_, otherIndex) => otherIndex !== index);

      violations.push({
        path: currentPath,
        message: describe(key, otherPaths),
      });
    }
  }
}

export function formatDatasetViolation(violation: DatasetViolation): string {
  return `${violation.path}: ${violation.message}`;
}

export function validateDataset(
  files: ReadonlyArray<RawDatasetFile>,
): Result.Result<Dataset, DatasetValidationError> {
  const violations: Array<DatasetViolation> = [];
  const decodedSeasons: Array<DecodedSeasonFile> = [];

  for (const file of files) {
    const seasonMatch = SEASON_FILE_PATTERN.exec(file.path);

    let fileNumber: number | undefined;

    if (seasonMatch !== null) {
      fileNumber = Number(seasonMatch[1]);
    } else if (file.path.startsWith("seasons/")) {
      violations.push({
        path: file.path,
        message: "Season file path must match seasons/<number>.json with a positive integer",
      });
    } else {
      violations.push({
        path: file.path,
        message: "Unrecognized dataset file path",
      });

      continue;
    }

    const decoded = decodeAuthoredSeason(file.content, {
      errors: "all",
      onExcessProperty: "error",
    });

    if (Result.isFailure(decoded)) {
      const { issues } = formatStandardIssues(decoded.failure.issue);

      for (const issue of issues) {
        violations.push({
          path: formatViolationPath(file.path, formatFieldPath(issue.path)),
          message: issue.message,
        });
      }

      continue;
    }

    decodedSeasons.push({
      path: file.path,
      fileNumber,
      season: toSeason(decoded.success),
    });
  }

  const idsByValue = new Map<string, Array<string>>();
  const seasonsByNumber = new Map<number, Array<string>>();

  for (const entry of decodedSeasons) {
    if (entry.fileNumber !== undefined && entry.season.number !== entry.fileNumber) {
      violations.push({
        path: formatViolationPath(entry.path, "number"),
        message: `Season number ${entry.season.number} does not match file path (${entry.path})`,
      });
    }

    recordOccurrence(idsByValue, entry.season.id, formatViolationPath(entry.path, "id"));
    recordOccurrence(
      seasonsByNumber,
      entry.season.number,
      formatViolationPath(entry.path, "number"),
    );
  }

  collectDuplicateViolations(
    idsByValue,
    (id, otherPaths) => `Duplicate ID "${id}" (also used at ${otherPaths.join(", ")})`,
    violations,
  );

  collectDuplicateViolations(
    seasonsByNumber,
    (number, otherPaths) =>
      `Duplicate season number ${number} (also used at ${otherPaths.join(", ")})`,
    violations,
  );

  if (violations.length > 0) {
    return Result.fail(new DatasetValidationError({ violations }));
  }

  return Result.succeed({
    seasons: decodedSeasons.map((entry) => entry.season).toSorted((a, b) => a.number - b.number),
  });
}
