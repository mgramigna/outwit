import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Schema } from "effect";
import {
  extractCastawayInfobox,
  extractCastLinks,
  extractCastTable,
  extractEpisodeGuide,
  extractEpisodeGuideTable,
  ExtractError,
  extractSeasonInfobox,
  extractSeasonTables,
  extractTribecolor,
  extractVoteTable,
  HtmlParserLive,
  PageSource,
  SeasonExtractedTables,
} from "../src/index.ts";
import { renderPortableInfobox } from "./support/fake-wiki.ts";

const FIXTURES_DIR = new URL("./fixtures", import.meta.url).pathname;

const readFixture = (
  kind: "cast" | "epguide" | "infobox" | "votetable",
  name: string,
): Effect.Effect<string, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* fs.readFileString(path.join(FIXTURES_DIR, kind, name)).pipe(Effect.orDie);
  });

const TestLayer = HtmlParserLive;

const castSource = PageSource.make({ page: "Survivor: Crestfall", revId: 990001 });
const epguideSource = PageSource.make({ page: "Template:S99epguide", revId: 990002 });
const votetableSource = PageSource.make({ page: "Template:S99votetable", revId: 990003 });

const expectExtractError = <A>(
  effect: Effect.Effect<A, ExtractError, never>,
  expected: {
    readonly kind: ExtractError["kind"];
    readonly table: ExtractError["table"];
    readonly source: PageSource;
    readonly cellIncludes?: string;
  },
): Effect.Effect<ExtractError, A> =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(effect);

    expect(error).toBeInstanceOf(ExtractError);
    expect(error.kind).toBe(expected.kind);
    expect(error.table).toBe(expected.table);
    expect(error.page).toBe(expected.source.page);
    expect(error.revId).toBe(expected.source.revId);
    expect(error.cell.length).toBeGreaterThan(0);

    if (expected.cellIncludes !== undefined) {
      expect(error.cell).toContain(expected.cellIncludes);
    }

    return error;
  });

