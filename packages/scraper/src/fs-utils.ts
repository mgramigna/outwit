import { createHash } from "node:crypto";
import { Effect, FileSystem, Path, Predicate, type Schema } from "effect";
import type { PlatformError } from "effect/PlatformError";

const JSON_PRINT_WIDTH = 100;

export const sha1Hex = (text: string): string =>
  createHash("sha1").update(text, "utf8").digest("hex");

const isJsonPrimitive = (value: Schema.Json): value is null | string | number | boolean =>
  value === null ||
  Predicate.isString(value) ||
  Predicate.isNumber(value) ||
  Predicate.isBoolean(value);

const formatJsonValue = (value: Schema.Json, indent: number, prefixWidth: number): string => {
  if (isJsonPrimitive(value)) {
    return JSON.stringify(value);
  }

  const pad = " ".repeat(indent);
  const childIndent = indent + 2;
  const childPad = " ".repeat(childIndent);

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "[]";
    }

    // Match oxfmt's JSON formatting so written data/ files pass `bun run fmt:check` verbatim.
    if (value.every(isJsonPrimitive)) {
      const inline = `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;

      if (prefixWidth + inline.length <= JSON_PRINT_WIDTH) {
        return inline;
      }
    }

    const items = value.map(
      (item) => `${childPad}${formatJsonValue(item, childIndent, childIndent)}`,
    );

    return `[\n${items.join(",\n")}\n${pad}]`;
  }

  const entries = Object.entries(value);

  if (entries.length === 0) {
    return "{}";
  }

  const lines = entries.map(([key, entryValue], index) => {
    const encodedKey = JSON.stringify(key);
    const trailingCommaWidth = index < entries.length - 1 ? 1 : 0;
    const valuePrefixWidth = childIndent + encodedKey.length + 2 + trailingCommaWidth;

    return `${childPad}${encodedKey}: ${formatJsonValue(entryValue, childIndent, valuePrefixWidth)}`;
  });

  return `{\n${lines.join(",\n")}\n${pad}}`;
};

export const formatPrettyJson = (value: Schema.Json): string => `${formatJsonValue(value, 0, 0)}\n`;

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
