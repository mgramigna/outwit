import type { EpisodeKind } from "@outwit/domain";
import { Effect } from "effect";
import { ExtractError } from "../errors.ts";
import { type HtmlDocument, type HtmlElement, HtmlParser } from "../html/parser.ts";
import { parseFinish } from "./finish.ts";
import { expandTable, type GridCell, headerPaths } from "./grid.ts";
import { EpisodeDeparture, EpisodeRow, type PageSource } from "./schema.ts";

const KNOWN_TRIBE_TEMPLATES = new Set(["tribebox", "tribebox2", "tribebox3", "tribeboxcolspan"]);
const FILLER_DEP_TEXT = new Set(["None", "Jury Vote"]);

const IGNORED_BODY_EPGUIDE_HEADERS = new Set([
  "Challenges",
  "Challenges › Reward",
  "Challenges › Immunity",
  "Challenges › Reward / Immunity",
  "Reward",
  "Immunity",
  "Exiled",
  "Kidnapped",
  "Observer",
  "Journey",
  "Medallion of Power",
]);

const IGNORED_METRICS_EPGUIDE_HEADERS = new Set([
  "Viewers (in millions)",
  "U.S. viewers (millions)",
  "U.S. Viewers (millions)",
  "Viewership",
  "Viewers",
  "Rating/Share (18-49)",
  "Rating/share (18-49)",
  "Rating/Share (18–49)",
  "Rating/share (18–49)",
  "Rating/Share",
  "Ratings",
]);

const isIgnoredBodyEpguideHeader = (label: string): boolean =>
  IGNORED_BODY_EPGUIDE_HEADERS.has(label) ||
  label.startsWith("Challenges › ") ||
  label.startsWith("Exiled › ") ||
  label.startsWith("Kidnapped › ") ||
  label.startsWith("Observer › ") ||
  label.startsWith("Journey › ") ||
  label.startsWith("Medallion of Power › ");

const isIgnoredMetricsEpguideHeader = (label: string): boolean =>
  IGNORED_METRICS_EPGUIDE_HEADERS.has(label) ||
  /^Ratings?\/[Ss]hare(?:\s*\(18[-–]49\))?$/.test(label);

const isUnsupportedEpguideHeader = (label: string): boolean =>
  label === "Bequeathed Fire Token Recipient" ||
  label.startsWith("Redemption Island") ||
  label.startsWith("Edge of Extinction");

const isReunionLink = (title: string): boolean =>
  title === "Survivor: The Reunion" || /^Reunion \(\S.*\)$/.test(title);

const locateEpisodeGuideTable = Effect.fn("Extract.locateEpisodeGuideTable")(function* (
  doc: HtmlDocument,
  source: PageSource,
): Effect.fn.Return<HtmlElement, ExtractError> {
  const table = doc
    .querySelectorAll("table")
    .find((el) => el.parentElement?.closest("table") === null);

  if (table === undefined) {
    return yield* new ExtractError({
      kind: "table_not_found",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: "document",
      detail: "No top-level episode guide table found",
    });
  }

  return table;
});

interface EpguideColumnMap {
  readonly numberCol: number;
  readonly titleCol: number;
  readonly airDateCol: number;
  readonly departureCol: number;
  readonly finishCol: number;
  readonly bodyCols: ReadonlyArray<number>;
  readonly metricsCols: ReadonlyArray<number>;
}

