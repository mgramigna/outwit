import * as fs from "node:fs";
import * as path from "node:path";
import { castawaysJsonSchema, formatDatasetViolation, seasonJsonSchema } from "@outwit/domain";
import { Result } from "effect";
import { generateSeedSqlFromDir } from "./dataset.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const DATA_DIR = path.join(REPO_ROOT, "data");
const SEED_SQL_PATH = path.join(REPO_ROOT, "packages/api/seed/seed.sql");
const SEASON_SCHEMA_PATH = path.join(DATA_DIR, "schema/season.schema.json");
const CASTAWAYS_SCHEMA_PATH = path.join(DATA_DIR, "schema/castaways.schema.json");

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

  const generated = generateSeedSqlFromDir(DATA_DIR);

  if (Result.isFailure(generated)) {
    for (const violation of generated.failure) {
      process.stderr.write(`${formatDatasetViolation(violation)}\n`);
    }

    process.exitCode = 1;

    return;
  }

  const outputs: ReadonlyArray<GeneratedOutput> = [
    {
      relativePath: "packages/api/seed/seed.sql",
      absolutePath: SEED_SQL_PATH,
      content: generated.success,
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
