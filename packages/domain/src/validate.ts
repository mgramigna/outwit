import { Predicate, Result, Schema, SchemaIssue, Struct } from "effect";
import type { StandardSchemaV1 } from "effect/StandardSchema";
import type { Castaway } from "./castaway.ts";
import {
  AuthoredCastawaysFile,
  AuthoredSeasonFile,
  type Dataset,
  type SeasonDataset,
} from "./dataset.ts";
import type { CastawayId } from "./ids.ts";
import {
  collectDuplicateViolations,
  formatViolationPath,
  recordOccurrence,
} from "./rules/helpers.ts";
import { collectSeasonIds, validateSeason, type DecodedSeasonFile } from "./rules/season.ts";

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

const CASTAWAYS_FILE_PATH = "castaways.json";

const decodeAuthoredSeason = Schema.decodeUnknownResult(AuthoredSeasonFile);
const decodeAuthoredCastaways = Schema.decodeUnknownResult(AuthoredCastawaysFile);
const formatStandardIssues = SchemaIssue.makeFormatterStandardSchemaV1();

function toSeason(authored: AuthoredSeasonFile): SeasonDataset {
  return Struct.omit(authored, ["$schema"]);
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

export function formatDatasetViolation(violation: DatasetViolation): string {
  return `${violation.path}: ${violation.message}`;
}

export function validateDataset(
  files: ReadonlyArray<RawDatasetFile>,
): Result.Result<Dataset, DatasetValidationError> {
  const violations: Array<DatasetViolation> = [];
  const decodedSeasons: Array<DecodedSeasonFile> = [];
  const castaways: Array<Castaway> = [];
  let castawaysFileCount = 0;
  let hasDecodedCastaways = false;

  for (const file of files) {
    if (file.path === CASTAWAYS_FILE_PATH) {
      castawaysFileCount += 1;

      if (castawaysFileCount > 1) {
        violations.push({
          path: CASTAWAYS_FILE_PATH,
          message: 'Duplicate file "castaways.json" (expected exactly once)',
        });
      }

      const decodedCastaways = decodeAuthoredCastaways(file.content, {
        errors: "all",
        onExcessProperty: "error",
      });

      if (Result.isFailure(decodedCastaways)) {
        const { issues } = formatStandardIssues(decodedCastaways.failure.issue);

        for (const issue of issues) {
          violations.push({
            path: formatViolationPath(file.path, formatFieldPath(issue.path)),
            message: issue.message,
          });
        }
      } else if (castawaysFileCount === 1) {
        hasDecodedCastaways = true;
        castaways.push(...decodedCastaways.success.castaways);
      }

      continue;
    }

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

  if (castawaysFileCount === 0) {
    violations.push({
      path: CASTAWAYS_FILE_PATH,
      message: 'Missing required file "castaways.json"',
    });
  }

  const idsByValue = new Map<string, Array<string>>();
  const wikiPageIds = new Map<number, Array<string>>();
  const castawayIds = new Set<CastawayId>();

  for (let index = 0; index < castaways.length; index++) {
    const castaway = castaways[index];

    if (castaway === undefined) {
      continue;
    }

    castawayIds.add(castaway.id);
    recordOccurrence(
      idsByValue,
      castaway.id,
      formatViolationPath(CASTAWAYS_FILE_PATH, `castaways[${index}].id`),
    );
    recordOccurrence(
      wikiPageIds,
      castaway.wikiPageId,
      formatViolationPath(CASTAWAYS_FILE_PATH, `castaways[${index}].wikiPageId`),
    );
  }

  const seasonsByNumber = new Map<number, Array<string>>();
  const referencedCastawayIds = new Set<CastawayId>();

  for (const entry of decodedSeasons) {
    if (entry.fileNumber !== undefined && entry.season.number !== entry.fileNumber) {
      violations.push({
        path: formatViolationPath(entry.path, "number"),
        message: `Season number ${entry.season.number} does not match file path (${entry.path})`,
      });
    }

    collectSeasonIds(entry, idsByValue);
    recordOccurrence(
      seasonsByNumber,
      entry.season.number,
      formatViolationPath(entry.path, "number"),
    );

    for (const appearance of entry.season.appearances) {
      referencedCastawayIds.add(appearance.castawayId);
    }
  }

  collectDuplicateViolations(
    idsByValue,
    (id, otherPaths) => `Duplicate ID "${id}" (also used at ${otherPaths.join(", ")})`,
    violations,
  );

  collectDuplicateViolations(
    wikiPageIds,
    (wikiPageId, otherPaths) =>
      `Duplicate wikiPageId ${wikiPageId} (also used at ${otherPaths.join(", ")})`,
    violations,
  );

  collectDuplicateViolations(
    seasonsByNumber,
    (number, otherPaths) =>
      `Duplicate season number ${number} (also used at ${otherPaths.join(", ")})`,
    violations,
  );

  for (const entry of decodedSeasons) {
    validateSeason(
      entry,
      {
        castawayIds,
        checkCastawayRefs: hasDecodedCastaways,
      },
      violations,
    );
  }

  for (let index = 0; index < castaways.length; index++) {
    const castaway = castaways[index];

    if (castaway !== undefined && !referencedCastawayIds.has(castaway.id)) {
      violations.push({
        path: formatViolationPath(CASTAWAYS_FILE_PATH, `castaways[${index}].id`),
        message: `Castaway "${castaway.name}" ("${castaway.id}") has no Appearances in any Season`,
      });
    }
  }

  if (violations.length > 0) {
    return Result.fail(new DatasetValidationError({ violations }));
  }

  return Result.succeed({
    castaways,
    seasons: decodedSeasons.map((entry) => entry.season).toSorted((a, b) => a.number - b.number),
  });
}
