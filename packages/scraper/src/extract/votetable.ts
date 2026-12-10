import { Effect } from "effect";
import { ExtractError } from "../errors.ts";
import { type HtmlDocument, type HtmlElement, HtmlParser } from "../html/parser.ts";
import { type CellGrid, expandTable, type GridCell } from "./grid.ts";
import {
  type PageSource,
  VoteCell,
  VoteColumn,
  VotedOutCell,
  VoterRow,
  VoteTable,
} from "./schema.ts";

const KNOWN_VOTE_TEMPLATES = new Set(["tribebox", "tribebox2", "tribeboxcolspan"]);
const OUT_KEYS = new Set(["out", "outrow"]);
const ABSENT_MARKERS = new Set(["—", "–", "-"]);

const UNSUPPORTED_VOTE_STATUSES = new Set([
  "Exiled",
  "Kidnapped",
  "Switched",
  "On Redemption",
  "Redemption Island",
  "Edge of Extinction",
  "Removed from Jury",
  "Withdrew from Jury",
]);

const PLAIN_VOTE_STATUSES = new Set(["Eliminated", "Evacuated", "Quit", "Ejected"]);
const NO_VOTE_TALLY_RE = /^no\s+vote$/i;

export const isNoVoteColumn = (column: VoteColumn): boolean =>
  NO_VOTE_TALLY_RE.test(column.tally.trim());

// Shared classification used by both override indexing and Season assembly so Tribal Council
// (Episode, ordinal) keys match real councils and skip jury, round-marker, and No-vote columns.
export const isTribalCouncilColumn = (column: VoteColumn): boolean =>
  !column.isJury && !column.votedOut.marker && !isNoVoteColumn(column);

const locateVoteTable = Effect.fn("Extract.locateVoteTable")(function* (
  doc: HtmlDocument,
  source: PageSource,
): Effect.fn.Return<HtmlElement, ExtractError> {
  const table = doc
    .querySelectorAll("table")
    .find((el) => el.parentElement?.closest("table") === null && el.hasClass("vote-hover"));

  if (table === undefined) {
    return yield* new ExtractError({
      kind: "table_not_found",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: "document",
      detail: 'No top-level vote table with class "vote-hover" found',
    });
  }

  return table;
});

interface VoteHeaderRows {
  readonly phaseRow: number;
  readonly episodeRow: number;
  readonly votedOutRow: number;
  readonly voteRow: number;
}

