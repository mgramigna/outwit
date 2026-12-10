import { Effect, Predicate, Schema } from "effect";
import { ExtractError, type ExtractTableKind } from "../errors.ts";
import type { HtmlElement } from "../html/parser.ts";
import type { PageSource } from "./schema.ts";

export interface ParsoidTemplate {
  readonly name: string;
  readonly args: ReadonlyArray<string>;
  readonly namedArgs: Readonly<Record<string, string>>;
}

export interface GridOrigin {
  readonly row: number;
  readonly col: number;
}

export interface GridLink {
  readonly text: string;
  readonly title: string;
}

export interface GridCell {
  readonly tag: "th" | "td";
  readonly text: string;
  readonly blocks: ReadonlyArray<string>;
  readonly template: ParsoidTemplate | null;
  readonly templates: ReadonlyArray<ParsoidTemplate>;
  readonly italic: boolean;
  readonly struck: boolean;
  readonly links: ReadonlyArray<string>;
  readonly linkEntries: ReadonlyArray<GridLink>;
  readonly footnotes: ReadonlyArray<string>;
  readonly classes: ReadonlyArray<string>;
  readonly origin: GridOrigin;
  readonly rowspan: number;
  readonly colspan: number;
}

export type CellGrid = ReadonlyArray<ReadonlyArray<GridCell | undefined>>;

export interface ExpandedTable {
  readonly rows: CellGrid;
  readonly notesRow: ReadonlyArray<GridCell | undefined> | null;
}

export interface GridContext {
  readonly table: ExtractTableKind;
  readonly source: PageSource;
}

const MAX_EXPLICIT_COLSPAN = 50;
const BLOCK_SEPARATOR = "\u001E";

// Footnote templates appear as separate entries in Parsoid data-mw.parts and are annotations rather
// than cell-meaning templates (tribebox/tribebox2/tribeboxcolspan).
const FOOTNOTE_TEMPLATES = new Set(["efn", "sup", "notesup", "common footnotes", "note", "refn"]);

const ParsoidTemplateParam = Schema.Struct({
  wt: Schema.String,
});

const ParsoidTemplateTarget = Schema.Struct({
  wt: Schema.String,
  href: Schema.optionalKey(Schema.String),
});

const ParsoidTemplateObject = Schema.Struct({
  target: ParsoidTemplateTarget,
  params: Schema.optionalKey(Schema.Record(Schema.String, ParsoidTemplateParam)),
});

const ParsoidPart = Schema.Union([
  Schema.String,
  Schema.Struct({
    template: Schema.optionalKey(ParsoidTemplateObject),
  }),
]);

const ParsoidDataMw = Schema.Struct({
  parts: Schema.optionalKey(Schema.Array(ParsoidPart)),
});

const ParsoidDataMwFromJson = Schema.fromJsonString(ParsoidDataMw);

