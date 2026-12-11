import type { CalendarDate } from "@outwit/domain";
import { Effect, Result } from "effect";
import { ExtractError } from "../errors.ts";
import { HtmlParser, type HtmlElement } from "../html/parser.ts";
import {
  parseCalendarDateResult,
  parseDateRangeResult,
  parseStrictIsoDateResult,
} from "./dates.ts";
import { CastawayInfobox, type PageSource, SeasonInfobox } from "./schema.ts";

const PLACEHOLDER_RE = /^(?:tbd|tba|n\/a|unknown|\?)$/i;

const normalizeWhitespace = (value: string): string =>
  value
    .replace(/[ \t\u00A0]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const stripTrailingAge = (value: string): string =>
  value.replace(/\s*\(aged?\s+\d+\)\s*$/i, "").trim();

// A copy of one infobox value with footnotes dropped and line breaks replaced, so its text reads as
// the value alone.
const cleanInfoboxValue = (value: HtmlElement, brReplacement: string): HtmlElement => {
  const root = value.clone();

  for (const sup of root.querySelectorAll("sup")) {
    sup.remove();
  }

  for (const ref of root.querySelectorAll('[typeof~="mw:Extension/ref"]')) {
    ref.remove();
  }

  for (const br of root.querySelectorAll("br")) {
    br.replaceWithText(brReplacement);
  }

  return root;
};

const parseStrictIsoDate = Effect.fn("Extract.parseStrictIsoDate")(function* (
  text: string,
  source: PageSource,
): Effect.fn.Return<CalendarDate, ExtractError> {
  const parsed = parseStrictIsoDateResult(text);

  if (Result.isFailure(parsed)) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell: "infobox birthdate",
      detail: `${parsed.failure} in birthdate`,
    });
  }

  return parsed.success;
});

const parseWrittenOrIsoDate = Effect.fn("Extract.parseWrittenOrIsoDate")(function* (
  text: string,
  source: PageSource,
): Effect.fn.Return<CalendarDate, ExtractError> {
  const parsed = parseCalendarDateResult(text);

  if (Result.isFailure(parsed)) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell: "infobox birthdate",
      detail: `${parsed.failure} in birthdate`,
    });
  }

  return parsed.success;
});

const decodeBirthDate = Effect.fn("Extract.decodeBirthDate")(function* (
  value: HtmlElement,
  source: PageSource,
): Effect.fn.Return<CalendarDate | null, ExtractError> {
  const root = cleanInfoboxValue(value, " ");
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

// Every `.pi-data-value` of the page's portable infoboxes whose `data-source` key is wanted, in
// document order. A page with no portable infobox fails: its facts would silently read as null.
const readInfoboxValues = Effect.fn("Extract.readInfoboxValues")(function* (
  html: string,
  allowedSources: ReadonlySet<string>,
  source: PageSource,
): Effect.fn.Return<ReadonlyMap<string, ReadonlyArray<HtmlElement>>, ExtractError, HtmlParser> {
  const parser = yield* HtmlParser;

  const doc = yield* parser.parseDocument(html).pipe(
    Effect.mapError(
      (cause) =>
        new ExtractError({
          kind: "html_parse",
          table: "infobox",
          page: source.page,
          revId: source.revId,
          cell: "document",
          detail: cause.detail,
          cause,
        }),
    ),
  );

  if (doc.querySelector(".portable-infobox") === null) {
    return yield* new ExtractError({
      kind: "table_not_found",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell: "portable infobox",
      detail: "Page has no portable infobox (.portable-infobox)",
    });
  }

  const collected = new Map<string, Array<HtmlElement>>();

  for (const item of doc.querySelectorAll(".portable-infobox [data-source]")) {
    const key = item.getAttribute("data-source")?.trim().toLowerCase() ?? "";

    if (!allowedSources.has(key)) {
      continue;
    }

    const value = item.querySelector(".pi-data-value");

    if (value === null) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "infobox",
        page: source.page,
        revId: source.revId,
        cell: `infobox ${key}`,
        detail: `Infobox item "${key}" has no .pi-data-value`,
      });
    }

    const list = collected.get(key);

    if (list === undefined) {
      collected.set(key, [value]);
    } else {
      list.push(value);
    }
  }

  return collected;
});

const CASTAWAY_INFOBOX_SOURCES = new Set(["birthdate"]);

const SEASON_INFOBOX_SOURCES = new Set([
  "location",
  "filmingdates",
  "seasonrun",
  "days",
  "survivors",
  "episodes",
]);

export const extractCastawayInfobox = Effect.fn("Extract.extractCastawayInfobox")(function* (
  html: string,
  source: PageSource,
): Effect.fn.Return<CastawayInfobox, ExtractError, HtmlParser> {
  const collected = yield* readInfoboxValues(html, CASTAWAY_INFOBOX_SOURCES, source);
  const birthDateValues = collected.get("birthdate") ?? [];
  let resolvedBirthDate: CalendarDate | null = null;

  for (const value of birthDateValues) {
    const parsed = yield* decodeBirthDate(value, source);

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

const decodeLocation = (value: HtmlElement): string | null => {
  const root = cleanInfoboxValue(value, ", ");

  const text = normalizeWhitespace(root.textContent)
    .replace(/\s*,\s*/g, ", ")
    .replace(/(?:,\s*){2,}/g, ", ")
    .replace(/^,\s*|,\s*$/g, "")
    .trim();

  if (text === "" || PLACEHOLDER_RE.test(text)) {
    return null;
  }

  return text;
};

const decodePositiveCount = Effect.fn("Extract.decodePositiveCount")(function* (
  value: HtmlElement,
  source: PageSource,
  field: "days" | "survivors" | "episodes",
  unitPattern: RegExp,
  label: string,
): Effect.fn.Return<number | null, ExtractError> {
  const cell = `infobox ${field}`;
  const root = cleanInfoboxValue(value, " ");
  const text = normalizeWhitespace(root.textContent);

  if (text === "" || PLACEHOLDER_RE.test(text)) {
    return null;
  }

  const match = unitPattern.exec(text);

  if (match === null) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell,
      detail: `Expected positive integer ${label}, found "${text}"`,
    });
  }

  const parsed = Number.parseInt(match[1]!, 10);

  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell,
      detail: `Expected safe positive integer ${label}, found "${text}"`,
    });
  }

  return parsed;
});