const mapEpguideColumns = Effect.fn("Extract.mapEpguideColumns")(function* (
  paths: ReadonlyArray<string>,
  source: PageSource,
): Effect.fn.Return<EpguideColumnMap, ExtractError> {
  const episodeCols: Array<number> = [];
  const bodyCols: Array<number> = [];
  const metricsCols: Array<number> = [];
  let airDateCol: number | null = null;
  let departureCol: number | null = null;
  let finishCol: number | null = null;

  for (let col = 0; col < paths.length; col++) {
    const label = paths[col] ?? "";

    if (label === "Episode") {
      episodeCols.push(col);
      continue;
    }

    if (label === "Air Date") {
      if (airDateCol !== null) {
        return yield* new ExtractError({
          kind: "unknown_header",
          table: "epguide",
          page: source.page,
          revId: source.revId,
          cell: `header col ${col}`,
          detail: 'Duplicate "Air Date" column',
        });
      }

      airDateCol = col;
      continue;
    }

    if (/^(?:Voted Out|Eliminated) \(vote\)$/.test(label)) {
      if (departureCol !== null) {
        return yield* new ExtractError({
          kind: "unknown_header",
          table: "epguide",
          page: source.page,
          revId: source.revId,
          cell: `header col ${col}`,
          detail: `Duplicate departure column "${label}"`,
        });
      }

      departureCol = col;
      bodyCols.push(col);
      continue;
    }

    if (label === "Finish" || label === "Status") {
      if (finishCol !== null) {
        return yield* new ExtractError({
          kind: "unknown_header",
          table: "epguide",
          page: source.page,
          revId: source.revId,
          cell: `header col ${col}`,
          detail: `Duplicate finish/status column "${label}"`,
        });
      }

      finishCol = col;
      bodyCols.push(col);
      continue;
    }

    if (isIgnoredBodyEpguideHeader(label)) {
      bodyCols.push(col);
      continue;
    }

    if (isIgnoredMetricsEpguideHeader(label)) {
      metricsCols.push(col);
      continue;
    }

    if (isUnsupportedEpguideHeader(label)) {
      return yield* new ExtractError({
        kind: "unsupported_shape",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: `header col ${col}`,
        detail: `Optional episode guide column "${label}" is not supported yet`,
      });
    }

    return yield* new ExtractError({
      kind: "unknown_header",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: `header col ${col}`,
      detail: `Unrecognized episode guide column header "${label}"`,
    });
  }

  if (episodeCols.length !== 2) {
    return yield* new ExtractError({
      kind: "unknown_header",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: "header",
      detail: `Expected 2 "Episode" columns (number + title), found ${episodeCols.length}`,
    });
  }

  if (airDateCol === null || departureCol === null || finishCol === null) {
    return yield* new ExtractError({
      kind: "unknown_header",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: "header",
      detail:
        `Missing required episode guide column(s): ${airDateCol === null ? "Air Date " : ""}${departureCol === null ? "Eliminated/Voted Out (vote) " : ""}${finishCol === null ? "Finish/Status" : ""}`.trim(),
    });
  }

  return {
    numberCol: episodeCols[0]!,
    titleCol: episodeCols[1]!,
    airDateCol,
    departureCol,
    finishCol,
    bodyCols,
    metricsCols,
  };
});

