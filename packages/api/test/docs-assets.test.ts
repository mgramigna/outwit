import { describe, expect, it } from "@effect/vitest";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { stageDocsAssets } from "../scripts/docs-assets.ts";
import { SCALAR_SCRIPT_PATH, SCALAR_VERSION } from "../src/index.ts";

describe("docs static assets", () => {
  it("publishes only the pinned Scalar browser build, at the path the docs page loads", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "outwit-docs-assets-"));

    try {
      await writeFile(path.join(directory, "stale.txt"), "left over from an earlier build");
      await stageDocsAssets(directory);

      const entries = await readdir(directory, { recursive: true, withFileTypes: true });

      const files = entries
        .filter((entry) => !entry.isDirectory())
        .map((entry) => `/${path.relative(directory, path.join(entry.parentPath, entry.name))}`);

      expect(files).toEqual([SCALAR_SCRIPT_PATH]);

      const script = await readFile(path.join(directory, SCALAR_SCRIPT_PATH), "utf8");

      expect(script).toContain(`@scalar/api-reference@${SCALAR_VERSION}`);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
