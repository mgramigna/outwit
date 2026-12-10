import { createHash } from "node:crypto";
import { Effect, FileSystem, Path } from "effect";
import type { PlatformError } from "effect/PlatformError";

export const sha1Hex = (text: string): string =>
  createHash("sha1").update(text, "utf8").digest("hex");

// Write to a sibling temp file in the destination directory and rename into place so an
// interrupted or failed run never leaves a truncated file at the final path.
export const writeFileAtomic = Effect.fn("Scraper.writeFileAtomic")(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  targetPath: string,
  content: string,
): Effect.fn.Return<void, PlatformError> {
  const dir = path.dirname(targetPath);
  const fileName = path.basename(targetPath);

  yield* fs.makeDirectory(dir, { recursive: true });

  const tempPath = yield* fs.makeTempFile({
    directory: dir,
    prefix: `.${fileName}.`,
    suffix: ".tmp",
  });

  yield* fs.writeFileString(tempPath, content).pipe(
    Effect.andThen(fs.rename(tempPath, targetPath)),
    Effect.onError(() => fs.remove(tempPath, { force: true }).pipe(Effect.ignore)),
  );
});