const normalizeTemplateName = (raw: string): string =>
  raw
    .trim()
    .replace(/^template:/i, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const decodeTemplates = Effect.fn("Extract.decodeTemplates")(function* (
  el: HtmlElement,
  context: GridContext,
  cellLabel: string,
): Effect.fn.Return<ReadonlyArray<ParsoidTemplate>, ExtractError> {
  const raw = el.getAttribute("data-mw");

  if (raw === null || raw.trim() === "") {
    return [];
  }

  const decoded = yield* Schema.decodeEffect(ParsoidDataMwFromJson)(raw).pipe(
    Effect.mapError(
      (cause) =>
        new ExtractError({
          kind: "invalid_cell",
          table: context.table,
          page: context.source.page,
          revId: context.source.revId,
          cell: cellLabel,
          detail: `Malformed Parsoid data-mw attribute: ${cause.message}`,
          cause,
        }),
    ),
  );

  const parts = decoded.parts;

  if (parts === undefined) {
    return [];
  }

  const templates: Array<ParsoidTemplate> = [];

  for (const part of parts) {
    if (Predicate.isString(part) || part.template === undefined) {
      continue;
    }

    const name = normalizeTemplateName(part.template.target.wt);

    if (FOOTNOTE_TEMPLATES.has(name)) {
      continue;
    }

    const params = part.template.params ?? {};
    const args: Array<string> = [];
    const namedArgs: Record<string, string> = {};

    for (let index = 1; ; index++) {
      const param = params[String(index)];

      if (param === undefined) {
        break;
      }

      args.push(param.wt.trim());
    }

    for (const [key, value] of Object.entries(params)) {
      if (!/^[1-9]\d*$/.test(key)) {
        namedArgs[key] = value.wt.trim();
      }
    }

    templates.push({ name, args, namedArgs });
  }

  return templates;
});

type ParsedSpan = { readonly kind: "count"; readonly count: number } | { readonly kind: "full" };

const parseSpanAttr = Effect.fn("Extract.parseSpanAttr")(function* (
  raw: string | null,
  attrName: "rowspan" | "colspan",
  context: GridContext,
  cellLabel: string,
): Effect.fn.Return<ParsedSpan, ExtractError> {
  if (raw === null || raw.trim() === "") {
    return { kind: "count", count: 1 };
  }

  const trimmed = raw.trim();

  if (trimmed === "0") {
    return { kind: "full" };
  }

  if (attrName === "colspan" && /^\d+%$/.test(trimmed)) {
    return { kind: "full" };
  }

  // HTML's rules for parsing non-negative integers read the leading digits and ignore the rest, so a
  // stray quote (S7's `rowspan="2""`) renders as 2 on the wiki and must expand the same way here.
  const leadingDigits = /^\d+/.exec(trimmed);

  if (leadingDigits === null) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: context.table,
      page: context.source.page,
      revId: context.source.revId,
      cell: cellLabel,
      detail: `Invalid ${attrName} attribute "${raw}"`,
    });
  }

  const count = Number.parseInt(leadingDigits[0], 10);

  if (attrName === "colspan" && count > MAX_EXPLICIT_COLSPAN) {
    return { kind: "full" };
  }

  return { kind: "count", count: Math.max(1, count) };
});