const parseDepartureCell = Effect.fn("Extract.parseDepartureCell")(function* (
  depCell: GridCell,
  finishCell: GridCell | undefined,
  source: PageSource,
  cellLabel: string,
  finishCellLabel: string,
): Effect.fn.Return<EpisodeDeparture | null, ExtractError> {
  if (depCell.blocks.length === 0) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: "Empty departure cell in episode guide",
    });
  }

  if (depCell.blocks.length > 1) {
    return yield* new ExtractError({
      kind: "unsupported_shape",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: "Multi-block (<hr>-separated) departure cell is not supported in plain Seasons",
    });
  }

  const text = depCell.text.replace(/\n/g, " ").trim();

  if (FILLER_DEP_TEXT.has(text)) {
    if (depCell.template !== null && !KNOWN_TRIBE_TEMPLATES.has(depCell.template.name)) {
      return yield* new ExtractError({
        kind: "unknown_template",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Unknown template "{{${depCell.template.name}}}" in episode guide cell`,
      });
    }

    if (
      finishCell?.template !== null &&
      finishCell?.template !== undefined &&
      !KNOWN_TRIBE_TEMPLATES.has(finishCell.template.name)
    ) {
      return yield* new ExtractError({
        kind: "unknown_template",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: finishCellLabel,
        detail: `Unknown template "{{${finishCell.template.name}}}" in episode guide finish cell`,
      });
    }

    return null;
  }

  if (depCell.template === null) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Departure cell "${text}" has no Parsoid data-mw template (meaning never comes from colours)`,
    });
  }

  if (!KNOWN_TRIBE_TEMPLATES.has(depCell.template.name)) {
    return yield* new ExtractError({
      kind: "unknown_template",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Unknown template "{{${depCell.template.name}}}" in episode guide departure cell`,
    });
  }

  const tribeKey = depCell.template.args[0]?.trim().toLowerCase() ?? "";

  if (tribeKey === "") {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Template "{{${depCell.template.name}}}" is missing its tribe/status key argument`,
    });
  }

  const match = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(text);

  if (match === null) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Could not parse departure cell "${text}" as "<name> (<vote>)"`,
    });
  }

  const namePart = match[1]!.trim();
  const roundsPart = match[2]!.trim();

  const names = namePart
    .split(/\s*&\s*|\s*,\s*/)
    .map((name) => name.trim())
    .filter((name) => name.length > 0);

  const [firstName, ...restNames] = names;

  if (firstName === undefined) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Empty castaway name in departure cell "${text}"`,
    });
  }

  const rounds = roundsPart
    .split(/;\s*/)
    .map((round) => round.trim())
    .filter((round) => round.length > 0);

  if (rounds.length === 0) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: cellLabel,
      detail: `Empty vote tally in departure cell "${text}"`,
    });
  }

  for (const round of rounds) {
    if (/^tbd$/i.test(round)) {
      return yield* new ExtractError({
        kind: "unsupported_shape",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Airing-season departure round "${round}" is not supported yet`,
      });
    }

    const isPlainTally = /^\d+(?:-\d+)+$/.test(round);

    const isSpecialRound =
      /^(?:no\s+vote|tiebreaker|lottery|past\s+votes|default|fire-?making|consensus)$/i.test(round);

    if (!isPlainTally && !isSpecialRound) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Unrecognized vote tally "${round}" in departure cell "${text}"`,
      });
    }
  }

  const finish = yield* parseFinish(finishCell?.blocks ?? [], {
    table: "epguide",
    source,
    cell: finishCellLabel,
  });

  // Match each departure name to its anchor link target in document order so mixed linked/unlinked
  // double-boot cells and links inside the tally parenthetical never cross-assign pages.
  const normalizeLinkText = (value: string): string =>
    value.replace(/\s+/g, " ").trim().toLowerCase();

  const normalizedFullText = normalizeLinkText(text);
  const pages: Array<string | null> = [];
  let linkCursor = 0;

  for (const name of names) {
    const normalizedName = normalizeLinkText(name);
    let matchedPage: string | null = null;

    for (let index = linkCursor; index < depCell.linkEntries.length; index++) {
      const entry = depCell.linkEntries[index]!;
      const entryText = normalizeLinkText(entry.text);

      if (
        entryText === normalizedName ||
        (names.length === 1 && entryText === normalizedFullText)
      ) {
        matchedPage = entry.title;
        linkCursor = index + 1;
        break;
      }
    }

    pages.push(matchedPage);
  }

  const [firstPage, ...restPages] = pages;

  return EpisodeDeparture.make({
    names: [firstName, ...restNames],
    pages: [firstPage ?? null, ...restPages],
    rounds,
    tribeKey,
    finish,
  });
});

