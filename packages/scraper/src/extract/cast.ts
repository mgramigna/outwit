import { Effect } from "effect";
import { ExtractError } from "../errors.ts";
import { type HtmlDocument, type HtmlElement, HtmlParser } from "../html/parser.ts";
import { parseFinish } from "./finish.ts";
import { expandTable, type GridCell, headerPaths } from "./grid.ts";
import { CastLink, CastRow, CastTribeCell, type FinishBlock, type PageSource } from "./schema.ts";

// Blood vs. Water's pairs (S27, S29) are context with no field in the domain. The airing Season's
// "(Dis)advantages On Hand" lists idols and advantages, which are out of scope as records (#54).
const IGNORED_CAST_HEADERS = new Set(["Relationship", "(Dis)advantages On Hand"]);

const RETURN_STATUS_HEADERS = new Set(["Redemption Island Status", "Edge of Extinction Status"]);

const KNOWN_TRIBE_TEMPLATES = new Set(["tribebox", "tribebox2", "tribebox3", "tribeboxcolspan"]);
const OUT_KEYS = new Set(["out", "outrow"]);

// A Redemption Island / Edge of Extinction status cell for someone never sent there.
const EMPTY_RETURN_STATUS_KEYS = new Set(["out", "outrow", "outbottom", "none"]);

// A tribe column cell for an Appearance on Redemption Island or the Edge of Extinction at that
// point: out of the game, so no Tribe (ADR 0006). Both twists print the `redemption` key.
const SIDE_PLACE_KEYS = new Set(["redemption", "extinction"]);
const STATUS_KEYS = new Set(["status", "none", "tie", "jury"]);

const isTopLevelTable = (el: HtmlElement): boolean =>
  el.tagName === "table" && el.parentElement?.closest("table") === null;

const isCastawaysHeading = (heading: HtmlElement): boolean => {
  if (heading.id === "Castaways") {
    return true;
  }

  if (heading.querySelector('[id="Castaways"]') !== null) {
    return true;
  }

  return heading.textContent.replace(/\s+/g, " ").trim() === "Castaways";
};

const locateCastTable = Effect.fn("Extract.locateCastTable")(function* (
  doc: HtmlDocument,
  source: PageSource,
): Effect.fn.Return<HtmlElement, ExtractError> {
  const h2 = doc.querySelectorAll("h2").find(isCastawaysHeading);

  if (h2 === undefined) {
    return yield* new ExtractError({
      kind: "table_not_found",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: "section #Castaways",
      detail: 'Could not find h2 "#Castaways" heading on season page',
    });
  }

  const section = h2.closest("section");

  if (section !== null) {
    let seenHeading = false;

    for (const el of section.querySelectorAll("h2, h3, table")) {
      if (el.sameNode(h2)) {
        seenHeading = true;
        continue;
      }

      if (!seenHeading) {
        continue;
      }

      if (el.tagName === "h2" || el.tagName === "h3") {
        break;
      }

      if (isTopLevelTable(el)) {
        return el;
      }
    }
  } else {
    let cursor = h2.nextElementSibling;

    while (cursor !== null) {
      if (cursor.tagName === "h2" || cursor.tagName === "h3") {
        break;
      }

      if (isTopLevelTable(cursor)) {
        return cursor;
      }

      for (const el of cursor.querySelectorAll("h2, h3, table")) {
        if (el.tagName === "h2" || el.tagName === "h3") {
          cursor = null;
          break;
        }

        if (isTopLevelTable(el)) {
          return el;
        }
      }

      if (cursor === null) {
        break;
      }

      cursor = cursor.nextElementSibling;
    }
  }

  return yield* new ExtractError({
    kind: "table_not_found",
    table: "cast",
    page: source.page,
    revId: source.revId,
    cell: "section #Castaways",
    detail: 'No top-level cast table found under "#Castaways" before the next h3/h2 heading',
  });
});

interface CastColumnMap {
  readonly nameCol: number;
  readonly tribeCols: ReadonlyArray<{ readonly col: number; readonly phaseLabel: string }>;
  readonly finishCol: number;
  readonly returnStatusCol: number | null;
  readonly votesCol: number;
}