const collapseInlineWhitespace = (value: string): string =>
  value
    .replace(/[ \t\u00A0]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const normalizeBlockText = (value: string): string =>
  value
    .replace(/[ \t\u00A0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n+/g, "\n")
    .trim();

const isWhollyItalic = (clone: HtmlElement, rawStyle: string | null): boolean => {
  if (rawStyle !== null && /font-style:\s*italic/i.test(rawStyle)) {
    return true;
  }

  const fullText = collapseInlineWhitespace(clone.textContent);

  if (fullText === "") {
    return false;
  }

  const italicNodes = clone.querySelectorAll("i, em");

  if (italicNodes.length === 0) {
    return false;
  }

  const topLevelItalicText = italicNodes
    .filter((node) => node.parentElement?.closest("i, em") === null)
    .map((node) => collapseInlineWhitespace(node.textContent))
    .filter((chunk) => chunk.length > 0)
    .join(" ");

  return topLevelItalicText === fullText;
};

const directTableRows = (table: HtmlElement): ReadonlyArray<HtmlElement> => {
  const headRows: Array<HtmlElement> = [];
  const bodyRows: Array<HtmlElement> = [];
  const footRows: Array<HtmlElement> = [];

  for (const child of table.children) {
    if (child.tagName === "thead") {
      for (const row of child.children) {
        if (row.tagName === "tr") {
          headRows.push(row);
        }
      }
    } else if (child.tagName === "tbody") {
      for (const row of child.children) {
        if (row.tagName === "tr") {
          bodyRows.push(row);
        }
      }
    } else if (child.tagName === "tr") {
      bodyRows.push(child);
    } else if (child.tagName === "tfoot") {
      for (const row of child.children) {
        if (row.tagName === "tr") {
          footRows.push(row);
        }
      }
    }
  }

  return [...headRows, ...bodyRows, ...footRows];
};

export const isNotesRow = (row: ReadonlyArray<GridCell | undefined>): boolean => {
  const first = row[0];

  return (
    first !== undefined &&
    row.length > 0 &&
    row.every((cell) => cell === first) &&
    /^Notes?\b/i.test(first.text)
  );
};

const isTrailingNotesTr = (tr: HtmlElement): boolean => {
  const cells = tr.children.filter(
    (el) => (el.tagName === "td" || el.tagName === "th") && !el.hasClass("nomobile"),
  );

  if (cells.length !== 1) {
    return false;
  }

  const onlyCell = cells[0]!;
  const rawColspan = onlyCell.getAttribute("colspan")?.trim() ?? "";

  const spansMultiple =
    rawColspan === "0" ||
    /^\d+%$/.test(rawColspan) ||
    (/^\d+$/.test(rawColspan) && Number.parseInt(rawColspan, 10) >= 2);

  if (!spansMultiple) {
    return false;
  }

  return /^Notes?\b/i.test(onlyCell.textContent.trim());
};

const readGridCell = (
  el: HtmlElement,
  templates: ReadonlyArray<ParsoidTemplate>,
  origin: GridOrigin,
  rowspan: number,
  colspan: number,
): GridCell => {
  const clone = el.clone();
  const footnotes: Array<string> = [];

  for (const sup of clone.querySelectorAll("sup")) {
    const link = sup.querySelector("a");
    const refLabel = (link?.getAttribute("href") ?? sup.textContent).replace(/^.*#/, "").trim();

    if (refLabel !== "") {
      footnotes.push(refLabel);
    }

    sup.remove();
  }

  for (const ref of clone.querySelectorAll('[typeof~="mw:Extension/ref"]')) {
    const refId = (ref.getAttribute("id") ?? "ref").trim();

    if (refId !== "") {
      footnotes.push(refId);
    }

    ref.remove();
  }

  const italic = isWhollyItalic(clone, el.getAttribute("style"));
  const struckNodes = clone.querySelectorAll("s, del, strike");

  const struck = struckNodes.some((node) => collapseInlineWhitespace(node.textContent).length > 0);

  const links: Array<string> = [];
  const linkEntries: Array<GridLink> = [];

  for (const anchor of clone.querySelectorAll("a[title]")) {
    const title = anchor.getAttribute("title");

    if (title !== null && title.trim() !== "") {
      const trimmedTitle = title.trim();

      links.push(trimmedTitle);
      linkEntries.push({
        text: collapseInlineWhitespace(anchor.textContent),
        title: trimmedTitle,
      });
    }
  }

  for (const br of clone.querySelectorAll("br")) {
    br.replaceWithText("\n");
  }

  for (const hr of clone.querySelectorAll("hr")) {
    hr.replaceWithText(BLOCK_SEPARATOR);
  }

  const blocks = clone.textContent
    .split(BLOCK_SEPARATOR)
    .map(normalizeBlockText)
    .filter((block) => block.length > 0);

  return {
    tag: el.tagName === "th" ? "th" : "td",
    text: blocks.join("\n"),
    blocks,
    template: templates[0] ?? null,
    templates,
    italic,
    struck,
    links,
    linkEntries,
    footnotes,
    classes: el.classes,
    origin,
    rowspan,
    colspan,
  };
};

export const expandTable = Effect.fn("Extract.expandTable")(function* (
  table: HtmlElement,
  context: GridContext,
): Effect.fn.Return<ExpandedTable, ExtractError> {
  const allRows = directTableRows(table);
  const lastTr = allRows.at(-1);
  // Split off a trailing full-width Notes <tr> before expanding body rowspans so an overrunning
  // rowspan on a data row cannot bleed into the Notes footer.
  const hasTrailingNotesTr = lastTr !== undefined && isTrailingNotesTr(lastTr);
  const rows = hasTrailingNotesTr ? allRows.slice(0, -1) : allRows;
  const grid: Array<Array<GridCell | undefined>> = rows.map(() => []);
  const aboutTemplates = new Map<string, ReadonlyArray<ParsoidTemplate>>();

  const pendingFullWidth: Array<{
    readonly cell: GridCell;
    readonly row: number;
    readonly col: number;
    readonly rowspan: number;
  }> = [];

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const tr = rows[rowIndex]!;
    const trAbout = tr.getAttribute("about");

    if (trAbout !== null && tr.getAttribute("data-mw") !== null) {
      const trTemplates = yield* decodeTemplates(tr, context, `row ${rowIndex}`);

      if (trTemplates.length > 0) {
        aboutTemplates.set(trAbout, trTemplates);
      }
    }

    let colIndex = 0;

    for (const el of tr.children) {
      if (el.tagName !== "td" && el.tagName !== "th") {
        continue;
      }

      // Zero-height mobile spacer cells make data rows wider than the header (Season 41+).
      if (el.hasClass("nomobile")) {
        continue;
      }

      while (grid[rowIndex]![colIndex] !== undefined) {
        colIndex += 1;
      }

      const cellLabel = `row ${rowIndex} col ${colIndex}`;

      const parsedRowspan = yield* parseSpanAttr(
        el.getAttribute("rowspan"),
        "rowspan",
        context,
        cellLabel,
      );

      const parsedColspan = yield* parseSpanAttr(
        el.getAttribute("colspan"),
        "colspan",
        context,
        cellLabel,
      );

      const remainingRows = rows.length - rowIndex;

      const rowspan =
        parsedRowspan.kind === "full"
          ? remainingRows
          : Math.min(parsedRowspan.count, remainingRows);

      const ownTemplates = yield* decodeTemplates(el, context, cellLabel);
      const about = el.getAttribute("about");

      // Parsoid annotates only a template's first emitted element; later siblings share its about id.
      if (about !== null && ownTemplates.length > 0) {
        aboutTemplates.set(about, ownTemplates);
      }

      const templates =
        ownTemplates.length > 0
          ? ownTemplates
          : about !== null
            ? (aboutTemplates.get(about) ?? [])
            : [];

      const cell = readGridCell(
        el,
        templates,
        { row: rowIndex, col: colIndex },
        rowspan,
        parsedColspan.kind === "full" ? 1 : parsedColspan.count,
      );

      if (parsedColspan.kind === "full") {
        pendingFullWidth.push({ cell, row: rowIndex, col: colIndex, rowspan });

        for (let dr = 0; dr < rowspan; dr++) {
          grid[rowIndex + dr]![colIndex] = cell;
        }

        colIndex += 1;
        continue;
      }

      for (let dr = 0; dr < rowspan; dr++) {
        for (let dc = 0; dc < parsedColspan.count; dc++) {
          grid[rowIndex + dr]![colIndex + dc] = cell;
        }
      }

      colIndex += parsedColspan.count;
    }
  }

  const width = grid.reduce((max, row) => Math.max(max, row.length), 0);

  for (const entry of pendingFullWidth) {
    const resolvedColspan = Math.max(1, width - entry.col);
    const expandedCell: GridCell = { ...entry.cell, colspan: resolvedColspan };

    for (let dr = 0; dr < entry.rowspan; dr++) {
      for (let c = entry.col; c < width; c++) {
        const current = grid[entry.row + dr]![c];

        if (current === undefined || current === entry.cell) {
          grid[entry.row + dr]![c] = expandedCell;
        }
      }
    }
  }

  if (hasTrailingNotesTr && lastTr !== undefined) {
    const notesEl = lastTr.children.find(
      (el) => (el.tagName === "td" || el.tagName === "th") && !el.hasClass("nomobile"),
    );

    if (notesEl !== undefined) {
      const notesRowIndex = rows.length;
      const notesTemplates = yield* decodeTemplates(notesEl, context, `row ${notesRowIndex} col 0`);
      const resolvedWidth = Math.max(1, width);

      const notesCell = readGridCell(
        notesEl,
        notesTemplates,
        { row: notesRowIndex, col: 0 },
        1,
        resolvedWidth,
      );

      return {
        rows: grid,
        notesRow: Array.from({ length: resolvedWidth }, () => notesCell),
      };
    }
  }

  const lastRow = grid.at(-1);

  if (lastRow !== undefined && isNotesRow(lastRow)) {
    return {
      rows: grid.slice(0, -1),
      notesRow: lastRow,
    };
  }

  return {
    rows: grid,
    notesRow: null,
  };
});

export const headerPaths = (grid: CellGrid, headerRowCount: number): ReadonlyArray<string> => {
  const headerRows = grid.slice(0, headerRowCount);
  const width = headerRows.reduce((max, row) => Math.max(max, row.length), 0);
  const paths: Array<string> = [];

  for (let col = 0; col < width; col++) {
    const parts: Array<string> = [];

    for (let row = 0; row < headerRowCount; row++) {
      const text = headerRows[row]?.[col]?.text.replace(/\s+/g, " ").trim() ?? "";

      if (text !== "" && parts.at(-1) !== text) {
        parts.push(text);
      }
    }

    paths.push(parts.join(" › "));
  }

  return paths;
};
