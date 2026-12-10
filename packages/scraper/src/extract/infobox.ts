import type { CalendarDate } from "@outwit/domain";
import { Effect, Option, Predicate, Result, Schema } from "effect";
import { ExtractError } from "../errors.ts";
import { HtmlParser, type HtmlElement } from "../html/parser.ts";
import type { PageProperties } from "../schema.ts";
import {
  parseCalendarDateResult,
  parseDateRangeResult,
  parseStrictIsoDateResult,
} from "./dates.ts";
import { CastawayInfobox, type PageSource, SeasonInfobox } from "./schema.ts";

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

const PLACEHOLDER_RE = /^(?:tbd|tba|n\/a|unknown|\?)$/i;

const normalizeWhitespace = (value: string): string =>
  value
    .replace(/[ \t\u00A0]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const stripTrailingAge = (value: string): string =>
  value.replace(/\s*\(aged?\s+\d+\)\s*$/i, "").trim();

const parseInfoboxFragment = Effect.fn("Extract.parseInfoboxFragment")(function* (
  rawHtml: string,
  source: PageSource,
  cell: string,
  brReplacement: string,
): Effect.fn.Return<HtmlElement, ExtractError, HtmlParser> {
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
            cell,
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
      cell,
      detail: `Failed to locate parsed fragment root for ${cell}`,
    });
  }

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
});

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

const decodeBirthDateHtml = Effect.fn("Extract.decodeBirthDateHtml")(function* (
  rawHtml: string,
  source: PageSource,
): Effect.fn.Return<CalendarDate | null, ExtractError, HtmlParser> {
  const root = yield* parseInfoboxFragment(rawHtml, source, "infobox birthdate", " ");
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

const collectInfoboxValues = Effect.fn("Extract.collectInfoboxValues")(function* (
  nodes: ReadonlyArray<Schema.Json>,
  allowedSources: ReadonlySet<string>,
  source: PageSource,
  collected: Map<string, Array<string>>,
): Effect.fn.Return<void, ExtractError> {
  for (const node of nodes) {
    const dataNode = Schema.decodeUnknownOption(PortableInfoboxDataNode)(node);

    if (Option.isSome(dataNode)) {
      const key = dataNode.value.data.source.trim().toLowerCase();

      if (allowedSources.has(key)) {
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
            cell: `infobox ${key}`,
            detail: `Expected string value for infobox ${key}`,
          });
        }

        const list = collected.get(key);

        if (list === undefined) {
          collected.set(key, [rawValue]);
        } else {
          list.push(rawValue);
        }
      }

      continue;
    }

    // PortableInfobox nests data nodes inside group/panel/section containers via data.value arrays.
    const containerNode = Schema.decodeUnknownOption(PortableInfoboxContainerNode)(node);

    if (Option.isSome(containerNode)) {
      yield* collectInfoboxValues(
        containerNode.value.data.value,
        allowedSources,
        source,
        collected,
      );
      continue;
    }

    const arrayDataNode = Schema.decodeUnknownOption(PortableInfoboxArrayDataNode)(node);

    if (Option.isSome(arrayDataNode)) {
      yield* collectInfoboxValues(arrayDataNode.value.data, allowedSources, source, collected);
    }
  }
});

const decodeInfoboxList = Effect.fn("Extract.decodeInfoboxList")(function* (
  properties: PageProperties,
  source: PageSource,
): Effect.fn.Return<ReadonlyArray<Schema.Schema.Type<typeof PortableInfoboxEntry>>, ExtractError> {
  const rawInfoboxes = properties["infoboxes"];

  if (rawInfoboxes === undefined) {
    return [];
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

  return yield* Schema.decodeEffect(PortableInfoboxListFromJson)(rawInfoboxes).pipe(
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
  properties: PageProperties,
  source: PageSource,
): Effect.fn.Return<CastawayInfobox, ExtractError, HtmlParser> {
  const infoboxes = yield* decodeInfoboxList(properties, source);

  if (infoboxes.length === 0) {
    return CastawayInfobox.make({ birthDate: null });
  }

  const collected = new Map<string, Array<string>>();

  for (const infobox of infoboxes) {
    if (infobox.data !== undefined) {
      yield* collectInfoboxValues(infobox.data, CASTAWAY_INFOBOX_SOURCES, source, collected);
    }
  }

  const rawBirthDates = collected.get("birthdate") ?? [];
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

const decodeLocationHtml = Effect.fn("Extract.decodeLocationHtml")(function* (
  rawHtml: string,
  source: PageSource,
): Effect.fn.Return<string | null, ExtractError, HtmlParser> {
  const root = yield* parseInfoboxFragment(rawHtml, source, "infobox location", ", ");

  const text = normalizeWhitespace(root.textContent)
    .replace(/\s*,\s*/g, ", ")
    .replace(/(?:,\s*){2,}/g, ", ")
    .replace(/^,\s*|,\s*$/g, "")
    .trim();

  if (text === "" || PLACEHOLDER_RE.test(text)) {
    return null;
  }

  return text;
});

const decodePositiveCountHtml = Effect.fn("Extract.decodePositiveCountHtml")(function* (
  rawHtml: string,
  source: PageSource,
  field: "days" | "survivors" | "episodes",
  unitPattern: RegExp,
  label: string,
): Effect.fn.Return<number | null, ExtractError, HtmlParser> {
  const cell = `infobox ${field}`;
  const root = yield* parseInfoboxFragment(rawHtml, source, cell, " ");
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

const decodeDateRangeHtml = Effect.fn("Extract.decodeDateRangeHtml")(function* (
  rawHtml: string,
  source: PageSource,
  field: "filmingdates" | "seasonrun",
): Effect.fn.Return<
  { readonly start: CalendarDate | null; readonly end: CalendarDate | null },
  ExtractError,
  HtmlParser
> {
  const cell = `infobox ${field}`;
  const root = yield* parseInfoboxFragment(rawHtml, source, cell, " ");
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
  properties: PageProperties,
  source: PageSource,
): Effect.fn.Return<SeasonInfobox, ExtractError, HtmlParser> {
  const infoboxes = yield* decodeInfoboxList(properties, source);

  if (infoboxes.length === 0) {
    return SeasonInfobox.make({
      location: null,
      filmingStart: null,
      filmingEnd: null,
      premiereDate: null,
      finaleDate: null,
      dayCount: null,
      survivors: null,
      episodes: null,
    });
  }

  const collected = new Map<string, Array<string>>();

  for (const infobox of infoboxes) {
    if (infobox.data !== undefined) {
      yield* collectInfoboxValues(infobox.data, SEASON_INFOBOX_SOURCES, source, collected);
    }
  }

  let location: string | null = null;

  for (const rawValue of collected.get("location") ?? []) {
    const parsed = yield* decodeLocationHtml(rawValue, source);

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

  for (const rawValue of collected.get("days") ?? []) {
    const parsed = yield* decodePositiveCountHtml(
      rawValue,
      source,
      "days",
      DAYS_COUNT_RE,
      "day count",
    );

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

  for (const rawValue of collected.get("survivors") ?? []) {
    const parsed = yield* decodePositiveCountHtml(
      rawValue,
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

  for (const rawValue of collected.get("episodes") ?? []) {
    const parsed = yield* decodePositiveCountHtml(
      rawValue,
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

  for (const rawValue of collected.get("filmingdates") ?? []) {
    const parsed = yield* decodeDateRangeHtml(rawValue, source, "filmingdates");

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

  for (const rawValue of collected.get("seasonrun") ?? []) {
    const parsed = yield* decodeDateRangeHtml(rawValue, source, "seasonrun");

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