const mapCastColumns = Effect.fn("Extract.mapCastColumns")(function* (
  paths: ReadonlyArray<string>,
  source: PageSource,
): Effect.fn.Return<CastColumnMap, ExtractError> {
  const contestantCols: Array<number> = [];
  const tribeCols: Array<{ readonly col: number; readonly phaseLabel: string }> = [];
  let finishCol: number | null = null;
  let returnStatusCol: number | null = null;
  let votesCol: number | null = null;

  for (let col = 0; col < paths.length; col++) {
    const label = paths[col] ?? "";

    if (label === "Contestant") {
      contestantCols.push(col);
      continue;
    }

    if (IGNORED_CAST_HEADERS.has(label)) {
      continue;
    }

    if (RETURN_STATUS_HEADERS.has(label)) {
      if (returnStatusCol !== null) {
        return yield* new ExtractError({
          kind: "unknown_header",
          table: "cast",
          page: source.page,
          revId: source.revId,
          cell: `header col ${col}`,
          detail: `Duplicate return status column "${label}"`,
        });
      }

      returnStatusCol = col;
      continue;
    }

    if (label.startsWith("Tribe Affiliation › ")) {
      const phaseLabel = label.slice("Tribe Affiliation › ".length).trim();

      if (phaseLabel === "") {
        return yield* new ExtractError({
          kind: "unknown_header",
          table: "cast",
          page: source.page,
          revId: source.revId,
          cell: `header col ${col}`,
          detail: `Empty tribe phase column under "${label}"`,
        });
      }

      if (tribeCols.some((entry) => entry.phaseLabel === phaseLabel)) {
        return yield* new ExtractError({
          kind: "unknown_header",
          table: "cast",
          page: source.page,
          revId: source.revId,
          cell: `header col ${col}`,
          detail: `Duplicate tribe phase column "${label}"`,
        });
      }

      tribeCols.push({ col, phaseLabel });
      continue;
    }

    if (label === "Finish") {
      if (finishCol !== null) {
        return yield* new ExtractError({
          kind: "unknown_header",
          table: "cast",
          page: source.page,
          revId: source.revId,
          cell: `header col ${col}`,
          detail: 'Duplicate "Finish" column',
        });
      }

      finishCol = col;
      continue;
    }

    if (label === "Votes Against") {
      if (votesCol !== null) {
        return yield* new ExtractError({
          kind: "unknown_header",
          table: "cast",
          page: source.page,
          revId: source.revId,
          cell: `header col ${col}`,
          detail: 'Duplicate "Votes Against" column',
        });
      }

      votesCol = col;
      continue;
    }

    return yield* new ExtractError({
      kind: "unknown_header",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: `header col ${col}`,
      detail: `Unrecognized cast table column header "${label}"`,
    });
  }

  // The Contestant header spans thumbnail (col 0) and name/bio (col 1).
  if (contestantCols.length !== 2) {
    return yield* new ExtractError({
      kind: "unknown_header",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: "header",
      detail: `Expected 2 "Contestant" columns (thumbnail + bio), found ${contestantCols.length}`,
    });
  }

  const hasOriginal = tribeCols.some((entry) => /^original\b/i.test(entry.phaseLabel));

  if (!hasOriginal) {
    return yield* new ExtractError({
      kind: "unknown_header",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: "header",
      detail: `Cast table requires an Original tribe column; found [${tribeCols.map((entry) => entry.phaseLabel).join(", ")}]`,
    });
  }

  if (finishCol === null || votesCol === null) {
    return yield* new ExtractError({
      kind: "unknown_header",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: "header",
      detail:
        `Missing required cast table column(s): ${finishCol === null ? "Finish" : ""} ${votesCol === null ? "Votes Against" : ""}`.trim(),
    });
  }

  return {
    nameCol: contestantCols[1]!,
    tribeCols,
    finishCol,
    returnStatusCol,
    votesCol,
  };
});

