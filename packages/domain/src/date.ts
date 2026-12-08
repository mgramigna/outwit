import { Schema } from "effect";

const CALENDAR_DATE_PATTERN = "^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$";

// A calendar date as `YYYY-MM-DD`, with no time or zone.
export const CalendarDate = Schema.String.check(
  Schema.isPattern(new RegExp(CALENDAR_DATE_PATTERN), {
    expected: "a calendar date as YYYY-MM-DD",
    toJsonSchema: () => ({ format: "date", pattern: CALENDAR_DATE_PATTERN }),
  }),
).pipe(Schema.brand("CalendarDate"));

export type CalendarDate = typeof CalendarDate.Type;
