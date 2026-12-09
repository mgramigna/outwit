// PROTOTYPE (#44): `extract` — pure, page → typed rows per table. Columns are mapped by header label, never by position.
// Anything this cannot interpret becomes an ExtractIssue (fail loudly), never a silent drop.
import { type Cell, type Grid, expandTable, isNotesRow, loadDocument } from "./grid.ts";
import { castTable } from "./find.ts";

export interface ExtractIssue {
  readonly table: "season" | "cast" | "epguide" | "votetable";
  readonly where: string;
  readonly message: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Shared: the Finish / Status vocabulary, used by the cast table and the episode guide.

export type FinishEvent =
  | { kind: "voted_out"; ordinal: number | null }
  | { kind: "eliminated"; ordinal: number | null }
  | { kind: "quit" }
  | { kind: "evacuated" }
  | { kind: "switched"; detail: string | null }
  | { kind: "ejected" }
  | { kind: "returned"; ordinal: number | null }
  | { kind: "removed_from_jury" }
  | { kind: "sole_survivor" }
  | { kind: "runner_up"; place: 2 | 3 }
  | { kind: "jury_vote" };

/** One departure (or finish) as a Finish cell states it; a multi-exit cell has several, separated by <hr>. */
export interface FinishBlock {
  readonly events: ReadonlyArray<FinishEvent>;
  readonly juryOrdinal: number | null;
  readonly day: number | null;
  readonly raw: string;
}

const ORD = String.raw`(\d+)(?:st|nd|rd|th)`;

export function parseFinish(text: string, issue: (m: string) => void): Array<FinishBlock> {
  const blocks: Array<FinishBlock> = [];
  // "Second\nRunner-Up" is one phrase broken by <br>; rejoin words that don't stand alone.
  const normalized = text.replace(/Second\s*\n\s*Runner-Up/g, "Second Runner-Up").replace(/\}\}/g, "");
  for (const rawBlock of normalized.split("§")) {
    const lines = rawBlock.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    const events: Array<FinishEvent> = [];
    let juryOrdinal: number | null = null;
    let day: number | null = null;
    for (const line of lines) {
      let m: RegExpMatchArray | null;
      // A one-council double boot (S50): "11th & 12th Voted Out", "2nd & 3rd Jury Members".
      if ((m = line.match(new RegExp(`^${ORD} & ${ORD} Voted Out$`)))) events.push({ kind: "voted_out", ordinal: +m[1]! }, { kind: "voted_out", ordinal: +m[2]! });
      else if ((m = line.match(new RegExp(`^${ORD} & ${ORD} Jury Members$`)))) juryOrdinal = +m[1]!;
      // The final Episode's Status cell for the Finalists.
      else if (line === "Jury Vote") events.push({ kind: "jury_vote" });
      else if ((m = line.match(new RegExp(`^(?:${ORD} )?Voted Out$`)))) events.push({ kind: "voted_out", ordinal: m[1] ? +m[1] : null });
      else if ((m = line.match(new RegExp(`^(?:${ORD} )?Eliminated$`)))) events.push({ kind: "eliminated", ordinal: m[1] ? +m[1] : null });
      else if ((m = line.match(new RegExp(`^(?:${ORD} )?Returnee$`)))) events.push({ kind: "returned", ordinal: m[1] ? +m[1] : null });
      else if (line === "Returned") events.push({ kind: "returned", ordinal: null });
      else if ((m = line.match(new RegExp(`^${ORD} Jury Member$`)))) juryOrdinal = +m[1]!;
      else if ((m = line.match(/^Day (\d+)$/))) day = +m[1]!;
      else if (line === "Quit") events.push({ kind: "quit" });
      else if (line === "Evacuated") events.push({ kind: "evacuated" });
      else if (line === "Ejected") events.push({ kind: "ejected" });
      else if ((m = line.match(/^Switched(?: with (.+))?$/))) events.push({ kind: "switched", detail: m[1] ?? null });
      else if (line === "Removed from Jury") events.push({ kind: "removed_from_jury" });
      else if (line === "Sole Survivor") events.push({ kind: "sole_survivor" });
      else if (line === "Runner-Up" || line === "Runners-Up") events.push({ kind: "runner_up", place: 2 });
      else if (/^Second ?Runner-Up$/.test(line)) events.push({ kind: "runner_up", place: 3 });
      else issue(`unknown Finish line "${line}"`);
    }
    blocks.push({ events, juryOrdinal, day, raw: lines.join(" / ") });
  }
  return blocks;
}

