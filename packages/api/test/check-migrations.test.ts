import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";

const SCRIPT_PATH = path.resolve(import.meta.dirname, "../../../scripts/check-migrations.mjs");
const MIGRATIONS_DIR = "packages/api/migrations";

function git(cwd: string, args: ReadonlyArray<string>): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

function withTempRepo(run: (repoDir: string, baseSha: string) => void): void {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "outwit-check-migrations-"));

  try {
    git(repoDir, ["init", "-b", "main"]);
    fs.mkdirSync(path.join(repoDir, MIGRATIONS_DIR), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, MIGRATIONS_DIR, "0001_initial.sql"),
      "CREATE TABLE season (id TEXT PRIMARY KEY);\n",
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "initial migration"]);

    const baseSha = git(repoDir, ["rev-parse", "HEAD"]);

    run(repoDir, baseSha);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
}

function runCheck(cwd: string, base?: string) {
  const args = base === undefined ? [SCRIPT_PATH] : [SCRIPT_PATH, base];

  return spawnSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
  });
}

describe("check-migrations script", () => {
  it("skips when no base revision or an all-zero base revision is given", () => {
    withTempRepo((repoDir) => {
      const missing = runCheck(repoDir);

      expect(missing.status).toBe(0);
      expect(missing.stdout).toContain("skipped");

      const zeros = runCheck(repoDir, "0000000000000000000000000000000000000000");

      expect(zeros.status).toBe(0);
      expect(zeros.stdout).toContain("skipped");
    });
  });

  it("passes when HEAD has no migration changes against base", () => {
    withTempRepo((repoDir) => {
      const result = runCheck(repoDir, "HEAD");

      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
    });
  });

  it("allows adding a new numbered migration file", () => {
    withTempRepo((repoDir, baseSha) => {
      fs.writeFileSync(
        path.join(repoDir, MIGRATIONS_DIR, "0002_add_index.sql"),
        "CREATE INDEX idx_season ON season (id);\n",
      );
      git(repoDir, ["add", "."]);
      git(repoDir, ["commit", "-m", "add second migration"]);

      const result = runCheck(repoDir, baseSha);

      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
    });
  });

  it("fails when an existing migration is modified", () => {
    withTempRepo((repoDir, baseSha) => {
      fs.writeFileSync(
        path.join(repoDir, MIGRATIONS_DIR, "0001_initial.sql"),
        "CREATE TABLE season (id TEXT PRIMARY KEY, number INTEGER NOT NULL);\n",
      );
      git(repoDir, ["add", "."]);
      git(repoDir, ["commit", "-m", "edit initial migration"]);

      const result = runCheck(repoDir, baseSha);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Existing migrations are immutable");
      expect(result.stderr).toContain("M\tpackages/api/migrations/0001_initial.sql");
    });
  });

  it("fails when an existing migration is deleted", () => {
    withTempRepo((repoDir, baseSha) => {
      fs.unlinkSync(path.join(repoDir, MIGRATIONS_DIR, "0001_initial.sql"));
      git(repoDir, ["add", "-A"]);
      git(repoDir, ["commit", "-m", "delete initial migration"]);

      const result = runCheck(repoDir, baseSha);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Existing migrations are immutable");
      expect(result.stderr).toContain("D\tpackages/api/migrations/0001_initial.sql");
    });
  });

  it("fails when an existing migration is renamed", () => {
    withTempRepo((repoDir, baseSha) => {
      fs.renameSync(
        path.join(repoDir, MIGRATIONS_DIR, "0001_initial.sql"),
        path.join(repoDir, MIGRATIONS_DIR, "0001_renamed.sql"),
      );
      git(repoDir, ["add", "-A"]);
      git(repoDir, ["commit", "-m", "rename initial migration"]);

      const result = runCheck(repoDir, baseSha);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Existing migrations are immutable");
      expect(result.stderr).toContain("D\tpackages/api/migrations/0001_initial.sql");
    });
  });
});
