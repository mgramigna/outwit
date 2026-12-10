import { CalendarDate } from "@outwit/domain";
import { Result, Schema } from "effect";

export interface ParsedDateRange {
  readonly start: CalendarDate | null;
  readonly end: CalendarDate | null;
}

const MONTHS = new Map<string, number>([
  ["january", 1],
  ["jan", 1],
  ["february", 2],
  ["feb", 2],
  ["march", 3],
  ["mar", 3],
  ["april", 4],
  ["apr", 4],
  ["may", 5],
  ["june", 6],
  ["jun", 6],
  ["july", 7],
  ["jul", 7],
  ["august", 8],
  ["aug", 8],
  ["september", 9],
  ["sept", 9],
  ["sep", 9],
  ["october", 10],
  ["oct", 10],
  ["november", 11],
  ["nov", 11],
  ["december", 12],
  ["dec", 12],
]);

const PLACEHOLDER_RE = /^(?:tbd|tba|n\/a|unknown|\?)$/i;
const OPEN_END_RE = /^(?:present|tbd|tba|ongoing|\?)$/i;

const decodeCalendarDate = Schema.decodeUnknownResult(CalendarDate);

const pad2 = (value: number): string => String(value).padStart(2, "0");

const pad4 = (value: number): string => String(value).padStart(4, "0");

const lookupMonth = (raw: string): number | undefined =>
  MONTHS.get(raw.replace(/\.$/, "").toLowerCase());

