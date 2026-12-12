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
  VoteTarget,
} from "./schema.ts";

const KNOWN_VOTE_TEMPLATES = new Set(["tribebox", "tribebox2", "tribebox3", "tribeboxcolspan"]);
const OUT_KEYS = new Set(["out", "outrow", "outbottom"]);
const ABSENT_MARKERS = new Set(["—", "–", "-"]);

// A voter on Redemption Island or the Edge of Extinction ("On Redemption", "Eliminated" there) is
// out of the game. These cells never source a departure: side events come from the episode guide.
const SIDE_PLACE_KEYS = new Set(["redemption", "extinction"]);

const UNSUPPORTED_VOTE_STATUSES = new Set([
  "on redemption",
  "redemption island",
  "on extinction",
  "edge of extinction",
  "removed from jury",
  "withdrew from jury",
]);

const SUPPORTED_VOTE_STATUSES = new Set([
  "eliminated",
  "evacuated",
  "quit",
  "ejected",
  "exiled",
  "kidnapped",
  "voted out",
  "tiebreaker",
  "fire-making",
  "fire making",
  "win",
  "won",
  "lose",
  "lost",
  "safe",
  "immune",
  "draw",
  "deadlock",
  "switched",
]);

const NO_VOTE_TALLY_RE = /^no\s+vote$/i;

// The airing Season prints columns for councils that haven't aired yet, with a placeholder where
// the voted-out castaway's name goes.
const PLACEHOLDER_NAME_RE = /^(?:TBD|TBA)$/i;

const ZERO_BALLOT_TALLY_RE =
  /^(?:no\s+vote|tiebreaker|lottery|past\s+votes|default|fire-?making|consensus)$/i;

export const isNoVoteColumn = (column: VoteColumn): boolean =>
  NO_VOTE_TALLY_RE.test(column.tally.trim());

