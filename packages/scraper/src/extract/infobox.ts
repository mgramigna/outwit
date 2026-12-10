import { CalendarDate } from "@outwit/domain";
import { Effect, Option, Predicate, Schema } from "effect";
import { ExtractError } from "../errors.ts";
import { HtmlParser } from "../html/parser.ts";
import type { PageProperties } from "../schema.ts";
import { CastawayInfobox, type PageSource } from "./schema.ts";

const PortableInfoboxEntry = Schema.Struct({
  type: Schema.String,
  data: Schema.optionalKey(Schema.Array(Schema.Json)),
});

const PortableInfoboxListFromJson = Schema.fromJsonString(Schema.Array(PortableInfoboxEntry));

const PortableInfoboxDataNode = Schema.Struct({
  type: Schema.Literal("data"),
  data: Schema.Struct({
    source: Schema.String,
    value: Schema.optionalKey(Schema.NullOr(Schema.Json)),
  }),
});

const PortableInfoboxContainerNode = Schema.Struct({
  data: Schema.Struct({
    value: Schema.Array(Schema.Json),
  }),
});

const PortableInfoboxArrayDataNode = Schema.Struct({
  data: Schema.Array(Schema.Json),
});

const MONTHS = new Map<string, number>([
  ["january", 1],
  ["february", 2],
  ["march", 3],
  ["april", 4],
  ["may", 5],
  ["june", 6],
  ["july", 7],
  ["august", 8],
  ["september", 9],
  ["october", 10],
  ["november", 11],
  ["december", 12],
]);

const pad2 = (value: number): string => String(value).padStart(2, "0");

const pad4 = (value: number): string => String(value).padStart(4, "0");

const normalizeWhitespace = (value: string): string =>
  value
    .replace(/[ \t\u00A0]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const stripTrailingAge = (value: string): string =>
  value.replace(/\s*\(aged?\s+\d+\)\s*$/i, "").trim();

const buildCalendarDate = Effect.fn("Extract.buildCalendarDate")(function* (
  year: number,
  month: number,
  day: number,
  rawLabel: string,
  source: PageSource,
): Effect.fn.Return<CalendarDate, ExtractError> {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell: "infobox birthdate",
      detail: `Invalid calendar date in birthdate "${rawLabel}"`,
    });
  }

  // Verify real Gregorian calendar existence (e.g. reject 1985-02-29 or 1984-04-31).
  const check = new Date(Date.UTC(year, month - 1, day));

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell: "infobox birthdate",
      detail: `Nonexistent calendar date in birthdate "${rawLabel}"`,
    });
  }

  const formatted = `${pad4(year)}-${pad2(month)}-${pad2(day)}`;

  return yield* Schema.decodeEffect(CalendarDate)(formatted).pipe(
    Effect.mapError(
      (cause) =>
        new ExtractError({
          kind: "invalid_cell",
          table: "infobox",
          page: source.page,
          revId: source.revId,
          cell: "infobox birthdate",
          detail: `Could not decode calendar date "${formatted}" from birthdate "${rawLabel}": ${cause.message}`,
          cause,
        }),
    ),
  );
});

const parseStrictIsoDate = Effect.fn("Extract.parseStrictIsoDate")(function* (
  text: string,
  source: PageSource,
): Effect.fn.Return<CalendarDate, ExtractError> {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);

  if (match === null) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell: "infobox birthdate",
      detail: `Expected ISO date YYYY-MM-DD in birthdate, found "${text}"`,
    });
  }

  return yield* buildCalendarDate(
    Number.parseInt(match[1]!, 10),
    Number.parseInt(match[2]!, 10),
    Number.parseInt(match[3]!, 10),
    text,
    source,
  );
});

