import { Effect } from "effect";
import { ExtractError, type ExtractTableKind } from "../errors.ts";
import { FinishBlock, FinishEvent, type PageSource } from "./schema.ts";

export interface FinishParseContext {
  readonly table: ExtractTableKind;
  readonly source: PageSource;
  readonly cell: string;
}

const ORDINAL = String.raw`([1-9]\d*)(?:st|nd|rd|th)`;
const ORDINAL_LIST = String.raw`${ORDINAL}(?:(?:,\s*|\s*&\s*)${ORDINAL})+`;

const MULTI_VOTED_OUT_RE = new RegExp(`^(${ORDINAL_LIST}) Voted Out$`);
const MULTI_ELIMINATED_RE = new RegExp(`^(${ORDINAL_LIST}) Eliminated$`);
const MULTI_JURY_RE = new RegExp(`^(${ORDINAL_LIST}) Jury Members?$`);
const SINGLE_ORDINAL_G_RE = /([1-9]\d*)(?:st|nd|rd|th)/g;
const VOTED_OUT_RE = new RegExp(`^(?:${ORDINAL} )?Voted Out$`);
const ELIMINATED_RE = new RegExp(`^(?:${ORDINAL} )?Eliminated$`);
const JURY_MEMBER_RE = new RegExp(`^${ORDINAL} Jury Member$`);
const RETURNEE_RE = new RegExp(`^(?:${ORDINAL} )?Returnee$`);
const DAY_RE = /^Day ([1-9]\d*)$/;

const extractOrdinals = (listText: string): ReadonlyArray<number> => {
  const ordinals: Array<number> = [];

  for (const match of listText.matchAll(SINGLE_ORDINAL_G_RE)) {
    ordinals.push(Number.parseInt(match[1]!, 10));
  }

  return ordinals;
};

const SWITCHED_RE = /^Switched(?: with (.+))?$/;

const isUnsupportedFinishLine = (line: string): string | null => {
  // The airing Season prints projected Finishes only in rows whose departure is still a placeholder,
  // which extract skips; a placeholder anywhere else is a departure the source doesn't name.
  if (line === "Day TBD" || line === "TBD") {
    return `Placeholder Finish line "${line}" names no departure that has aired`;
  }

  return null;
};

