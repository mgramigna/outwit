import { Effect } from "effect";
import { ExtractError } from "../errors.ts";
import type { PageSource } from "./schema.ts";

const stripWikitextNoise = (wikitext: string): string =>
  wikitext
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<noinclude>[\s\S]*?<\/noinclude>/gi, "")
    .replace(/<\/?includeonly>/gi, "");

const findSwitchBodies = (cleaned: string): ReadonlyArray<string> => {
  const bodies: Array<string> = [];
  const startRe = /\{\{\s*#switch\s*:/gi;
  let match = startRe.exec(cleaned);

  while (match !== null) {
    const bodyStart = match.index + match[0].length;
    let depth = 2;
    let index = bodyStart;

    while (index < cleaned.length && depth > 0) {
      const ch = cleaned[index];

      if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
      }

      index += 1;
    }

    if (depth === 0) {
      // Exclude the closing "}}" (two characters).
      bodies.push(cleaned.slice(bodyStart, index - 2));
      startRe.lastIndex = index;
    } else {
      break;
    }

    match = startRe.exec(cleaned);
  }

  return bodies;
};

const splitTopLevelPipes = (body: string): ReadonlyArray<string> => {
  const parts: Array<string> = [];
  let braceDepth = 0;
  let bracketDepth = 0;
  let start = 0;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];

    if (ch === "{") {
      braceDepth += 1;
    } else if (ch === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (ch === "[") {
      bracketDepth += 1;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (ch === "|" && braceDepth === 0 && bracketDepth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }

  parts.push(body.slice(start));

  return parts;
};

const findTopLevelEquals = (segment: string): number => {
  let braceDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];

    if (ch === "{") {
      braceDepth += 1;
    } else if (ch === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (ch === "[") {
      bracketDepth += 1;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (ch === "=" && braceDepth === 0 && bracketDepth === 0) {
      return i;
    }
  }

  return -1;
};

const toHexByte = (value: number): string => value.toString(16).toUpperCase().padStart(2, "0");

const parseHexFromCssFragment = (fragment: string): string | null => {
  const hex6 = /#([0-9a-fA-F]{6})(?![0-9a-fA-F])/.exec(fragment);

  if (hex6 !== null) {
    return `#${hex6[1]!.toUpperCase()}`;
  }

  const hex3 = /#([0-9a-fA-F]{3})(?![0-9a-fA-F])/.exec(fragment);

  if (hex3 !== null) {
    const [r, g, b] = hex3[1]!.toUpperCase();

    return `#${r}${r}${g}${g}${b}${b}`;
  }

  const rgb = /rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)/i.exec(fragment);

  if (rgb !== null) {
    const r = Number.parseInt(rgb[1]!, 10);
    const g = Number.parseInt(rgb[2]!, 10);
    const b = Number.parseInt(rgb[3]!, 10);

    if (r <= 255 && g <= 255 && b <= 255) {
      return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
    }
  }

  return null;
};

const extractBackgroundHex = (value: string): string | null => {
  // Prefer explicit background / background-color declarations so text `color:` is never picked up.
  const bgMatch = /background(?:-color)?\s*:\s*([^;]+)/i.exec(value);

  if (bgMatch !== null) {
    return parseHexFromCssFragment(bgMatch[1]!);
  }

  // Fallback for bare color declarations without a CSS property name (e.g. `|slug=#c04020`).
  if (!value.includes(":")) {
    return parseHexFromCssFragment(value);
  }

  return null;
};

export const extractTribecolor = Effect.fn("Extract.extractTribecolor")(function* (
  wikitext: string,
  source: PageSource,
): Effect.fn.Return<ReadonlyMap<string, string>, ExtractError> {
  const cleaned = stripWikitextNoise(wikitext);
  const bodies = findSwitchBodies(cleaned);

  if (bodies.length === 0) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "tribecolor",
      page: source.page,
      revId: source.revId,
      cell: "wikitext",
      detail: "Expected {{#switch:...}} block in Template:Tribecolor",
    });
  }

  const colors = new Map<string, string>();

  for (const body of bodies) {
    const segments = splitTopLevelPipes(body);
    let pendingKeys: Array<string> = [];

    // Segment 0 is the switch expression (e.g. `{{{1|}}}`).
    for (let i = 1; i < segments.length; i++) {
      const segment = segments[i]!;
      const eqIndex = findTopLevelEquals(segment);

      if (eqIndex === -1) {
        const key = segment.trim().toLowerCase();

        if (key !== "" && key !== "#default") {
          pendingKeys.push(key);
        }

        continue;
      }

      const key = segment.slice(0, eqIndex).trim().toLowerCase();
      const value = segment.slice(eqIndex + 1).trim();

      const keys = key !== "" && key !== "#default" ? [...pendingKeys, key] : [...pendingKeys];

      pendingKeys = [];

      if (keys.length === 0) {
        continue;
      }

      const hex = extractBackgroundHex(value);

      if (hex === null) {
        continue;
      }

      for (const slug of keys) {
        colors.set(slug, hex);
      }
    }
  }

  return colors;
});
