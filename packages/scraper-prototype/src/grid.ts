// PROTOTYPE (#44): shared pre-processing for every extractor. Parsoid HTML table → rectangular grid of cells.
import { parseHTML } from "linkedom";

export interface Cell {
  readonly tag: "th" | "td";
  /** Text with every `<sup>` (footnote marker) removed from the DOM first. */
  readonly text: string;
  /** Template name (lower-cased) and positional args from Parsoid `data-mw`, if the cell came from one. */
  readonly template: { name: string; args: ReadonlyArray<string> } | null;
  readonly italic: boolean;
  readonly struck: boolean;
  /** Linked page titles, in document order (image links included). */
  readonly links: ReadonlyArray<string>;
  readonly footnotes: ReadonlyArray<string>;
  readonly style: string;
  readonly classes: string;
  /** Position of the source `<td>`/`<th>`; equal for every grid slot one spanning cell covers. */
  readonly origin: { row: number; col: number };
  readonly rowspan: number;
  readonly colspan: number;
}

export type Grid = Array<Array<Cell | undefined>>;

export function loadDocument(html: string) {
  return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document;
}

function readTemplate(el: Element): Cell["template"] {
  const raw = el.getAttribute("data-mw");
  if (!raw) return null;
  const data = JSON.parse(raw);
  const part = data.parts?.find((p: any) => typeof p === "object" && p.template);
  if (!part) return null;
  const name = String(part.template.target.wt).trim().toLowerCase();
  const params = part.template.params ?? {};
  const args: Array<string> = [];
  for (let i = 1; params[String(i)] !== undefined; i++) args.push(String(params[String(i)].wt).trim());
  return { name, args };
}

// Parsoid annotates only the first element a template emits. A template that emits several cells
// (`tribeboxcolspan` in S27) leaves the rest bare but in the same `about` group, so they inherit it.
const aboutTemplates = new Map<string, Cell["template"]>();

function readCell(el: Element, row: number, col: number): Omit<Cell, "origin"> & { origin: { row: number; col: number } } {
  const clone = el.cloneNode(true) as Element;
  const footnotes: Array<string> = [];
  for (const sup of clone.querySelectorAll("sup")) {
    const a = sup.querySelector("a");
    footnotes.push((a?.getAttribute("href") ?? sup.textContent ?? "").replace(/^.*#/, ""));
    sup.remove();
  }
  // Parsoid `mw:Extension/ref` spans are footnotes too.
  for (const ref of clone.querySelectorAll('[typeof~="mw:Extension/ref"]')) {
    footnotes.push(ref.getAttribute("id") ?? "ref");
    ref.remove();
  }
  for (const br of clone.querySelectorAll("br")) br.replaceWith(clone.ownerDocument.createTextNode("\n"));
  // Multi-exit Finish cells (Seasons 7, 22, 23, 27, 38, 40) separate each departure with <hr>.
  for (const hr of clone.querySelectorAll("hr")) hr.replaceWith(clone.ownerDocument.createTextNode("\n§\n"));
  const text = (clone.textContent ?? "").replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").trim();
  const links = [...clone.querySelectorAll("a[title]")].map((a) => a.getAttribute("title")!);
  const italic = clone.querySelector("i") !== null && (clone.querySelector("i")!.textContent ?? "").trim() === text.replace(/\n/g, "").trim();
  return {
    tag: el.tagName.toLowerCase() === "th" ? "th" : "td",
    text,
    template: (() => {
      const about = el.getAttribute("about");
      const own = readTemplate(el);
      if (about && own) aboutTemplates.set(about, own);
      return own ?? (about ? (aboutTemplates.get(about) ?? null) : null);
    })(),
    italic: italic || /font-style:\s*italic/.test(el.getAttribute("style") ?? ""),
    struck: clone.querySelector("s, del, strike") !== null,
    links,
    footnotes,
    style: el.getAttribute("style") ?? "",
    classes: el.getAttribute("class") ?? "",
    origin: { row, col },
    rowspan: Math.max(1, Number.parseInt(el.getAttribute("rowspan") ?? "1", 10) || 1),
    colspan: Math.max(1, Number.parseInt(el.getAttribute("colspan") ?? "1", 10) || 1),
  };
}

/** HTML table model: rowspans clamp to the table's last row; `colspan="100%"` (seen in S50) clamps to the widest row. */
export function expandTable(table: Element): Grid {
  const rows = [...table.querySelectorAll(":scope > tbody > tr, :scope > tr, :scope > thead > tr")];
  const grid: Grid = rows.map(() => []);
  const pending: Array<{ cell: Cell; row: number; col: number }> = [];
  rows.forEach((tr, r) => {
    let c = 0;
    for (const el of [...tr.children].filter((e) => /^(td|th)$/i.test(e.tagName))) {
      // Zero-height spacer cells that make data rows one wider than the header (Season 41+).
      if (/\bnomobile\b/.test(el.getAttribute("class") ?? "")) continue;
      while (grid[r]![c] !== undefined) c++;
      const cell = readCell(el, r, c) as Cell;
      const rowspan = Math.min(cell.rowspan, rows.length - r);
      const colspan = cell.colspan > 50 ? -1 : cell.colspan;
      if (colspan === -1) {
        pending.push({ cell, row: r, col: c });
        grid[r]![c] = cell;
        c++;
        continue;
      }
      for (let dr = 0; dr < rowspan; dr++) for (let dc = 0; dc < colspan; dc++) grid[r + dr]![c + dc] = cell;
      c += colspan;
    }
  });
  const width = Math.max(...grid.map((row) => row.length));
  for (const { cell, row, col } of pending) for (let c = col; c < width; c++) grid[row]![c] ??= cell;
  return grid;
}

export function isNotesRow(row: ReadonlyArray<Cell | undefined>): boolean {
  const first = row[0];
  return first !== undefined && row.every((c) => c === first) && /^Notes?\b/i.test(first.text);
}

/** Debug view: one line per row, `|`-separated, template key in brackets. */
export function dump(grid: Grid): string {
  return grid
    .map((row, r) =>
      `${String(r).padStart(2)}: ` +
      row
        .map((c, i) => {
          if (!c) return "∅";
          const cont = c.origin.row !== r || c.origin.col !== i ? "^" : "";
          const key = c.template ? `[${c.template.name}:${c.template.args[0] ?? ""}]` : "";
          return `${cont}${c.tag === "th" ? "!" : ""}${c.struck ? "~" : ""}${c.italic ? "_" : ""}${c.text.replace(/\n/g, "/").slice(0, 28)}${key}`;
        })
        .join(" | "),
    )
    .join("\n");
}