export const extractEpisodeGuide = Effect.fn("Extract.extractEpisodeGuide")(function* (
  html: string,
  source: PageSource,
): Effect.fn.Return<ReadonlyArray<EpisodeRow>, ExtractError, HtmlParser> {
  const parser = yield* HtmlParser;

  const doc = yield* parser.parseDocument(html).pipe(
    Effect.mapError(
      (cause) =>
        new ExtractError({
          kind: "html_parse",
          table: "epguide",
          page: source.page,
          revId: source.revId,
          cell: "document",
          detail: cause.detail,
          cause,
        }),
    ),
  );

  const table = yield* locateEpisodeGuideTable(doc, source);
  const expanded = yield* expandTable(table, { table: "epguide", source });

  if (expanded.rows.length < 3) {
    return yield* new ExtractError({
      kind: "invalid_cell",
      table: "epguide",
      page: source.page,
      revId: source.revId,
      cell: "header",
      detail: `Episode guide has only ${expanded.rows.length} row(s); expected 2 header rows plus episode rows`,
    });
  }

  const paths = headerPaths(expanded.rows, 2);
  const cols = yield* mapEpguideColumns(paths, source);

  const episodes: Array<EpisodeRow> = [];

  interface MutableEpisodeBuilder {
    readonly number: number;
    readonly title: string;
    readonly airDate: string;
    readonly kind: EpisodeKind;
    readonly departures: Array<EpisodeDeparture>;
    readonly seenDepartures: Set<string>;
  }

  interface DroppedReunion {
    readonly rowIndex: number;
    readonly cell: string;
    readonly label: string;
  }

  const finalizeEpisode = (builder: MutableEpisodeBuilder): EpisodeRow =>
    EpisodeRow.make({
      number: builder.number,
      title: builder.title,
      airDate: builder.airDate,
      kind: builder.kind,
      departures: builder.departures,
      sideDepartures: [],
    });

  let current: MutableEpisodeBuilder | null = null;
  let droppedReunion: DroppedReunion | null = null;

  for (let rowIndex = 2; rowIndex < expanded.rows.length; rowIndex++) {
    const row = expanded.rows[rowIndex]!;

    // Stray empty <tr> rows with no originating cells (e.g. a blank wikitable separator) carry no data.
    if (row.every((cell) => cell === undefined || cell.origin.row !== rowIndex)) {
      continue;
    }

    // Reunion rows are dropped and allowed only as the last entry in the episode guide (#50, #72).
    if (droppedReunion !== null) {
      if (row[cols.titleCol]?.origin.row === droppedReunion.rowIndex) {
        continue;
      }

      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: droppedReunion.cell,
        detail: `Reunion row (${droppedReunion.label}) must be the last row in the episode guide, but row ${rowIndex} follows it`,
      });
    }

    const numCell = row[cols.numberCol];
    const titleCell = row[cols.titleCol];

    // Reunion rows are identified strictly by their title link ("Reunion (<Season>)" or
    // "Survivor: The Reunion" for Season 1); titles are never used to guess (#50, #72).
    if (
      titleCell !== undefined &&
      titleCell.origin.row === rowIndex &&
      titleCell.links.some(isReunionLink)
    ) {
      if (current !== null) {
        episodes.push(finalizeEpisode(current));
        current = null;
      }

      const hasEpisodeNumber =
        numCell !== undefined && numCell !== titleCell && /^[1-9]\d*$/.test(numCell.text);

      const episodeLabel = hasEpisodeNumber
        ? `ep ${Number.parseInt(numCell.text, 10)}`
        : `row ${rowIndex}`;

      droppedReunion = {
        rowIndex,
        cell: `row ${rowIndex} (${episodeLabel}) col ${cols.titleCol}`,
        label: hasEpisodeNumber
          ? `Episode ${Number.parseInt(numCell.text, 10)}`
          : `row ${rowIndex}`,
      };

      continue;
    }

    if (numCell === undefined) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} col ${cols.numberCol}`,
        detail: "Missing Episode number cell",
      });
    }

    if (!/^[1-9]\d*$/.test(numCell.text)) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} col ${cols.numberCol}`,
        detail: `Invalid Episode number "${numCell.text}"`,
      });
    }

    const episodeNumber = Number.parseInt(numCell.text, 10);
    const isEpisodeStart = numCell.origin.row === rowIndex;

    if (isEpisodeStart) {
      if (current !== null) {
        episodes.push(finalizeEpisode(current));
      }

      if (titleCell === undefined) {
        return yield* new ExtractError({
          kind: "invalid_cell",
          table: "epguide",
          page: source.page,
          revId: source.revId,
          cell: `row ${rowIndex} col ${cols.titleCol}`,
          detail: `Episode ${episodeNumber} is missing its title cell`,
        });
      }

      const title = titleCell.text.replace(/^"|"$/g, "").trim();

      if (title === "") {
        return yield* new ExtractError({
          kind: "invalid_cell",
          table: "epguide",
          page: source.page,
          revId: source.revId,
          cell: `row ${rowIndex} col ${cols.titleCol}`,
          detail: `Episode ${episodeNumber} has an empty title`,
        });
      }

      const airDateCell = row[cols.airDateCol];
      const airDate = airDateCell?.text.trim() ?? "";

      if (airDate === "") {
        return yield* new ExtractError({
          kind: "invalid_cell",
          table: "epguide",
          page: source.page,
          revId: source.revId,
          cell: `row ${rowIndex} col ${cols.airDateCol}`,
          detail: `Episode ${episodeNumber} has an empty Air Date`,
        });
      }

      current = {
        number: episodeNumber,
        title,
        airDate,
        kind: "regular",
        departures: [],
        seenDepartures: new Set(),
      };
    }

    if (current === null) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex}`,
        detail: "Episode guide sub-row appeared before any Episode header row",
      });
    }

    if (!isEpisodeStart && current.kind === "recap") {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} (ep ${current.number})`,
        detail: `Recap Episode ${current.number} cannot have continuation sub-rows`,
      });
    }

    // Final Tribal Council summary sub-rows put "Jury Vote" in the Challenges cell (or departure cell).
    if (
      !isEpisodeStart &&
      row.some((cell) => /^Jury Vote$/i.test(cell?.text.replace(/\s+/g, " ").trim() ?? ""))
    ) {
      continue;
    }

    // A row whose body is one spanning cell is either a recap Episode (exact text "Recap Episode")
    // or an unrecognized row shape that must fail loudly (#50, #72).
    const firstBodyCol = cols.bodyCols[0]!;
    const firstBodyCell = row[firstBodyCol];

    const isSingleSpanningBodyCell =
      firstBodyCell !== undefined &&
      firstBodyCell !== row[cols.numberCol] &&
      firstBodyCell !== row[cols.titleCol] &&
      firstBodyCell !== row[cols.airDateCol] &&
      cols.bodyCols.every((col) => row[col] === firstBodyCell);

    if (isSingleSpanningBodyCell) {
      const spansBodyOnly = firstBodyCell.colspan === cols.bodyCols.length;

      const spansBodyAndMetrics =
        cols.metricsCols.length > 0 &&
        firstBodyCell.colspan === cols.bodyCols.length + cols.metricsCols.length &&
        cols.metricsCols.every((col) => row[col] === firstBodyCell);

      const cellLabel = `row ${rowIndex} (ep ${current.number}) col ${firstBodyCell.origin.col}`;

      if (
        isEpisodeStart &&
        firstBodyCell.origin.row === rowIndex &&
        firstBodyCell.rowspan === 1 &&
        (spansBodyOnly || spansBodyAndMetrics) &&
        firstBodyCell.blocks.length === 1 &&
        firstBodyCell.text === "Recap Episode"
      ) {
        if (
          firstBodyCell.template !== null &&
          !KNOWN_TRIBE_TEMPLATES.has(firstBodyCell.template.name)
        ) {
          return yield* new ExtractError({
            kind: "unknown_template",
            table: "epguide",
            page: source.page,
            revId: source.revId,
            cell: cellLabel,
            detail: `Unknown template "{{${firstBodyCell.template.name}}}" in episode guide recap cell`,
          });
        }

        current = {
          ...current,
          kind: "recap",
        };
        continue;
      }

      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: cellLabel,
        detail: `Spanning body cell "${firstBodyCell.text}" is neither a regular Episode, a "Recap Episode", nor a Reunion row`,
      });
    }

    const strayRecapCol = cols.bodyCols.find(
      (col) => row[col]?.text.replace(/\s+/g, " ").trim() === "Recap Episode",
    );

    if (strayRecapCol !== undefined) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} (ep ${current.number}) col ${strayRecapCol}`,
        detail: `"Recap Episode" cell must span the entire row body (${cols.bodyCols.length} columns)`,
      });
    }

    const depCell = row[cols.departureCol];

    if (depCell === undefined) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} (ep ${current.number}) col ${cols.departureCol}`,
        detail: `Episode ${current.number} is missing its departure cell`,
      });
    }

    const depSpansUnexpectedCol =
      depCell === row[cols.numberCol] ||
      depCell === row[cols.titleCol] ||
      depCell === row[cols.airDateCol] ||
      cols.bodyCols.some(
        (col) => col !== cols.departureCol && col !== cols.finishCol && row[col] === depCell,
      );

    if (depSpansUnexpectedCol) {
      return yield* new ExtractError({
        kind: "invalid_cell",
        table: "epguide",
        page: source.page,
        revId: source.revId,
        cell: `row ${rowIndex} (ep ${current.number}) col ${depCell.origin.col}`,
        detail: `Spanning cell "${depCell.text}" is neither a regular Episode, a "Recap Episode", nor a Reunion row`,
      });
    }

    const depOriginKey = `${depCell.origin.row}:${depCell.origin.col}`;

    if (current.seenDepartures.has(depOriginKey)) {
      continue;
    }

    current.seenDepartures.add(depOriginKey);

    const departure = yield* parseDepartureCell(
      depCell,
      row[cols.finishCol],
      source,
      `row ${rowIndex} (ep ${current.number}) col ${cols.departureCol}`,
      `row ${rowIndex} (ep ${current.number}) col ${cols.finishCol}`,
    );

    if (departure !== null) {
      current.departures.push(departure);
    }
  }

  if (current !== null) {
    episodes.push(finalizeEpisode(current));
  }

  return episodes;
});