export const buildCalendarDateResult = (
  year: number,
  month: number,
  day: number,
  rawLabel: string,
): Result.Result<CalendarDate, string> => {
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
    return Result.fail(`Invalid calendar date "${rawLabel}"`);
  }

  // Verify real Gregorian calendar existence (e.g. reject 1985-02-29 or 1984-04-31).
  const check = new Date(Date.UTC(year, month - 1, day));

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return Result.fail(`Nonexistent calendar date "${rawLabel}"`);
  }

  const formatted = `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
  const decoded = decodeCalendarDate(formatted);

  if (Result.isFailure(decoded)) {
    return Result.fail(
      `Could not decode calendar date "${formatted}" from "${rawLabel}": ${decoded.failure.message}`,
    );
  }

  return Result.succeed(decoded.success);
};

export const parseStrictIsoDateResult = (text: string): Result.Result<CalendarDate, string> => {
  const trimmed = text.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);

  if (match === null) {
    return Result.fail(`Expected ISO date YYYY-MM-DD, found "${trimmed}"`);
  }

  return buildCalendarDateResult(
    Number.parseInt(match[1]!, 10),
    Number.parseInt(match[2]!, 10),
    Number.parseInt(match[3]!, 10),
    trimmed,
  );
};

export const parseCalendarDateResult = (text: string): Result.Result<CalendarDate, string> => {
  const trimmed = text.trim();

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return parseStrictIsoDateResult(trimmed);
  }

  // Month D, YYYY (e.g. "June 14, 1984")
  const mdyMatch = /^([A-Za-z]+\.?)\s+(\d{1,2}),\s*(\d{4})$/.exec(trimmed);

  if (mdyMatch !== null) {
    const month = lookupMonth(mdyMatch[1]!);

    if (month !== undefined) {
      return buildCalendarDateResult(
        Number.parseInt(mdyMatch[3]!, 10),
        month,
        Number.parseInt(mdyMatch[2]!, 10),
        trimmed,
      );
    }
  }

  // D Month YYYY (e.g. "14 June 1984")
  const dmyMatch = /^(\d{1,2})\s+([A-Za-z]+\.?)\s+(\d{4})$/.exec(trimmed);

  if (dmyMatch !== null) {
    const month = lookupMonth(dmyMatch[2]!);

    if (month !== undefined) {
      return buildCalendarDateResult(
        Number.parseInt(dmyMatch[3]!, 10),
        month,
        Number.parseInt(dmyMatch[1]!, 10),
        trimmed,
      );
    }
  }

  return Result.fail(`Malformed calendar date "${trimmed}"`);
};

const parseStartWithInheritedYear = (
  rawStart: string,
  inheritedYear: number,
): Result.Result<CalendarDate, string> => {
  const trimmed = rawStart.trim();

  // Month D (e.g. "March 13" inheriting year from "April 20, 2000")
  const mdMatch = /^([A-Za-z]+\.?)\s+(\d{1,2})$/.exec(trimmed);

  if (mdMatch !== null) {
    const month = lookupMonth(mdMatch[1]!);

    if (month !== undefined) {
      return buildCalendarDateResult(
        inheritedYear,
        month,
        Number.parseInt(mdMatch[2]!, 10),
        `${trimmed}, ${inheritedYear}`,
      );
    }
  }

  // D Month (e.g. "13 March" inheriting year from "20 April 2000")
  const dmMatch = /^(\d{1,2})\s+([A-Za-z]+\.?)$/.exec(trimmed);

  if (dmMatch !== null) {
    const month = lookupMonth(dmMatch[2]!);

    if (month !== undefined) {
      return buildCalendarDateResult(
        inheritedYear,
        month,
        Number.parseInt(dmMatch[1]!, 10),
        `${trimmed} ${inheritedYear}`,
      );
    }
  }

  return parseCalendarDateResult(trimmed);
};

export const parseDateRangeResult = (text: string): Result.Result<ParsedDateRange, string> => {
  const trimmed = text.replace(/\s+/g, " ").trim();

  if (trimmed === "" || PLACEHOLDER_RE.test(trimmed)) {
    return Result.succeed({ start: null, end: null });
  }

  // Same-month shorthand: "March 13–29, 2000" or "March 13 - 29, 2000"
  const sameMonthMdy = /^([A-Za-z]+\.?)\s+(\d{1,2})\s*[–—-]\s*(\d{1,2}),\s*(\d{4})$/.exec(trimmed);

  if (sameMonthMdy !== null) {
    const month = lookupMonth(sameMonthMdy[1]!);

    if (month !== undefined) {
      const year = Number.parseInt(sameMonthMdy[4]!, 10);

      const start = buildCalendarDateResult(
        year,
        month,
        Number.parseInt(sameMonthMdy[2]!, 10),
        trimmed,
      );

      if (Result.isFailure(start)) {
        return Result.fail(start.failure);
      }

      const end = buildCalendarDateResult(
        year,
        month,
        Number.parseInt(sameMonthMdy[3]!, 10),
        trimmed,
      );

      if (Result.isFailure(end)) {
        return Result.fail(end.failure);
      }

      if (start.success > end.success) {
        return Result.fail(
          `Date range start (${start.success}) is after end (${end.success}) in "${trimmed}"`,
        );
      }

      return Result.succeed({ start: start.success, end: end.success });
    }
  }

  // Day-first same-month shorthand: "13–29 March 2000"
  const sameMonthDmy = /^(\d{1,2})\s*[–—-]\s*(\d{1,2})\s+([A-Za-z]+\.?)\s+(\d{4})$/.exec(trimmed);

  if (sameMonthDmy !== null) {
    const month = lookupMonth(sameMonthDmy[3]!);

    if (month !== undefined) {
      const year = Number.parseInt(sameMonthDmy[4]!, 10);

      const start = buildCalendarDateResult(
        year,
        month,
        Number.parseInt(sameMonthDmy[1]!, 10),
        trimmed,
      );

      if (Result.isFailure(start)) {
        return Result.fail(start.failure);
      }

      const end = buildCalendarDateResult(
        year,
        month,
        Number.parseInt(sameMonthDmy[2]!, 10),
        trimmed,
      );

      if (Result.isFailure(end)) {
        return Result.fail(end.failure);
      }

      if (start.success > end.success) {
        return Result.fail(
          `Date range start (${start.success}) is after end (${end.success}) in "${trimmed}"`,
        );
      }

      return Result.succeed({ start: start.success, end: end.success });
    }
  }

  // Split on en-dash, em-dash, spaced hyphen, letter-adjacent hyphen (e.g. "March 13-April 20, 2000"),
  // or "to" while preserving hyphens inside YYYY-MM-DD.
  const parts = trimmed
    .split(/\s*[–—]\s*|\s+-\s+|(?<=[0-9A-Za-z])-(?=[A-Za-z])|\s+to\s+/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (parts.length !== 2) {
    return Result.fail(`Expected a date range "<start> - <end>", found "${trimmed}"`);
  }

  const rawStart = parts[0]!;
  const rawEnd = parts[1]!;

  if (OPEN_END_RE.test(rawEnd)) {
    const start = parseCalendarDateResult(rawStart);

    if (Result.isFailure(start)) {
      return Result.fail(`Malformed start date in "${trimmed}": ${start.failure}`);
    }

    return Result.succeed({ start: start.success, end: null });
  }

  const end = parseCalendarDateResult(rawEnd);

  if (Result.isFailure(end)) {
    return Result.fail(`Malformed end date in "${trimmed}": ${end.failure}`);
  }

  const endYear = Number.parseInt(end.success.slice(0, 4), 10);
  const start = parseStartWithInheritedYear(rawStart, endYear);

  if (Result.isFailure(start)) {
    return Result.fail(`Malformed start date in "${trimmed}": ${start.failure}`);
  }

  if (start.success > end.success) {
    return Result.fail(
      `Date range start (${start.success}) is after end (${end.success}) in "${trimmed}"`,
    );
  }

  return Result.succeed({ start: start.success, end: end.success });
};