const parseFinishBlock = Effect.fn("Extract.parseFinishBlock")(function* (
  block: string,
  context: FinishParseContext,
): Effect.fn.Return<FinishBlock, ExtractError> {
  // "Second\nRunner-Up" is one phrase split by <br>.
  const normalized = block.replace(/Second\s*\n\s*Runner-Up/g, "Second Runner-Up");

  // A "}}" closing nothing is leftover wikitext that the page prints literally (S16's "Day 17}}").
  const lines = normalized
    .split("\n")
    .map((line) => (line.includes("{{") ? line : line.replace(/\}\}\s*$/, "")).trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: context.table,
      page: context.source.page,
      revId: context.source.revId,
      cell: context.cell,
      detail: "Empty Finish cell",
    });
  }

  const events: Array<FinishEvent> = [];
  let juryOrdinal: number | null = null;
  let day: number | null = null;

  for (const line of lines) {
    const unsupportedReason = isUnsupportedFinishLine(line);

    if (unsupportedReason !== null) {
      return yield* new ExtractError({
        kind: "unsupported_shape",
        table: context.table,
        page: context.source.page,
        revId: context.source.revId,
        cell: context.cell,
        detail: unsupportedReason,
      });
    }

    const multiVotedOutMatch = MULTI_VOTED_OUT_RE.exec(line);

    if (multiVotedOutMatch !== null) {
      for (const ordinal of extractOrdinals(multiVotedOutMatch[1]!)) {
        events.push(FinishEvent.cases.voted_out.make({ ordinal }));
      }

      continue;
    }

    const multiEliminatedMatch = MULTI_ELIMINATED_RE.exec(line);

    if (multiEliminatedMatch !== null) {
      for (const ordinal of extractOrdinals(multiEliminatedMatch[1]!)) {
        events.push(FinishEvent.cases.eliminated.make({ ordinal }));
      }

      continue;
    }

    const multiJuryMatch = MULTI_JURY_RE.exec(line);

    if (multiJuryMatch !== null) {
      if (juryOrdinal !== null) {
        return yield* new ExtractError({
          kind: "invalid_cell",
          table: context.table,
          page: context.source.page,
          revId: context.source.revId,
          cell: context.cell,
          detail: `Duplicate Jury Member line "${line}" in Finish cell`,
        });
      }

      juryOrdinal = extractOrdinals(multiJuryMatch[1]!)[0] ?? null;
      continue;
    }

    const votedOutMatch = VOTED_OUT_RE.exec(line);

    if (votedOutMatch !== null) {
      events.push(
        FinishEvent.cases.voted_out.make({
          ordinal: votedOutMatch[1] === undefined ? null : Number.parseInt(votedOutMatch[1], 10),
        }),
      );
      continue;
    }

    const eliminatedMatch = ELIMINATED_RE.exec(line);

    if (eliminatedMatch !== null) {
      events.push(
        FinishEvent.cases.eliminated.make({
          ordinal:
            eliminatedMatch[1] === undefined ? null : Number.parseInt(eliminatedMatch[1], 10),
        }),
      );
      continue;
    }

    const juryMatch = JURY_MEMBER_RE.exec(line);

    if (juryMatch !== null) {
      if (juryOrdinal !== null) {
        return yield* new ExtractError({
          kind: "invalid_cell",
          table: context.table,
          page: context.source.page,
          revId: context.source.revId,
          cell: context.cell,
          detail: `Duplicate Jury Member line "${line}" in Finish cell`,
        });
      }

      juryOrdinal = Number.parseInt(juryMatch[1]!, 10);
      continue;
    }

    const dayMatch = DAY_RE.exec(line);

    if (dayMatch !== null) {
      if (day !== null) {
        return yield* new ExtractError({
          kind: "invalid_cell",
          table: context.table,
          page: context.source.page,
          revId: context.source.revId,
          cell: context.cell,
          detail: `Duplicate Day line "${line}" in Finish cell`,
        });
      }

      day = Number.parseInt(dayMatch[1]!, 10);
      continue;
    }

    if (line === "Jury Vote") {
      events.push(FinishEvent.cases.jury_vote.make({}));
      continue;
    }

    if (line === "Returned") {
      events.push(FinishEvent.cases.returned.make({}));
      continue;
    }

    const returneeMatch = RETURNEE_RE.exec(line);

    if (returneeMatch !== null) {
      events.push(
        FinishEvent.cases.returnee.make({
          ordinal: returneeMatch[1] === undefined ? null : Number.parseInt(returneeMatch[1], 10),
        }),
      );
      continue;
    }

    const switchedMatch = SWITCHED_RE.exec(line);

    if (switchedMatch !== null) {
      const partner = switchedMatch[1]?.trim() ?? "";

      events.push(FinishEvent.cases.switched.make({ partner: partner === "" ? null : partner }));
      continue;
    }

    if (line === "Removed from Jury") {
      events.push(FinishEvent.cases.removed_from_jury.make({}));
      continue;
    }

    if (line === "Withdrew from Jury") {
      events.push(FinishEvent.cases.withdrew_from_jury.make({}));
      continue;
    }

    if (line === "Quit") {
      events.push(FinishEvent.cases.quit.make({}));
      continue;
    }

    if (line === "Evacuated") {
      events.push(FinishEvent.cases.evacuated.make({}));
      continue;
    }

    if (line === "Ejected") {
      events.push(FinishEvent.cases.ejected.make({}));
      continue;
    }

    if (line === "Sole Survivor") {
      events.push(FinishEvent.cases.sole_survivor.make({}));
      continue;
    }

    if (/^(?:Co-)?Runners?-Up$/.test(line)) {
      events.push(FinishEvent.cases.runner_up.make({ place: 2 }));
      continue;
    }

    if (/^Second ?Runner-Up$/.test(line)) {
      events.push(FinishEvent.cases.runner_up.make({ place: 3 }));
      continue;
    }

    return yield* new ExtractError({
      kind: "invalid_cell",
      table: context.table,
      page: context.source.page,
      revId: context.source.revId,
      cell: context.cell,
      detail: `Unrecognized Finish line "${line}"`,
    });
  }

  return FinishBlock.make({
    events,
    juryOrdinal,
    day,
    raw: lines.join(" / "),
  });
});

// A cell holds one block per departure, split at <hr> (e.g. "4th Voted Out / Day 12" then
// "13th Voted Out / 5th Jury Member / Day 36" for a castaway who returned).
export const parseFinish = Effect.fn("Extract.parseFinish")(function* (
  blocks: ReadonlyArray<string>,
  context: FinishParseContext,
): Effect.fn.Return<ReadonlyArray<FinishBlock>, ExtractError> {
  if (blocks.length === 0) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: context.table,
      page: context.source.page,
      revId: context.source.revId,
      cell: context.cell,
      detail: "Empty Finish cell",
    });
  }

  const parsed: Array<FinishBlock> = [];

  for (const block of blocks) {
    parsed.push(yield* parseFinishBlock(block, context));
  }

  return parsed;
});

export const parsePlainFinish = parseFinish;