const readCastTribeCell = Effect.fn("Extract.readCastTribeCell")(function* (
  cell: GridCell | undefined,
  phaseLabel: string,
  source: PageSource,
  cellLabel: string,
): Effect.fn.Return<CastTribeCell, ExtractError> {
  if (cell === undefined) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Missing tribe cell in "${phaseLabel}" column`,
    });
  }

  const template = cell.template;

  if (template === null) {
    // Older cast tables render out-of-game cells as empty <td> elements without a tribebox2|out
    // template; only structurally empty cells (no text, no links) are accepted as out-of-game.
    if (cell.text === "" && cell.links.length === 0) {
      return CastTribeCell.make({
        phaseLabel,
        slug: null,
        name: null,
        status: "out",
      });
    }

    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Tribe cell in "${phaseLabel}" has no Parsoid data-mw template (meaning never comes from colours)`,
    });
  }

  if (!KNOWN_TRIBE_TEMPLATES.has(template.name)) {
    return yield* new ExtractError({
      kind: "unknown_template",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Unknown template "{{${template.name}}}" in cast tribe cell "${phaseLabel}"`,
    });
  }

  const rawKey = template.args[0]?.trim().toLowerCase() ?? "";

  if (rawKey === "") {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Template "{{${template.name}}}" in "${phaseLabel}" is missing its key argument`,
    });
  }

  if (OUT_KEYS.has(rawKey)) {
    if (cell.text !== "") {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "cast",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Out-of-game cell "{{${template.name}|${rawKey}}}" unexpectedly contains text "${cell.text}"`,
      });
    }

    return CastTribeCell.make({
      phaseLabel,
      slug: null,
      name: null,
      status: "out",
    });
  }

  if (SIDE_PLACE_KEYS.has(rawKey)) {
    return CastTribeCell.make({
      phaseLabel,
      slug: null,
      name: null,
      status: rawKey,
    });
  }

  if (STATUS_KEYS.has(rawKey)) {
    return yield* new ExtractError({
      kind: "unsupported_shape",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Status key "${rawKey}" in cast tribe column "${phaseLabel}" is not supported in plain Seasons`,
    });
  }

  if (template.name === "tribebox2") {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Unexpected "{{tribebox2|${rawKey}}}" in cast tribe column "${phaseLabel}"`,
    });
  }

  const name = cell.text.replace(/\n/g, " ").trim();

  if (name === "") {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Tribe cell "{{${template.name}|${rawKey}}}" in "${phaseLabel}" has no tribe name`,
    });
  }

  return CastTribeCell.make({
    phaseLabel,
    slug: rawKey,
    name,
    status: null,
  });
});

// The Redemption Island / Edge of Extinction Status cell: null for an Appearance never sent there,
// otherwise one Finish block per event there (Returnee, Eliminated, Quit, Switched), split at <hr>.
const readReturnStatusCell = Effect.fn("Extract.readReturnStatusCell")(function* (
  cell: GridCell | undefined,
  rowIndex: number,
  source: PageSource,
  cellLabel: string,
): Effect.fn.Return<ReadonlyArray<FinishBlock> | null, ExtractError> {
  if (cell === undefined) {
    return null;
  }

  const key = cell.template?.args[0]?.trim().toLowerCase() ?? null;

  if (cell.template !== null && !KNOWN_TRIBE_TEMPLATES.has(cell.template.name)) {
    return yield* new ExtractError({
      kind: "unknown_template",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Unknown template "{{${cell.template.name}}}" in return status cell`,
    });
  }

  if (cell.text === "" && (key === null || EMPTY_RETURN_STATUS_KEYS.has(key))) {
    return null;
  }

  // A status cell spanning several castaways would assign the same events to each of them.
  if (cell.origin.row !== rowIndex) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Return status cell "${cell.text}" spans several castaway rows`,
    });
  }

  return yield* parseFinish(cell.blocks, { table: "cast", source, cell: cellLabel });
});