const DAYS_COUNT_RE = /^([1-9]\d*)(?:\s+days?)?$/i;
const SURVIVORS_COUNT_RE = /^([1-9]\d*)(?:\s+(?:survivors?|castaways?))?$/i;
const EPISODES_COUNT_RE = /^([1-9]\d*)(?:\s+episodes?)?$/i;

const decodeDateRange = Effect.fn("Extract.decodeDateRange")(function* (
  value: HtmlElement,
  source: PageSource,
  field: "filmingdates" | "seasonrun",
): Effect.fn.Return<
  { readonly start: CalendarDate | null; readonly end: CalendarDate | null },
  ExtractError
> {
  const cell = `infobox ${field}`;
  const root = cleanInfoboxValue(value, " ");
  const text = normalizeWhitespace(root.textContent);
  const parsed = parseDateRangeResult(text);

  if (Result.isFailure(parsed)) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "infobox",
      page: source.page,
      revId: source.revId,
      cell,
      detail: parsed.failure,
    });
  }

  return parsed.success;
});

export const extractSeasonInfobox = Effect.fn("Extract.extractSeasonInfobox")(function* (
  html: string,
  source: PageSource,
): Effect.fn.Return<SeasonInfobox, ExtractError, HtmlParser> {
  const collected = yield* readInfoboxValues(html, SEASON_INFOBOX_SOURCES, source);

  let location: string | null = null;

  for (const value of collected.get("location") ?? []) {
    const parsed = decodeLocation(value);

    if (parsed === null) {
      continue;
    }

    if (location !== null && location !== parsed) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "infobox",
        page: source.page,
        revId: source.revId,
        cell: "infobox location",
        detail: `Conflicting infobox location values "${location}" and "${parsed}"`,
      });
    }

    location = parsed;
  }

  let dayCount: number | null = null;

  for (const value of collected.get("days") ?? []) {
    const parsed = yield* decodePositiveCount(value, source, "days", DAYS_COUNT_RE, "day count");

    if (parsed === null) {
      continue;
    }

    if (dayCount !== null && dayCount !== parsed) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "infobox",
        page: source.page,
        revId: source.revId,
        cell: "infobox days",
        detail: `Conflicting infobox days values "${dayCount}" and "${parsed}"`,
      });
    }

    dayCount = parsed;
  }

  let survivors: number | null = null;

  for (const value of collected.get("survivors") ?? []) {
    const parsed = yield* decodePositiveCount(
      value,
      source,
      "survivors",
      SURVIVORS_COUNT_RE,
      "survivors count",
    );

    if (parsed === null) {
      continue;
    }

    if (survivors !== null && survivors !== parsed) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "infobox",
        page: source.page,
        revId: source.revId,
        cell: "infobox survivors",
        detail: `Conflicting infobox survivors values "${survivors}" and "${parsed}"`,
      });
    }

    survivors = parsed;
  }

  let episodes: number | null = null;

  for (const value of collected.get("episodes") ?? []) {
    const parsed = yield* decodePositiveCount(
      value,
      source,
      "episodes",
      EPISODES_COUNT_RE,
      "episodes count",
    );

    if (parsed === null) {
      continue;
    }

    if (episodes !== null && episodes !== parsed) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "infobox",
        page: source.page,
        revId: source.revId,
        cell: "infobox episodes",
        detail: `Conflicting infobox episodes values "${episodes}" and "${parsed}"`,
      });
    }

    episodes = parsed;
  }

  let filmingStart: CalendarDate | null = null;
  let filmingEnd: CalendarDate | null = null;

  for (const value of collected.get("filmingdates") ?? []) {
    const parsed = yield* decodeDateRange(value, source, "filmingdates");

    if (parsed.start === null && parsed.end === null) {
      continue;
    }

    if (
      (filmingStart !== null && filmingStart !== parsed.start) ||
      (filmingEnd !== null && filmingEnd !== parsed.end)
    ) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "infobox",
        page: source.page,
        revId: source.revId,
        cell: "infobox filmingdates",
        detail: "Conflicting infobox filmingdates values",
      });
    }

    filmingStart = parsed.start;
    filmingEnd = parsed.end;
  }

  let premiereDate: CalendarDate | null = null;
  let finaleDate: CalendarDate | null = null;

  for (const value of collected.get("seasonrun") ?? []) {
    const parsed = yield* decodeDateRange(value, source, "seasonrun");

    if (parsed.start === null && parsed.end === null) {
      continue;
    }

    if (
      (premiereDate !== null && premiereDate !== parsed.start) ||
      (finaleDate !== null && finaleDate !== parsed.end)
    ) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "infobox",
        page: source.page,
        revId: source.revId,
        cell: "infobox seasonrun",
        detail: "Conflicting infobox seasonrun values",
      });
    }

    premiereDate = parsed.start;
    finaleDate = parsed.end;
  }

  return SeasonInfobox.make({
    location,
    filmingStart,
    filmingEnd,
    premiereDate,
    finaleDate,
    dayCount,
    survivors,
    episodes,
  });
});