const parseWrittenOrIsoDate = Effect.fn("Extract.parseWrittenOrIsoDate")(function* (
  text: string,
  source: PageSource,
): Effect.fn.Return<CalendarDate, ExtractError> {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return yield* parseStrictIsoDate(text, source);
  }

  // Month D, YYYY (e.g. "June 14, 1984")
  const mdyMatch = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/.exec(text);

  if (mdyMatch !== null) {
    const month = MONTHS.get(mdyMatch[1]!.toLowerCase());

    if (month !== undefined) {
      return yield* buildCalendarDate(
        Number.parseInt(mdyMatch[3]!, 10),
        month,
        Number.parseInt(mdyMatch[2]!, 10),
        text,
        source,
      );
    }
  }

  // D Month YYYY (e.g. "14 June 1984")
  const dmyMatch = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(text);

  if (dmyMatch !== null) {
    const month = MONTHS.get(dmyMatch[2]!.toLowerCase());

    if (month !== undefined) {
      return yield* buildCalendarDate(
        Number.parseInt(dmyMatch[3]!, 10),
        month,
        Number.parseInt(dmyMatch[1]!, 10),
        text,
        source,
      );
    }
  }

  return yield* new ExtractError({
    kind: "invalid_cell",
    table: "infobox",
    page: source.page,
    revId: source.revId,
    cell: "infobox birthdate",
    detail: `Malformed birthdate "${text}"`,
  });
});

const decodeBirthDateHtml = Effect.fn("Extract.decodeBirthDateHtml")(function* (
  rawHtml: string,
  source: PageSource,
): Effect.fn.Return<CalendarDate | null, ExtractError, HtmlParser> {
  const parser = yield* HtmlParser;

  const doc = yield* parser
    .parseDocument(`<div data-outwit-infobox-root="1">${rawHtml}</div>`)
    .pipe(
      Effect.mapError(
        (cause) =>
          new ExtractError({
            kind: "html_parse",
            table: "infobox",
            page: source.page,
            revId: source.revId,
            cell: "infobox birthdate",
            detail: cause.detail,
            cause,
          }),
      ),
    );

  const root = doc.querySelector('[data-outwit-infobox-root="1"]');

  if (root === null) {
    return yield* new ExtractError({
      kind: "html_parse",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell: "infobox birthdate",
      detail: "Failed to locate parsed birthdate fragment root",
    });
  }

  for (const sup of root.querySelectorAll("sup")) {
    sup.remove();
  }

  for (const ref of root.querySelectorAll('[typeof~="mw:Extension/ref"]')) {
    ref.remove();
  }

  for (const br of root.querySelectorAll("br")) {
    br.replaceWithText(" ");
  }

  const bdayNodes = root.querySelectorAll(".bday");

  if (bdayNodes.length > 1) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell: "infobox birthdate",
      detail: `Expected at most one .bday span in birthdate, found ${bdayNodes.length}`,
    });
  }

  const bdayNode = bdayNodes[0];

  if (bdayNode !== undefined) {
    const bdayText = normalizeWhitespace(bdayNode.textContent);
    const bdayDate = yield* parseStrictIsoDate(bdayText, source);

    bdayNode.remove();

    const remaining = stripTrailingAge(normalizeWhitespace(root.textContent))
      .replace(/\(\s*\)/g, "")
      .trim();

    if (remaining !== "") {
      const visibleDate = yield* parseWrittenOrIsoDate(remaining, source);

      if (visibleDate !== bdayDate) {
        return yield* new ExtractError({
          kind: "invalid_cell",
          table: "infobox",
          page: source.page,
          revId: source.revId,
          cell: "infobox birthdate",
          detail: `Visible birthdate "${remaining}" (${visibleDate}) disagrees with .bday "${bdayText}" (${bdayDate})`,
        });
      }
    }

    return bdayDate;
  }

  const text = stripTrailingAge(normalizeWhitespace(root.textContent));

  if (text === "") {
    return null;
  }

  const parenthesizedIso = /^(.*?)\s*\((\d{4}-\d{2}-\d{2})\)\s*$/.exec(text);

  if (parenthesizedIso !== null) {
    const prefix = parenthesizedIso[1]!.trim();
    const isoText = parenthesizedIso[2]!;
    const isoDate = yield* parseStrictIsoDate(isoText, source);

    if (prefix !== "") {
      const visibleDate = yield* parseWrittenOrIsoDate(prefix, source);

      if (visibleDate !== isoDate) {
        return yield* new ExtractError({
          kind: "invalid_cell",
          table: "infobox",
          page: source.page,
          revId: source.revId,
          cell: "infobox birthdate",
          detail: `Visible birthdate "${prefix}" (${visibleDate}) disagrees with parenthesized ISO date "${isoText}" (${isoDate})`,
        });
      }
    }

    return isoDate;
  }

  return yield* parseWrittenOrIsoDate(text, source);
});

