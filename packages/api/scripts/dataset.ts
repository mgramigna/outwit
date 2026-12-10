import * as fs from "node:fs";
import * as path from "node:path";
import {
  deriveDataset,
  validateDataset,
  type DatasetViolation,
  type RawDatasetFile,
} from "@outwit/domain";
import { Result, Schema } from "effect";
import { seedSql } from "../src/seed.ts";

const decodeJsonText = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Json));

function loadRawFile(
  relativePath: string,
  absolutePath: string,
  files: Array<RawDatasetFile>,
  parseViolations: Array<DatasetViolation>,
): void {
  if (!fs.existsSync(absolutePath)) {
    return;
  }

  const parsed = decodeJsonText(fs.readFileSync(absolutePath, "utf8"));

  if (Result.isFailure(parsed)) {
    parseViolations.push({
      path: relativePath,
      message: `Invalid JSON: ${parsed.failure.message}`,
    });

    return;
  }

  files.push({ path: relativePath, content: parsed.success });
}

// Loads a dataset directory (`castaways.json` plus any `seasons/*.json`), validates it through the
// domain, derives import-time columns, and returns the deterministic seed SQL. An absent `seasons/`
// directory is valid (empty dataset; git does not track empty directories).
export function generateSeedSqlFromDir(
  dataDir: string,
): Result.Result<string, ReadonlyArray<DatasetViolation>> {
  const files: Array<RawDatasetFile> = [];
  const parseViolations: Array<DatasetViolation> = [];

  loadRawFile("castaways.json", path.join(dataDir, "castaways.json"), files, parseViolations);

  const seasonsDir = path.join(dataDir, "seasons");

  if (fs.existsSync(seasonsDir)) {
    const entries = fs
      .readdirSync(seasonsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .toSorted((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));

    for (const entry of entries) {
      loadRawFile(
        `seasons/${entry.name}`,
        path.join(seasonsDir, entry.name),
        files,
        parseViolations,
      );
    }
  }

  const validated = validateDataset(files);
  const violations: Array<DatasetViolation> = [...parseViolations];

  if (Result.isFailure(validated)) {
    violations.push(...validated.failure.violations);
  }

  if (violations.length > 0 || Result.isFailure(validated)) {
    return Result.fail(violations);
  }

  return Result.succeed(seedSql(deriveDataset(validated.success)));
}