export const isZeroBallotTally = (tally: string): boolean =>
  ZERO_BALLOT_TALLY_RE.test(tally.trim());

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
  isJury: boolean,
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

  if (key !== null && SIDE_PLACE_KEYS.has(key) && !isJury) {
    return VoteCell.cases.out.make({});
  }

  if (ABSENT_MARKERS.has(text)) {
    return VoteCell.cases.absent.make({});
  }

  if (text === "") {
    // A Finalist breaking a tie can have a blank under their own name and a pick elsewhere.
    if (isJury && template?.name === "tribebox2" && key === "none" && cell.links.length === 0) {
      return VoteCell.cases.absent.make({});
    }

    // Structurally empty cells with no template appear in Jury Vote columns (finalists a juror did
    // not vote for) and in older vote tables for out-of-game cells. Meaning never comes from colours.
    if (template === null && cell.links.length === 0) {
      return isJury ? VoteCell.cases.absent.make({}) : VoteCell.cases.out.make({});
    }

    // `{{tribeboxcolspan|<tribe>|<left>|<right>}}` spans two same-Day councils (S27's Day 1); an empty
    // side means its voter sat at the other council only.
    if (template?.name === "tribeboxcolspan" && cell.links.length === 0 && !isJury) {
      return VoteCell.cases.absent.make({});
    }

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

  if (cell.italic && /^(?:None|No vote)$/i.test(text)) {
    if (key !== "none" && key !== "status" && key !== "tie") {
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

  const normalizedStatus = text.toLowerCase();

  if (key === "status" || ((key === "tie" || key === "none") && cell.italic)) {
    if (UNSUPPORTED_VOTE_STATUSES.has(normalizedStatus)) {
      return yield* new ExtractError({
        kind: "unsupported_shape",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Status "${text}" in vote table is not supported yet`,
      });
    }

    if (!SUPPORTED_VOTE_STATUSES.has(normalizedStatus)) {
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
      kind: "invalid_cell",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Unrecognized non-italic tie cell "${text}" in vote table`,
    });
  }

  if (text.includes("&")) {
    if (isJury) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Jury Vote cell "${text}" cannot contain a Double Duo pair ballot`,
      });
    }

    const parts = text.split("&").map((part) => part.replace(/\s+/g, " ").trim());

    if (parts.length !== 2 || parts.some((part) => part.length === 0)) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Expected exactly 2 non-empty target names in Double Duo ballot "${text}"`,
      });
    }

    const normalizeLinkText = (value: string): string =>
      value.replace(/\s+/g, " ").trim().toLowerCase();

    const targets: Array<VoteTarget> = [];
    let linkCursor = 0;

    for (const name of parts) {
      const normalizedName = normalizeLinkText(name);
      let matchedPage: string | null = null;

      for (let index = linkCursor; index < cell.linkEntries.length; index++) {
        const entry = cell.linkEntries[index]!;

        if (normalizeLinkText(entry.text) === normalizedName) {
          matchedPage = entry.title;
          linkCursor = index + 1;
          break;
        }
      }

      targets.push(VoteTarget.make({ name, page: matchedPage }));
    }

    return VoteCell.cases.vote.make({
      targets,
      nullified: cell.struck,
      groupKey: key,
    });
  }

  return VoteCell.cases.vote.make({
    targets: [VoteTarget.make({ name: text, page: cell.links[0] ?? null })],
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
  let hasAnyNonJuryPhaseLabel = false;
  // The first column whose Voted Out cell is a placeholder: that council (or Final Tribal Council)
  // hasn't aired. It and every later column are dropped unread, so their placeholder ballots
  // ("TBD", `{{TBA}}`) never reach a row.
  let firstUnairedColumn: { readonly col: number; readonly episode: number } | null = null;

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

    if (PLACEHOLDER_NAME_RE.test(voText) && voCell.links.every((link) => link === "")) {
      firstUnairedColumn ??= { col, episode };
      continue;
    }

    if (firstUnairedColumn !== null) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "votetable",
        page: source.page,
        revId: source.revId,
        cell: `row ${header.votedOutRow} col ${col} (ep ${episode})`,
        detail: `Voted Out cell "${voText}" follows the placeholder ("TBD") column ${firstUnairedColumn.col} (ep ${firstUnairedColumn.episode}); only trailing columns can be unaired`,
      });
    }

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

    // Which italic markers mean something (Tie / Deadlock / Null rounds, or a vote-back column named
    // by a voteBack Supplement) is decided in assemble, which fails loudly on any other marker.
    const isMarker = voCell.italic || voKey === "tie";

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

    const phaseLabel = phaseCell?.text.replace(/\s+/g, " ").trim() ?? "";

    if (!isJury) {
      if (phaseLabel !== "") {
        hasAnyNonJuryPhaseLabel = true;
      } else if (phaseCell !== undefined) {
        return yield* new ExtractError({
          kind: "invalid_cell",
          table: "votetable",
          page: source.page,
          revId: source.revId,
          cell: `row ${header.phaseRow} col ${col} (ep ${episode})`,
          detail: "Empty phase header cell for council column",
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
          marker: isMarker,
        }),
        tally: tallyCell.text.replace(/\s+/g, " ").trim(),
        tallyId: `${tallyCell.origin.row}:${tallyCell.origin.col}`,
        isJury,
      }),
    );
  }

  if (columns.some((column) => !column.isJury) && !hasAnyNonJuryPhaseLabel) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "votetable",
      page: source.page,
      revId: source.revId,
      cell: `row ${header.phaseRow}`,
      detail: "Vote table has no phase header labels for non-jury columns",
    });
  }

  const voters: Array<VoterRow> = [];

  for (let bodyIndex = 0; bodyIndex < bodyRowIndices.length; bodyIndex++) {
    const rowIndex = bodyRowIndices[bodyIndex]!;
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

    if (nameCell.origin.row !== rowIndex) {
      // Continuation row of a multi-row voter already consumed when its first row was visited.
      continue;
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

    const voterRowNumbers: Array<number> = [rowIndex];

    for (let dr = 1; dr < nameCell.rowspan; dr++) {
      const nextRowIndex = rowIndex + dr;
      const nextNameCell = expanded.rows[nextRowIndex]?.[1];

      if (nextNameCell?.origin.row !== rowIndex) {
        return yield* new ExtractError({
          kind: "invalid_cell",
          table: "votetable",
          page: source.page,
          revId: source.revId,
          cell: `row ${nextRowIndex} col 1`,
          detail: `Multi-row voter "${voterName}" rowspan does not align with row ${nextRowIndex}`,
        });
      }

      voterRowNumbers.push(nextRowIndex);
    }

    const voterCells: Array<ReadonlyArray<VoteCell>> = [];
    // Track vote-cell origins already emitted per non-jury tallyId so one ballot cell with
    // colspan > 1 across a multi-column round (e.g. a double-boot council) is never double-counted.
    const seenVoteOriginsByTallyId = new Map<string, Set<string>>();
    let seenAnyDefinedCell = false;

    for (const column of columns) {
      const uniqueGridCells: Array<{ readonly gridRow: number; readonly gridCell: GridCell }> = [];
      const seenCellOriginsInSlot = new Set<string>();

      for (const r of voterRowNumbers) {
        const gridCell = expanded.rows[r]?.[column.col];

        if (gridCell === undefined) {
          continue;
        }

        const originKey = `${gridCell.origin.row}:${gridCell.origin.col}`;

        if (seenCellOriginsInSlot.has(originKey)) {
          continue;
        }

        seenCellOriginsInSlot.add(originKey);
        uniqueGridCells.push({ gridRow: r, gridCell });
      }

      if (uniqueGridCells.length === 0) {
        // Ragged trailing cells on already-eliminated rows pad out to out-of-game cells.
        if (seenAnyDefinedCell) {
          voterCells.push([VoteCell.cases.out.make({})]);
          continue;
        }

        return yield* new ExtractError({
          kind: "invalid_cell",
          table: "votetable",
          page: source.page,
          revId: source.revId,
          cell: `row ${rowIndex} (${voterName}) col ${column.col} (ep ${column.episode})`,
          detail: "Missing vote cell (ragged row)",
        });
      }

      seenAnyDefinedCell = true;

      const slotCells: Array<VoteCell> = [];

      for (const { gridRow, gridCell } of uniqueGridCells) {
        const parsed = yield* readVoteCell(
          gridCell,
          source,
          `row ${gridRow} (${voterName}) col ${column.col} (ep ${column.episode})`,
          column.isJury,
        );

        if (!column.isJury && parsed.kind === "vote") {
          const originKey = `${gridCell.origin.row}:${gridCell.origin.col}`;
          let seenOrigins = seenVoteOriginsByTallyId.get(column.tallyId);

          if (seenOrigins === undefined) {
            seenOrigins = new Set<string>();
            seenVoteOriginsByTallyId.set(column.tallyId, seenOrigins);
          }

          if (seenOrigins.has(originKey)) {
            continue;
          }

          seenOrigins.add(originKey);
        }

        slotCells.push(parsed);
      }

      voterCells.push(slotCells);
    }

    const [firstRow, ...restRows] = voterRowNumbers;

    voters.push(
      VoterRow.make({
        name: voterName,
        page: nameCell.links[0] ?? null,
        rows: [firstRow!, ...restRows],
        cells: voterCells,
      }),
    );
  }

  return VoteTable.make({
    columns,
    voters,
  });
});