describe("extract: cast table", () => {
  it.effect(
    "extracts a plain Season cast table with rowspans, footnotes, nomobile spacers, returnee bio, and trailing Notes split",
    () =>
      Effect.gen(function* () {
        const html = yield* readFixture("cast", "plain-season.html");
        const rows = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));

        expect(rows).toHaveLength(6);

        expect(rows[0]).toEqual({
          row: 2,
          page: "Caleb Stone",
          name: "Caleb Stone",
          age: 42,
          hometown: "Portland, Oregon",
          occupation: "Carpenter",
          isReturnee: false,
          tribes: [
            { phaseLabel: "Original", slug: "kestrel", name: "Kestrel", status: null },
            { phaseLabel: "Merged", slug: null, name: null, status: "out" },
          ],
          finish: [
            {
              events: [{ kind: "voted_out", ordinal: 1 }],
              juryOrdinal: null,
              day: 3,
              raw: "1st Voted Out / Day 3",
            },
          ],
          returnStatus: null,
          votesAgainst: 2,
        });

        expect(rows[1]).toEqual({
          row: 3,
          page: "Nadia Reid",
          name: "Nadia Reid",
          age: 29,
          hometown: "Austin, Texas",
          occupation: "Nurse",
          isReturnee: false,
          tribes: [
            { phaseLabel: "Original", slug: "osprey", name: "Osprey", status: null },
            { phaseLabel: "Merged", slug: null, name: null, status: "out" },
          ],
          finish: [
            {
              events: [{ kind: "evacuated" }],
              juryOrdinal: null,
              day: 6,
              raw: "Evacuated / Day 6",
            },
          ],
          returnStatus: null,
          votesAgainst: 0,
        });

        expect(rows[2]?.finish).toEqual([
          {
            events: [{ kind: "voted_out", ordinal: 2 }],
            juryOrdinal: 1,
            day: 12,
            raw: "2nd Voted Out / 1st Jury Member / Day 12",
          },
        ]);

        // Returnee has no occupation line; season logos don't break bio parsing.
        expect(rows[4]).toEqual({
          row: 6,
          page: "Devon Park",
          name: "Devon Park",
          age: 31,
          hometown: "Chicago, Illinois",
          occupation: null,
          isReturnee: true,
          tribes: [
            { phaseLabel: "Original", slug: "osprey", name: "Osprey", status: null },
            { phaseLabel: "Merged", slug: "vespera", name: "Vespera", status: null },
          ],
          finish: [
            {
              events: [{ kind: "runner_up", place: 2 }],
              juryOrdinal: null,
              day: 16,
              raw: "Runner-Up / Day 16",
            },
          ],
          returnStatus: null,
          votesAgainst: 0,
        });

        // Footnote <sup> on Votes Against was removed from the DOM before reading text.
        expect(rows[5]?.page).toBe("Maya Lin");
        expect(rows[5]?.votesAgainst).toBe(1);
        expect(rows[5]?.finish).toEqual([
          {
            events: [{ kind: "sole_survivor" }],
            juryOrdinal: null,
            day: 16,
            raw: "Sole Survivor / Day 16",
          },
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("maps cast columns by header label regardless of position", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "reordered-columns.html");
      const rows = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));

      expect(rows).toHaveLength(2);
      expect(rows[0]?.page).toBe("Caleb Stone");
      expect(rows[0]?.votesAgainst).toBe(4);
      expect(rows[0]?.tribes).toEqual([
        { phaseLabel: "Merged", slug: null, name: null, status: "out" },
        { phaseLabel: "Original", slug: "kestrel", name: "Kestrel", status: null },
      ]);
      expect(rows[1]?.finish).toEqual([
        {
          events: [{ kind: "runner_up", place: 3 }],
          juryOrdinal: null,
          day: null,
          raw: "Second Runner-Up",
        },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "preserves cast table printed name separately from wiki link target when they differ",
    () =>
      Effect.gen(function* () {
        const html = (yield* readFixture("cast", "cameos-after-cast.html")).replace(
          'title="Maya Lin">Maya Lin</a>',
          'title="Maya Lin-Park">Maya Lin</a>',
        );

        const rows = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));

        expect(rows).toHaveLength(1);
        expect(rows[0]?.page).toBe("Maya Lin-Park");
        expect(rows[0]?.name).toBe("Maya Lin");
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("locates the cast table before any h3 Cameos section", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "cameos-after-cast.html");
      const rows = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));

      expect(rows).toHaveLength(1);
      expect(rows[0]?.page).toBe("Maya Lin");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses to cross an h3 Cameos heading when no cast table precedes it", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "cameos-trap-no-cast.html");

      yield* expectExtractError(
        extractCastTable(html, castSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "table_not_found",
          table: "cast",
          source: castSource,
          cellIncludes: "#Castaways",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("inherits data-mw template through about group and clamps overrunning rowspan", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "about-inherited-template.html");
      const rows = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));

      expect(rows).toHaveLength(1);
      expect(rows[0]?.tribes).toEqual([
        { phaseLabel: "Original", slug: "kestrel", name: "Kestrel", status: null },
        { phaseLabel: "Merged", slug: "kestrel", name: "Kestrel", status: null },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unknown cast header", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "unknown-header.html");

      yield* expectExtractError(
        extractCastTable(html, castSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unknown_header",
          table: "cast",
          source: castSource,
          cellIncludes: "header",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("extracts Swap and Post-Mutiny tribe phase columns in cast table", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "swap-phase-unsupported.html");
      const rows = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));

      expect(rows).toHaveLength(1);
      expect(rows[0]?.tribes).toEqual([
        { phaseLabel: "Original", slug: "kestrel", name: "Kestrel", status: null },
        { phaseLabel: "Swapped", slug: "osprey", name: "Osprey", status: null },
        { phaseLabel: "Merged", slug: "vespera", name: "Vespera", status: null },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "extracts double-boot Finish cells (11th & 12th Voted Out / 2nd & 3rd Jury Members)",
    () =>
      Effect.gen(function* () {
        const html = (yield* readFixture("cast", "swap-phase-unsupported.html")).replace(
          "<td>Sole Survivor</td>",
          "<td>11th &amp; 12th Voted Out<br />2nd &amp; 3rd Jury Members<br />Day 17</td>",
        );

        const rows = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));

        expect(rows).toHaveLength(1);
        expect(rows[0]?.finish).toEqual([
          {
            events: [
              { kind: "voted_out", ordinal: 11 },
              { kind: "voted_out", ordinal: 12 },
            ],
            juryOrdinal: 2,
            day: 17,
            raw: "11th & 12th Voted Out / 2nd & 3rd Jury Members / Day 17",
          },
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "extracts {{tribebox3}} tribe cells and structurally empty out-of-game cells without data-mw",
    () =>
      Effect.gen(function* () {
        const html = (yield* readFixture("cast", "swap-phase-unsupported.html"))
          .replace('"wt":"tribebox"', '"wt":"tribebox3"')
          .replace(
            `<td\n          data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Vespera"}}}}]}'\n        >\n          Vespera\n        </td>`,
            `<td style="background-color: rgb(166, 166, 166);"></td>`,
          );

        const rows = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));

        expect(rows[0]?.tribes).toEqual([
          { phaseLabel: "Original", slug: "kestrel", name: "Kestrel", status: null },
          { phaseLabel: "Swapped", slug: "osprey", name: "Osprey", status: null },
          { phaseLabel: "Merged", slug: null, name: null, status: "out" },
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("extracts an Outcasts tribe phase column like any other, leaving it to assemble", () =>
    Effect.gen(function* () {
      const html = (yield* readFixture("cast", "swap-phase-unsupported.html")).replace(
        "<th>Swapped</th>",
        "<th>Outcasts Twist</th>",
      );

      const rows = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));

      expect(rows[0]?.tribes.map((cell) => cell.phaseLabel)).toEqual([
        "Original",
        "Outcasts Twist",
        "Merged",
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unknown template in cast tribe cell", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "unknown-template.html");

      yield* expectExtractError(
        extractCastTable(html, castSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unknown_template",
          table: "cast",
          source: castSource,
          cellIncludes: "Maya Lin",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on raw colour style without data-mw template", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "raw-color-no-template.html");

      yield* expectExtractError(
        extractCastTable(html, castSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "invalid_cell",
          table: "cast",
          source: castSource,
          cellIncludes: "Caleb Stone",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("reads a span attribute with trailing junk by its leading digits, as browsers do", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "plain-season.html");
      // Season 7's cast table prints rowspan="2"" for one cell.
      const lenientHtml = html.replace('rowspan="2"', `rowspan='2"'`);

      expect(lenientHtml).not.toBe(html);

      const rows = yield* extractCastTable(lenientHtml, castSource).pipe(Effect.provide(TestLayer));
      const expected = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));

      expect(rows).toEqual(expected);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("splits an <hr> multi-exit Finish cell into one block per departure", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "multi-exit.html");

      const rows = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));
      const devon = rows.find((row) => row.page === "Devon Park");

      expect(devon?.finish).toEqual([
        {
          events: [{ kind: "voted_out", ordinal: 1 }],
          juryOrdinal: null,
          day: 3,
          raw: "1st Voted Out / Day 3",
        },
        {
          events: [{ kind: "runner_up", place: 2 }],
          juryOrdinal: null,
          day: null,
          raw: "Runner-Up",
        },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unrecognized Finish line", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "invalid-finish.html");

      yield* expectExtractError(
        extractCastTable(html, castSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "invalid_cell",
          table: "cast",
          source: castSource,
          cellIncludes: "Caleb Stone",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("extract: episode guide", () => {
  it.effect("reads a Returned Finish line as a returned event", () =>
    Effect.gen(function* () {
      const html = (yield* readFixture("epguide", "plain-season.html")).replace(
        "<td>1st Voted Out<br />Day 3</td>",
        "<td>Returned<br />Day 3</td>",
      );

      const episodes = yield* extractEpisodeGuide(html, epguideSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(episodes[0]?.departures[0]?.finish).toEqual([
        { events: [{ kind: "returned" }], juryOrdinal: null, day: 3, raw: "Returned / Day 3" },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "extracts a plain Season episode guide with rowspans, stripped footnotes, Jury Vote filler, and Notes split",
    () =>
      Effect.gen(function* () {
        const html = yield* readFixture("epguide", "plain-season.html");

        const episodes = yield* extractEpisodeGuide(html, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(episodes).toEqual([
          {
            number: 1,
            title: "First Tide",
            airDate: "May 1, 2025",
            kind: "regular",
            departures: [
              {
                names: ["Caleb"],
                pages: [null],
                rounds: ["2-1"],
                tribeKey: "kestrel",
                finish: [
                  {
                    events: [{ kind: "voted_out", ordinal: 1 }],
                    juryOrdinal: null,
                    day: 3,
                    raw: "1st Voted Out / Day 3",
                  },
                ],
              },
            ],
            sideDepartures: [],
            endsOnCliffhanger: false,
          },
          {
            number: 2,
            title: "Broken Compass",
            airDate: "May 8, 2025",
            kind: "regular",
            departures: [
              {
                names: ["Nadia"],
                pages: [null],
                rounds: ["no vote"],
                tribeKey: "osprey",
                finish: [
                  {
                    events: [{ kind: "evacuated" }],
                    juryOrdinal: null,
                    day: 6,
                    raw: "Evacuated / Day 6",
                  },
                ],
              },
            ],
            sideDepartures: [],
            endsOnCliffhanger: false,
          },
          {
            number: 3,
            title: "High Water",
            airDate: "May 15, 2025",
            kind: "regular",
            departures: [
              {
                names: ["Owen"],
                pages: [null],
                rounds: ["3-0"],
                tribeKey: "vespera",
                finish: [
                  {
                    events: [{ kind: "voted_out", ordinal: 2 }],
                    juryOrdinal: 1,
                    day: 12,
                    raw: "2nd Voted Out / 1st Jury Member / Day 12",
                  },
                ],
              },
            ],
            sideDepartures: [],
            endsOnCliffhanger: false,
          },
          {
            number: 4,
            title: "Crestfall",
            airDate: "May 22, 2025",
            kind: "regular",
            departures: [
              {
                names: ["Tessa"],
                pages: [null],
                rounds: ["2-1"],
                tribeKey: "vespera",
                finish: [
                  {
                    events: [{ kind: "voted_out", ordinal: 3 }],
                    juryOrdinal: 2,
                    day: 15,
                    raw: "3rd Voted Out / 2nd Jury Member / Day 15",
                  },
                ],
              },
            ],
            sideDepartures: [],
            endsOnCliffhanger: false,
          },
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("maps Voted Out (vote) / Status and reordered columns by header label", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("epguide", "reordered-columns.html");

      const episodes = yield* extractEpisodeGuide(html, epguideSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(episodes).toHaveLength(1);
      expect(episodes[0]?.title).toBe("First Tide");
      expect(episodes[0]?.airDate).toBe("May 1, 2025");
      expect(episodes[0]?.departures[0]?.names).toEqual(["Caleb"]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "extracts Recap Episode rows across span widths (4, 5, 8, and body+metrics / reordered layouts)",
    () =>
      Effect.gen(function* () {
        // Span width 4 without Viewers/Ratings columns.
        const bareSpan4Html = yield* readFixture("epguide", "recap-unsupported.html");

        const bareSpan4 = yield* extractEpisodeGuide(bareSpan4Html, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(bareSpan4).toEqual([
          {
            number: 2,
            title: "Looking Back",
            airDate: "May 8, 2025",
            kind: "recap",
            departures: [],
            sideDepartures: [],
            endsOnCliffhanger: false,
          },
        ]);

        // Span width 4 with Viewers and Rating/Share (N/A) and surrounding regular Episodes.
        const span4Html = yield* readFixture("epguide", "recap-span-4.html");

        const span4 = yield* extractEpisodeGuide(span4Html, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(span4.map((ep) => [ep.number, ep.kind, ep.title, ep.departures.length])).toEqual([
          [1, "regular", "First Tide", 1],
          [2, "recap", "Closer Look", 0],
          [3, "regular", "High Water", 1],
        ]);
        expect(span4[1]?.airDate).toBe("May 8, 2025");

        // Span width 4+2 when the spanning cell also covers Viewers and Rating/Share.
        const spanBodyAndMetricsHtml = span4Html.replace(
          '<td colspan="4">Recap Episode</td>\n      <td>N/A</td>\n      <td>N/A</td>',
          '<td colspan="6">Recap Episode</td>',
        );

        const spanBodyAndMetrics = yield* extractEpisodeGuide(
          spanBodyAndMetricsHtml,
          epguideSource,
        ).pipe(Effect.provide(TestLayer));

        expect(spanBodyAndMetrics[1]?.kind).toBe("recap");
        expect(spanBodyAndMetrics[1]?.departures).toEqual([]);

        // Span width 5 (Exiled / Medallion of Power era).
        const span5Html = yield* readFixture("epguide", "recap-span-5.html");

        const span5 = yield* extractEpisodeGuide(span5Html, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(span5.map((ep) => [ep.number, ep.kind, ep.title, ep.departures.length])).toEqual([
          [1, "regular", "First Tide", 1],
          [2, "recap", "The First 18 Days", 0],
          [3, "regular", "High Water", 1],
        ]);

        const medallionSpan5 = yield* extractEpisodeGuide(
          span5Html.replace(
            '<th rowspan="2">Exiled</th>',
            '<th rowspan="2">Medallion of Power</th>',
          ),
          epguideSource,
        ).pipe(Effect.provide(TestLayer));

        expect(medallionSpan5[1]?.kind).toBe("recap");

        // Span width 8 (multi-column body layout).
        const span8Html = yield* readFixture("epguide", "recap-span-8.html");

        const span8 = yield* extractEpisodeGuide(span8Html, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(span8.map((ep) => [ep.number, ep.kind, ep.title, ep.departures.length])).toEqual([
          [1, "regular", "First Tide", 1],
          [2, "recap", "The Story So Far", 0],
          [3, "regular", "High Water", 1],
        ]);

        // Reordered columns with a spanning Recap Episode body cell.
        const reorderedRecapHtml = (yield* readFixture(
          "epguide",
          "reordered-columns.html",
        )).replace(
          "</tbody>",
          '<tr><td>May 8, 2025</td><td>2</td><td>"Midseason Review"</td><td colspan="4">Recap Episode</td></tr></tbody>',
        );

        const reorderedRecap = yield* extractEpisodeGuide(reorderedRecapHtml, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(reorderedRecap.map((ep) => [ep.number, ep.kind, ep.title])).toEqual([
          [1, "regular", "First Tide"],
          [2, "recap", "Midseason Review"],
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "drops trailing Reunion rows for both Reunion (<Season>) and Survivor: The Reunion link forms",
    () =>
      Effect.gen(function* () {
        // Standalone trailing Reunion row drops to an empty Episode list.
        const bareReunionHtml = yield* readFixture("epguide", "reunion-unsupported.html");

        const bareReunion = yield* extractEpisodeGuide(bareReunionHtml, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(bareReunion).toEqual([]);

        // Reunion (<Season>) trailing row inheriting Air Date via rowspan, followed by Notes.
        const seasonReunionHtml = yield* readFixture("epguide", "reunion-season-link.html");

        const seasonReunion = yield* extractEpisodeGuide(seasonReunionHtml, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(seasonReunion.map((ep) => [ep.number, ep.kind, ep.title])).toEqual([
          [1, "regular", "First Tide"],
          [2, "regular", "Crestfall"],
        ]);

        // Season 1 link form: Survivor: The Reunion.
        const s1ReunionHtml = yield* readFixture("epguide", "reunion-s1-link.html");

        const s1Reunion = yield* extractEpisodeGuide(s1ReunionHtml, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(s1Reunion.map((ep) => [ep.number, ep.kind, ep.title])).toEqual([
          [1, "regular", "First Tide"],
          [2, "regular", "The Final Four"],
        ]);

        // Unnumbered colspan="2" Reunion row as the last row is also dropped.
        const unnumberedReunionHtml = s1ReunionHtml.replace(
          '<td>3</td>\n      <td>\n        "<a rel="mw:WikiLink" href="./Survivor:_The_Reunion" title="Survivor: The Reunion">Survivor: The Reunion</a>"\n      </td>',
          '<td colspan="2">"<a rel="mw:WikiLink" href="./Survivor:_The_Reunion" title="Survivor: The Reunion">Survivor: The Reunion</a>"</td>',
        );

        const unnumberedReunion = yield* extractEpisodeGuide(
          unnumberedReunionHtml,
          epguideSource,
        ).pipe(Effect.provide(TestLayer));

        expect(unnumberedReunion.map((ep) => ep.number)).toEqual([1, 2]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("records whether the episode guide's last row was a dropped Reunion", () =>
    Effect.gen(function* () {
      const withReunion = yield* extractEpisodeGuideTable(
        yield* readFixture("epguide", "reunion-season-link.html"),
        epguideSource,
      ).pipe(Effect.provide(TestLayer));

      expect(withReunion.postGameBroadcasts).toBe(1);
      expect(withReunion.episodes).toHaveLength(2);

      const withoutReunion = yield* extractEpisodeGuideTable(
        yield* readFixture("epguide", "plain-season.html"),
        epguideSource,
      ).pipe(Effect.provide(TestLayer));

      expect(withoutReunion.postGameBroadcasts).toBe(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("counts a follow-up special sharing the Reunion's empty game columns", () =>
    Effect.gen(function* () {
      const html = (yield* readFixture("epguide", "reunion-season-link.html"))
        .replace(
          '<td colspan="4">None</td>',
          `<td rowspan="2" colspan="4" data-mw='{"parts":[{"template":{"target":{"wt":"tribebox2"},"params":{"1":{"wt":"out"}}}}]}'></td>`,
        )
        .replace(
          '<td colspan="100%">Notes:',
          `<td>4</td>
          <td><a rel="mw:WikiLink" href="./Special" title="Special">Special</a></td>
          <td>May 15, 2025</td><td>N/A</td><td>N/A</td>
          </tr><tr><td colspan="100%">Notes:`,
        );

      const guide = yield* extractEpisodeGuideTable(html, epguideSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(guide.postGameBroadcasts).toBe(2);
      expect(guide.episodes.map((ep) => ep.number)).toEqual([1, 2]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("rejects an Episode or a second Reunion after the Reunion", () =>
    Effect.gen(function* () {
      const seasonReunionHtml = yield* readFixture("epguide", "reunion-season-link.html");

      // Insert a regular Episode after the Reunion (<Season>) row (before trailing Notes).
      const afterSeasonReunion = seasonReunionHtml.replace(
        '<tr>\n      <td colspan="100%">Notes: Trailing notes row after Reunion.</td>\n    </tr>',
        `<tr>
      <td>4</td>
      <td>"<a rel="mw:WikiLink" href="./Bonus_Episode" title="Bonus Episode">Bonus Episode</a>"</td>
      <td>May 15, 2025</td>
      <td>None</td>
      <td>None</td>
      <td>None</td>
      <td>None</td>
      <td>N/A</td>
      <td>N/A</td>
    </tr>`,
      );

      yield* expectExtractError(
        extractEpisodeGuide(afterSeasonReunion, epguideSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "invalid_cell",
          table: "epguide",
          source: epguideSource,
          cellIncludes: "ep 3",
        },
      );

      // Season 1 Reunion link followed by another Episode also fails.
      const s1ReunionHtml = yield* readFixture("epguide", "reunion-s1-link.html");

      const afterS1Reunion = s1ReunionHtml.replace(
        "</tbody>",
        `<tr>
      <td>4</td>
      <td>"Aftermath"</td>
      <td>August 30, 2000</td>
      <td colspan="4">Recap Episode</td>
      <td>N/A</td>
      <td>N/A</td>
    </tr>
  </tbody>`,
      );

      yield* expectExtractError(
        extractEpisodeGuide(afterS1Reunion, epguideSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "invalid_cell",
          table: "epguide",
          source: epguideSource,
          cellIncludes: "ep 3",
        },
      );

      // Two consecutive Reunion rows fail because the first Reunion is not last.
      const doubleReunion = s1ReunionHtml.replace(
        "</tbody>",
        `<tr>
      <td>4</td>
      <td>"<a rel="mw:WikiLink" href="./Reunion_(Borneo)" title="Reunion (Borneo)">Reunion</a>"</td>
      <td>August 30, 2000</td>
      <td colspan="4">None</td>
      <td>N/A</td>
      <td>N/A</td>
    </tr>
  </tbody>`,
      );

      yield* expectExtractError(
        extractEpisodeGuide(doubleReunion, epguideSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "invalid_cell",
          table: "epguide",
          source: epguideSource,
          cellIncludes: "ep 3",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "never guesses from titles and fails with page, revision and cell on rows that are neither regular, recap nor Reunion",
    () =>
      Effect.gen(function* () {
        const span4Html = yield* readFixture("epguide", "recap-span-4.html");

        // 1. Spanning body cell with text other than exact "Recap Episode" (even if titled "Reunion" or "Recap Episode").
        for (const badBody of ["Special Broadcast", "Recap", "recap episode", "None"]) {
          const badHtml = span4Html
            .replace(
              '"<a rel="mw:WikiLink" href="./Closer_Look" title="Closer Look">Closer Look</a>"',
              badBody === "None" ? '"Reunion"' : '"Recap Episode"',
            )
            .replace('<td colspan="4">Recap Episode</td>', `<td colspan="4">${badBody}</td>`);

          yield* expectExtractError(
            extractEpisodeGuide(badHtml, epguideSource).pipe(Effect.provide(TestLayer)),
            {
              kind: "invalid_cell",
              table: "epguide",
              source: epguideSource,
              cellIncludes: "ep 2",
            },
          );
        }

        // 2. "Recap Episode" with wrong span width (too narrow: colspan=3 leaving Finish separate).
        const narrowRecapHtml = span4Html.replace(
          '<td colspan="4">Recap Episode</td>',
          '<td colspan="3">Recap Episode</td><td>None</td>',
        );

        yield* expectExtractError(
          extractEpisodeGuide(narrowRecapHtml, epguideSource).pipe(Effect.provide(TestLayer)),
          {
            kind: "invalid_cell",
            table: "epguide",
            source: epguideSource,
            cellIncludes: "ep 2",
          },
        );

        // 3. "Recap Episode" spilling partially into metrics columns (colspan=5 of 4 body + 2 metrics).
        const partialMetricsRecapHtml = span4Html.replace(
          '<td colspan="4">Recap Episode</td>\n      <td>N/A</td>\n      <td>N/A</td>',
          '<td colspan="5">Recap Episode</td>\n      <td>N/A</td>',
        );

        yield* expectExtractError(
          extractEpisodeGuide(partialMetricsRecapHtml, epguideSource).pipe(
            Effect.provide(TestLayer),
          ),
          {
            kind: "invalid_cell",
            table: "epguide",
            source: epguideSource,
            cellIncludes: "ep 2",
          },
        );

        // 4. Partial spanning "None" across Challenges + Eliminated (neither regular nor recap).
        const partialSpanNoneHtml = span4Html.replace(
          '<td colspan="4">Recap Episode</td>',
          '<td colspan="3">None</td><td>None</td>',
        );

        yield* expectExtractError(
          extractEpisodeGuide(partialSpanNoneHtml, epguideSource).pipe(Effect.provide(TestLayer)),
          {
            kind: "invalid_cell",
            table: "epguide",
            source: epguideSource,
            cellIncludes: "ep 2",
          },
        );

        // 5. Recap Episode with a continuation sub-row fails loudly.
        const recapWithSubRowHtml = span4Html.replace(
          `<tr>
      <td>2</td>
      <td>"<a rel="mw:WikiLink" href="./Closer_Look" title="Closer Look">Closer Look</a>"</td>
      <td>May 8, 2025</td>
      <td colspan="4">Recap Episode</td>
      <td>N/A</td>
      <td>N/A</td>
    </tr>`,
          `<tr>
      <td rowspan="2">2</td>
      <td rowspan="2">"<a rel="mw:WikiLink" href="./Closer_Look" title="Closer Look">Closer Look</a>"</td>
      <td rowspan="2">May 8, 2025</td>
      <td colspan="4">Recap Episode</td>
      <td rowspan="2">N/A</td>
      <td rowspan="2">N/A</td>
    </tr>
    <tr>
      <td>None</td>
      <td>None</td>
      <td>None</td>
      <td>None</td>
    </tr>`,
        );

        yield* expectExtractError(
          extractEpisodeGuide(recapWithSubRowHtml, epguideSource).pipe(Effect.provide(TestLayer)),
          {
            kind: "invalid_cell",
            table: "epguide",
            source: epguideSource,
            cellIncludes: "ep 2",
          },
        );

        // 6. A regular Episode whose plain title happens to be "Reunion" (no Reunion link) is NOT dropped.
        const plainTitleReunionHtml = span4Html.replace(
          '"<a rel="mw:WikiLink" href="./High_Water" title="High Water">High Water</a>"',
          '"Reunion"',
        );

        const plainTitleReunion = yield* extractEpisodeGuide(
          plainTitleReunionHtml,
          epguideSource,
        ).pipe(Effect.provide(TestLayer));

        expect(plainTitleReunion.map((ep) => [ep.number, ep.kind, ep.title])).toEqual([
          [1, "regular", "First Tide"],
          [2, "recap", "Closer Look"],
          [3, "regular", "Reunion"],
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("extracts multi-round revote and tiebreaker tallies in episode guide", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("epguide", "revote-unsupported.html");

      const episodes = yield* extractEpisodeGuide(html, epguideSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(episodes).toHaveLength(1);
      expect(episodes[0]?.departures).toEqual([
        {
          names: ["Caleb"],
          pages: [null],
          rounds: ["2-2", "2-1"],
          tribeKey: "kestrel",
          finish: [
            {
              events: [{ kind: "voted_out", ordinal: 1 }],
              juryOrdinal: null,
              day: 3,
              raw: "1st Voted Out / Day 3",
            },
          ],
        },
      ]);

      const deadlockHtml = html
        .replace("Caleb (2-2; 2-1)", "Caleb (3-3; 2-2; Tiebreaker)")
        .replace("Caleb (2-2; 2-1)", "Caleb (3-3; 2-2; Tiebreaker)");

      const deadlockEpisodes = yield* extractEpisodeGuide(deadlockHtml, epguideSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(deadlockEpisodes[0]?.departures[0]?.rounds).toEqual(["3-3", "2-2", "Tiebreaker"]);

      const commaRevote = yield* extractEpisodeGuide(
        html.replaceAll("2-2; 2-1", "3-3-3,<br>6-0-0"),
        epguideSource,
      ).pipe(Effect.provide(TestLayer));

      expect(commaRevote[0]?.departures[0]?.rounds).toEqual(["3-3-3", "6-0-0"]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("extracts double-boot departures (A & B, 11th & 12th Voted Out) in episode guide", () =>
    Effect.gen(function* () {
      const html = (yield* readFixture("epguide", "double-boot-unsupported.html")).replace(
        "<td>1st Voted Out<br />Day 3</td>",
        "<td>11th &amp; 12th Voted Out<br />2nd &amp; 3rd Jury Members<br />Day 17</td>",
      );

      const episodes = yield* extractEpisodeGuide(html, epguideSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(episodes).toHaveLength(1);
      expect(episodes[0]?.departures).toEqual([
        {
          names: ["Caleb", "Owen"],
          pages: [null, null],
          rounds: ["4-2"],
          tribeKey: "kestrel",
          finish: [
            {
              events: [
                { kind: "voted_out", ordinal: 11 },
                { kind: "voted_out", ordinal: 12 },
              ],
              juryOrdinal: 2,
              day: 17,
              raw: "11th & 12th Voted Out / 2nd & 3rd Jury Members / Day 17",
            },
          ],
        },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "preserves per-name link targets on episode-guide departure cells (single, double-boot, and tally links)",
    () =>
      Effect.gen(function* () {
        const plainHtml = yield* readFixture("epguide", "plain-season.html");

        const linkedSingleHtml = plainHtml
          .replace(
            "\n        Caleb (2-1)",
            '\n        <a rel="mw:WikiLink" href="./Nadia_Reid" title="Nadia Reid">Caleb</a> (2-1)',
          )
          .replace(
            "\n        Nadia (no vote)",
            '\n        Nadia (<a rel="mw:WikiLink" href="./Fire-making" title="Fire-making">Fire-making</a>)',
          );

        const singleEpisodes = yield* extractEpisodeGuide(linkedSingleHtml, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(singleEpisodes[0]?.departures[0]?.names).toEqual(["Caleb"]);
        expect(singleEpisodes[0]?.departures[0]?.pages).toEqual(["Nadia Reid"]);
        // A link inside the vote tally parenthetical must not attach to the castaway name.
        expect(singleEpisodes[1]?.departures[0]?.names).toEqual(["Nadia"]);
        expect(singleEpisodes[1]?.departures[0]?.pages).toEqual([null]);

        const doubleHtml = (yield* readFixture("epguide", "double-boot-unsupported.html"))
          .replace(
            "Caleb &amp; Owen (4-2)",
            'Caleb &amp; <a rel="mw:WikiLink" href="./Owen_Brooks" title="Owen Brooks">Owen</a> (4-2)',
          )
          .replace(
            "<td>1st Voted Out<br />Day 3</td>",
            "<td>11th &amp; 12th Voted Out<br />2nd &amp; 3rd Jury Members<br />Day 17</td>",
          );

        const doubleEpisodes = yield* extractEpisodeGuide(doubleHtml, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(doubleEpisodes[0]?.departures[0]?.names).toEqual(["Caleb", "Owen"]);
        expect(doubleEpisodes[0]?.departures[0]?.pages).toEqual([null, "Owen Brooks"]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unknown episode guide header", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("epguide", "unknown-header.html");

      yield* expectExtractError(
        extractEpisodeGuide(html, epguideSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unknown_header",
          table: "epguide",
          source: epguideSource,
          cellIncludes: "header",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "ignores optional Exiled, Journey, and plural Ratings/Share headers, stray empty rows, Jury Vote summary rows, and {{tribebox3}} cells",
    () =>
      Effect.gen(function* () {
        const html = (yield* readFixture("epguide", "exiled-unsupported.html"))
          .replace(
            '<th rowspan="2">Exiled</th>',
            '<th rowspan="2">Exiled</th><th rowspan="2">Journey</th>',
          )
          .replace("<td>1</td>", '<td rowspan="2">1</td>')
          .replace('<td>"First Tide"</td>', '<td rowspan="2">"First Tide"</td>')
          .replace("<td>May 1, 2025</td>", '<td rowspan="2">May 1, 2025</td>')
          .replace("<td>Owen</td>", "<td>Owen</td><td>None</td>")
          .replace(
            '<th rowspan="2">Finish</th>',
            '<th rowspan="2">Finish</th><th rowspan="2">Ratings/Share (18-49)</th>',
          )
          .replace(
            "<td>1st Voted Out<br />Day 3</td>",
            '<td>1st Voted Out<br />Day 3</td><td rowspan="2">2.1/7</td>',
          )
          .replace('"wt":"tribebox"', '"wt":"tribebox3"')
          .replace(
            "</tbody>",
            `<tr><td colspan="4">Jury Vote</td><td>Maya (2-0)</td><td>Sole Survivor</td></tr><tr></tr></tbody>`,
          );

        const episodes = yield* extractEpisodeGuide(html, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(episodes).toHaveLength(1);
        expect(episodes[0]?.departures[0]?.names).toEqual(["Caleb"]);
        expect(episodes[0]?.departures[0]?.tribeKey).toBe("kestrel");
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unknown template in episode guide departure cell", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("epguide", "unknown-template.html");

      yield* expectExtractError(
        extractEpisodeGuide(html, epguideSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unknown_template",
          table: "epguide",
          source: epguideSource,
          cellIncludes: "ep 1",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("extract: vote table", () => {
  it.effect(
    "extracts a plain Season vote table with colspan=100%, nomobile, footnotes, about inheritance, <s> nullified, None, status, out, and Jury Vote",
    () =>
      Effect.gen(function* () {
        const html = yield* readFixture("votetable", "plain-season.html");

        const voteTable = yield* extractVoteTable(html, votetableSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(voteTable.columns).toEqual([
          {
            col: 2,
            phaseLabel: "Original Tribes",
            episode: 1,
            votedOut: { text: "Caleb", page: "Caleb Stone", key: "kestrel", marker: false },
            tally: "2-1",
            tallyId: "3:2",
            isJury: false,
          },
          {
            col: 3,
            phaseLabel: "Original Tribes",
            episode: 2,
            votedOut: { text: "Nadia", page: "Nadia Reid", key: "osprey", marker: false },
            tally: "No vote",
            tallyId: "3:3",
            isJury: false,
          },
          {
            col: 4,
            phaseLabel: "Merged Tribe",
            episode: 3,
            votedOut: { text: "Owen", page: "Owen Brooks", key: "vespera", marker: false },
            tally: "3-0",
            tallyId: "3:4",
            isJury: false,
          },
          {
            col: 5,
            phaseLabel: "Merged Tribe",
            episode: 4,
            votedOut: { text: "Tessa", page: "Tessa Cole", key: "vespera", marker: false },
            tally: "2-1",
            tallyId: "3:5",
            isJury: false,
          },
          {
            col: 6,
            phaseLabel: "Merged Tribe",
            episode: 4,
            votedOut: { text: "Devon", page: "Devon Park", key: "vespera", marker: false },
            tally: "2-0",
            tallyId: "3:6",
            isJury: true,
          },
          {
            col: 7,
            phaseLabel: "Merged Tribe",
            episode: 4,
            votedOut: { text: "Maya", page: "Maya Lin", key: "vespera", marker: false },
            tally: "2-0",
            tallyId: "3:6",
            isJury: true,
          },
        ]);

        expect(voteTable.voters.map((voter) => voter.name)).toEqual([
          "Maya",
          "Devon",
          "Tessa",
          "Owen",
          "Nadia",
          "Caleb",
        ]);

        // Maya: col 5 (Tessa) inherited tribeboxcolspan via about="#mwt42", cols 6-7 are jury_finalist.
        expect(voteTable.voters[0]?.page).toBeNull();
        expect(voteTable.voters[0]?.cells).toEqual([
          [
            {
              kind: "vote",
              targets: [{ name: "Caleb", page: null }],
              nullified: false,
              groupKey: "kestrel",
            },
          ],
          [{ kind: "absent" }],
          [
            {
              kind: "vote",
              targets: [{ name: "Owen", page: null }],
              nullified: false,
              groupKey: "vespera",
            },
          ],
          [
            {
              kind: "vote",
              targets: [{ name: "Tessa", page: null }],
              nullified: false,
              groupKey: "vespera",
            },
          ],
          [{ kind: "jury_finalist" }],
          [{ kind: "jury_finalist" }],
        ]);

        // Tessa: italic None in ep 4 -> no_vote, jury vote -> Maya.
        expect(voteTable.voters[2]?.cells[3]).toEqual([{ kind: "no_vote" }]);
        expect(voteTable.voters[2]?.cells[4]).toEqual([
          {
            kind: "vote",
            targets: [{ name: "Maya", page: null }],
            nullified: false,
            groupKey: "vespera",
          },
        ]);

        // Owen: struck-through <s>Maya</s> in ep 3 -> nullified: true, out in ep 4, jury vote -> Maya.
        expect(voteTable.voters[3]?.cells[2]).toEqual([
          {
            kind: "vote",
            targets: [{ name: "Maya", page: null }],
            nullified: true,
            groupKey: "vespera",
          },
        ]);
        expect(voteTable.voters[3]?.cells[3]).toEqual([{ kind: "out" }]);

        // Nadia: Evacuated status in ep 2, out afterwards.
        expect(voteTable.voters[4]?.cells[1]).toEqual([{ kind: "status", status: "Evacuated" }]);
        expect(voteTable.voters[4]?.cells[2]).toEqual([{ kind: "out" }]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("preserves wiki link targets on voter names, ballots, and Jury Vote picks", () =>
    Effect.gen(function* () {
      const html = (yield* readFixture("votetable", "plain-season.html"))
        .replace(
          "<td>Maya</td>",
          '<td><a rel="mw:WikiLink" href="./Maya_Lin" title="Maya Lin">Maya</a></td>',
        )
        .replace(
          `data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"kestrel"},"2":{"wt":"Caleb"}}}}]}'\n      >\n        Caleb`,
          `data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"kestrel"},"2":{"wt":"Caleb"}}}}]}'\n      >\n        <a rel="mw:WikiLink" href="./Owen_Brooks" title="Owen Brooks">Caleb</a>`,
        )
        .replace(
          `colspan="2"\n        data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Maya"}}}}]}'\n      >\n        Maya`,
          `colspan="2"\n        data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Maya"}}}}]}'\n      >\n        <a rel="mw:WikiLink" href="./Maya_Lin" title="Maya Lin">Maya</a>`,
        );

      const voteTable = yield* extractVoteTable(html, votetableSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(voteTable.voters[0]?.name).toBe("Maya");
      expect(voteTable.voters[0]?.page).toBe("Maya Lin");
      expect(voteTable.voters[0]?.cells[0]).toEqual([
        {
          kind: "vote",
          targets: [{ name: "Caleb", page: "Owen Brooks" }],
          nullified: false,
          groupKey: "kestrel",
        },
      ]);
      expect(voteTable.voters[2]?.cells[4]).toEqual([
        {
          kind: "vote",
          targets: [{ name: "Maya", page: "Maya Lin" }],
          nullified: false,
          groupKey: "vespera",
        },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("accepts colon-suffixed Voted Out: and Vote: label rows", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "colon-labels.html");

      const voteTable = yield* extractVoteTable(html, votetableSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(voteTable.columns).toHaveLength(1);
      expect(voteTable.voters).toHaveLength(2);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("extracts Tie, Deadlock, and Null round markers in vote table", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "tie-revote-unsupported.html");

      const voteTable = yield* extractVoteTable(html, votetableSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(voteTable.columns).toEqual([
        {
          col: 2,
          phaseLabel: "Original Tribes",
          episode: 1,
          votedOut: { text: "Tie", page: null, key: "tie", marker: true },
          tally: "2-2",
          tallyId: "3:2",
          isJury: false,
        },
        {
          col: 3,
          phaseLabel: "Original Tribes",
          episode: 1,
          votedOut: { text: "Caleb", page: null, key: "kestrel", marker: false },
          tally: "2-1",
          tallyId: "3:3",
          isJury: false,
        },
      ]);

      const nullDeadlockHtml = html
        .replace("<i>Tie</i>", "<i>Null</i>")
        .replace('"2":{"wt":"Tie"}', '"2":{"wt":"Null"}');

      const nullTable = yield* extractVoteTable(nullDeadlockHtml, votetableSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(nullTable.columns[0]?.votedOut).toEqual({
        text: "Null",
        page: null,
        key: "tie",
        marker: true,
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "extracts two-row voters with multiple ballots in extra-vote columns and deduplicated rowspan cells",
    () =>
      Effect.gen(function* () {
        const html = yield* readFixture("votetable", "two-row-voter-unsupported.html");

        const voteTable = yield* extractVoteTable(html, votetableSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(voteTable.voters).toEqual([
          {
            name: "Maya",
            page: null,
            rows: [4, 5],
            cells: [
              [
                {
                  kind: "vote",
                  targets: [{ name: "Caleb", page: null }],
                  nullified: false,
                  groupKey: "kestrel",
                },
                {
                  kind: "vote",
                  targets: [{ name: "Caleb", page: null }],
                  nullified: false,
                  groupKey: "kestrel",
                },
              ],
            ],
          },
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("extracts Swap phase headers and ragged trailing phase header rows in vote table", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "swap-phase-unsupported.html");

      const voteTable = yield* extractVoteTable(html, votetableSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(voteTable.columns.map((c) => c.phaseLabel)).toEqual([
        "Original Tribes",
        "Swapped Tribes",
        "Merged Tribe",
      ]);

      // Ragged phase header row (omitting trailing Merged Tribe cell, as in Season 50).
      const raggedPhaseHtml = html.replace("<th>Merged Tribe</th>", "");

      const raggedTable = yield* extractVoteTable(raggedPhaseHtml, votetableSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(raggedTable.columns.map((c) => c.phaseLabel)).toEqual([
        "Original Tribes",
        "Swapped Tribes",
        "",
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "extracts multi-column non-jury double-boot tally with separate and spanned ballots",
    () =>
      Effect.gen(function* () {
        const html = yield* readFixture("votetable", "double-boot-tally-unsupported.html");

        const voteTable = yield* extractVoteTable(html, votetableSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(voteTable.columns.map((c) => [c.votedOut.text, c.tally, c.tallyId])).toEqual([
          ["Owen", "3-2-1", "3:2"],
          ["Tessa", "3-2-1", "3:2"],
        ]);
        // Two distinct <td> cells in the two columns emit one ballot per column.
        expect(voteTable.voters[0]?.cells).toEqual([
          [
            {
              kind: "vote",
              targets: [{ name: "Owen", page: null }],
              nullified: false,
              groupKey: "vespera",
            },
          ],
          [
            {
              kind: "vote",
              targets: [{ name: "Tessa", page: null }],
              nullified: false,
              groupKey: "vespera",
            },
          ],
        ]);

        // One <td colspan="2"> ballot spanning both columns emits the ballot once (no double-count).
        const spannedHtml = `<table class="wikitable vote-hover"><tbody>
        <tr><th colspan="2"></th><th colspan="2">Merged Tribe</th></tr>
        <tr><th colspan="2">Episode</th><th colspan="2">3</th></tr>
        <tr><th colspan="2">Voted Out</th>
          <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Owen"}}}}]}'>Owen</td>
          <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Tessa"}}}}]}'>Tessa</td>
        </tr>
        <tr><th colspan="2">Vote</th><td colspan="2">3-2-1</td></tr>
        <tr><td>►</td><td>Maya</td>
          <td colspan="2" data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Owen"}}}}]}'>Owen</td>
        </tr>
      </tbody></table>`;

        const spannedTable = yield* extractVoteTable(spannedHtml, votetableSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(spannedTable.voters[0]?.cells).toEqual([
          [
            {
              kind: "vote",
              targets: [{ name: "Owen", page: null }],
              nullified: false,
              groupKey: "vespera",
            },
          ],
          [],
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("extracts Exiled status cells and pads trailing ragged voter rows to out", () =>
    Effect.gen(function* () {
      const html = `<table class="wikitable vote-hover"><tbody>
        <tr><th colspan="2"></th><th colspan="2">Original Tribes</th></tr>
        <tr><th colspan="2">Episode</th><th>1</th><th>2</th></tr>
        <tr><th colspan="2">Voted Out</th>
          <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"kestrel"},"2":{"wt":"Caleb"}}}}]}'>Caleb</td>
          <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"kestrel"},"2":{"wt":"Owen"}}}}]}'>Owen</td>
        </tr>
        <tr><th colspan="2">Vote</th><td>2-1</td><td>2-1</td></tr>
        <tr><td>►</td><td>Maya</td>
          <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"status"},"2":{"wt":"Exiled"}}}}]}'><i>Exiled</i></td>
          <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"kestrel"},"2":{"wt":"Owen"}}}}]}'>Owen</td>
        </tr>
        <tr><td>►</td><td>Caleb</td>
          <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"kestrel"},"2":{"wt":"Owen"}}}}]}'>Owen</td>
        </tr>
      </tbody></table>`;

      const voteTable = yield* extractVoteTable(html, votetableSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(voteTable.voters[0]?.cells).toEqual([
        [{ kind: "status", status: "Exiled" }],
        [
          {
            kind: "vote",
            targets: [{ name: "Owen", page: null }],
            nullified: false,
            groupKey: "kestrel",
          },
        ],
      ]);

      const exiled = yield* extractVoteTable(
        html.replace('"wt":"status"', '"wt":"none"'),
        votetableSource,
      ).pipe(Effect.provide(TestLayer));

      expect(exiled.voters[0]?.cells[0]).toEqual([{ kind: "status", status: "Exiled" }]);
      expect(voteTable.voters[1]?.cells).toEqual([
        [
          {
            kind: "vote",
            targets: [{ name: "Owen", page: null }],
            nullified: false,
            groupKey: "kestrel",
          },
        ],
        [{ kind: "out" }],
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "treats structurally empty non-jury vote cells as out and empty jury vote cells as absent",
    () =>
      Effect.gen(function* () {
        const html = `<table class="wikitable vote-hover"><tbody>
          <tr><th colspan="2"></th><th>Original Tribes</th><th colspan="2">Merged Tribe</th></tr>
          <tr><th colspan="2">Episode</th><th>1</th><th colspan="2">2</th></tr>
          <tr><th colspan="2">Voted Out</th>
            <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"kestrel"},"2":{"wt":"Caleb"}}}}]}'>Caleb</td>
            <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Devon"}}}}]}'>Devon</td>
            <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Maya"}}}}]}'>Maya</td>
          </tr>
          <tr><th colspan="2">Vote</th><td>2-1</td><td colspan="2">1-0</td></tr>
          <tr><td>►</td><td>Maya</td>
            <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"kestrel"},"2":{"wt":"Caleb"}}}}]}'>Caleb</td>
            <th colspan="2">Jury Vote</th>
          </tr>
          <tr><td>►</td><td>Devon</td>
            <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"kestrel"},"2":{"wt":"Caleb"}}}}]}'>Caleb</td>
            <th colspan="2">Jury Vote</th>
          </tr>
          <tr><td>►</td><td>Caleb</td>
            <td style="background: rgb(166, 166, 166);"></td>
            <td></td>
            <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Maya"}}}}]}'>Maya</td>
          </tr>
        </tbody></table>`;

        const voteTable = yield* extractVoteTable(html, votetableSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(voteTable.voters[2]?.cells).toEqual([
          [{ kind: "out" }],
          [{ kind: "absent" }],
          [
            {
              kind: "vote",
              targets: [{ name: "Maya", page: null }],
              nullified: false,
              groupKey: "vespera",
            },
          ],
        ]);

        const templated = html
          .replace(
            '<td style="background: rgb(166, 166, 166);"></td>',
            `<td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox2"},"params":{"1":{"wt":"outbottom"}}}}]}'></td>`,
          )
          .replace(
            "<td></td>",
            `<td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox2"},"params":{"1":{"wt":"none"}}}}]}'></td>`,
          );

        const parsed = yield* extractVoteTable(templated, votetableSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(parsed.voters[2]?.cells).toEqual(voteTable.voters[2]?.cells);
        yield* expectExtractError(
          extractVoteTable(templated.replace("outbottom", "none"), votetableSource).pipe(
            Effect.provide(TestLayer),
          ),
          {
            kind: "invalid_cell",
            table: "votetable",
            source: votetableSource,
            cellIncludes: "Caleb",
          },
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unknown template in vote cell", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "unknown-template.html");

      yield* expectExtractError(
        extractVoteTable(html, votetableSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unknown_template",
          table: "votetable",
          source: votetableSource,
          cellIncludes: "Maya",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on raw colour style without data-mw template", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "raw-color-no-template.html");

      yield* expectExtractError(
        extractVoteTable(html, votetableSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "invalid_cell",
          table: "votetable",
          source: votetableSource,
          cellIncludes: "Maya",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on bare plain-text vote cell without data-mw template", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "uninterpretable-cell.html");

      yield* expectExtractError(
        extractVoteTable(html, votetableSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "invalid_cell",
          table: "votetable",
          source: votetableSource,
          cellIncludes: "Maya",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly when required Vote label row is missing", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "missing-label-row.html");

      yield* expectExtractError(
        extractVoteTable(html, votetableSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unknown_header",
          table: "votetable",
          source: votetableSource,
          cellIncludes: "header",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "extracts Double Duo pair ballots (plain, spanned, two-row voter, linked, nullified, and None) without double-counting",
    () =>
      Effect.gen(function* () {
        const html = yield* readFixture("votetable", "double-duo.html");

        const voteTable = yield* extractVoteTable(html, votetableSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(
          voteTable.columns.map((c) => [c.episode, c.votedOut.text, c.tally, c.tallyId]),
        ).toEqual([
          [3, "Owen", "3-0", "3:2"],
          [3, "Tessa", "3-0", "3:2"],
          [4, "Sora", "3-1", "3:4"],
        ]);

        // Plain colspan=2 pair ballot emits once in col 2 and [] in col 3.
        expect(voteTable.voters[0]?.name).toBe("Maya");
        expect(voteTable.voters[0]?.cells).toEqual([
          [
            {
              kind: "vote",
              targets: [
                { name: "Owen", page: null },
                { name: "Tessa", page: null },
              ],
              nullified: false,
              groupKey: "vespera",
            },
          ],
          [],
          [
            {
              kind: "vote",
              targets: [{ name: "Sora", page: null }],
              nullified: false,
              groupKey: "vespera",
            },
          ],
        ]);

        // Two-row voter with rowspan=2 colspan=2 pair ballot emits once in col 2, [] in col 3,
        // and two separate single-target ballots in col 4.
        expect(voteTable.voters[1]?.name).toBe("Devon");
        expect(voteTable.voters[1]?.rows).toEqual([5, 6]);
        expect(voteTable.voters[1]?.cells).toEqual([
          [
            {
              kind: "vote",
              targets: [
                { name: "Owen", page: null },
                { name: "Tessa", page: null },
              ],
              nullified: false,
              groupKey: "vespera",
            },
          ],
          [],
          [
            {
              kind: "vote",
              targets: [{ name: "Sora", page: null }],
              nullified: false,
              groupKey: "vespera",
            },
            {
              kind: "vote",
              targets: [{ name: "Sora", page: null }],
              nullified: false,
              groupKey: "vespera",
            },
          ],
        ]);

        // Linked pair ballot preserves per-partner page targets in order.
        expect(voteTable.voters[2]?.name).toBe("Sora");
        expect(voteTable.voters[2]?.cells[0]).toEqual([
          {
            kind: "vote",
            targets: [
              { name: "Owen", page: "Owen Brooks" },
              { name: "Tessa", page: "Tessa Vane" },
            ],
            nullified: false,
            groupKey: "vespera",
          },
        ]);

        // Struck-through pair ballot extracts with nullified: true.
        expect(voteTable.voters[3]?.name).toBe("Owen");
        expect(voteTable.voters[3]?.cells[0]).toEqual([
          {
            kind: "vote",
            targets: [
              { name: "Maya", page: null },
              { name: "Devon", page: null },
            ],
            nullified: true,
            groupKey: "vespera",
          },
        ]);

        // Italic None and out-of-game cells spanning both Double Duo columns still extract cleanly.
        expect(voteTable.voters[4]?.name).toBe("Tessa");
        expect(voteTable.voters[4]?.cells[0]).toEqual([{ kind: "no_vote" }]);
        expect(voteTable.voters[5]?.name).toBe("Caleb");
        expect(voteTable.voters[5]?.cells[0]).toEqual([{ kind: "out" }]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "fails loudly on malformed Double Duo ballots (empty partner, 3+ targets, or jury pair)",
    () =>
      Effect.gen(function* () {
        const makeHtml = (voteText: string, jury = false) =>
          jury
            ? `<table class="wikitable vote-hover"><tbody>
              <tr><th colspan="2"></th><th colspan="2">Merged Tribe</th></tr>
              <tr><th colspan="2">Episode</th><th colspan="2">4</th></tr>
              <tr><th colspan="2">Voted Out</th>
                <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Devon"}}}}]}'>Devon</td>
                <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Maya"}}}}]}'>Maya</td>
              </tr>
              <tr><th colspan="2">Vote</th><td colspan="2">1-0</td></tr>
              <tr><td>►</td><td>Maya</td><th colspan="2">Jury Vote</th></tr>
              <tr><td>►</td><td>Devon</td><th colspan="2">Jury Vote</th></tr>
              <tr><td>►</td><td>Owen</td>
                <td colspan="2" data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"${voteText}"}}}}]}'>${voteText}</td>
              </tr>
            </tbody></table>`
            : `<table class="wikitable vote-hover"><tbody>
              <tr><th colspan="2"></th><th colspan="2">Merged Tribe</th></tr>
              <tr><th colspan="2">Episode</th><th colspan="2">3</th></tr>
              <tr><th colspan="2">Voted Out</th>
                <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Owen"}}}}]}'>Owen</td>
                <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Tessa"}}}}]}'>Tessa</td>
              </tr>
              <tr><th colspan="2">Vote</th><td colspan="2">1-0</td></tr>
              <tr><td>►</td><td>Maya</td>
                <td colspan="2" data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"${voteText}"}}}}]}'>${voteText}</td>
              </tr>
            </tbody></table>`;

        yield* expectExtractError(
          extractVoteTable(makeHtml("Owen &amp;"), votetableSource).pipe(Effect.provide(TestLayer)),
          {
            kind: "invalid_cell",
            table: "votetable",
            source: votetableSource,
            cellIncludes: "Maya",
          },
        );

        yield* expectExtractError(
          extractVoteTable(makeHtml("Owen &amp; Tessa &amp; Sora"), votetableSource).pipe(
            Effect.provide(TestLayer),
          ),
          {
            kind: "invalid_cell",
            table: "votetable",
            source: votetableSource,
            cellIncludes: "Maya",
          },
        );

        yield* expectExtractError(
          extractVoteTable(makeHtml("Devon &amp; Maya", true), votetableSource).pipe(
            Effect.provide(TestLayer),
          ),
          {
            kind: "invalid_cell",
            table: "votetable",
            source: votetableSource,
            cellIncludes: "Owen",
          },
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("extract: combined Season tables", () => {
  it.effect("extracts all three tables and round-trips through SeasonExtractedTables Schema", () =>
    Effect.gen(function* () {
      const seasonHtml = yield* readFixture("cast", "plain-season.html");
      const epguideHtml = yield* readFixture("epguide", "plain-season.html");
      const votetableHtml = yield* readFixture("votetable", "plain-season.html");

      const extracted = yield* extractSeasonTables({
        season: 99,
        seasonPage: { source: castSource, html: seasonHtml },
        epguidePage: { source: epguideSource, html: epguideHtml },
        votetablePage: { source: votetableSource, html: votetableHtml },
      }).pipe(Effect.provide(TestLayer));

      const codec = Schema.fromJsonString(SeasonExtractedTables);
      const encoded = yield* Schema.encodeEffect(codec)(extracted);
      const decoded = yield* Schema.decodeEffect(codec)(encoded);

      expect(decoded).toEqual(extracted);
      expect(decoded.cast).toHaveLength(6);
      expect(decoded.episodes).toHaveLength(4);
      expect(decoded.voteTable.columns).toHaveLength(6);
      expect(decoded.voteTable.voters).toHaveLength(6);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("extract: cast table link discovery", () => {
  it.effect("discovers castaway links from the cast table while ignoring Notes and Cameos", () =>
    Effect.gen(function* () {
      const plainHtml = yield* readFixture("cast", "plain-season.html");

      const plainLinks = yield* extractCastLinks(plainHtml, castSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(plainLinks.map((entry) => entry.link)).toEqual([
        "Caleb Stone",
        "Nadia Reid",
        "Owen Brooks",
        "Tessa Cole",
        "Devon Park",
        "Maya Lin",
      ]);
      expect(plainLinks[0]?.cell).toBe("row 2 (Caleb Stone) col 1");

      const cameosHtml = yield* readFixture("cast", "cameos-after-cast.html");

      const cameosLinks = yield* extractCastLinks(cameosHtml, castSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(cameosLinks.map((entry) => entry.link)).toEqual(["Maya Lin"]);
      expect(cameosLinks[0]?.cell).toBe("row 2 (Maya Lin) col 1");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("discovers castaway links even when the cast table has non-plain phase columns", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "swap-phase-unsupported.html");

      const links = yield* extractCastLinks(html, castSource).pipe(Effect.provide(TestLayer));

      expect(links.length).toBeGreaterThan(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly when #Castaways only contains a Cameos table under h3", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "cameos-trap-no-cast.html");

      yield* expectExtractError(
        extractCastLinks(html, castSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "table_not_found",
          table: "cast",
          source: castSource,
          cellIncludes: "#Castaways",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

const infoboxSource = PageSource.make({ page: "Caleb Stone", revId: 770001 });

const htmlWithBirthDate = (value: string): string =>
  `<section>${renderPortableInfobox({ birthdate: value })}<p>Caleb Stone</p></section>`;

describe("extract: infobox values from the Parsoid HTML", () => {
  it.effect(
    "reads season and castaway infobox values from .portable-infobox [data-source] items",
    () =>
      Effect.gen(function* () {
        const seasonHtml = yield* readFixture("infobox", "season.html");
        const castawayHtml = yield* readFixture("infobox", "castaway.html");

        const season = yield* extractSeasonInfobox(seasonHtml, castSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(season).toEqual({
          location: "Coral Atoll, Veridia",
          filmingStart: "2025-03-01",
          filmingEnd: "2025-03-16",
          premiereDate: "2025-05-01",
          finaleDate: "2025-05-22",
          dayCount: 16,
          survivors: 6,
          episodes: 4,
        });

        // The castaway page's own "days" item and its second (returnee stats) infobox are ignored.
        const castaway = yield* extractCastawayInfobox(castawayHtml, infoboxSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(castaway.birthDate).toBe("1983-04-12");
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on a season or castaway page with no portable infobox", () =>
    Effect.gen(function* () {
      const html = "<section><p>No infobox here.</p></section>";

      yield* expectExtractError(
        extractSeasonInfobox(html, castSource).pipe(Effect.provide(TestLayer)),
        { kind: "table_not_found", table: "infobox", source: castSource, cellIncludes: "infobox" },
      );

      yield* expectExtractError(
        extractCastawayInfobox(html, infoboxSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "table_not_found",
          table: "infobox",
          source: infoboxSource,
          cellIncludes: "infobox",
        },
      );
    }),
  );

  it.effect("fails loudly on an infobox item with no value element", () =>
    expectExtractError(
      extractCastawayInfobox(
        '<aside class="portable-infobox"><div class="pi-item pi-data" data-source="birthdate"><h3 class="pi-data-label">Born</h3></div></aside>',
        infoboxSource,
      ).pipe(Effect.provide(TestLayer)),
      { kind: "invalid_cell", table: "infobox", source: infoboxSource, cellIncludes: "birthdate" },
    ),
  );
});

describe("extract: castaway infobox birthdate", () => {
  for (const scenario of [
    {
      name: "MediaWiki Birth date and age HTML with .bday span and age",
      raw: 'June 14, 1984 <span style="display:none"> (<span class="bday">1984-06-14</span>) </span><span class="noprint ForceAgeToShow"> (age 42)</span>',
      expected: "1984-06-14",
    },
    {
      name: "written date with parenthesized ISO date and footnote",
      raw: 'March 3, 1990 (1990-03-03)<sup><a href="#cite_note-1">[1]</a></sup>',
      expected: "1990-03-03",
    },
    {
      name: "plain ISO calendar date",
      raw: "1979-11-28",
      expected: "1979-11-28",
    },
    {
      name: "Month D, YYYY with trailing age",
      raw: "May 5, 1992 (age 34)",
      expected: "1992-05-05",
    },
    {
      name: "D Month YYYY format",
      raw: "29 February 1984",
      expected: "1984-02-29",
    },
  ] as const) {
    it.effect(`decodes ${scenario.name} to CalendarDate`, () =>
      Effect.gen(function* () {
        const result = yield* extractCastawayInfobox(
          htmlWithBirthDate(scenario.raw),
          infoboxSource,
        ).pipe(Effect.provide(TestLayer));

        expect(result.birthDate).toBe(scenario.expected);
      }),
    );
  }

  it.effect("decodes birthdate nested inside group sections", () =>
    Effect.gen(function* () {
      const html = `<aside class="portable-infobox"><section class="pi-item pi-group"><section><div class="pi-item pi-data" data-source="birthdate"><section><h3 class="pi-data-label">Born</h3><div class="pi-data-value">October 9, 1987 (1987-10-09)</div></section></div></section></section></aside>`;

      const result = yield* extractCastawayInfobox(html, infoboxSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(result.birthDate).toBe("1987-10-09");
    }),
  );

  it.effect("returns null when the birthdate item is absent or empty", () =>
    Effect.gen(function* () {
      const absentField = yield* extractCastawayInfobox(
        `<section>${renderPortableInfobox({ hometown: "Portland, Oregon" })}</section>`,
        infoboxSource,
      ).pipe(Effect.provide(TestLayer));

      expect(absentField.birthDate).toBeNull();

      const emptyFootnoteOnly = yield* extractCastawayInfobox(
        htmlWithBirthDate('  <sup><a href="#cite_note-1">[1]</a></sup>  '),
        infoboxSource,
      ).pipe(Effect.provide(TestLayer));

      expect(emptyFootnoteOnly.birthDate).toBeNull();
    }),
  );

  for (const scenario of [
    { name: "non-leap Feb 29", raw: "1985-02-29" },
    { name: "April 31", raw: "April 31, 1984" },
    { name: "month 13", raw: "1984-13-01" },
    { name: "year only", raw: "1984" },
    { name: "month and year only", raw: "June 1984" },
    { name: "arbitrary text", raw: "Unknown" },
    { name: "written date disagreeing with parenthesized ISO", raw: "June 15, 1984 (1984-06-14)" },
    {
      name: "written date disagreeing with .bday span",
      raw: 'June 15, 1984 (<span class="bday">1984-06-14</span>)',
    },
  ] as const) {
    it.effect(`fails loudly on malformed birthdate (${scenario.name})`, () =>
      expectExtractError(
        extractCastawayInfobox(htmlWithBirthDate(scenario.raw), infoboxSource).pipe(
          Effect.provide(TestLayer),
        ),
        {
          kind: "invalid_cell",
          table: "infobox",
          source: infoboxSource,
          cellIncludes: "birthdate",
        },
      ),
    );
  }
});

describe("extract: season infobox", () => {
  const seasonHtmlWith = (fields: Readonly<Record<string, string>>): string =>
    `<section>${renderPortableInfobox(fields)}<p>Survivor: Crestfall</p></section>`;

  it.effect(
    "extracts location, filming dates, season run, day count, survivors, and episodes with HTML cleanup",
    () =>
      Effect.gen(function* () {
        const properties = seasonHtmlWith({
          location:
            '<a href="./Coral_Atoll">Coral Atoll</a>, <a href="./Veridia">Veridia</a><br />South Pacific<sup><a href="#cite_note-1">[1]</a></sup>',
          filmingdates: "March 13 – April 20, 2025<sup>[2]</sup>",
          seasonrun: "May 1, 2025 - May 22, 2025",
          days: "16<sup>[3]</sup>",
          survivors: "6<sup>[4]</sup>",
          episodes: "4<sup>[5]</sup>",
        });

        const infobox = yield* extractSeasonInfobox(properties, castSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(infobox).toEqual({
          location: "Coral Atoll, Veridia, South Pacific",
          filmingStart: "2025-03-13",
          filmingEnd: "2025-04-20",
          premiereDate: "2025-05-01",
          finaleDate: "2025-05-22",
          dayCount: 16,
          survivors: 6,
          episodes: 4,
        });
      }),
  );

  it.effect("supports same-month shorthand, open-ended airing ranges, and TBD/absent fields", () =>
    Effect.gen(function* () {
      const airing = yield* extractSeasonInfobox(
        seasonHtmlWith({
          filmingdates: "March 13–29, 2025",
          seasonrun: "September 18, 2025 – present",
          days: "26 days",
          survivors: "18 survivors",
          episodes: "14 episodes",
        }),
        castSource,
      ).pipe(Effect.provide(TestLayer));

      expect(airing).toEqual({
        location: null,
        filmingStart: "2025-03-13",
        filmingEnd: "2025-03-29",
        premiereDate: "2025-09-18",
        finaleDate: null,
        dayCount: 26,
        survivors: 18,
        episodes: 14,
      });

      const tbd = yield* extractSeasonInfobox(
        seasonHtmlWith({
          location: "TBD",
          filmingdates: "TBA",
          seasonrun: "TBD",
          days: "TBD",
          survivors: "TBD",
          episodes: "TBA",
        }),
        castSource,
      ).pipe(Effect.provide(TestLayer));

      expect(tbd).toEqual({
        location: null,
        filmingStart: null,
        filmingEnd: null,
        premiereDate: null,
        finaleDate: null,
        dayCount: null,
        survivors: null,
        episodes: null,
      });

      const empty = yield* extractSeasonInfobox(seasonHtmlWith({}), castSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(empty).toEqual({
        location: null,
        filmingStart: null,
        filmingEnd: null,
        premiereDate: null,
        finaleDate: null,
        dayCount: null,
        survivors: null,
        episodes: null,
      });
    }),
  );

  it.effect(
    "fails loudly on malformed days/survivors/episodes, malformed date ranges, and inverted ranges",
    () =>
      Effect.gen(function* () {
        yield* expectExtractError(
          extractSeasonInfobox(seasonHtmlWith({ days: "0" }), castSource).pipe(
            Effect.provide(TestLayer),
          ),
          {
            kind: "invalid_cell",
            table: "infobox",
            source: castSource,
            cellIncludes: "days",
          },
        );

        yield* expectExtractError(
          extractSeasonInfobox(seasonHtmlWith({ survivors: "0" }), castSource).pipe(
            Effect.provide(TestLayer),
          ),
          {
            kind: "invalid_cell",
            table: "infobox",
            source: castSource,
            cellIncludes: "survivors",
          },
        );

        yield* expectExtractError(
          extractSeasonInfobox(seasonHtmlWith({ episodes: "many" }), castSource).pipe(
            Effect.provide(TestLayer),
          ),
          {
            kind: "invalid_cell",
            table: "infobox",
            source: castSource,
            cellIncludes: "episodes",
          },
        );

        // Non-safe integers (> Number.MAX_SAFE_INTEGER) must fail with a typed ExtractError, never a Cause.Die defect.
        for (const field of ["days", "survivors", "episodes"] as const) {
          yield* expectExtractError(
            extractSeasonInfobox(seasonHtmlWith({ [field]: "9007199254740992" }), castSource).pipe(
              Effect.provide(TestLayer),
            ),
            {
              kind: "invalid_cell",
              table: "infobox",
              source: castSource,
              cellIncludes: field,
            },
          );
        }

        yield* expectExtractError(
          extractSeasonInfobox(
            seasonHtmlWith({ filmingdates: "April 20, 2025 – March 13, 2025" }),
            castSource,
          ).pipe(Effect.provide(TestLayer)),
          {
            kind: "invalid_cell",
            table: "infobox",
            source: castSource,
            cellIncludes: "filmingdates",
          },
        );

        yield* expectExtractError(
          extractSeasonInfobox(
            seasonHtmlWith({ seasonrun: "May 1, 2025 May 22, 2025" }),
            castSource,
          ).pipe(Effect.provide(TestLayer)),
          {
            kind: "invalid_cell",
            table: "infobox",
            source: castSource,
            cellIncludes: "seasonrun",
          },
        );
      }),
  );
});

describe("extract: Template:Tribecolor", () => {
  const tribecolorSource = PageSource.make({ page: "Template:Tribecolor", revId: 9000 });

  it.effect(
    "parses #switch hex, 3-digit hex, rgb, fallthrough keys, comments, and ignores text color and #default",
    () =>
      Effect.gen(function* () {
        const wikitext = `<includeonly>{{#switch:{{lc:{{{1|}}}}}
<!-- Original tribes -->
|kestrel = background:#c04020; color:#ffffff
|osprey
|osprey_alt = background-color: #26a; color: #000
|vespera = background: rgb(80, 48, 128);
|bare = #12ab34
|#default = background:#999999
}}</includeonly><noinclude>Documentation</noinclude>`;

        const colors = yield* extractTribecolor(wikitext, tribecolorSource);

        expect(colors.get("kestrel")).toBe("#C04020");
        expect(colors.get("osprey")).toBe("#2266AA");
        expect(colors.get("osprey_alt")).toBe("#2266AA");
        expect(colors.get("vespera")).toBe("#503080");
        expect(colors.get("bare")).toBe("#12AB34");
        expect(colors.has("#default")).toBe(false);
      }),
  );

  it.effect("fails loudly when Template:Tribecolor has no #switch block", () =>
    expectExtractError(extractTribecolor("No switch here", tribecolorSource), {
      kind: "invalid_cell",
      table: "tribecolor",
      source: tribecolorSource,
      cellIncludes: "wikitext",
    }),
  );
});

describe("extract: Redemption Island and Edge of Extinction", () => {
  const sideEvent = (
    names: ReadonlyArray<string>,
    tribeKey: string | null,
    place: "redemption_island" | "edge_of_extinction",
    events: ReadonlyArray<unknown>,
    juryOrdinal: number | null,
    day: number,
    raw: string,
  ) => ({
    names,
    pages: names.map(() => null),
    rounds: [],
    tribeKey,
    finish: [{ events, juryOrdinal, day, raw }],
    place,
  });

  it.effect(
    "reads the Redemption Island columns as one side departure per Finish cell, beside the episode's vote-out",
    () =>
      Effect.gen(function* () {
        const html = yield* readFixture("epguide", "redemption-island.html");

        const episodes = yield* extractEpisodeGuide(html, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(episodes.map((episode) => episode.sideDepartures)).toEqual([
          [],
          [
            sideEvent(
              ["Ben"],
              "redemption",
              "redemption_island",
              [{ kind: "eliminated", ordinal: 1 }],
              null,
              9,
              "1st Eliminated / Day 9",
            ),
            sideEvent(
              ["Cora"],
              "redemption",
              "redemption_island",
              [{ kind: "eliminated", ordinal: 2 }],
              null,
              9,
              "2nd Eliminated / Day 9",
            ),
            sideEvent(
              ["Ava"],
              "vespera",
              "redemption_island",
              [{ kind: "returnee", ordinal: 1 }],
              null,
              9,
              "1st Returnee / Day 9",
            ),
          ],
        ]);

        expect(
          episodes[1]?.departures.map((departure) => [departure.names, departure.rounds]),
        ).toEqual([[["Ava"], ["5-1"]]]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "reads the Edge of Extinction columns: a Finish spanning two name rows, and an <hr>-split name cell",
    () =>
      Effect.gen(function* () {
        const html = yield* readFixture("epguide", "edge-of-extinction.html");

        const episodes = yield* extractEpisodeGuide(html, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(episodes.map((episode) => episode.sideDepartures)).toEqual([
          [
            sideEvent(
              ["Ben", "Hana"],
              "extinction",
              "edge_of_extinction",
              [{ kind: "quit" }],
              null,
              7,
              "Quit / Day 7",
            ),
          ],
          [
            sideEvent(
              ["Cora", "Dev"],
              null,
              "edge_of_extinction",
              [{ kind: "eliminated", ordinal: null }],
              null,
              11,
              "Eliminated / Day 11",
            ),
            sideEvent(
              ["Ava"],
              "vespera",
              "edge_of_extinction",
              [{ kind: "returnee", ordinal: 1 }],
              null,
              11,
              "1st Returnee / Day 11",
            ),
          ],
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on a side event whose tribe key doesn't fit it", () =>
    Effect.gen(function* () {
      const html = (yield* readFixture("epguide", "redemption-island.html")).replace(
        '{"1":{"wt":"vespera"},"2":{"wt":"Ava"}}',
        '{"1":{"wt":"redemption"},"2":{"wt":"Ava"}}',
      );

      yield* expectExtractError(
        extractEpisodeGuide(html, epguideSource).pipe(Effect.provide(TestLayer)),
        { kind: "invalid_cell", table: "epguide", source: epguideSource, cellIncludes: "ep 2" },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "reads the cast table's Redemption Island Status, <hr>-separated multi-exit Finish cells, and side-place tribe cells",
    () =>
      Effect.gen(function* () {
        const html = yield* readFixture("cast", "redemption-island-status.html");
        const rows = yield* extractCastTable(html, castSource).pipe(Effect.provide(TestLayer));
        const byPage = new Map(rows.map((row) => [row.page, row]));

        expect(byPage.get("Ava Hart")?.finish.map((block) => block.raw)).toEqual([
          "1st Voted Out / Day 3",
          "4th Voted Out / Day 11",
        ]);
        expect(byPage.get("Ava Hart")?.returnStatus).toEqual([
          {
            events: [{ kind: "returnee", ordinal: 1 }],
            juryOrdinal: null,
            day: 9,
            raw: "1st Returnee / Day 9",
          },
          {
            events: [{ kind: "eliminated", ordinal: 3 }],
            juryOrdinal: 1,
            day: 14,
            raw: "3rd Eliminated / 1st Jury Member / Day 14",
          },
        ]);

        expect(byPage.get("Ben Ortiz")?.finish[0]?.events).toEqual([
          { kind: "switched", partner: null },
        ]);
        expect(byPage.get("Ben Ortiz")?.tribes[1]).toEqual({
          phaseLabel: "Merged Tribe",
          slug: null,
          name: null,
          status: "redemption",
        });

        expect(byPage.get("Gus Bell")?.returnStatus?.[0]?.events).toEqual([
          { kind: "returnee", ordinal: 2 },
          { kind: "removed_from_jury" },
        ]);

        // An empty out-of-game status cell means the castaway never went there.
        expect(byPage.get("Fay Lund")?.returnStatus).toBeNull();
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "reads a vote table's split Day 1 councils, Switched status cells, and Redemption Island cells",
    () =>
      Effect.gen(function* () {
        const html = yield* readFixture("votetable", "redemption-island.html");

        const voteTable = yield* extractVoteTable(html, votetableSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(
          voteTable.columns.map((column) => [
            column.phaseLabel,
            column.episode,
            column.votedOut.text,
            column.tally,
          ]),
        ).toEqual([
          ["Original Tribes", 1, "Ava", "3-1"],
          ["Original Tribes", 1, "Hana", "3-1"],
          ["Original Tribes", 1, "Ben", "No vote"],
          ["Post-Swap Tribes", 2, "Cora", "2-1"],
        ]);

        const cellsOf = (name: string) =>
          voteTable.voters
            .find((voter) => voter.name === name)
            ?.cells.map((cells) => cells.map((cell) => cell.kind));

        // {{tribeboxcolspan}} spans both Day 1 councils: a ballot in one, absent from the other.
        expect(cellsOf("Ava")).toEqual([["vote"], ["absent"], ["status"], ["absent"]]);
        expect(cellsOf("Ben")).toEqual([["absent"], ["vote"], ["status"], ["out"]]);
        expect(voteTable.voters.find((voter) => voter.name === "Ben")?.cells[2]).toEqual([
          { kind: "status", status: "Switched" },
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("extract: the airing Season", () => {
  it.effect(
    "reads a blank Finish and Votes Against as still in the game, ignores the advantages column, and reads Withdrew from Jury",
    () =>
      Effect.gen(function* () {
        const rows = yield* extractCastTable(
          yield* readFixture("cast", "airing-season.html"),
          castSource,
        ).pipe(Effect.provide(TestLayer));

        expect(
          rows.map((row) => [row.name, row.finish.length, row.votesAgainst, row.tribes.length]),
        ).toEqual([
          ["Caleb Stone", 1, 2, 2],
          ["Nadia Reid", 1, 3, 2],
          ["Maya Lin", 0, 2, 2],
          ["Devon Park", 0, null, 2],
        ]);

        expect(rows[1]?.finish).toEqual([
          {
            events: [{ kind: "voted_out", ordinal: 2 }, { kind: "withdrew_from_jury" }],
            juryOrdinal: null,
            day: 6,
            raw: "2nd Voted Out / Withdrew from Jury / Day 6",
          },
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails on a blank Votes Against for an Appearance with a Finish", () =>
    Effect.gen(function* () {
      const html = (yield* readFixture("cast", "airing-season.html")).replace(
        "<td>3</td>",
        "<td></td>",
      );

      yield* expectExtractError(
        extractCastTable(html, castSource).pipe(Effect.provide(TestLayer)),
        { kind: "invalid_cell", table: "cast", source: castSource, cellIncludes: "Votes Against" },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "drops an unaired Episode whose departures are TBD placeholders, its Jury Vote rows, and the Aftershow row",
    () =>
      Effect.gen(function* () {
        const guide = yield* extractEpisodeGuideTable(
          yield* readFixture("epguide", "airing-season.html"),
          epguideSource,
        ).pipe(Effect.provide(TestLayer));

        expect(
          guide.episodes.map((episode) => [
            episode.number,
            episode.title,
            episode.departures.map((departure) => departure.names),
          ]),
        ).toEqual([
          [1, "First Tide", [["Caleb"]]],
          [2, "Broken Compass", [["Nadia"]]],
        ]);

        expect(guide.unairedEpisodes).toEqual([3]);
        expect(guide.postGameBroadcasts).toBe(1);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails when an Episode with departures follows an unaired one", () =>
    Effect.gen(function* () {
      const html = (yield* readFixture("epguide", "airing-season.html")).replaceAll(
        "Caleb (2-1)",
        "TBD (TBD)",
      );

      const error = yield* expectExtractError(
        extractEpisodeGuideTable(html, epguideSource).pipe(Effect.provide(TestLayer)),
        { kind: "invalid_cell", table: "epguide", source: epguideSource, cellIncludes: "ep 2" },
      );

      expect(error.detail).toContain("follows Episode 1");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each(["TBD", "TBD (2-2)"])(
    'keeps an aired Episode whose outcome is in the next one ("%s" under the "status" key)',
    (outcome) =>
      Effect.gen(function* () {
        const html = (yield* readFixture("epguide", "airing-season.html"))
          .replace('{"wt":"kestrel"},"2":{"wt":"Caleb (2-1)"}', '{"wt":"status"},"2":{"wt":"TBD"}')
          .replace("Caleb (2-1)", outcome);

        const guide = yield* extractEpisodeGuideTable(html, epguideSource).pipe(
          Effect.provide(TestLayer),
        );

        expect(
          guide.episodes.map((episode) => [
            episode.number,
            episode.endsOnCliffhanger ?? false,
            episode.departures.map((departure) => departure.names),
          ]),
        ).toEqual([
          [1, true, []],
          [2, false, [["Nadia"]]],
        ]);

        expect(guide.unairedEpisodes).toEqual([3]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('ignores a stray "}}" after a Finish line', () =>
    Effect.gen(function* () {
      const html = (yield* readFixture("epguide", "airing-season.html")).replace(
        "1st Voted Out<br />Day 3</td>",
        "1st Voted Out<br />Day 3}}</td>",
      );

      const guide = yield* extractEpisodeGuideTable(html, epguideSource).pipe(
        Effect.provide(TestLayer),
      );

      expect(guide.episodes[0]?.departures[0]?.finish).toEqual([
        {
          events: [{ kind: "voted_out", ordinal: 1 }],
          juryOrdinal: null,
          day: 3,
          raw: "1st Voted Out / Day 3",
        },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails when one Episode mixes a named departure with a TBD placeholder", () =>
    Effect.gen(function* () {
      const html = (yield* readFixture("epguide", "airing-season.html")).replaceAll(
        "TBD<br />(no vote)",
        "Owen<br />(no vote)",
      );

      const error = yield* expectExtractError(
        extractEpisodeGuideTable(html, epguideSource).pipe(Effect.provide(TestLayer)),
        { kind: "invalid_cell", table: "epguide", source: epguideSource, cellIncludes: "ep 3" },
      );

      expect(error.detail).toContain("mixes named departures");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "drops the unaired TBD columns, so their TBD and {{TBA}} ballots are never read, and finds no jury block",
    () =>
      Effect.gen(function* () {
        const voteTable = yield* extractVoteTable(
          yield* readFixture("votetable", "airing-season.html"),
          votetableSource,
        ).pipe(Effect.provide(TestLayer));

        expect(
          voteTable.columns.map((column) => [
            column.phaseLabel,
            column.episode,
            column.votedOut.text,
            column.votedOut.page,
            column.tally,
            column.isJury,
          ]),
        ).toEqual([
          ["Original Tribes", 1, "Caleb", "Caleb Stone", "2-1", false],
          ["Merged Tribe", 2, "Nadia", "Nadia Reid", "3-1", false],
        ]);

        // Voters still in the game are unlinked short names; assemble resolves them by first name.
        expect(voteTable.voters.map((voter) => [voter.name, voter.page])).toEqual([
          ["Maya", null],
          ["Devon", null],
          ["Tessa", null],
          ["Owen", null],
          ["Nadia", null],
          ["Caleb", null],
        ]);

        expect(
          voteTable.voters.map((voter) => voter.cells.map((cells) => cells.map((c) => c.kind))),
        ).toEqual([
          [["vote"], ["vote"]],
          [["absent"], ["vote"]],
          [["vote"], ["vote"]],
          [["absent"], ["vote"]],
          [["absent"], ["vote"]],
          [["vote"], ["out"]],
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails when a named Voted Out column follows a TBD placeholder column", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "airing-season.html");
      const lastPlaceholder = html.lastIndexOf("<br />TBD");

      const withNamedLastColumn = `${html.slice(0, lastPlaceholder)}<br />Owen${html.slice(
        lastPlaceholder + "<br />TBD".length,
      )}`;

      const error = yield* expectExtractError(
        extractVoteTable(withNamedLastColumn, votetableSource).pipe(Effect.provide(TestLayer)),
        { kind: "invalid_cell", table: "votetable", source: votetableSource, cellIncludes: "ep 3" },
      );

      expect(error.detail).toContain("only trailing columns can be unaired");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