// ---------------------------------------------------------------------------------------------------------------
// Header mapping: every extractor reads the label path of each column from the header rows.

function headerPaths(grid: Grid, headerRows: number): Array<string> {
  const width = Math.max(...grid.slice(0, headerRows).map((r) => r.length));
  const paths: Array<string> = [];
  for (let c = 0; c < width; c++) {
    const parts: Array<string> = [];
    for (let r = 0; r < headerRows; r++) {
      const t = grid[r]?.[c]?.text.replace(/\s+/g, " ").trim() ?? "";
      if (t && parts.at(-1) !== t) parts.push(t);
    }
    paths.push(parts.join(" › "));
  }
  return paths;
}

const tribeKey = (cell: Cell | undefined) =>
  cell?.template && /^tribebox/.test(cell.template.name) ? (cell.template.args[0]?.toLowerCase() ?? null) : null;

const bgColor = (cell: Cell | undefined) => cell?.style.match(/background(?:-color)?:\s*(#[0-9a-fA-F]{6})/)?.[1] ?? null;

// ---------------------------------------------------------------------------------------------------------------
// Season infobox.

export interface SeasonFacts {
  readonly title: string;
  readonly location: string | null;
  readonly filming: string | null;
  readonly run: string | null;
  readonly days: number | null;
}

export function extractSeason(html: string, title: string): SeasonFacts {
  const doc = loadDocument(html);
  const read = (key: string) => {
    const el = doc.querySelector(`[data-source="${key}"] .pi-data-value`);
    if (!el) return null;
    const clone = el.cloneNode(true) as Element;
    for (const sup of clone.querySelectorAll("sup")) sup.remove();
    return clone.textContent?.trim() || null;
  };
  const days = read("days");
  return { title, location: read("location"), filming: read("filmingdates"), run: read("seasonrun"), days: days ? +days : null };
}

// ---------------------------------------------------------------------------------------------------------------
// Cast table.

export interface CastTribeCell {
  readonly phaseLabel: string;
  /** The tribe slug, or `null` for a status cell (not in the game, on Redemption Island / Edge of Extinction). */
  readonly slug: string | null;
  readonly name: string | null;
  readonly color: string | null;
  /** `out`, `redemption`, … when the cell is a status rather than a Tribe. */
  readonly status: string | null;
}

export interface CastRow {
  readonly row: number;
  readonly page: string;
  readonly age: number | null;
  readonly hometown: string | null;
  readonly occupation: string | null;
  readonly isReturnee: boolean;
  readonly tribes: ReadonlyArray<CastTribeCell>;
  readonly finish: ReadonlyArray<FinishBlock>;
  /** Redemption Island Status / Edge of Extinction Status column, when the Season has one. */
  readonly returnStatus: ReadonlyArray<FinishBlock> | null;
  readonly votesAgainst: number | null;
}

export function extractCast(html: string, issues: Array<ExtractIssue>): Array<CastRow> {
  const grid = expandTable(castTable(loadDocument(html)));
  const paths = headerPaths(grid, 2);
  const col = (re: RegExp) => paths.findIndex((p) => re.test(p));
  const nameCol = paths.findIndex((p, i) => p === "Contestant" && paths[i - 1] === "Contestant");
  const tribeCols = paths.flatMap((p, i) => (p.startsWith("Tribe Affiliation › ") ? [i] : []));
  const finishCol = col(/^Finish$/);
  const statusCol = col(/(Redemption Island|Edge of Extinction) Status/);
  const votesCol = col(/^Votes Against$/);
  if (nameCol < 0 || finishCol < 0 || tribeCols.length === 0) {
    issues.push({ table: "cast", where: "header", message: `unrecognized header: ${paths.join(" | ")}` });
    return [];
  }
  const rows: Array<CastRow> = [];
  for (let r = 2; r < grid.length; r++) {
    const row = grid[r]!;
    if (isNotesRow(row)) continue;
    const nameCell = row[nameCol];
    // Phantom rows from rowspans that overrun the table (22, 23, 38, 40): no name cell of their own.
    if (!nameCell || nameCell.origin.row !== r) continue;
    const issue = (message: string) => issues.push({ table: "cast", where: `row ${r} (${nameCell.links[0] ?? "?"})`, message });
    const [, ...rest] = nameCell.text.split("\n");
    const page = nameCell.links[0];
    if (!page) {
      issue("name cell has no page link");
      continue;
    }
    const bio = rest[0]?.match(/^(\d+), (.+)$/);
    if (!bio) issue(`unparsed age/hometown "${rest[0]}"`);
    const tribes = tribeCols.map((c): CastTribeCell => {
      const cell = row[c];
      const t = cell?.template;
      const phaseLabel = paths[c]!.replace("Tribe Affiliation › ", "");
      if (t?.name === "tribebox") return { phaseLabel, slug: t.args[0]!.toLowerCase(), name: cell!.text || null, color: bgColor(cell), status: null };
      if (t?.name === "tribebox2") return { phaseLabel, slug: null, name: null, color: null, status: t.args[0] ?? "?" };
      if (/166, ?166, ?166|#a6a6a6/i.test(cell?.style ?? "")) return { phaseLabel, slug: null, name: null, color: null, status: "out" };
      issue(`uninterpretable tribe cell in "${phaseLabel}": "${cell?.text}" ${t ? `{{${t.name}|${t.args.join("|")}}}` : ""}`);
      return { phaseLabel, slug: null, name: null, color: null, status: "?" };
    });
    const status = statusCol >= 0 ? row[statusCol] : undefined;
    const statusIsEmpty = !status || status.template?.name === "tribebox2" || status.text === "";
    rows.push({
      row: r,
      page,
      age: bio ? +bio[1]! : null,
      hometown: bio ? bio[2]! : null,
      occupation: rest[1] ?? null,
      isReturnee: rest.length < 2,
      tribes,
      finish: parseFinish(row[finishCol]?.text ?? "", issue),
      returnStatus: statusCol < 0 ? null : statusIsEmpty ? [] : parseFinish(status!.text, issue),
      votesAgainst: row[votesCol]?.text ? +row[votesCol]!.text : null,
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------
// Episode guide.

export interface Departure {
  /** Short names as written: one, or two for `A & B` / `A, B` (one council, two out; or the Outcasts' two returns). */
  readonly names: ReadonlyArray<string>;
  /** Rounds split on `;`: tallies, or a word ending the chain (`Tiebreaker`, `Lottery`, `Default`, `no vote`). */
  readonly rounds: ReadonlyArray<string>;
  readonly tribeKey: string | null;
  readonly finish: ReadonlyArray<FinishBlock>;
}

export interface EpisodeRow {
  readonly number: number;
  readonly title: string | null;
  readonly airDate: string | null;
  /** Vote-offs and other departures from the game proper, in row order. */
  readonly departures: ReadonlyArray<Departure>;
  /** Redemption Island duel losers / Edge of Extinction leavers, in row order. */
  readonly sideDepartures: ReadonlyArray<Departure>;
}

function parseDeparture(cell: Cell, finishCell: Cell | undefined, issue: (m: string) => void): Departure | null {
  const text = cell.text.replace(/\n/g, " ").trim();
  if (!text || text === "None" || text === "Jury Vote") return null;
  const m = text.match(/^(.+?)\s*\(([^)]*)\)\s*$/);
  const namePart = m ? m[1]! : text;
  // `A & B` (one council, two out), `A, B` (S7), and one name per <hr> (S40: 12 lost the Day 35 return challenge).
  const names = namePart.split(/\s*(?:&|,|§)\s*/).filter(Boolean);
  return {
    names,
    rounds: m ? m[2]!.split(/;\s*/).map((s) => s.trim()) : [],
    tribeKey: tribeKey(cell),
    finish: finishCell ? parseFinish(finishCell.text, issue) : [],
  };
}

export function extractEpisodes(html: string, issues: Array<ExtractIssue>): Array<EpisodeRow> {
  const table = [...loadDocument(html).querySelectorAll("table")].find((t) => !t.parentElement?.closest("table"))!;
  const grid = expandTable(table);
  const paths = headerPaths(grid, 2);
  const voteCol = paths.findIndex((p) => /^(Voted Out|Eliminated) \(vote\)$/.test(p));
  const finishCol = paths.findIndex((p, i) => i > voteCol && /^(Finish|Status)$/.test(p));
  const airCol = paths.indexOf("Air Date");
  const sideElimCol = paths.findIndex((p) => /^Redemption Island › Eliminated$|^Edge of Extinction › Left Game$/.test(p));
  const sideFinishCol = paths.findIndex((p) => /^(Redemption Island|Edge of Extinction) › Finish$/.test(p));
  if (voteCol < 0 || finishCol < 0 || airCol < 0) {
    issues.push({ table: "epguide", where: "header", message: `unrecognized header: ${paths.join(" | ")}` });
    return [];
  }
  const episodes: Array<EpisodeRow> = [];
  let current: { number: number; title: string | null; airDate: string | null; departures: Array<Departure>; sideDepartures: Array<Departure>; seen: Set<string> } | null = null;
  for (let r = 2; r < grid.length; r++) {
    const row = grid[r]!;
    if (isNotesRow(row) || (row.length <= 2 && /^Notes/i.test(row[0]?.text ?? ""))) continue;
    const numCell = row[0];
    if (!numCell) continue;
    const issue = (message: string) => issues.push({ table: "epguide", where: `row ${r}`, message });
    if (!/^\d+$/.test(numCell.text)) {
      if (/^Notes/i.test(numCell.text)) continue;
      issue(`episode number cell "${numCell.text.slice(0, 40)}"`);
      continue;
    }
    if (numCell.origin.row === r) {
      if (current) episodes.push(current);
      current = { number: +numCell.text, title: row[1]?.text.replace(/^"|"$/g, "") || null, airDate: row[airCol]?.text || null, departures: [], sideDepartures: [], seen: new Set() };
    }
    const take = (c: number, fc: number, into: Array<Departure>) => {
      const cell = row[c];
      if (!cell) return;
      const key = `${c}:${cell.origin.row}:${cell.origin.col}`;
      if (current!.seen.has(key)) return;
      current!.seen.add(key);
      const dep = parseDeparture(cell, fc >= 0 ? row[fc] : undefined, issue);
      if (dep) into.push(dep);
    };
    take(voteCol, finishCol, current!.departures);
    if (sideElimCol >= 0) take(sideElimCol, sideFinishCol, current!.sideDepartures);
  }
  if (current) episodes.push(current);
  return episodes.map(({ seen: _, ...e }) => e);
}

// ---------------------------------------------------------------------------------------------------------------
// Vote table (jury vote included).

export type VoteCell =
  | { kind: "vote"; target: string; nullified: boolean; groupKey: string | null }
  | { kind: "no_vote" } // italic None: attended, cast no Vote
  | { kind: "absent" } // — : not at this council
  | { kind: "out" } // out of the game
  | { kind: "status"; status: string } // Eliminated, Exiled, Quit, On Redemption, …
  | { kind: "jury_finalist" } // th "Jury Vote" in a Finalist's row
  | { kind: "blank" };

export interface VoteColumn {
  readonly col: number;
  readonly phaseLabel: string;
  readonly episode: number;
  /** Voted Out row: a name (with its linked page), or an italic round marker (Tie, Deadlock, Null, OutcastVote). */
  readonly votedOut: { text: string; page: string | null; key: string | null; marker: boolean };
  readonly tally: string;
  /** Same value for columns sharing one Vote-row cell (one council round spanning several Voted Out names). */
  readonly tallyId: string;
  readonly isJury: boolean;
}

export interface VoterRow {
  readonly name: string;
  readonly rows: ReadonlyArray<number>;
  /** One entry per ballot slot: a two-row voter has two cells in the column where they cast two ballots. */
  readonly cells: ReadonlyArray<ReadonlyArray<VoteCell>>;
}

export interface VoteTable {
  readonly columns: ReadonlyArray<VoteColumn>;
  readonly voters: ReadonlyArray<VoterRow>;
}

function readVoteCell(cell: Cell | undefined, issue: (m: string) => void): VoteCell {
  if (!cell) return { kind: "blank" };
  const t = cell.template;
  const text = cell.text.replace(/\n/g, " ").trim();
  if (cell.tag === "th" && /^Jury Vote$/i.test(text)) return { kind: "jury_finalist" };
  if (t?.name === "tribebox2" && t.args[0] === "out") return { kind: "out" };
  if (/166, ?166, ?166|#a6a6a6/i.test(cell.style) && !text) return { kind: "out" };
  if (text === "—" || text === "-") return { kind: "absent" };
  if (!text) return { kind: "blank" };
  if (cell.italic && /^None$/i.test(text)) return { kind: "no_vote" };
  if (t?.args[0] === "status" || cell.italic || /#36454f/i.test(cell.style)) return { kind: "status", status: text };
  if (t && /^tribebox/.test(t.name)) return { kind: "vote", target: text, nullified: cell.struck, groupKey: t.args[0]!.toLowerCase() };
  issue(`uninterpretable vote cell "${text}" ${t ? `{{${t.name}|${t.args[0]}}}` : "(no template)"}`);
  return { kind: "blank" };
}

export function extractVoteTable(html: string, issues: Array<ExtractIssue>): VoteTable {
  const table = [...loadDocument(html).querySelectorAll("table")].find((t) => /vote-hover/.test(t.getAttribute("class") ?? ""))!;
  const grid = expandTable(table);
  const labelRow = (re: RegExp) => grid.findIndex((row) => re.test(row[0]?.text ?? ""));
  const episodeRow = labelRow(/^Episode$/);
  const votedOutRow = labelRow(/^Voted Out:?$/i);
  const voteRow = labelRow(/^Vote:?$/);
  if (episodeRow < 0 || votedOutRow < 0 || voteRow < 0) {
    issues.push({ table: "votetable", where: "header", message: "label rows not found" });
    return { columns: [], voters: [] };
  }
  const width = grid[episodeRow]!.length;
  const columns: Array<VoteColumn> = [];
  const bodyRows = grid.map((_, r) => r).filter((r) => r > voteRow && !isNotesRow(grid[r]!) && grid[r]![1]);
  for (let c = 2; c < width; c++) {
    const vo = grid[votedOutRow]![c];
    const tally = grid[voteRow]![c];
    const ep = grid[episodeRow]![c];
    if (!vo || !ep) continue;
    const isJury = bodyRows.some((r) => grid[r]![c]?.tag === "th" && /Jury Vote/i.test(grid[r]![c]!.text));
    columns.push({
      col: c,
      phaseLabel: grid[0]![c]?.text ?? "",
      episode: +ep.text,
      votedOut: { text: vo.text.replace(/\n/g, " ").trim(), page: vo.links[0] ?? null, key: tribeKey(vo), marker: vo.italic || tribeKey(vo) === "tie" },
      tally: tally?.text ?? "",
      tallyId: tally ? `${tally.origin.row}:${tally.origin.col}` : `none:${c}`,
      isJury,
    });
  }
  // Voter rows: a name cell that rowspans 2 is one voter with two ballot slots.
  const voters: Array<VoterRow> = [];
  for (const r of bodyRows) {
    const nameCell = grid[r]![1]!;
    if (nameCell.origin.row !== r) continue;
    const rows = bodyRows.filter((rr) => grid[rr]![1] === nameCell);
    const cells = columns.map((column) => {
      const seen = new Set<Cell | undefined>();
      const slot: Array<VoteCell> = [];
      for (const rr of rows) {
        const cell = grid[rr]![column.col];
        if (seen.has(cell)) continue;
        seen.add(cell);
        slot.push(readVoteCell(cell, (m) => issues.push({ table: "votetable", where: `row ${rr} (${nameCell.text}) col ${column.col} (ep ${column.episode})`, message: m })));
      }
      return slot;
    });
    voters.push({ name: nameCell.text.replace(/\n/g, " ").trim(), rows, cells });
  }
  return { columns, voters };
}
