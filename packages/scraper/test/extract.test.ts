import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Schema } from "effect";
import {
  extractCastTable,
  extractEpisodeGuide,
  ExtractError,
  extractSeasonTables,
  extractVoteTable,
  HtmlParserLive,
  PageSource,
  SeasonExtractedTables,
} from "../src/index.ts";

const FIXTURES_DIR = new URL("./fixtures", import.meta.url).pathname;

const readFixture = (
  kind: "cast" | "epguide" | "votetable",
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
              day: null,
              raw: "Runner-Up",
            },
          ],
          returnStatus: null,
          votesAgainst: 1,
        });

        // Footnote <sup> on Votes Against was removed from the DOM before reading text.
        expect(rows[5]?.page).toBe("Maya Lin");
        expect(rows[5]?.votesAgainst).toBe(0);
        expect(rows[5]?.finish).toEqual([
          {
            events: [{ kind: "sole_survivor" }],
            juryOrdinal: null,
            day: null,
            raw: "Sole Survivor",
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

  it.effect("fails loudly on unsupported Swap tribe phase column", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "swap-phase-unsupported.html");

      yield* expectExtractError(
        extractCastTable(html, castSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unsupported_shape",
          table: "cast",
          source: castSource,
          cellIncludes: "header",
        },
      );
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

  it.effect("fails loudly on unsupported <hr> multi-exit Finish cell", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("cast", "multi-exit-unsupported.html");

      yield* expectExtractError(
        extractCastTable(html, castSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unsupported_shape",
          table: "cast",
          source: castSource,
          cellIncludes: "Devon Park",
        },
      );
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
          },
          {
            number: 2,
            title: "Broken Compass",
            airDate: "May 8, 2025",
            kind: "regular",
            departures: [
              {
                names: ["Nadia"],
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
          },
          {
            number: 3,
            title: "High Water",
            airDate: "May 15, 2025",
            kind: "regular",
            departures: [
              {
                names: ["Owen"],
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
          },
          {
            number: 4,
            title: "Crestfall",
            airDate: "May 22, 2025",
            kind: "regular",
            departures: [
              {
                names: ["Tessa"],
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

  it.effect("fails loudly on unsupported Recap Episode row", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("epguide", "recap-unsupported.html");

      yield* expectExtractError(
        extractEpisodeGuide(html, epguideSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unsupported_shape",
          table: "epguide",
          source: epguideSource,
          cellIncludes: "ep 2",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unsupported Reunion row", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("epguide", "reunion-unsupported.html");

      yield* expectExtractError(
        extractEpisodeGuide(html, epguideSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unsupported_shape",
          table: "epguide",
          source: epguideSource,
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unsupported revote tally in episode guide", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("epguide", "revote-unsupported.html");

      yield* expectExtractError(
        extractEpisodeGuide(html, epguideSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unsupported_shape",
          table: "epguide",
          source: epguideSource,
          cellIncludes: "ep 1",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unsupported double-boot departure in episode guide", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("epguide", "double-boot-unsupported.html");

      yield* expectExtractError(
        extractEpisodeGuide(html, epguideSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unsupported_shape",
          table: "epguide",
          source: epguideSource,
        },
      );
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

  it.effect("fails loudly on unsupported Exiled column in episode guide", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("epguide", "exiled-unsupported.html");

      yield* expectExtractError(
        extractEpisodeGuide(html, epguideSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unsupported_shape",
          table: "epguide",
          source: epguideSource,
          cellIncludes: "header",
        },
      );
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
        expect(voteTable.voters[0]?.cells).toEqual([
          [{ kind: "vote", target: "Caleb", nullified: false, groupKey: "kestrel" }],
          [{ kind: "absent" }],
          [{ kind: "vote", target: "Owen", nullified: false, groupKey: "vespera" }],
          [{ kind: "vote", target: "Tessa", nullified: false, groupKey: "vespera" }],
          [{ kind: "jury_finalist" }],
          [{ kind: "jury_finalist" }],
        ]);

        // Tessa: italic None in ep 4 -> no_vote, jury vote -> Maya.
        expect(voteTable.voters[2]?.cells[3]).toEqual([{ kind: "no_vote" }]);
        expect(voteTable.voters[2]?.cells[4]).toEqual([
          { kind: "vote", target: "Maya", nullified: false, groupKey: "vespera" },
        ]);

        // Owen: struck-through <s>Maya</s> in ep 3 -> nullified: true, out in ep 4, jury vote -> Maya.
        expect(voteTable.voters[3]?.cells[2]).toEqual([
          { kind: "vote", target: "Maya", nullified: true, groupKey: "vespera" },
        ]);
        expect(voteTable.voters[3]?.cells[3]).toEqual([{ kind: "out" }]);

        // Nadia: Evacuated status in ep 2, out afterwards.
        expect(voteTable.voters[4]?.cells[1]).toEqual([{ kind: "status", status: "Evacuated" }]);
        expect(voteTable.voters[4]?.cells[2]).toEqual([{ kind: "out" }]);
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

  it.effect("fails loudly on unsupported Tie / revote round marker", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "tie-revote-unsupported.html");

      yield* expectExtractError(
        extractVoteTable(html, votetableSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unsupported_shape",
          table: "votetable",
          source: votetableSource,
          cellIncludes: "ep 1",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unsupported two-row voter", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "two-row-voter-unsupported.html");

      yield* expectExtractError(
        extractVoteTable(html, votetableSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unsupported_shape",
          table: "votetable",
          source: votetableSource,
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unsupported Swap phase in vote table", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "swap-phase-unsupported.html");

      yield* expectExtractError(
        extractVoteTable(html, votetableSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unsupported_shape",
          table: "votetable",
          source: votetableSource,
          cellIncludes: "ep 2",
        },
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails loudly on unsupported non-jury multi-column double-boot tally", () =>
    Effect.gen(function* () {
      const html = yield* readFixture("votetable", "double-boot-tally-unsupported.html");

      yield* expectExtractError(
        extractVoteTable(html, votetableSource).pipe(Effect.provide(TestLayer)),
        {
          kind: "unsupported_shape",
          table: "votetable",
          source: votetableSource,
          cellIncludes: "ep 3",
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
