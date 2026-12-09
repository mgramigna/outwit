import * as fs from "node:fs";
import * as path from "node:path";
import {
  castawaysJsonSchema,
  deriveDataset,
  formatDatasetViolation,
  seasonJsonSchema,
  validateDataset,
  type DatasetViolation,
  type RawDatasetFile,
} from "@outwit/domain";
import { Result, Schema } from "effect";
import { seedSql } from "../src/seed.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const DATA_DIR = path.join(REPO_ROOT, "data");
const SEASONS_DIR = path.join(DATA_DIR, "seasons");
const SEED_SQL_PATH = path.join(REPO_ROOT, "packages/api/seed/seed.sql");
const CASTAWAYS_PATH = path.join(DATA_DIR, "castaways.json");
const SEASON_SCHEMA_PATH = path.join(DATA_DIR, "schema/season.schema.json");
const CASTAWAYS_SCHEMA_PATH = path.join(DATA_DIR, "schema/castaways.schema.json");

const decodeJsonText = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Json));

interface GeneratedOutput {
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly content: string;
}

function readExisting(filePath: string): string | undefined {
  if (!fs.existsSync(filePath)) {
    return undefined;
  }

  return fs.readFileSync(filePath, "utf8");
}

interface LoadedSeasonFiles {
  readonly files: ReadonlyArray<RawDatasetFile>;
  readonly parseViolations: ReadonlyArray<DatasetViolation>;
}

function loadRawFile(
  relativePath: string,
  absolutePath: string,
  files: Array<RawDatasetFile>,
  parseViolations: Array<DatasetViolation>,
): void {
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

function loadRawDatasetFiles(): LoadedSeasonFiles {
  const entries = fs
    .readdirSync(SEASONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .toSorted((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));

  const files: Array<RawDatasetFile> = [];
  const parseViolations: Array<DatasetViolation> = [];

  loadRawFile("castaways.json", CASTAWAYS_PATH, files, parseViolations);

  for (const entry of entries) {
    loadRawFile(
      `seasons/${entry.name}`,
      path.join(SEASONS_DIR, entry.name),
      files,
      parseViolations,
    );
  }

  return { files, parseViolations };
}

function formatJsonSchema(schema: ReturnType<typeof seasonJsonSchema>): string {
  return `${JSON.stringify(schema, null, 2)}\n`;
}

function run(): void {
  const args = process.argv.slice(2);
  const checkMode = args.length === 1 && args[0] === "--check";

  if (args.length > 0 && !checkMode) {
    process.stderr.write("Usage: bun packages/api/scripts/generate.ts [--check]\n");

    process.exitCode = 1;

    return;
  }

  const { files, parseViolations } = loadRawDatasetFiles();
  const validated = validateDataset(files);

  const violations: Array<DatasetViolation> = [...parseViolations];

  if (Result.isFailure(validated)) {
    violations.push(...validated.failure.violations);
  }

  if (violations.length > 0) {
    for (const violation of violations) {
      process.stderr.write(`${formatDatasetViolation(violation)}\n`);
    }

    process.exitCode = 1;

    return;
  }

  if (Result.isFailure(validated)) {
    return;
  }

  const derived = deriveDataset(validated.success);

  const outputs: ReadonlyArray<GeneratedOutput> = [
    {
      relativePath: "packages/api/seed/seed.sql",
      absolutePath: SEED_SQL_PATH,
      content: seedSql(derived),
    },
    {
      relativePath: "data/schema/season.schema.json",
      absolutePath: SEASON_SCHEMA_PATH,
      content: formatJsonSchema(seasonJsonSchema()),
    },
    {
      relativePath: "data/schema/castaways.schema.json",
      absolutePath: CASTAWAYS_SCHEMA_PATH,
      content: formatJsonSchema(castawaysJsonSchema()),
    },
  ];

  if (checkMode) {
    const stale: Array<string> = [];

    for (const output of outputs) {
      const existing = readExisting(output.absolutePath);

      if (existing !== output.content) {
        stale.push(output.relativePath);
      }
    }

    if (stale.length > 0) {
      for (const file of stale) {
        process.stderr.write(`Stale generated file: ${file}\n`);
      }

      process.stderr.write("Run `bun run generate` to update.\n");

      process.exitCode = 1;
    }

    return;
  }

  for (const output of outputs) {
    fs.mkdirSync(path.dirname(output.absolutePath), { recursive: true });
    fs.writeFileSync(output.absolutePath, output.content, "utf8");
  }
}

run();