const findContestantNameCol = Effect.fn("Extract.findContestantNameCol")(function* (
  paths: ReadonlyArray<string>,
  source: PageSource,
): Effect.fn.Return<number, ExtractError> {
  const contestantCols: Array<number> = [];

  for (let col = 0; col < paths.length; col++) {
    if (paths[col] === "Contestant") {
      contestantCols.push(col);
    }
  }

  // The Contestant header spans thumbnail (col 0) and name/bio (col 1).
  if (contestantCols.length !== 2) {
    return yield* new ExtractError({
      kind: "unknown_header",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: "header",
      detail: `Expected 2 "Contestant" columns (thumbnail + bio), found ${contestantCols.length}`,
    });
  }

  return contestantCols[1]!;
});

export const extractCastLinks = Effect.fn("Extract.extractCastLinks")(function* (
  html: string,
  source: PageSource,
): Effect.fn.Return<ReadonlyArray<CastLink>, ExtractError, HtmlParser> {
  const parser = yield* HtmlParser;

  const doc = yield* parser.parseDocument(html).pipe(
    Effect.mapError(
      (cause) =>
        new ExtractError({
          kind: "html_parse",
          table: "cast",
          page: source.page,
          revId: source.revId,
          cell: "document",
          detail: cause.detail,
          cause,
        }),
    ),
  );

  const table = yield* locateCastTable(doc, source);
  const expanded = yield* expandTable(table, { table: "cast", source });

  if (expanded.rows.length < 3) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: "header",
      detail: `Cast table has only ${expanded.rows.length} row(s); expected 2 header rows plus castaway rows`,
    });
  }

  const paths = headerPaths(expanded.rows, 2);
  const nameCol = yield* findContestantNameCol(paths, source);
  const links: Array<CastLink> = [];

  for (let rowIndex = 2; rowIndex < expanded.rows.length; rowIndex++) {
    const row = expanded.rows[rowIndex]!;
    const nameCell = row[nameCol];

    // An empty trailing <tr> covered entirely by clamped rowspans carries no originating cells.
    if (
      (nameCell === undefined || nameCell.origin.row !== rowIndex) &&
      row.every((cell) => cell === undefined || cell.origin.row !== rowIndex)
    ) {
      continue;
    }

    if (nameCell === undefined || nameCell.origin.row !== rowIndex) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "cast",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} col ${nameCol}`,
        detail: "Cast row is missing an originating Contestant name cell",
      });
    }

    const page = nameCell.links[0];

    if (page === undefined || page === "") {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "cast",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} col ${nameCol}`,
        detail: `Contestant cell "${nameCell.text}" has no wiki page link`,
      });
    }

    links.push(
      CastLink.make({
        row: rowIndex,
        col: nameCol,
        cell: `row ${rowIndex} (${page}) col ${nameCol}`,
        link: page,
      }),
    );
  }

  if (links.length === 0) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: "body",
      detail: "Cast table has no castaway rows",
    });
  }

  return links;
});