const collectBirthDateValues = Effect.fn("Extract.collectBirthDateValues")(function* (
  nodes: ReadonlyArray<Schema.Json>,
  source: PageSource,
  collected: Array<string>,
): Effect.fn.Return<void, ExtractError> {
  for (const node of nodes) {
    const dataNode = Schema.decodeUnknownOption(PortableInfoboxDataNode)(node);

    if (Option.isSome(dataNode)) {
      if (dataNode.value.data.source.trim().toLowerCase() === "birthdate") {
        const rawValue = dataNode.value.data.value;

        if (rawValue === undefined || rawValue === null) {
          continue;
        }

        if (!Predicate.isString(rawValue)) {
          return yield* new ExtractError({
            kind: "invalid_cell",
            table: "infobox",
            page: source.page,
            revId: source.revId,
            cell: "infobox birthdate",
            detail: "Expected string value for infobox birthdate",
          });
        }

        collected.push(rawValue);
      }

      continue;
    }

    // PortableInfobox nests data nodes inside group/panel/section containers via data.value arrays.
    const containerNode = Schema.decodeUnknownOption(PortableInfoboxContainerNode)(node);

    if (Option.isSome(containerNode)) {
      yield* collectBirthDateValues(containerNode.value.data.value, source, collected);
      continue;
    }

    const arrayDataNode = Schema.decodeUnknownOption(PortableInfoboxArrayDataNode)(node);

    if (Option.isSome(arrayDataNode)) {
      yield* collectBirthDateValues(arrayDataNode.value.data, source, collected);
    }
  }
});

export const extractCastawayInfobox = Effect.fn("Extract.extractCastawayInfobox")(function* (
  properties: PageProperties,
  source: PageSource,
): Effect.fn.Return<CastawayInfobox, ExtractError, HtmlParser> {
  const rawInfoboxes = properties["infoboxes"];

  if (rawInfoboxes === undefined) {
    return CastawayInfobox.make({ birthDate: null });
  }

  if (!Predicate.isString(rawInfoboxes)) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell: "properties.infoboxes",
      detail: "Expected properties.infoboxes to be a JSON string",
    });
  }

  const infoboxes = yield* Schema.decodeEffect(PortableInfoboxListFromJson)(rawInfoboxes).pipe(
    Effect.mapError(
      (cause) =>
        new ExtractError({
          kind: "invalid_cell",
          table: "infobox",
          page: source.page,
          revId: source.revId,
          cell: "properties.infoboxes",
          detail: `Malformed PortableInfobox JSON in properties.infoboxes: ${cause.message}`,
          cause,
        }),
    ),
  );

  const rawBirthDates: Array<string> = [];

  for (const infobox of infoboxes) {
    if (infobox.data !== undefined) {
      yield* collectBirthDateValues(infobox.data, source, rawBirthDates);
    }
  }

  let resolvedBirthDate: CalendarDate | null = null;

  for (const rawValue of rawBirthDates) {
    const parsed = yield* decodeBirthDateHtml(rawValue, source);

    if (parsed === null) {
      continue;
    }

    if (resolvedBirthDate !== null && resolvedBirthDate !== parsed) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "infobox",
        page: source.page,
        revId: source.revId,
        cell: "infobox birthdate",
        detail: `Conflicting infobox birthdate values "${resolvedBirthDate}" and "${parsed}"`,
      });
    }

    resolvedBirthDate = parsed;
  }

  return CastawayInfobox.make({ birthDate: resolvedBirthDate });
});