const locateVoteHeaderRows = Effect.fn("Extract.locateVoteHeaderRows")(function* (
  grid: CellGrid,
  source: PageSource,
): Effect.fn.Return<VoteHeaderRows, ExtractError> {
  let episodeRow: number | null = null;
  let votedOutRow: number | null = null;
  let voteRow: number | null = null;

  for (let rowIndex = 0; rowIndex < grid.length; rowIndex++) {
    const label = grid[rowIndex]?.[0]?.text.replace(/\s+/g, " ").trim() ?? "";

    if (/^Episode$/i.test(label)) {
      if (episodeRow !== null) {
        return yield* new ExtractError({
          kind: "unknown_header",
          table: "votetable",
          page: source.page,
          revId: source.revId,
          cell: `row ${rowIndex} col 0`,
          detail: 'Duplicate "Episode" label row in vote table',
        });
      }

      episodeRow = rowIndex;
    } else if (/^Voted Out:?$/i.test(label)) {
      if (votedOutRow !== null) {
        return yield* new ExtractError({
          kind: "unknown_header",
          table: "votetable",
          page: source.page,
          revId: source.revId,
          cell: `row ${rowIndex} col 0`,
          detail: 'Duplicate "Voted Out" label row in vote table',
        });
      }

      votedOutRow = rowIndex;
    } else if (/^Vote:?$/i.test(label)) {
      if (voteRow !== null) {
        return yield* new ExtractError({
          kind: "unknown_header",
          table: "votetable",
          page: source.page,
          revId: source.revId,
          cell: `row ${rowIndex} col 0`,
          detail: 'Duplicate "Vote" label row in vote table',
        });
      }

      voteRow = rowIndex;
    }
  }

  if (episodeRow === null || votedOutRow === null || voteRow === null) {
    return yield* new ExtractError({
      kind: "unknown_header",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: "header",
      detail:
        `Missing required vote table label row(s): ${episodeRow === null ? "Episode " : ""}${votedOutRow === null ? "Voted Out " : ""}${voteRow === null ? "Vote" : ""}`.trim(),
    });
  }

  if (!(episodeRow < votedOutRow && votedOutRow < voteRow)) {
    return yield* new ExtractError({
      kind: "unknown_header",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: "header",
      detail: `Expected label rows in order Episode < Voted Out < Vote, found (${episodeRow}, ${votedOutRow}, ${voteRow})`,
    });
  }

  const phaseRow = 0;

  if (episodeRow === 0) {
    return yield* new ExtractError({
      kind: "unknown_header",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: "row 0",
      detail: "Vote table is missing its phase header row above Episode",
    });
  }

  for (let rowIndex = 1; rowIndex < voteRow; rowIndex++) {
    if (rowIndex !== episodeRow && rowIndex !== votedOutRow) {
      const unexpected = grid[rowIndex]?.[0]?.text.replace(/\s+/g, " ").trim() ?? "";

      return yield* new ExtractError({
        kind: "unknown_header",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} col 0`,
        detail: `Unrecognized vote table header row "${unexpected}"`,
      });
    }
  }

  return { phaseRow, episodeRow, votedOutRow, voteRow };
});

const readVoteCell = Effect.fn("Extract.readVoteCell")(function* (
  cell: GridCell | undefined,
  source: PageSource,
  cellLabel: string,
): Effect.fn.Return<VoteCell, ExtractError> {
  if (cell === undefined) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: "Missing vote cell (ragged row)",
    });
  }

  const text = cell.text.replace(/\n/g, " ").trim();

  if (cell.tag === "th" && /^Jury Vote$/i.test(text)) {
    return VoteCell.cases.jury_finalist.make({});
  }

  const template = cell.template;

  if (template !== null && !KNOWN_VOTE_TEMPLATES.has(template.name)) {
    return yield* new ExtractError({
      kind: "unknown_template",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Unknown template "{{${template.name}}}" in vote cell`,
    });
  }

  const key = template?.args[0]?.trim().toLowerCase() ?? null;

  if (template !== null && (key === null || key === "")) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Template "{{${template.name}}}" in vote cell is missing its key argument`,
    });
  }

  if (key !== null && OUT_KEYS.has(key)) {
    if (text !== "") {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Out-of-game cell "{{${template!.name}|${key}}}" unexpectedly contains text "${text}"`,
      });
    }

    return VoteCell.cases.out.make({});
  }

  if (ABSENT_MARKERS.has(text)) {
    return VoteCell.cases.absent.make({});
  }

  if (text === "") {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail:
        "Empty vote cell without an out-of-game data-mw template (meaning never comes from colours)",
    });
  }

  if (template === null || key === null) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Vote cell "${text}" has no Parsoid data-mw template`,
    });
  }

  if (cell.italic && /^None$/i.test(text)) {
    if (key !== "none" && key !== "status") {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Unexpected template key "${key}" on italic None vote cell`,
      });
    }

    return VoteCell.cases.no_vote.make({});
  }

  if (key === "status") {
    if (UNSUPPORTED_VOTE_STATUSES.has(text)) {
      return yield* new ExtractError({
        kind: "unsupported_shape",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Status "${text}" in vote table is not supported in plain Seasons`,
      });
    }

    if (!PLAIN_VOTE_STATUSES.has(text)) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Unrecognized status "${text}" in vote table`,
      });
    }

    return VoteCell.cases.status.make({ status: text });
  }

  if (key === "tie") {
    return yield* new ExtractError({
      kind: "unsupported_shape",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Tie/revote cell "${text}" is not supported in plain Seasons`,
    });
  }

  if (text.includes("&")) {
    return yield* new ExtractError({
      kind: "unsupported_shape",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Double Duo ballot "${text}" is not supported in plain Seasons`,
    });
  }

  return VoteCell.cases.vote.make({
    target: text,
    page: cell.links[0] ?? null,
    nullified: cell.struck,
    groupKey: key,
  });
});