export const extractCastTable = Effect.fn("Extract.extractCastTable")(function* (
  html: string,
  source: PageSource,
): Effect.fn.Return<ReadonlyArray<CastRow>, ExtractError, HtmlParser> {
  const parser = yield* HtmlParser;

  const doc = yield* parser.parseDocument(html).pipe(
    Effect.mapError(
      (cause) =>
        new ExtractError({
          kind: "html_parse",
          table: "cast",
          page: source.page,
          revId: source.revId,
          cell: "document",
          detail: cause.detail,
          cause,
        }),
    ),
  );

  const table = yield* locateCastTable(doc, source);
  const expanded = yield* expandTable(table, { table: "cast", source });

  if (expanded.rows.length < 3) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "cast",
      page: source.page,
      revId: source.revId,
      cell: "header",
      detail: `Cast table has only ${expanded.rows.length} row(s); expected 2 header rows plus castaway rows`,
    });
  }

  const paths = headerPaths(expanded.rows, 2);
  const cols = yield* mapCastColumns(paths, source);
  const castRows: Array<CastRow> = [];

  for (let rowIndex = 2; rowIndex < expanded.rows.length; rowIndex++) {
    const row = expanded.rows[rowIndex]!;
    const nameCell = row[cols.nameCol];

    // An empty trailing <tr> covered entirely by clamped rowspans carries no originating cells.
    if (
      (nameCell === undefined || nameCell.origin.row !== rowIndex) &&
      row.every((cell) => cell === undefined || cell.origin.row !== rowIndex)
    ) {
      continue;
    }

    if (nameCell === undefined || nameCell.origin.row !== rowIndex) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "cast",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} col ${cols.nameCol}`,
        detail: "Cast row is missing an originating Contestant name cell",
      });
    }

    const page = nameCell.links[0];

    if (page === undefined || page === "") {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "cast",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} col ${cols.nameCol}`,
        detail: `Contestant cell "${nameCell.text}" has no wiki page link`,
      });
    }

    const rowTag = `row ${rowIndex} (${page})`;

    const lines = nameCell.text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length < 2 || lines.length > 3) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "cast",
        page: source.page,
        revId: source.revId,
        cell: `${rowTag} col ${cols.nameCol}`,
        detail: `Expected 2 or 3 lines in Contestant cell (name, age/hometown, optional occupation), found ${lines.length}: "${nameCell.text}"`,
      });
    }

    const bioMatch = /^([1-9]\d*),\s*(.+)$/.exec(lines[1]!);

    if (bioMatch === null) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "cast",
        page: source.page,
        revId: source.revId,
        cell: `${rowTag} col ${cols.nameCol}`,
        detail: `Could not parse age and hometown from "${lines[1]}"`,
      });
    }

    const printedName = lines[0]!;
    const age = Number.parseInt(bioMatch[1]!, 10);
    const hometown = bioMatch[2]!.trim();
    const occupation = lines[2] ?? null;
    const isReturnee = occupation === null;

    const tribes: Array<CastTribeCell> = [];

    for (const tribeCol of cols.tribeCols) {
      const tribeCell = yield* readCastTribeCell(
        row[tribeCol.col],
        tribeCol.phaseLabel,
        source,
        `${rowTag} col ${tribeCol.col} (${tribeCol.phaseLabel})`,
      );

      tribes.push(tribeCell);
    }

    const finishCell = row[cols.finishCol];

    // An airing Season leaves the Finish of an Appearance still in the game blank, so an empty
    // Finish reads as no departure yet (`[]`). Assemble and the cross-checks fail it in a Season
    // that has a Final Tribal Council, where everyone has a Finish.
    const finish =
      finishCell === undefined || finishCell.blocks.length === 0
        ? []
        : yield* parseFinish(finishCell.blocks, {
            table: "cast",
            source,
            cell: `${rowTag} col ${cols.finishCol} (Finish)`,
          });

    const returnStatus =
      cols.returnStatusCol === null
        ? null
        : yield* readReturnStatusCell(
            row[cols.returnStatusCol],
            rowIndex,
            source,
            `${rowTag} col ${cols.returnStatusCol} (Return Status)`,
          );

    const votesCell = row[cols.votesCol];
    const votesText = votesCell?.text.trim() ?? "";

    // The airing Season may leave Votes Against blank for an Appearance still in the game; that
    // reads as unknown (`null`), so the Votes Against check skips it, never as 0.
    const isBlankStillInGameVotes = votesText === "" && finish.length === 0;

    if (!isBlankStillInGameVotes && !/^\d+$/.test(votesText)) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "cast",
        page: source.page,
        revId: source.revId,
        cell: `${rowTag} col ${cols.votesCol} (Votes Against)`,
        detail: `Expected non-negative integer for Votes Against, found "${votesText}"`,
      });
    }

    castRows.push(
      CastRow.make({
        row: rowIndex,
        page,
        name: printedName,
        age,
        hometown,
        occupation,
        isReturnee,
        tribes,
        finish,
        returnStatus,
        votesAgainst: isBlankStillInGameVotes ? null : Number.parseInt(votesText, 10),
      }),
    );
  }

  return castRows;
});
