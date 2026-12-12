import { copyFile, mkdir, rm } from "node:fs/promises";
import * as path from "node:path";
import { SCALAR_SCRIPT_PATH } from "../src/http/docs.ts";

// Fills `directory` with exactly the files the Worker publishes as static assets, laid out by URL path.
// The directory is emptied first because everything in it goes public.
export const stageDocsAssets = async (directory: string): Promise<void> => {
  const target = path.join(directory, SCALAR_SCRIPT_PATH);

  // The package doesn't export its browser build, so find it next to the entry point it does export.
  const source = new URL("browser/standalone.js", import.meta.resolve("@scalar/api-reference"));

  await rm(directory, { recursive: true, force: true });
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(source, target);
};