export const extractVoteTable = Effect.fn("Extract.extractVoteTable")(function* (
  html: string,
  source: PageSource,
): Effect.fn.Return<VoteTable, ExtractError, HtmlParser> {
  const parser = yield* HtmlParser;

  const doc = yield* parser.parseDocument(html).pipe(
    Effect.mapError(
      (cause) =>
        new ExtractError({
          kind: "html_parse",
          table: "votetable",
          page: source.page,
          revId: source.revId,
          cell: "document",
          detail: cause.detail,
          cause,
        }),
    ),
  );

  const table = yield* locateVoteTable(doc, source);
  const expanded = yield* expandTable(table, { table: "votetable", source });
  const header = yield* locateVoteHeaderRows(expanded.rows, source);

  const episodeRowCells = expanded.rows[header.episodeRow]!;
  const width = episodeRowCells.length;

  if (width < 3) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: `row ${header.episodeRow}`,
      detail: "Vote table has no council columns",
    });
  }

  const bodyRowIndices: Array<number> = [];

  for (let r = header.voteRow + 1; r < expanded.rows.length; r++) {
    bodyRowIndices.push(r);
  }

  if (bodyRowIndices.length === 0) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: "body",
      detail: "Vote table has no voter rows",
    });
  }

  const columns: Array<VoteColumn> = [];
  const nonJuryPhases = new Set<string>();

  for (let col = 2; col < width; col++) {
    const epCell = expanded.rows[header.episodeRow]?.[col];
    const voCell = expanded.rows[header.votedOutRow]?.[col];
    const tallyCell = expanded.rows[header.voteRow]?.[col];
    const phaseCell = expanded.rows[header.phaseRow]?.[col];

    if (epCell === undefined || !/^[1-9]\d*$/.test(epCell.text)) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${header.episodeRow} col ${col}`,
        detail: `Invalid Episode number "${epCell?.text ?? ""}" in vote table`,
      });
    }

    const episode = Number.parseInt(epCell.text, 10);

    if (voCell === undefined || voCell.text.replace(/\n/g, " ").trim() === "") {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${header.votedOutRow} col ${col} (ep ${episode})`,
        detail: "Missing or empty Voted Out cell",
      });
    }

    const voText = voCell.text.replace(/\n/g, " ").trim();
    const voTemplate = voCell.template;

    if (voTemplate !== null && !KNOWN_VOTE_TEMPLATES.has(voTemplate.name)) {
      return yield* new ExtractError({
        kind: "unknown_template",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${header.votedOutRow} col ${col} (ep ${episode})`,
        detail: `Unknown template "{{${voTemplate.name}}}" in Voted Out cell`,
      });
    }

    const voKey = voTemplate?.args[0]?.trim().toLowerCase() ?? null;

    if (voTemplate === null || voKey === null || voKey === "") {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${header.votedOutRow} col ${col} (ep ${episode})`,
        detail: `Voted Out cell "${voText}" has no Parsoid data-mw tribe/status template`,
      });
    }

    const isMarker = voCell.italic || voKey === "tie";

    if (isMarker) {
      return yield* new ExtractError({
        kind: "unsupported_shape",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${header.votedOutRow} col ${col} (ep ${episode})`,
        detail: `Round marker "${voText}" in Voted Out row is not supported in plain Seasons`,
      });
    }

    const isJury = bodyRowIndices.some((rowIndex) => {
      const bodyCell = expanded.rows[rowIndex]?.[col];

      return bodyCell?.tag === "th" && /^Jury Vote$/i.test(bodyCell.text);
    });

    if (tallyCell === undefined || tallyCell.text.trim() === "") {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${header.voteRow} col ${col} (ep ${episode})`,
        detail: "Missing or empty Vote tally cell",
      });
    }

    if (!isJury && tallyCell.colspan > 1) {
      return yield* new ExtractError({
        kind: "unsupported_shape",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${header.voteRow} col ${col} (ep ${episode})`,
        detail: `Multi-column non-jury tally "${tallyCell.text}" (colspan=${tallyCell.colspan}) is not supported in plain Seasons`,
      });
    }

    const phaseLabel = phaseCell?.text.replace(/\s+/g, " ").trim() ?? "";

    if (!isJury) {
      if (phaseLabel === "") {
        return yield* new ExtractError({
          kind: "invalid_cell",
          table: "votetable",
          page: source.page,
          revId: source.revId,
          cell: `row ${header.phaseRow} col ${col} (ep ${episode})`,
          detail: "Missing phase header label for council column",
        });
      }

      if (
        /swap|switch|shuffl|expand|dissolv|absorb|disband|mutiny|outcast|re-entry/i.test(phaseLabel)
      ) {
        return yield* new ExtractError({
          kind: "unsupported_shape",
          table: "votetable",
          page: source.page,
          revId: source.revId,
          cell: `row ${header.phaseRow} col ${col} (ep ${episode})`,
          detail: `Non-plain phase header "${phaseLabel}" is not supported in plain Seasons`,
        });
      }

      nonJuryPhases.add(phaseLabel);

      if (nonJuryPhases.size > 2) {
        return yield* new ExtractError({
          kind: "unsupported_shape",
          table: "votetable",
          page: source.page,
          revId: source.revId,
          cell: `row ${header.phaseRow} col ${col} (ep ${episode})`,
          detail: `More than two non-jury phases (${Array.from(nonJuryPhases).join(", ")}) are not supported in plain Seasons`,
        });
      }
    }

    columns.push(
      VoteColumn.make({
        col,
        phaseLabel,
        episode,
        votedOut: VotedOutCell.make({
          text: voText,
          page: voCell.links[0] ?? null,
          key: voKey,
          marker: false,
        }),
        tally: tallyCell.text.replace(/\s+/g, " ").trim(),
        tallyId: `${tallyCell.origin.row}:${tallyCell.origin.col}`,
        isJury,
      }),
    );
  }

  const voters: Array<VoterRow> = [];

  for (const rowIndex of bodyRowIndices) {
    const row = expanded.rows[rowIndex]!;
    const nameCell = row[1];

    if (nameCell === undefined) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} col 1`,
        detail: "Missing voter name cell",
      });
    }

    if (nameCell.rowspan > 1 || nameCell.origin.row !== rowIndex) {
      return yield* new ExtractError({
        kind: "unsupported_shape",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} col 1`,
        detail: `Two-row voter "${nameCell.text}" is not supported in plain Seasons`,
      });
    }

    const voterName = nameCell.text.replace(/\n/g, " ").trim();

    if (voterName === "") {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} col 1`,
        detail: "Empty voter name cell",
      });
    }

    const voterCells: Array<ReadonlyArray<VoteCell>> = [];

    for (const column of columns) {
      const cell = yield* readVoteCell(
        row[column.col],
        source,
        `row ${rowIndex} (${voterName}) col ${column.col} (ep ${column.episode})`,
      );

      voterCells.push([cell]);
    }

    voters.push(
      VoterRow.make({
        name: voterName,
        page: nameCell.links[0] ?? null,
        rows: [rowIndex],
        cells: voterCells,
      }),
    );
  }

  return VoteTable.make({
    columns,
    voters,
  });
});
