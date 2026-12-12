import { AuthoredCastawaysFile, AuthoredSeasonFile, CalendarDate } from "@outwit/domain";
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Path, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import {
  Acknowledgement,
  AcknowledgementSubject,
  AliasSupplement,
  type AssembleSeasonInput,
  CastawayCorrectionPatch,
  CastawayFact,
  CastCorrectionPatch,
  CastRow,
  CastTribeCell,
  CastTribeCellValue,
  CorrectionOverride,
  decodeSeasonOverridesJson,
  EpguideCorrectionPatch,
  EpisodeDeparture,
  EpisodeRow,
  ExitKindSupplement,
  FinishBlock,
  FinishEvent,
  InfoboxCorrectionPatch,
  NullFieldSupplement,
  PageSource,
  runScraperCli,
  runSeasonPipeline,
  SeasonExtractedTables,
  SeasonInfobox,
  SeasonOverrides,
  VoteCell,
  VoteColumn,
  VotedOutCell,
  VoterRow,
  VoteTable,
  VoteTableCorrectionPatch,
} from "../src/index.ts";
import {
  handleMediaWikiApi,
  makeCastawayPage,
  makeCliTestEnv,
  makeFakeWikiState,
  makeTribecolorPage,
  runWithTestClock,
} from "./support/fake-wiki.ts";
import { withInfobox } from "./support/plain-season.ts";

const FIXTURES_DIR = new URL("./fixtures", import.meta.url).pathname;
const AuthoredCastawaysFromJson = Schema.fromJsonString(AuthoredCastawaysFile);
const AuthoredSeasonFromJson = Schema.fromJsonString(AuthoredSeasonFile);

const seasonSource = PageSource.make({ page: "Survivor: Crestfall", revId: 990001 });
const epguideSource = PageSource.make({ page: "Template:S99epguide", revId: 990002 });
const votetableSource = PageSource.make({ page: "Template:S99votetable", revId: 990003 });

const date = (iso: string): CalendarDate => CalendarDate.make(iso);

const makePlainSeasonInput = (overrides?: {
  readonly cast?: ReadonlyArray<CastRow> | undefined;
  readonly episodes?: ReadonlyArray<EpisodeRow> | undefined;
  readonly voteTable?: VoteTable | undefined;
  readonly seasonInfobox?: SeasonInfobox | undefined;
  readonly pageIdByTitle?: ReadonlyMap<string, number> | undefined;
  readonly castawaysByPageId?: ReadonlyMap<number, CastawayFact> | undefined;
  readonly seasonOverrides?: SeasonOverrides | undefined;
}): AssembleSeasonInput => {
  const cast: ReadonlyArray<CastRow> = overrides?.cast ?? [
    CastRow.make({
      row: 2,
      page: "Caleb Stone",
      name: "Caleb Stone",
      age: 42,
      hometown: "Portland, Oregon",
      occupation: "Carpenter",
      isReturnee: false,
      tribes: [
        CastTribeCell.make({
          phaseLabel: "Original",
          slug: "kestrel",
          name: "Kestrel",
          status: null,
        }),
        CastTribeCell.make({ phaseLabel: "Merged", slug: null, name: null, status: "out" }),
      ],
      finish: [
        FinishBlock.make({
          events: [FinishEvent.cases.voted_out.make({ ordinal: 1 })],
          juryOrdinal: null,
          day: 3,
          raw: "1st Voted Out / Day 3",
        }),
      ],
      returnStatus: null,
      votesAgainst: 2,
    }),
    CastRow.make({
      row: 3,
      page: "Nadia Reid",
      name: "Nadia Reid",
      age: 29,
      hometown: "Austin, Texas",
      occupation: "Nurse",
      isReturnee: false,
      tribes: [
        CastTribeCell.make({
          phaseLabel: "Original",
          slug: "osprey",
          name: "Osprey",
          status: null,
        }),
        CastTribeCell.make({ phaseLabel: "Merged", slug: null, name: null, status: "out" }),
      ],
      finish: [
        FinishBlock.make({
          events: [FinishEvent.cases.evacuated.make({})],
          juryOrdinal: null,
          day: 6,
          raw: "Evacuated / Day 6",
        }),
      ],
      returnStatus: null,
      votesAgainst: 0,
    }),
    CastRow.make({
      row: 4,
      page: "Owen Brooks",
      name: "Owen Brooks",
      age: 35,
      hometown: "Denver, Colorado",
      occupation: "Botanist",
      isReturnee: false,
      tribes: [
        CastTribeCell.make({
          phaseLabel: "Original",
          slug: "kestrel",
          name: "Kestrel",
          status: null,
        }),
        CastTribeCell.make({
          phaseLabel: "Merged",
          slug: "vespera",
          name: "Vespera",
          status: null,
        }),
      ],
      finish: [
        FinishBlock.make({
          events: [FinishEvent.cases.voted_out.make({ ordinal: 2 })],
          juryOrdinal: 1,
          day: 12,
          raw: "2nd Voted Out / 1st Jury Member / Day 12",
        }),
      ],
      returnStatus: null,
      votesAgainst: 4,
    }),
    CastRow.make({
      row: 5,
      page: "Tessa Cole",
      name: "Tessa Cole",
      age: 27,
      hometown: "Seattle, Washington",
      occupation: "Architect",
      isReturnee: false,
      tribes: [
        CastTribeCell.make({
          phaseLabel: "Original",
          slug: "osprey",
          name: "Osprey",
          status: null,
        }),
        CastTribeCell.make({
          phaseLabel: "Merged",
          slug: "vespera",
          name: "Vespera",
          status: null,
        }),
      ],
      finish: [
        FinishBlock.make({
          events: [FinishEvent.cases.voted_out.make({ ordinal: 3 })],
          juryOrdinal: 2,
          day: 15,
          raw: "3rd Voted Out / 2nd Jury Member / Day 15",
        }),
      ],
      returnStatus: null,
      votesAgainst: 2,
    }),
    CastRow.make({
      row: 6,
      page: "Devon Park",
      name: "Devon Park",
      age: 31,
      hometown: "Chicago, Illinois",
      occupation: null,
      isReturnee: true,
      tribes: [
        CastTribeCell.make({
          phaseLabel: "Original",
          slug: "osprey",
          name: "Osprey",
          status: null,
        }),
        CastTribeCell.make({
          phaseLabel: "Merged",
          slug: "vespera",
          name: "Vespera",
          status: null,
        }),
      ],
      finish: [
        FinishBlock.make({
          events: [FinishEvent.cases.runner_up.make({ place: 2 })],
          juryOrdinal: null,
          day: 16,
          raw: "Runner-Up / Day 16",
        }),
      ],
      returnStatus: null,
      votesAgainst: 0,
    }),
    CastRow.make({
      row: 7,
      page: "Maya Lin",
      name: "Maya Lin",
      age: 33,
      hometown: "Boston, Massachusetts",
      occupation: "Oceanographer",
      isReturnee: false,
      tribes: [
        CastTribeCell.make({
          phaseLabel: "Original",
          slug: "kestrel",
          name: "Kestrel",
          status: null,
        }),
        CastTribeCell.make({
          phaseLabel: "Merged",
          slug: "vespera",
          name: "Vespera",
          status: null,
        }),
      ],
      finish: [
        FinishBlock.make({
          events: [FinishEvent.cases.sole_survivor.make({})],
          juryOrdinal: null,
          day: 16,
          raw: "Sole Survivor / Day 16",
        }),
      ],
      returnStatus: null,
      votesAgainst: 1,
    }),
  ];

  const episodes: ReadonlyArray<EpisodeRow> = overrides?.episodes ?? [
    EpisodeRow.make({
      number: 1,
      title: "First Tide",
      airDate: "May 1, 2025",
      kind: "regular",
      departures: [
        EpisodeDeparture.make({
          names: ["Caleb"],
          pages: [null],
          rounds: ["2-1"],
          tribeKey: "kestrel",
          finish: [cast[0]!.finish[0]!],
        }),
      ],
      sideDepartures: [],
    }),
    EpisodeRow.make({
      number: 2,
      title: "Broken Compass",
      airDate: "May 8, 2025",
      kind: "regular",
      departures: [
        EpisodeDeparture.make({
          names: ["Nadia"],
          pages: [null],
          rounds: ["no vote"],
          tribeKey: "osprey",
          finish: [cast[1]!.finish[0]!],
        }),
      ],
      sideDepartures: [],
    }),
    EpisodeRow.make({
      number: 3,
      title: "High Water",
      airDate: "May 15, 2025",
      kind: "regular",
      departures: [
        EpisodeDeparture.make({
          names: ["Owen"],
          pages: [null],
          rounds: ["3-0"],
          tribeKey: "vespera",
          finish: [cast[2]!.finish[0]!],
        }),
      ],
      sideDepartures: [],
    }),
    EpisodeRow.make({
      number: 4,
      title: "Crestfall",
      airDate: "May 22, 2025",
      kind: "regular",
      departures: [
        EpisodeDeparture.make({
          names: ["Tessa"],
          pages: [null],
          rounds: ["2-1"],
          tribeKey: "vespera",
          finish: [cast[3]!.finish[0]!],
        }),
      ],
      sideDepartures: [],
    }),
  ];

  const voteTable: VoteTable =
    overrides?.voteTable ??
    VoteTable.make({
      columns: [
        VoteColumn.make({
          col: 2,
          phaseLabel: "Original Tribes",
          episode: 1,
          votedOut: VotedOutCell.make({
            text: "Caleb",
            page: "Caleb Stone",
            key: "kestrel",
            marker: false,
          }),
          tally: "2-1",
          tallyId: "3:2",
          isJury: false,
        }),
        VoteColumn.make({
          col: 3,
          phaseLabel: "Original Tribes",
          episode: 2,
          votedOut: VotedOutCell.make({
            text: "Nadia",
            page: "Nadia Reid",
            key: "osprey",
            marker: false,
          }),
          tally: "No vote",
          tallyId: "3:3",
          isJury: false,
        }),
        VoteColumn.make({
          col: 4,
          phaseLabel: "Merged Tribe",
          episode: 3,
          votedOut: VotedOutCell.make({
            text: "Owen",
            page: "Owen Brooks",
            key: "vespera",
            marker: false,
          }),
          tally: "3-0",
          tallyId: "3:4",
          isJury: false,
        }),
        VoteColumn.make({
          col: 5,
          phaseLabel: "Merged Tribe",
          episode: 4,
          votedOut: VotedOutCell.make({
            text: "Tessa",
            page: "Tessa Cole",
            key: "vespera",
            marker: false,
          }),
          tally: "2-1",
          tallyId: "3:5",
          isJury: false,
        }),
        VoteColumn.make({
          col: 6,
          phaseLabel: "Merged Tribe",
          episode: 4,
          votedOut: VotedOutCell.make({
            text: "Devon",
            page: "Devon Park",
            key: "vespera",
            marker: false,
          }),
          tally: "2-0",
          tallyId: "3:6",
          isJury: true,
        }),
        VoteColumn.make({
          col: 7,
          phaseLabel: "Merged Tribe",
          episode: 4,
          votedOut: VotedOutCell.make({
            text: "Maya",
            page: "Maya Lin",
            key: "vespera",
            marker: false,
          }),
          tally: "2-0",
          tallyId: "3:6",
          isJury: true,
        }),
      ],
      voters: [
        VoterRow.make({
          name: "Maya",
          page: null,
          rows: [4],
          cells: [
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Caleb", page: null }],
                nullified: false,
                groupKey: "kestrel",
              }),
            ],
            [VoteCell.cases.absent.make({})],
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Owen", page: null }],
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Tessa", page: null }],
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [VoteCell.cases.jury_finalist.make({})],
            [VoteCell.cases.jury_finalist.make({})],
          ],
        }),
        VoterRow.make({
          name: "Devon",
          page: null,
          rows: [5],
          cells: [
            [VoteCell.cases.absent.make({})],
            [VoteCell.cases.absent.make({})],
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Owen", page: null }],
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Tessa", page: null }],
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [VoteCell.cases.jury_finalist.make({})],
            [VoteCell.cases.jury_finalist.make({})],
          ],
        }),
        VoterRow.make({
          name: "Tessa",
          page: null,
          rows: [6],
          cells: [
            [VoteCell.cases.absent.make({})],
            [VoteCell.cases.absent.make({})],
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Owen", page: null }],
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [VoteCell.cases.no_vote.make({})],
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Maya", page: null }],
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Maya", page: null }],
                nullified: false,
                groupKey: "vespera",
              }),
            ],
          ],
        }),
        VoterRow.make({
          name: "Owen",
          page: null,
          rows: [7],
          cells: [
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Caleb", page: null }],
                nullified: false,
                groupKey: "kestrel",
              }),
            ],
            [VoteCell.cases.absent.make({})],
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Maya", page: null }],
                nullified: true,
                groupKey: "vespera",
              }),
            ],
            [VoteCell.cases.out.make({})],
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Maya", page: null }],
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Maya", page: null }],
                nullified: false,
                groupKey: "vespera",
              }),
            ],
          ],
        }),
        VoterRow.make({
          name: "Nadia",
          page: null,
          rows: [8],
          cells: [
            [VoteCell.cases.absent.make({})],
            [VoteCell.cases.status.make({ status: "Evacuated" })],
            [VoteCell.cases.out.make({})],
            [VoteCell.cases.out.make({})],
            [VoteCell.cases.out.make({})],
            [VoteCell.cases.out.make({})],
          ],
        }),
        VoterRow.make({
          name: "Caleb",
          page: null,
          rows: [9],
          cells: [
            [
              VoteCell.cases.vote.make({
                targets: [{ name: "Owen", page: null }],
                nullified: false,
                groupKey: "kestrel",
              }),
            ],
            [VoteCell.cases.out.make({})],
            [VoteCell.cases.out.make({})],
            [VoteCell.cases.out.make({})],
            [VoteCell.cases.out.make({})],
            [VoteCell.cases.out.make({})],
          ],
        }),
      ],
    });

  const castawaysByPageId =
    overrides?.castawaysByPageId ??
    new Map<number, CastawayFact>([
      [
        101,
        CastawayFact.make({
          wikiPageId: 101,
          name: "Caleb Stone",
          birthDate: date("1983-04-12"),
          revId: 1010,
        }),
      ],
      [
        102,
        CastawayFact.make({
          wikiPageId: 102,
          name: "Nadia Reid",
          birthDate: null,
          revId: 1020,
        }),
      ],
      [
        103,
        CastawayFact.make({
          wikiPageId: 103,
          name: "Owen Brooks",
          birthDate: date("1990-07-19"),
          revId: 1030,
        }),
      ],
      [
        104,
        CastawayFact.make({
          wikiPageId: 104,
          name: "Tessa Cole",
          birthDate: date("1998-01-25"),
          revId: 1040,
        }),
      ],
      [
        105,
        CastawayFact.make({
          wikiPageId: 105,
          name: "Devon Park",
          birthDate: date("1994-11-03"),
          revId: 1050,
        }),
      ],
      [
        106,
        CastawayFact.make({
          wikiPageId: 106,
          name: "Maya Lin",
          birthDate: date("1992-08-30"),
          revId: 1060,
        }),
      ],
    ]);

  const pageIdByTitle =
    overrides?.pageIdByTitle ??
    new Map<string, number>([
      ["Caleb Stone", 101],
      ["Nadia Reid", 102],
      ["Owen Brooks", 103],
      ["Tessa Cole", 104],
      ["Devon Park", 105],
      ["Maya Lin", 106],
    ]);

  const tribeColors = new Map<string, string>([
    ["kestrel", "#C04020"],
    ["osprey", "#2060A0"],
    ["vespera", "#503080"],
  ]);

  const seasonInfobox =
    overrides?.seasonInfobox ??
    SeasonInfobox.make({
      location: "Coral Atoll, Veridia",
      filmingStart: date("2025-03-01"),
      filmingEnd: date("2025-03-16"),
      premiereDate: date("2025-05-01"),
      finaleDate: date("2025-05-22"),
      dayCount: 16,
      survivors: cast.length,
      episodes: episodes.length,
    });

  const tables = SeasonExtractedTables.make({
    season: 99,
    pages: {
      season: seasonSource,
      epguide: epguideSource,
      votetable: votetableSource,
    },
    cast,
    episodes,
    postGameBroadcasts: 0,
    unairedEpisodes: [],
    voteTable,
  });

  return {
    tables,
    seasonInfobox,
    pageIdByTitle,
    castawaysByPageId,
    tribeColors,
    overrides: overrides?.seasonOverrides,
  };
};

describe("Overrides file Schema decoding", () => {
  it("decodes valid Corrections, Supplements, and Acknowledgements with source keys", () => {
    const raw = JSON.stringify({
      overrides: [
        {
          kind: "correction",
          revision: 990001,
          reason: "CBS bio lists age 43.",
          patch: {
            table: "cast",
            wikiPageId: 101,
            field: "age",
            expected: 42,
            value: 43,
          },
        },
        {
          kind: "correction",
          revision: 990003,
          reason: "Broadcast footage shows Maya voted for Caleb.",
          patch: {
            table: "votetable",
            episode: 1,
            ordinal: 1,
            voterWikiPageId: 106,
            field: "cell",
            expected: { kind: "absent" },
            value: {
              kind: "vote",
              targets: [{ name: "Caleb", page: null }],
              nullified: false,
              groupKey: "kestrel",
            },
          },
        },
        {
          kind: "alias",
          revision: 990003,
          reason: "Vote table uses nickname 'Bucky' for Caleb Stone.",
          shortName: "Bucky",
          wikiPageId: 101,
        },
        {
          kind: "exitKind",
          revision: 990001,
          reason: "Lost fire-making tiebreaker per broadcast.",
          wikiPageId: 102,
          episode: 2,
          exitKind: "fire_making",
        },
        {
          kind: "nullField",
          revision: 1010,
          reason: "Removed at the Castaway's request.",
          wikiPageId: 101,
          field: "birthDate",
        },
      ],
      acknowledgements: [
        {
          check: "cast_finish_vs_exits",
          subject: { kind: "castaway", wikiPageId: 102 },
          ours: "medevac",
          other: "Switched",
          revision: 990001,
          reason: "Verified against broadcast; our Exit kind stands.",
        },
        {
          check: "council_ballots",
          subject: { kind: "tribalCouncil", episode: 1, ordinal: 1 },
          ours: 3,
          other: 2,
          revision: 990003,
          reason: "survivoR omits nullified ballot.",
        },
        {
          check: "season_day_count",
          subject: { kind: "season" },
          ours: 16,
          other: 15,
          revision: 990001,
          reason: "Day count verified.",
        },
      ],
    });

    const decoded = decodeSeasonOverridesJson(raw);

    expect(Result.isSuccess(decoded)).toBe(true);

    if (Result.isSuccess(decoded)) {
      expect(decoded.success.overrides).toHaveLength(5);
      expect(decoded.success.acknowledgements).toHaveLength(3);
    }
  });

  it("rejects unknown keys at top level, inside entries, inside patches, and inside nested cells", () => {
    const cases: ReadonlyArray<string> = [
      // Unknown top-level key
      JSON.stringify({ overrides: [], extraKey: true }),
      // Unknown override kind
      JSON.stringify({
        overrides: [{ kind: "unknownKind", revision: 1, reason: "test" }],
      }),
      // Unknown key inside Supplement
      JSON.stringify({
        overrides: [
          {
            kind: "alias",
            shortName: "Bucky",
            wikiPageId: 101,
            revision: 1,
            reason: "test",
            castawayId: "cst_01ARZ3NDEKTSV4RRFFQ69G5FAV",
          },
        ],
      }),
      // Unknown key inside Correction patch (e.g. row position)
      JSON.stringify({
        overrides: [
          {
            kind: "correction",
            revision: 1,
            reason: "test",
            patch: {
              table: "cast",
              wikiPageId: 101,
              row: 2,
              field: "age",
              expected: 42,
              value: 43,
            },
          },
        ],
      }),
      // Unknown key inside nested VoteCell
      JSON.stringify({
        overrides: [
          {
            kind: "correction",
            revision: 1,
            reason: "test",
            patch: {
              table: "votetable",
              episode: 1,
              ordinal: 1,
              voterWikiPageId: 106,
              field: "cell",
              expected: { kind: "absent", unexpected: 1 },
              value: { kind: "no_vote" },
            },
          },
        ],
      }),
      // Unknown key inside Acknowledgement and its subject
      JSON.stringify({
        acknowledgements: [
          {
            check: "cast_finish_vs_exits",
            subject: { kind: "castaway", wikiPageId: 101, appearanceId: "apr_123" },
            ours: "a",
            other: "b",
            revision: 1,
            reason: "test",
          },
        ],
      }),
    ];

    for (const raw of cases) {
      expect(Result.isFailure(decodeSeasonOverridesJson(raw))).toBe(true);
    }
  });

  it("requires non-empty reason and positive integer revision on every entry", () => {
    const missingMetaCases: ReadonlyArray<string> = [
      // Missing reason on Correction
      JSON.stringify({
        overrides: [
          {
            kind: "correction",
            revision: 10,
            patch: { table: "infobox", field: "dayCount", expected: 15, value: 16 },
          },
        ],
      }),
      // Empty reason on Supplement
      JSON.stringify({
        overrides: [
          { kind: "alias", shortName: "Bucky", wikiPageId: 101, revision: 10, reason: "" },
        ],
      }),
      // Missing revision on Supplement
      JSON.stringify({
        overrides: [
          { kind: "nullField", wikiPageId: 101, field: "birthDate", reason: "Removed at request" },
        ],
      }),
      // Non-positive revision on Acknowledgement
      JSON.stringify({
        acknowledgements: [
          {
            check: "day_count",
            subject: { kind: "season" },
            ours: 16,
            other: 15,
            revision: 0,
            reason: "Verified.",
          },
        ],
      }),
    ];

    for (const raw of missingMetaCases) {
      expect(Result.isFailure(decodeSeasonOverridesJson(raw))).toBe(true);
    }
  });
});

describe("Corrections at the Season pipeline seam (Seam 2)", () => {
  it.effect(
    "patches extracted fields across cast, epguide, votetable (incl. filling absent ballot & juryCell), infobox, and castaway regardless of revision bump",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Break several extracted fields:
        // 1. Maya's Episode 1 ballot is missing ("absent" instead of voting for Caleb).
        // 2. Tessa's Jury Vote is wrong ("Devon" instead of "Maya"), which would fail FTC validation.
        // 3. Episode 2 airDate is wrong.
        // 4. Season infobox dayCount is wrong (15 instead of 16).
        // 5. Caleb's age is wrong (40 instead of 42) and original tribe slug/name wrong.
        // 6. Caleb's castaway birthDate is off by a day.
        const brokenCast = base.tables.cast.map((row) =>
          row.page === "Caleb Stone"
            ? CastRow.make({
                ...row,
                age: 40,
                tribes: [
                  CastTribeCell.make({
                    phaseLabel: "Original",
                    slug: "osprey",
                    name: "Osprey",
                    status: null,
                  }),
                  row.tribes[1]!,
                ],
                finish: [
                  FinishBlock.make({
                    events: [FinishEvent.cases.voted_out.make({ ordinal: 1 })],
                    juryOrdinal: null,
                    day: 4,
                    raw: "1st Voted Out / Day 4",
                  }),
                ],
              })
            : row,
        );

        const brokenEpisodes = base.tables.episodes.map((ep) =>
          ep.number === 2 ? EpisodeRow.make({ ...ep, airDate: "May 9, 2025" }) : ep,
        );

        const brokenVoters = base.tables.voteTable.voters.map((voter) => {
          if (voter.name === "Maya") {
            return VoterRow.make({
              ...voter,
              cells: voter.cells.map((slot, idx) =>
                idx === 0 ? [VoteCell.cases.absent.make({})] : slot,
              ),
            });
          }

          if (voter.name === "Tessa") {
            return VoterRow.make({
              ...voter,
              cells: voter.cells.map((slot, idx) =>
                idx >= 4
                  ? [
                      VoteCell.cases.vote.make({
                        targets: [{ name: "Devon", page: null }],
                        nullified: false,
                        groupKey: "vespera",
                      }),
                    ]
                  : slot,
              ),
            });
          }

          return voter;
        });

        const brokenCastaways = new Map(base.castawaysByPageId);

        brokenCastaways.set(
          101,
          CastawayFact.make({
            wikiPageId: 101,
            name: "Caleb Stone",
            birthDate: date("1983-04-13"),
            revId: 1010,
          }),
        );

        const brokenInfobox = SeasonInfobox.make({
          location: base.seasonInfobox.location,
          filmingStart: base.seasonInfobox.filmingStart,
          filmingEnd: base.seasonInfobox.filmingEnd,
          premiereDate: base.seasonInfobox.premiereDate,
          finaleDate: base.seasonInfobox.finaleDate,
          dayCount: 15,
          survivors: base.seasonInfobox.survivors,
          episodes: base.seasonInfobox.episodes,
        });

        // All Corrections carry an older context `revision` (e.g. 500001) to prove a revision bump
        // alone never invalidates an override while the extracted value still matches `expected`.
        const seasonOverrides = SeasonOverrides.make({
          overrides: [
            CorrectionOverride.make({
              revision: 500001,
              reason: "CBS bio confirms Caleb was 42.",
              patch: CastCorrectionPatch.cases.age.make({
                wikiPageId: 101,
                expected: 40,
                value: 42,
              }),
            }),
            CorrectionOverride.make({
              revision: 500001,
              reason: "Caleb started on Kestrel, not Osprey.",
              patch: CastCorrectionPatch.cases.tribe.make({
                wikiPageId: 101,
                phaseLabel: "Original",
                expected: CastTribeCellValue.make({
                  slug: "osprey",
                  name: "Osprey",
                  status: null,
                }),
                value: CastTribeCellValue.make({
                  slug: "kestrel",
                  name: "Kestrel",
                  status: null,
                }),
              }),
            }),
            CorrectionOverride.make({
              revision: 500001,
              reason: "Caleb was voted out on Day 3, not Day 4.",
              patch: CastCorrectionPatch.cases.finish.make({
                wikiPageId: 101,
                expected: [
                  FinishBlock.make({
                    events: [FinishEvent.cases.voted_out.make({ ordinal: 1 })],
                    juryOrdinal: null,
                    day: 4,
                    raw: "1st Voted Out / Day 4",
                  }),
                ],
                value: [
                  FinishBlock.make({
                    events: [FinishEvent.cases.voted_out.make({ ordinal: 1 })],
                    juryOrdinal: null,
                    day: 3,
                    raw: "1st Voted Out / Day 3",
                  }),
                ],
              }),
            }),
            CorrectionOverride.make({
              revision: 500002,
              reason: "Episode 2 aired May 8, 2025.",
              patch: EpguideCorrectionPatch.cases.airDate.make({
                episode: 2,
                expected: "May 9, 2025",
                value: "May 8, 2025",
              }),
            }),
            CorrectionOverride.make({
              revision: 500003,
              reason: "Maya's Episode 1 ballot was omitted from the table; broadcast shows Caleb.",
              patch: VoteTableCorrectionPatch.cases.cell.make({
                episode: 1,
                ordinal: 1,
                voterWikiPageId: 106,
                expected: VoteCell.cases.absent.make({}),
                value: VoteCell.cases.vote.make({
                  targets: [{ name: "Caleb", page: null }],
                  nullified: false,
                  groupKey: "kestrel",
                }),
              }),
            }),
            CorrectionOverride.make({
              revision: 500003,
              reason: "Tessa voted for Maya at Final Tribal Council.",
              patch: VoteTableCorrectionPatch.cases.juryCell.make({
                voterWikiPageId: 104,
                expected: VoteCell.cases.vote.make({
                  targets: [{ name: "Devon", page: null }],
                  nullified: false,
                  groupKey: "vespera",
                }),
                value: VoteCell.cases.vote.make({
                  targets: [{ name: "Maya", page: null }],
                  nullified: false,
                  groupKey: "vespera",
                }),
              }),
            }),
            CorrectionOverride.make({
              revision: 500001,
              reason: "Season ran 16 days.",
              patch: InfoboxCorrectionPatch.cases.dayCount.make({
                expected: 15,
                value: 16,
              }),
            }),
            CorrectionOverride.make({
              revision: 900,
              reason: "Birth date day off by one on wiki page.",
              patch: CastawayCorrectionPatch.make({
                wikiPageId: 101,
                expected: date("1983-04-13"),
                value: date("1983-04-12"),
              }),
            }),
          ],
          acknowledgements: [],
        });

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: brokenCast,
            episodes: brokenEpisodes,
            voteTable: VoteTable.make({
              columns: base.tables.voteTable.columns,
              voters: brokenVoters,
            }),
            castawaysByPageId: brokenCastaways,
            seasonInfobox: brokenInfobox,
            seasonOverrides,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status !== "published") {
          return;
        }

        const caleb = result.castaways.find((c) => c.wikiPageId === 101);
        const calebApr = result.season.appearances.find((a) => a.castawayId === caleb?.id);
        const kestrel = result.season.tribes.find((t) => t.name === "Kestrel");

        const calebMembership = result.season.tribeMemberships.find(
          (m) => m.appearanceId === calebApr?.id,
        );

        expect(caleb?.birthDate).toBe("1983-04-12");
        expect(calebApr?.age).toBe(42);
        expect(calebMembership?.tribeId).toBe(kestrel?.id);
        expect(result.season.exits[0]?.day).toBe(3);
        expect(result.season.episodes[1]?.airDate).toBe("2025-05-08");
        expect(result.season.tribalCouncils[0]?.votes).toHaveLength(3);
        expect(result.season.dayCount).toBe(16);
        expect(result.season.finalTribalCouncil?.juryVotes).toHaveLength(2);
      }),
  );

  it.effect(
    "fails the Season when a Correction is stale (source changed), redundant (already shows replacement), or unmatched",
    () =>
      Effect.gen(function* () {
        // 1. Source no longer shows expected value (stale).
        const staleResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                CorrectionOverride.make({
                  revision: 990001,
                  reason: "Expected 40, but wiki actually has 42.",
                  patch: CastCorrectionPatch.cases.age.make({
                    wikiPageId: 101,
                    expected: 40,
                    value: 43,
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(staleResult.status).toBe("blocked");

        if (staleResult.status === "blocked") {
          expect(staleResult.issues).toHaveLength(1);

          const issue = staleResult.issues[0];

          expect(issue.kind).toBe("source");

          if (issue.kind === "source") {
            expect(issue.stage).toBe("override");
            expect(issue.errorKind).toBe("override_stale");
            expect(issue.page).toBe(seasonSource.page);
            expect(issue.revId).toBe(seasonSource.revId);
            expect(issue.cell).toBe("correction:cast:wikiPageId=101:age");
          }
        }

        // 2. Source already shows replacement value (redundant, e.g. wiki editor fixed it).
        const redundantResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                CorrectionOverride.make({
                  revision: 800001,
                  reason: "Wiki already updated to 42.",
                  patch: CastCorrectionPatch.cases.age.make({
                    wikiPageId: 101,
                    expected: 40,
                    value: 42,
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(redundantResult.status).toBe("blocked");

        if (redundantResult.status === "blocked") {
          const issue = redundantResult.issues[0];

          expect(issue.kind).toBe("source");

          if (issue.kind === "source") {
            expect(issue.stage).toBe("override");
            expect(issue.errorKind).toBe("override_redundant");
            expect(issue.page).toBe(seasonSource.page);
            expect(issue.revId).toBe(seasonSource.revId);
            expect(issue.cell).toBe("correction:cast:wikiPageId=101:age");
          }
        }

        // 2b. Degenerate Correction where expected === value still fails as redundant.
        const degenerateResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                CorrectionOverride.make({
                  revision: 990001,
                  reason: "No-op correction.",
                  patch: CastCorrectionPatch.cases.age.make({
                    wikiPageId: 101,
                    expected: 42,
                    value: 42,
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(degenerateResult.status).toBe("blocked");

        if (degenerateResult.status === "blocked") {
          expect(
            degenerateResult.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "override" &&
                issue.errorKind === "override_redundant",
            ),
          ).toBe(true);
        }

        // 3. Labels/keys match nothing across cast, epguide, and votetable.
        const unmatchedResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                CorrectionOverride.make({
                  revision: 990001,
                  reason: "Unknown castaway.",
                  patch: CastCorrectionPatch.cases.age.make({
                    wikiPageId: 9999,
                    expected: 40,
                    value: 41,
                  }),
                }),
                CorrectionOverride.make({
                  revision: 990001,
                  reason: "Unknown phase label.",
                  patch: CastCorrectionPatch.cases.tribe.make({
                    wikiPageId: 101,
                    phaseLabel: "Switched",
                    expected: CastTribeCellValue.make({
                      slug: "kestrel",
                      name: "Kestrel",
                      status: null,
                    }),
                    value: CastTribeCellValue.make({
                      slug: "osprey",
                      name: "Osprey",
                      status: null,
                    }),
                  }),
                }),
                CorrectionOverride.make({
                  revision: 990002,
                  reason: "Unknown episode.",
                  patch: EpguideCorrectionPatch.cases.title.make({
                    episode: 99,
                    expected: "Old",
                    value: "New",
                  }),
                }),
                CorrectionOverride.make({
                  revision: 990003,
                  reason: "Unknown council ordinal.",
                  patch: VoteTableCorrectionPatch.cases.tally.make({
                    episode: 1,
                    ordinal: 2,
                    expected: "2-1",
                    value: "3-0",
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(unmatchedResult.status).toBe("blocked");

        if (unmatchedResult.status === "blocked") {
          expect(unmatchedResult.issues).toHaveLength(4);
          expect(
            unmatchedResult.issues.every(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "override" &&
                issue.errorKind === "override_unmatched",
            ),
          ).toBe(true);
        }
      }),
  );

  it.effect(
    "validates Correction expected against original extracted values and rejects chained or duplicate Corrections on the same logical field",
    () =>
      Effect.gen(function* () {
        // 1. Chained Corrections: source age is 42; 42 -> 43 then 43 -> 44 must fail rather than publish 44.
        const chained = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                CorrectionOverride.make({
                  revision: 990001,
                  reason: "First age patch.",
                  patch: CastCorrectionPatch.cases.age.make({
                    wikiPageId: 101,
                    expected: 42,
                    value: 43,
                  }),
                }),
                CorrectionOverride.make({
                  revision: 990001,
                  reason: "Chained age patch against patched value instead of source.",
                  patch: CastCorrectionPatch.cases.age.make({
                    wikiPageId: 101,
                    expected: 43,
                    value: 44,
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(chained.status).toBe("blocked");

        if (chained.status === "blocked") {
          expect(
            chained.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_stale" &&
                i.cell === "correction:cast:wikiPageId=101:age",
            ),
          ).toBe(true);
          expect(
            chained.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_conflict" &&
                i.cell === "correction:cast:wikiPageId=101:age",
            ),
          ).toBe(true);
        }

        // 2. Two Corrections with the original expected writing the same logical field -> override_conflict.
        const duplicate = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                CorrectionOverride.make({
                  revision: 990001,
                  reason: "First age patch.",
                  patch: CastCorrectionPatch.cases.age.make({
                    wikiPageId: 101,
                    expected: 42,
                    value: 43,
                  }),
                }),
                CorrectionOverride.make({
                  revision: 990001,
                  reason: "Second age patch on same field.",
                  patch: CastCorrectionPatch.cases.age.make({
                    wikiPageId: 101,
                    expected: 42,
                    value: 44,
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(duplicate.status).toBe("blocked");

        if (duplicate.status === "blocked") {
          expect(
            duplicate.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_conflict" &&
                i.cell === "correction:cast:wikiPageId=101:age",
            ),
          ).toBe(true);
        }

        // 3. Duplicate vote-table cell Corrections targeting ballot 1 (omitted vs explicit ballotOrdinal: 1).
        const duplicateBallot = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                CorrectionOverride.make({
                  revision: 990003,
                  reason: "First ballot patch (default ordinal 1).",
                  patch: VoteTableCorrectionPatch.cases.cell.make({
                    episode: 1,
                    ordinal: 1,
                    voterWikiPageId: 106,
                    expected: VoteCell.cases.vote.make({
                      targets: [{ name: "Caleb", page: null }],
                      nullified: false,
                      groupKey: "kestrel",
                    }),
                    value: VoteCell.cases.vote.make({
                      targets: [{ name: "Owen", page: null }],
                      nullified: false,
                      groupKey: "kestrel",
                    }),
                  }),
                }),
                CorrectionOverride.make({
                  revision: 990003,
                  reason: "Second ballot patch (explicit ballotOrdinal 1).",
                  patch: VoteTableCorrectionPatch.cases.cell.make({
                    episode: 1,
                    ordinal: 1,
                    voterWikiPageId: 106,
                    ballotOrdinal: 1,
                    expected: VoteCell.cases.vote.make({
                      targets: [{ name: "Caleb", page: null }],
                      nullified: false,
                      groupKey: "kestrel",
                    }),
                    value: VoteCell.cases.no_vote.make({}),
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(duplicateBallot.status).toBe("blocked");

        if (duplicateBallot.status === "blocked") {
          expect(
            duplicateBallot.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_conflict",
            ),
          ).toBe(true);
        }
      }),
  );

  it.effect(
    "corrects a vote column labelled with the preceding recap before assigning the council and Exit",
    () =>
      Effect.gen(function* () {
        const { tables, seasonInfobox } = makePlainSeasonInput();
        const { episodes, voteTable } = tables;

        const input = makePlainSeasonInput({
          seasonInfobox: withInfobox(seasonInfobox, { episodes: 5 }),
          episodes: [
            ...episodes.slice(0, 2),
            EpisodeRow.make({
              number: 3,
              kind: "recap",
              title: "A Closer Look",
              airDate: "May 12, 2025",
              departures: [],
              sideDepartures: [],
            }),
            ...episodes.slice(2).map((ep) => EpisodeRow.make({ ...ep, number: ep.number + 1 })),
          ],
          voteTable: VoteTable.make({
            ...voteTable,
            columns: voteTable.columns.map((col) =>
              col.episode === 4 ? VoteColumn.make({ ...col, episode: 5 }) : col,
            ),
          }),
          seasonOverrides: SeasonOverrides.make({
            overrides: [
              CorrectionOverride.make({
                revision: votetableSource.revId,
                reason: "The guide places Owen's Exit in Episode 4. Episode 3 is a recap.",
                patch: VoteTableCorrectionPatch.cases.episode.make({
                  episode: 3,
                  ordinal: 1,
                  expected: 3,
                  value: 4,
                }),
              }),
            ],
            acknowledgements: [],
          }),
        });

        const result = yield* runSeasonPipeline(input).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(result.status).toBe("published");

        if (result.status === "published") {
          const { episodes: aired, tribalCouncils, exits } = result.season;

          expect(tribalCouncils[1]?.episodeId).toBe(aired[3]?.id);
          expect(exits[2]?.episodeId).toBe(aired[3]?.id);
        }
      }),
  );

  it.effect(
    "uses the same Tribal Council classification for override lookup and assembly so No vote columns do not receive or shift council ordinals",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // 1. Episode 2 has only Nadia's "No vote" evacuation column and zero Tribal Councils:
        //    (episode: 2, ordinal: 1) must fail as override_unmatched.
        const noCouncilEp = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                CorrectionOverride.make({
                  revision: 990003,
                  reason: "Attempt to address non-council No vote column as council ordinal 1.",
                  patch: VoteTableCorrectionPatch.cases.tally.make({
                    episode: 2,
                    ordinal: 1,
                    expected: "No vote",
                    value: "No vote (evac)",
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(noCouncilEp.status).toBe("blocked");

        if (noCouncilEp.status === "blocked") {
          expect(
            noCouncilEp.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_unmatched" &&
                i.cell === "correction:votetable:ep=2,ord=1:tally",
            ),
          ).toBe(true);
        }

        // 2. Place Nadia's "No vote" evacuation column (Day 2) in Episode 1 BEFORE Caleb's real "2-1"
        //    Tribal Council (Day 3) in Episode 1. The real Tribal Council must still have key (ep=1, ord=1),
        //    not shifted to (ep=1, ord=2).
        const reorderedCast = base.tables.cast.map((row) =>
          row.page === "Nadia Reid"
            ? CastRow.make({
                ...row,
                finish: [
                  FinishBlock.make({
                    events: [FinishEvent.cases.evacuated.make({})],
                    juryOrdinal: null,
                    day: 2,
                    raw: "Evacuated / Day 2",
                  }),
                ],
              })
            : row,
        );

        const reorderedColumns = [
          VoteColumn.make({
            ...base.tables.voteTable.columns[1]!,
            col: 2,
            episode: 1,
            tallyId: "3:2",
          }),
          VoteColumn.make({
            ...base.tables.voteTable.columns[0]!,
            col: 3,
            episode: 1,
            tallyId: "3:3",
          }),
          ...base.tables.voteTable.columns.slice(2),
        ];

        const reorderedVoters = base.tables.voteTable.voters.map((voter) => {
          const swappedCells = [voter.cells[1]!, voter.cells[0]!, ...voter.cells.slice(2)];

          if (voter.name === "Maya") {
            // Drop Maya's ballot in the real Episode 1 council (now index 1) so the Correction fills it.
            swappedCells[1] = [VoteCell.cases.absent.make({})];
          } else if (voter.name === "Caleb") {
            // Caleb is still in the game during Nadia's Ep 1 evacuation before being voted out in col 3.
            swappedCells[0] = [VoteCell.cases.absent.make({})];
          } else if (voter.name === "Nadia") {
            // Nadia is already out by the time Caleb's Ep 1 Tribal Council happens.
            swappedCells[1] = [VoteCell.cases.out.make({})];
          }

          return VoterRow.make({ ...voter, cells: swappedCells });
        });

        const reorderedEpisodes = base.tables.episodes.map((ep) => {
          if (ep.number === 1) {
            return EpisodeRow.make({
              ...ep,
              departures: [...base.tables.episodes[1]!.departures, ...ep.departures],
            });
          }

          if (ep.number === 2) {
            return EpisodeRow.make({
              ...ep,
              departures: [],
            });
          }

          return ep;
        });

        const fixedCouncil = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: reorderedCast,
            episodes: reorderedEpisodes,
            voteTable: VoteTable.make({ columns: reorderedColumns, voters: reorderedVoters }),
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                CorrectionOverride.make({
                  revision: 990003,
                  reason:
                    "Fill Maya's ballot at Episode 1's single real Tribal Council (ordinal 1).",
                  patch: VoteTableCorrectionPatch.cases.cell.make({
                    episode: 1,
                    ordinal: 1,
                    voterWikiPageId: 106,
                    expected: VoteCell.cases.absent.make({}),
                    value: VoteCell.cases.vote.make({
                      targets: [{ name: "Caleb", page: null }],
                      nullified: false,
                      groupKey: "kestrel",
                    }),
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(fixedCouncil.status).toBe("published");

        if (fixedCouncil.status === "published") {
          expect(fixedCouncil.season.tribalCouncils[0]?.votes).toHaveLength(3);
        }

        // Targeting (ep=1, ord=2) must fail as override_unmatched because Episode 1 has only 1 council.
        const shiftedOrdinal = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: reorderedCast,
            voteTable: VoteTable.make({ columns: reorderedColumns, voters: reorderedVoters }),
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                CorrectionOverride.make({
                  revision: 990003,
                  reason: "Wrongly shifted ordinal 2 for Episode 1's only Tribal Council.",
                  patch: VoteTableCorrectionPatch.cases.cell.make({
                    episode: 1,
                    ordinal: 2,
                    voterWikiPageId: 106,
                    expected: VoteCell.cases.absent.make({}),
                    value: VoteCell.cases.vote.make({
                      targets: [{ name: "Caleb", page: null }],
                      nullified: false,
                      groupKey: "kestrel",
                    }),
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(shiftedOrdinal.status).toBe("blocked");

        if (shiftedOrdinal.status === "blocked") {
          expect(
            shiftedOrdinal.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_unmatched" &&
                i.cell === "correction:votetable:ep=1,ord=2:voter=106:cell",
            ),
          ).toBe(true);
        }
      }),
  );
});

describe("Supplements at the Season pipeline seam (Seam 2)", () => {
  it.effect(
    "resolves an ambiguous Eliminated departure with an exitKind Supplement and fails when tables supply the kind or when unused",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Make both Nadia's cast Finish and vote-table status ambiguous ("Eliminated").
        const ambiguousCast = base.tables.cast.map((row) =>
          row.page === "Nadia Reid"
            ? CastRow.make({
                ...row,
                finish: [
                  FinishBlock.make({
                    events: [FinishEvent.cases.eliminated.make({ ordinal: 1 })],
                    juryOrdinal: null,
                    day: 6,
                    raw: "1st Eliminated / Day 6",
                  }),
                ],
              })
            : row,
        );

        const ambiguousVoters = base.tables.voteTable.voters.map((voter) =>
          voter.name === "Nadia"
            ? VoterRow.make({
                ...voter,
                cells: voter.cells.map((slot, idx) =>
                  idx === 1 ? [VoteCell.cases.status.make({ status: "Eliminated" })] : slot,
                ),
              })
            : voter,
        );

        const resolved = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: ambiguousCast,
            voteTable: VoteTable.make({
              columns: base.tables.voteTable.columns,
              voters: ambiguousVoters,
            }),
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 102,
                  episode: 2,
                  exitKind: "coin_flip",
                  revision: 700001,
                  reason: "Departed via coin flip per episode broadcast.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(resolved.status).toBe("published");

        if (resolved.status === "published") {
          const nadia = resolved.castaways.find((c) => c.wikiPageId === 102)!;
          const nadiaApr = resolved.season.appearances.find((a) => a.castawayId === nadia.id)!;
          const nadiaExit = resolved.season.exits.find((e) => e.appearanceId === nadiaApr.id);

          expect(nadiaExit?.kind).toBe("coin_flip");
        }

        // Agreeing table fact: Nadia's Finish already says "Evacuated" (medevac) -> fails as redundant.
        const agreeing = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 102,
                  episode: 2,
                  exitKind: "medevac",
                  revision: 990001,
                  reason: "Now redundant because wiki says Evacuated.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(agreeing.status).toBe("blocked");

        if (agreeing.status === "blocked") {
          expect(
            agreeing.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_redundant" &&
                i.cell === "supplement:exitKind:wikiPageId=102:ep=2",
            ),
          ).toBe(true);
        }

        // Conflicting table fact: Nadia's Finish says "Evacuated" while supplement says "quit" -> fails as conflict.
        const conflicting = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 102,
                  episode: 2,
                  exitKind: "quit",
                  revision: 990001,
                  reason: "Conflicts with Evacuated in cast table.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(conflicting.status).toBe("blocked");

        if (conflicting.status === "blocked") {
          expect(
            conflicting.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_conflict",
            ),
          ).toBe(true);
        }

        // Unused exitKind (Maya is the Winner and never exits).
        const unused = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 106,
                  episode: 4,
                  exitKind: "fire_making",
                  revision: 990001,
                  reason: "Never consumed because Maya did not exit.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(unused.status).toBe("blocked");

        if (unused.status === "blocked") {
          expect(
            unused.issues.some(
              (i) =>
                i.kind === "source" && i.stage === "override" && i.errorKind === "override_unused",
            ),
          ).toBe(true);
        }
      }),
  );

  it.effect(
    "fails exitKind Supplement as redundant or conflicting with vote-table page and revision when vote table gives an explicit status",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Cast Finish is ambiguous ("1st Eliminated / Day 6"), while the vote table explicitly
        // states "Evacuated" (medevac).
        const ambiguousCast = base.tables.cast.map((row) =>
          row.page === "Nadia Reid"
            ? CastRow.make({
                ...row,
                finish: [
                  FinishBlock.make({
                    events: [FinishEvent.cases.eliminated.make({ ordinal: 1 })],
                    juryOrdinal: null,
                    day: 6,
                    raw: "1st Eliminated / Day 6",
                  }),
                ],
              })
            : row,
        );

        // 1. Supplement naming the same kind ("medevac") -> override_redundant citing vote table.
        const redundant = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: ambiguousCast,
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 102,
                  episode: 2,
                  exitKind: "medevac",
                  revision: 990003,
                  reason: "Vote table already says Evacuated.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(redundant.status).toBe("blocked");

        if (redundant.status === "blocked") {
          const issue = redundant.issues.find(
            (i) =>
              i.kind === "source" &&
              i.stage === "override" &&
              i.errorKind === "override_redundant" &&
              i.cell === "supplement:exitKind:wikiPageId=102:ep=2",
          );

          expect(issue).toBeDefined();

          if (issue?.kind === "source") {
            expect(issue.page).toBe(votetableSource.page);
            expect(issue.revId).toBe(votetableSource.revId);
          }
        }

        // 2. Supplement naming a different kind ("coin_flip") -> override_conflict citing vote table.
        const conflicting = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: ambiguousCast,
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 102,
                  episode: 2,
                  exitKind: "coin_flip",
                  revision: 990003,
                  reason: "Conflicts with Evacuated in vote table.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(conflicting.status).toBe("blocked");

        if (conflicting.status === "blocked") {
          const issue = conflicting.issues.find(
            (i) =>
              i.kind === "source" &&
              i.stage === "override" &&
              i.errorKind === "override_conflict" &&
              i.cell === "supplement:exitKind:wikiPageId=102:ep=2",
          );

          expect(issue).toBeDefined();

          if (issue?.kind === "source") {
            expect(issue.page).toBe(votetableSource.page);
            expect(issue.revId).toBe(votetableSource.revId);
          }
        }

        // 3. With no Supplement, the explicit vote-table status supplies "medevac"; acknowledging
        //    the cast-Finish ("1st Eliminated") vs vote-table ("Evacuated") mismatch lets it publish.
        const derivedFromVoteTable = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: ambiguousCast,
            seasonOverrides: SeasonOverrides.make({
              overrides: [],
              acknowledgements: [
                Acknowledgement.make({
                  check: "cast_finish_vs_exits",
                  subject: AcknowledgementSubject.cases.castaway.make({ wikiPageId: 102 }),
                  ours: [{ kind: "evacuated", ordinals: [] }],
                  other: [{ kind: "eliminated", ordinals: [1] }],
                  revision: 990001,
                  reason: "Vote table says Evacuated while cast table says 1st Eliminated.",
                }),
              ],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(derivedFromVoteTable.status).toBe("published");

        if (derivedFromVoteTable.status === "published") {
          const nadia = derivedFromVoteTable.castaways.find((c) => c.wikiPageId === 102)!;

          const nadiaApr = derivedFromVoteTable.season.appearances.find(
            (a) => a.castawayId === nadia.id,
          )!;

          const nadiaExit = derivedFromVoteTable.season.exits.find(
            (e) => e.appearanceId === nadiaApr.id,
          );

          expect(nadiaExit?.kind).toBe("medevac");
        }
      }),
  );

  it.effect(
    "clears personal facts with nullField Supplements and fails when source already has null or castaway is unmatched",
    () =>
      Effect.gen(function* () {
        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                NullFieldSupplement.make({
                  wikiPageId: 101,
                  field: "birthDate",
                  revision: 1010,
                  reason: "Removed at the Castaway's request.",
                }),
                NullFieldSupplement.make({
                  wikiPageId: 101,
                  field: "age",
                  revision: 990001,
                  reason: "Removed at the Castaway's request.",
                }),
                NullFieldSupplement.make({
                  wikiPageId: 101,
                  field: "hometown",
                  revision: 990001,
                  reason: "Removed at the Castaway's request.",
                }),
                NullFieldSupplement.make({
                  wikiPageId: 101,
                  field: "occupation",
                  revision: 990001,
                  reason: "Removed at the Castaway's request.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status === "published") {
          const caleb = result.castaways.find((c) => c.wikiPageId === 101)!;
          const calebApr = result.season.appearances.find((a) => a.castawayId === caleb.id)!;

          expect(caleb.birthDate).toBeNull();
          expect(calebApr.age).toBeNull();
          expect(calebApr.hometown).toBeNull();
          expect(calebApr.occupation).toBeNull();
        }

        // Redundant nullField: Nadia's birthDate is already null, Devon's occupation is already null.
        const redundant = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                NullFieldSupplement.make({
                  wikiPageId: 102,
                  field: "birthDate",
                  revision: 1020,
                  reason: "Removed at the Castaway's request.",
                }),
                NullFieldSupplement.make({
                  wikiPageId: 105,
                  field: "occupation",
                  revision: 990001,
                  reason: "Removed at the Castaway's request.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(redundant.status).toBe("blocked");

        if (redundant.status === "blocked") {
          expect(redundant.issues).toHaveLength(2);
          expect(
            redundant.issues.every(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_redundant",
            ),
          ).toBe(true);
        }

        // Unmatched castaway wikiPageId.
        const unmatched = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                NullFieldSupplement.make({
                  wikiPageId: 9999,
                  field: "hometown",
                  revision: 990001,
                  reason: "Removed at the Castaway's request.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(unmatched.status).toBe("blocked");

        if (unmatched.status === "blocked") {
          expect(
            unmatched.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_unmatched",
            ),
          ).toBe(true);
        }
      }),
  );
});

describe("Name resolution order at the Season pipeline seam (Seam 2)", () => {
  it.effect(
    "resolves unique first name and first name + last initial (Step 3) when no linked Voted Out alias exists",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Replace Devon Park & Maya Lin with two castaways sharing a first name ("Laura Boneham"
        // and "Laura Morett"), and unlink BOTH jury columns AND Owen's Voted Out column so:
        // - "Owen" resolves by Step 3 unique first name ("Owen Brooks")
        // - "Laura B." and "Laura M." resolve by Step 3 unique first name + last initial
        const cast = base.tables.cast.map((row) => {
          if (row.page === "Devon Park") {
            return CastRow.make({ ...row, page: "Laura Boneham", name: "Laura Boneham" });
          }

          if (row.page === "Maya Lin") {
            return CastRow.make({ ...row, page: "Laura Morett", name: "Laura Morett" });
          }

          return row;
        });

        const columns = base.tables.voteTable.columns.map((col) => {
          if (col.votedOut.text === "Owen") {
            return VoteColumn.make({
              ...col,
              votedOut: VotedOutCell.make({ ...col.votedOut, page: null }),
            });
          }

          if (col.votedOut.text === "Devon") {
            return VoteColumn.make({
              ...col,
              votedOut: VotedOutCell.make({ ...col.votedOut, text: "Laura B.", page: null }),
            });
          }

          if (col.votedOut.text === "Maya") {
            return VoteColumn.make({
              ...col,
              votedOut: VotedOutCell.make({ ...col.votedOut, text: "Laura M.", page: null }),
            });
          }

          return col;
        });

        const voterRenames = new Map<string, string>([
          ["Devon", "Laura B."],
          ["Maya", "Laura M."],
        ]);

        const voters = base.tables.voteTable.voters.map((voter) => {
          const renamedVoter = voterRenames.get(voter.name) ?? voter.name;

          return VoterRow.make({
            ...voter,
            name: renamedVoter,
            cells: voter.cells.map((slot) =>
              slot.map((cell) =>
                cell.kind === "vote" && cell.targets[0]?.name === "Maya"
                  ? VoteCell.cases.vote.make({
                      ...cell,
                      targets: [{ name: "Laura M.", page: null }],
                    })
                  : cell,
              ),
            ),
          });
        });

        const castawaysByPageId = new Map(base.castawaysByPageId);

        castawaysByPageId.set(
          105,
          CastawayFact.make({
            wikiPageId: 105,
            name: "Laura Boneham",
            birthDate: date("1994-11-03"),
            revId: 1050,
          }),
        );
        castawaysByPageId.set(
          106,
          CastawayFact.make({
            wikiPageId: 106,
            name: "Laura Morett",
            birthDate: date("1992-08-30"),
            revId: 1060,
          }),
        );

        const pageIdByTitle = new Map(base.pageIdByTitle);

        pageIdByTitle.delete("Devon Park");
        pageIdByTitle.delete("Maya Lin");
        pageIdByTitle.set("Laura Boneham", 105);
        pageIdByTitle.set("Laura Morett", 106);

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            voteTable: VoteTable.make({ columns, voters }),
            castawaysByPageId,
            pageIdByTitle,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status !== "published") {
          return;
        }

        const lauraM = result.castaways.find((c) => c.wikiPageId === 106)!;
        const lauraMApr = result.season.appearances.find((a) => a.castawayId === lauraM.id)!;

        expect(lauraMApr.billedName).toBe("Laura M.");
        expect(result.season.finalTribalCouncil?.winnerId).toBe(lauraMApr.id);
      }),
  );

  it.effect(
    "fails on ambiguous first name in Step 3 without an alias override, and resolves it via Step 2 linked alias or Step 4 alias override",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Two castaways named Laura ("Laura Boneham" and "Laura Morett"), neither linked as "Laura".
        const cast = base.tables.cast.map((row) => {
          if (row.page === "Devon Park") {
            return CastRow.make({ ...row, page: "Laura Boneham", name: "Laura Boneham" });
          }

          if (row.page === "Maya Lin") {
            return CastRow.make({ ...row, page: "Laura Morett", name: "Laura Morett" });
          }

          return row;
        });

        const columnsUnlinked = base.tables.voteTable.columns.map((col) => {
          if (col.votedOut.text === "Devon") {
            return VoteColumn.make({
              ...col,
              votedOut: VotedOutCell.make({ ...col.votedOut, text: "Laura B.", page: null }),
            });
          }

          if (col.votedOut.text === "Maya") {
            return VoteColumn.make({
              ...col,
              votedOut: VotedOutCell.make({ ...col.votedOut, text: "Laura", page: null }),
            });
          }

          return col;
        });

        const voterRenames = new Map<string, string>([
          ["Devon", "Laura B."],
          ["Maya", "Laura"],
        ]);

        const voters = base.tables.voteTable.voters.map((voter) => {
          const renamedVoter = voterRenames.get(voter.name) ?? voter.name;

          return VoterRow.make({
            ...voter,
            name: renamedVoter,
            cells: voter.cells.map((slot) =>
              slot.map((cell) =>
                cell.kind === "vote" && cell.targets[0]?.name === "Maya"
                  ? VoteCell.cases.vote.make({
                      ...cell,
                      targets: [{ name: "Laura", page: null }],
                    })
                  : cell,
              ),
            ),
          });
        });

        const castawaysByPageId = new Map(base.castawaysByPageId);

        castawaysByPageId.set(
          105,
          CastawayFact.make({
            wikiPageId: 105,
            name: "Laura Boneham",
            birthDate: date("1994-11-03"),
            revId: 1050,
          }),
        );
        castawaysByPageId.set(
          106,
          CastawayFact.make({
            wikiPageId: 106,
            name: "Laura Morett",
            birthDate: date("1992-08-30"),
            revId: 1060,
          }),
        );

        const pageIdByTitle = new Map(base.pageIdByTitle);

        pageIdByTitle.delete("Devon Park");
        pageIdByTitle.delete("Maya Lin");
        pageIdByTitle.set("Laura Boneham", 105);
        pageIdByTitle.set("Laura Morett", 106);

        // 1. Without Step 2 link or Step 4 alias override -> ambiguous_name failure!
        const ambiguousResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            voteTable: VoteTable.make({ columns: columnsUnlinked, voters }),
            castawaysByPageId,
            pageIdByTitle,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(ambiguousResult.status).toBe("blocked");

        if (ambiguousResult.status === "blocked") {
          const ambigIssue = ambiguousResult.issues.find(
            (i) => i.kind === "source" && i.errorKind === "ambiguous_name",
          );

          expect(ambigIssue).toBeDefined();

          if (ambigIssue?.kind === "source") {
            expect(ambigIssue.page).toBe(votetableSource.page);
            expect(ambigIssue.revId).toBe(votetableSource.revId);
          }
        }

        // 2. With Step 4 alias override ("Laura" -> 106) -> publishes cleanly!
        const aliasResolved = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            voteTable: VoteTable.make({ columns: columnsUnlinked, voters }),
            castawaysByPageId,
            pageIdByTitle,
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                AliasSupplement.make({
                  shortName: "Laura",
                  wikiPageId: 106,
                  revision: 990003,
                  reason:
                    "Vote table refers to Laura Morett as 'Laura' and Laura Boneham as 'Laura B.'",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(aliasResolved.status).toBe("published");

        // 3. With Step 2 linked alias ("Laura" linked to "Laura Morett") -> Step 2 takes precedence over Step 3 ambiguity!
        const columnsLinked = columnsUnlinked.map((col) =>
          col.votedOut.text === "Laura"
            ? VoteColumn.make({
                ...col,
                votedOut: VotedOutCell.make({ ...col.votedOut, page: "Laura Morett" }),
              })
            : col,
        );

        const step2Resolved = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            voteTable: VoteTable.make({ columns: columnsLinked, voters }),
            castawaysByPageId,
            pageIdByTitle,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(step2Resolved.status).toBe("published");

        // 4. Zero matches across all 4 steps -> unresolved_name with page, revId, and cell.
        const unknownVoters = base.tables.voteTable.voters.map((voter) =>
          voter.name === "Maya"
            ? VoterRow.make({
                ...voter,
                cells: voter.cells.map((slot, idx) =>
                  idx === 0
                    ? [
                        VoteCell.cases.vote.make({
                          targets: [{ name: "Nobody", page: null }],
                          nullified: false,
                          groupKey: "kestrel",
                        }),
                      ]
                    : slot,
                ),
              })
            : voter,
        );

        const zeroMatchResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({
              columns: base.tables.voteTable.columns,
              voters: unknownVoters,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(zeroMatchResult.status).toBe("blocked");

        if (zeroMatchResult.status === "blocked") {
          const unresolved = zeroMatchResult.issues.find(
            (i) => i.kind === "source" && i.errorKind === "unresolved_name",
          );

          expect(unresolved).toBeDefined();

          if (unresolved?.kind === "source") {
            expect(unresolved.page).toBe(votetableSource.page);
            expect(unresolved.revId).toBe(votetableSource.revId);
            expect(unresolved.cell).toContain("Maya");
          }
        }
      }),
  );

  it.effect(
    "resolves a nickname via Step 4 alias override (and composes with votetable Corrections) and fails when redundant, conflicting, or unused",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Owen goes by nickname "Doc" in voter row, vote targets, and unlinked Voted Out cell.
        const columns = base.tables.voteTable.columns.map((col) =>
          col.votedOut.text === "Owen"
            ? VoteColumn.make({
                ...col,
                votedOut: VotedOutCell.make({ ...col.votedOut, text: "Doc", page: null }),
              })
            : col,
        );

        const voters = base.tables.voteTable.voters.map((voter) => {
          const name = voter.name === "Owen" ? "Doc" : voter.name;

          return VoterRow.make({
            ...voter,
            name,
            cells: voter.cells.map((slot, idx) => {
              // Also drop Doc's Episode 1 ballot to verify Correction by voterWikiPageId composes with alias!
              if (name === "Doc" && idx === 0) {
                return [VoteCell.cases.absent.make({})];
              }

              return slot.map((cell) =>
                cell.kind === "vote" && cell.targets[0]?.name === "Owen"
                  ? VoteCell.cases.vote.make({
                      ...cell,
                      targets: [{ name: "Doc", page: null }],
                    })
                  : cell,
              );
            }),
          });
        });

        const resolved = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({ columns, voters }),
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                AliasSupplement.make({
                  shortName: "Doc",
                  wikiPageId: 103,
                  revision: 990003,
                  reason: "Vote table uses nickname 'Doc' for Owen Brooks.",
                }),
                CorrectionOverride.make({
                  revision: 990003,
                  reason: "Owen voted for Caleb in Episode 1.",
                  patch: VoteTableCorrectionPatch.cases.cell.make({
                    episode: 1,
                    ordinal: 1,
                    voterWikiPageId: 103,
                    expected: VoteCell.cases.absent.make({}),
                    value: VoteCell.cases.vote.make({
                      targets: [{ name: "Caleb", page: null }],
                      nullified: false,
                      groupKey: "kestrel",
                    }),
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(resolved.status).toBe("published");

        if (resolved.status === "published") {
          const owen = resolved.castaways.find((c) => c.wikiPageId === 103)!;
          const owenApr = resolved.season.appearances.find((a) => a.castawayId === owen.id)!;

          expect(owenApr.billedName).toBe("Doc");
          expect(resolved.season.tribalCouncils[0]?.votes).toHaveLength(3);
        }

        // Redundant alias (Step 2 already resolves "Caleb" -> 101).
        const step2Redundant = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                AliasSupplement.make({
                  shortName: "Caleb",
                  wikiPageId: 101,
                  revision: 990003,
                  reason: "Redundant against Step 2 alias map.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(step2Redundant.status).toBe("blocked");

        if (step2Redundant.status === "blocked") {
          expect(
            step2Redundant.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_redundant",
            ),
          ).toBe(true);
        }

        // Conflicting alias (Step 2 resolves "Caleb" -> 101, override says 102).
        const step2Conflict = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                AliasSupplement.make({
                  shortName: "Caleb",
                  wikiPageId: 102,
                  revision: 990003,
                  reason: "Conflicts with Step 2 alias map.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(step2Conflict.status).toBe("blocked");

        if (step2Conflict.status === "blocked") {
          expect(
            step2Conflict.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_conflict",
            ),
          ).toBe(true);
        }

        // Redundant & conflicting against Step 3 unique first name (unlink Maya so Step 3 supplies "Maya").
        const unlinkedMayaCols = base.tables.voteTable.columns.map((col) =>
          col.votedOut.text === "Maya"
            ? VoteColumn.make({
                ...col,
                votedOut: VotedOutCell.make({ ...col.votedOut, page: null }),
              })
            : col,
        );

        const step3Redundant = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({
              columns: unlinkedMayaCols,
              voters: base.tables.voteTable.voters,
            }),
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                AliasSupplement.make({
                  shortName: "Maya",
                  wikiPageId: 106,
                  revision: 990003,
                  reason: "Redundant against Step 3 unique first name.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(step3Redundant.status).toBe("blocked");

        if (step3Redundant.status === "blocked") {
          expect(
            step3Redundant.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_redundant",
            ),
          ).toBe(true);
        }

        const step3Conflict = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({
              columns: unlinkedMayaCols,
              voters: base.tables.voteTable.voters,
            }),
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                AliasSupplement.make({
                  shortName: "Maya",
                  wikiPageId: 105,
                  revision: 990003,
                  reason: "Conflicts with Step 3 unique first name.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(step3Conflict.status).toBe("blocked");

        if (step3Conflict.status === "blocked") {
          expect(
            step3Conflict.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_conflict",
            ),
          ).toBe(true);
        }

        // Unused alias (nickname never appears in the vote table).
        const unusedAlias = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                AliasSupplement.make({
                  shortName: "Ghost",
                  wikiPageId: 101,
                  revision: 990003,
                  reason: "Unused nickname.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(unusedAlias.status).toBe("blocked");

        if (unusedAlias.status === "blocked") {
          expect(
            unusedAlias.issues.some(
              (i) =>
                i.kind === "source" && i.stage === "override" && i.errorKind === "override_unused",
            ),
          ).toBe(true);
        }
      }),
  );

  it.effect(
    "resolves linked ballots, Jury Vote picks, and voter rows by link target (Step 1) over display text",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // 1. In Ep 1, Caleb's ballot displays "Caleb" (which would otherwise resolve to Caleb Stone
        //    via Step 2), but links to "Owen Brooks" -> must resolve to Owen Brooks by Step 1!
        // 2. Tessa's voter row displays nickname "Tess" with link "Tessa Cole" -> resolves via Step 1.
        // 3. Tessa's Jury Vote displays "Devon" (which would otherwise fail FTC validation as a 1-1 tie),
        //    but links to "Maya Lin" -> must resolve to Maya Lin by Step 1!
        const voters = base.tables.voteTable.voters.map((voter) => {
          if (voter.name === "Caleb") {
            return VoterRow.make({
              ...voter,
              cells: voter.cells.map((slot, idx) =>
                idx === 0
                  ? [
                      VoteCell.cases.vote.make({
                        targets: [{ name: "Caleb", page: "Owen Brooks" }],
                        nullified: false,
                        groupKey: "kestrel",
                      }),
                    ]
                  : slot,
              ),
            });
          }

          if (voter.name === "Tessa") {
            return VoterRow.make({
              ...voter,
              name: "Tess",
              page: "Tessa Cole",
              cells: voter.cells.map((slot, idx) =>
                idx >= 4
                  ? [
                      VoteCell.cases.vote.make({
                        targets: [{ name: "Devon", page: "Maya Lin" }],
                        nullified: false,
                        groupKey: "vespera",
                      }),
                    ]
                  : slot,
              ),
            });
          }

          return voter;
        });

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({ columns: base.tables.voteTable.columns, voters }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status !== "published") {
          return;
        }

        const caleb = result.castaways.find((c) => c.wikiPageId === 101)!;
        const owen = result.castaways.find((c) => c.wikiPageId === 103)!;
        const maya = result.castaways.find((c) => c.wikiPageId === 106)!;
        const calebApr = result.season.appearances.find((a) => a.castawayId === caleb.id)!;
        const owenApr = result.season.appearances.find((a) => a.castawayId === owen.id)!;
        const mayaApr = result.season.appearances.find((a) => a.castawayId === maya.id)!;

        const calebVote = result.season.tribalCouncils[0]?.votes.find(
          (v) => v.voterId === calebApr.id,
        );

        expect(calebVote?.targetIds).toEqual([owenApr.id]);
        expect(
          result.season.finalTribalCouncil?.juryVotes.every((jv) => jv.finalistId === mayaApr.id),
        ).toBe(true);
      }),
  );

  it.effect(
    "resolves Step 3 unique first name and first name + last initial from the cast table's printed name rather than its page title",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Castaway 105 has page title "Amber Mariano" but cast table printed name "Amber Brkich";
        // Castaway 106 has page title and printed name "Amber Smith". Neither is linked in the vote table.
        // Step 3 must resolve "Amber B." from printed name "Amber Brkich" (and NOT "Amber M." from page title).
        const cast = base.tables.cast.map((row) => {
          if (row.page === "Devon Park") {
            return CastRow.make({ ...row, page: "Amber Mariano", name: "Amber Brkich" });
          }

          if (row.page === "Maya Lin") {
            return CastRow.make({ ...row, page: "Amber Smith", name: "Amber Smith" });
          }

          return row;
        });

        const columns = base.tables.voteTable.columns.map((col) => {
          if (col.votedOut.text === "Devon") {
            return VoteColumn.make({
              ...col,
              votedOut: VotedOutCell.make({ ...col.votedOut, text: "Amber B.", page: null }),
            });
          }

          if (col.votedOut.text === "Maya") {
            return VoteColumn.make({
              ...col,
              votedOut: VotedOutCell.make({ ...col.votedOut, text: "Amber S.", page: null }),
            });
          }

          return col;
        });

        const renames = new Map<string, string>([
          ["Devon", "Amber B."],
          ["Maya", "Amber S."],
        ]);

        const voters = base.tables.voteTable.voters.map((voter) => {
          const name = renames.get(voter.name) ?? voter.name;

          return VoterRow.make({
            ...voter,
            name,
            cells: voter.cells.map((slot) =>
              slot.map((cell) =>
                cell.kind === "vote" && cell.targets[0]?.name === "Maya"
                  ? VoteCell.cases.vote.make({
                      ...cell,
                      targets: [{ name: "Amber S.", page: null }],
                    })
                  : cell,
              ),
            ),
          });
        });

        const castawaysByPageId = new Map(base.castawaysByPageId);

        castawaysByPageId.set(
          105,
          CastawayFact.make({
            wikiPageId: 105,
            name: "Amber Mariano",
            birthDate: date("1994-11-03"),
            revId: 1050,
          }),
        );
        castawaysByPageId.set(
          106,
          CastawayFact.make({
            wikiPageId: 106,
            name: "Amber Smith",
            birthDate: date("1992-08-30"),
            revId: 1060,
          }),
        );

        const pageIdByTitle = new Map(base.pageIdByTitle);

        pageIdByTitle.delete("Devon Park");
        pageIdByTitle.delete("Maya Lin");
        pageIdByTitle.set("Amber Mariano", 105);
        pageIdByTitle.set("Amber Smith", 106);

        const resolved = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            voteTable: VoteTable.make({ columns, voters }),
            castawaysByPageId,
            pageIdByTitle,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(resolved.status).toBe("published");

        if (resolved.status === "published") {
          const amberB = resolved.castaways.find((c) => c.wikiPageId === 105)!;
          const amberBApr = resolved.season.appearances.find((a) => a.castawayId === amberB.id)!;

          expect(amberBApr.billedName).toBe("Amber B.");
        }

        // Using "Amber M." (from page title "Amber Mariano", not printed name "Amber Brkich") must fail!
        const pageTitleCandidateVoters = voters.map((voter) =>
          voter.name === "Amber B." ? VoterRow.make({ ...voter, name: "Amber M." }) : voter,
        );

        const rejected = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            voteTable: VoteTable.make({ columns, voters: pageTitleCandidateVoters }),
            castawaysByPageId,
            pageIdByTitle,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(rejected.status).toBe("blocked");

        if (rejected.status === "blocked") {
          expect(
            rejected.issues.some((i) => i.kind === "source" && i.errorKind === "unresolved_name"),
          ).toBe(true);
        }
      }),
  );
});

describe("Overrides blast radius and reporting in scraper build (Seam 3)", () => {
  it.effect(
    "undecodable overrides/<n>.json blocks only its Season and reports page, revision, and key while other Seasons publish",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          const castHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "cast", "plain-season.html"),
          );

          const epguideHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "epguide", "plain-season.html"),
          );

          const votetableHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "votetable", "plain-season.html"),
          );

          const seasonInfobox = { location: "Coral Atoll", days: "16" };

          const castaways = [
            makeCastawayPage({
              title: "Caleb Stone",
              pageId: 60101,
              revId: 601001,
              birthDateHtml:
                'April 12, 1983 <span style="display:none"> (<span class="bday">1983-04-12</span>) </span>',
            }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 60102, revId: 601002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 60103, revId: 601003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 60104, revId: 601004 }),
            makeCastawayPage({ title: "Devon Park", pageId: 60105, revId: 601005 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 60106, revId: 601006 }),
          ];

          const s1Pages = [
            {
              title: "Survivor: Crestfall",
              pageId: 61001,
              ns: 0,
              revId: 610001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "== Castaways ==\nS1",
              parsoidHtml: castHtml,
              infobox: seasonInfobox,
            },
            {
              title: "Template:S1epguide",
              pageId: 61002,
              ns: 10,
              revId: 610002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S1ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S1votetable",
              pageId: 61003,
              ns: 10,
              revId: 610003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S1vt",
              parsoidHtml: votetableHtml,
            },
          ];

          const s2Pages = [
            {
              title: "Survivor: Meridian",
              pageId: 62001,
              ns: 0,
              revId: 620001,
              revTimestamp: "2026-11-15T13:00:00Z",
              wikitext: "== Castaways ==\nS2",
              parsoidHtml: castHtml,
              infobox: seasonInfobox,
            },
            {
              title: "Template:S2epguide",
              pageId: 62002,
              ns: 10,
              revId: 620002,
              revTimestamp: "2026-11-15T13:05:00Z",
              wikitext: "S2ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S2votetable",
              pageId: 62003,
              ns: 10,
              revId: 620003,
              revTimestamp: "2026-11-15T13:10:00Z",
              wikitext: "S2vt",
              parsoidHtml: votetableHtml,
            },
          ];

          const state = makeFakeWikiState({
            pages: [...s1Pages, ...s2Pages, ...castaways, makeTribecolorPage()],
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["add-season", "1", "Survivor: Crestfall"]).pipe(
                  Effect.provide(env.layer),
                ),
              ),
            ),
          ).toBe(true);

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["add-season", "2", "Survivor: Meridian"]).pipe(
                  Effect.provide(env.layer),
                ),
              ),
            ),
          ).toBe(true);

          yield* fs.makeDirectory(env.overridesDir, { recursive: true });

          // Season 1: unknown property -> Schema decode fails and blocks ONLY Season 1.
          yield* fs.writeFileString(
            path.join(env.overridesDir, "1.json"),
            JSON.stringify({ overrides: [], unknownTopLevelKey: "bad" }, null, 2),
          );

          // Season 2: valid nullField takedown + valid infobox Correction -> publishes cleanly!
          yield* fs.writeFileString(
            path.join(env.overridesDir, "2.json"),
            JSON.stringify(
              {
                overrides: [
                  {
                    kind: "nullField",
                    wikiPageId: 60101,
                    field: "birthDate",
                    revision: 601001,
                    reason: "Removed at the Castaway's request.",
                  },
                  {
                    kind: "correction",
                    revision: 500001,
                    reason: "Location includes archipelago name.",
                    patch: {
                      table: "infobox",
                      field: "location",
                      expected: "Coral Atoll",
                      value: "Coral Atoll, Veridia",
                    },
                  },
                ],
                acknowledgements: [],
              },
              null,
              2,
            ),
          );

          const buildExit = yield* runWithTestClock(
            runScraperCli(["build"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(buildExit)).toBe(true);

          const report = yield* fs.readFileString(env.reportPath);

          expect(report).toContain("**Published:** 1");
          expect(report).toContain("**Blocked:** 1");
          expect(report).toContain("override:override_decode");
          expect(report).toContain("Survivor: Crestfall");
          expect(report).toContain("rev 610001");
          expect(report).toContain("overrides/1.json");

          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "1.json"))).toBe(false);
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "2.json"))).toBe(true);

          const season2 = yield* Schema.decodeEffect(AuthoredSeasonFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "seasons", "2.json")),
          );

          const castawaysOut = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "castaways.json")),
          );

          expect(season2.location).toBe("Coral Atoll, Veridia");
          expect(castawaysOut.castaways.find((c) => c.wikiPageId === 60101)?.birthDate).toBeNull();

          // Now replace Season 1's overrides with a stale Correction and rebuild:
          // Season 1 is still blocked with page, revision, and key; Season 2 still publishes!
          yield* fs.writeFileString(
            path.join(env.overridesDir, "1.json"),
            JSON.stringify(
              {
                overrides: [
                  {
                    kind: "correction",
                    revision: 610001,
                    reason: "Stale location correction.",
                    patch: {
                      table: "infobox",
                      field: "location",
                      expected: "Outdated Atoll",
                      value: "Coral Atoll, Veridia",
                    },
                  },
                ],
              },
              null,
              2,
            ),
          );

          const secondExit = yield* runWithTestClock(
            runScraperCli(["build"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(secondExit)).toBe(true);

          const secondReport = yield* fs.readFileString(env.reportPath);

          expect(secondReport).toContain("**Published:** 1");
          expect(secondReport).toContain("**Blocked:** 1");
          expect(secondReport).toContain("override:override_stale");
          expect(secondReport).toContain("Survivor: Crestfall");
          expect(secondReport).toContain("rev 610001");
          expect(secondReport).toContain("correction:infobox:location");
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "1.json"))).toBe(false);
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "2.json"))).toBe(true);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "reconciles Returnee birthDate takedowns and Corrections across publishing Seasons independently of Season build order",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          const castHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "cast", "plain-season.html"),
          );

          const epguideHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "epguide", "plain-season.html"),
          );

          const votetableHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "votetable", "plain-season.html"),
          );

          const seasonInfobox = { location: "Coral Atoll", days: "16" };

          const castaways = [
            makeCastawayPage({
              title: "Caleb Stone",
              pageId: 70101,
              revId: 701001,
              birthDateHtml:
                'April 12, 1983 <span style="display:none"> (<span class="bday">1983-04-12</span>) </span>',
            }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 70102, revId: 701002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 70103, revId: 701003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 70104, revId: 701004 }),
            makeCastawayPage({ title: "Devon Park", pageId: 70105, revId: 701005 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 70106, revId: 701006 }),
          ];

          const s1Pages = [
            {
              title: "Survivor: Crestfall",
              pageId: 71001,
              ns: 0,
              revId: 710001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "== Castaways ==\nS1",
              parsoidHtml: castHtml,
              infobox: seasonInfobox,
            },
            {
              title: "Template:S1epguide",
              pageId: 71002,
              ns: 10,
              revId: 710002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S1ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S1votetable",
              pageId: 71003,
              ns: 10,
              revId: 710003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S1vt",
              parsoidHtml: votetableHtml,
            },
          ];

          const s2Pages = [
            {
              title: "Survivor: Meridian",
              pageId: 72001,
              ns: 0,
              revId: 720001,
              revTimestamp: "2026-11-15T13:00:00Z",
              wikitext: "== Castaways ==\nS2",
              parsoidHtml: castHtml,
              infobox: seasonInfobox,
            },
            {
              title: "Template:S2epguide",
              pageId: 72002,
              ns: 10,
              revId: 720002,
              revTimestamp: "2026-11-15T13:05:00Z",
              wikitext: "S2ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S2votetable",
              pageId: 72003,
              ns: 10,
              revId: 720003,
              revTimestamp: "2026-11-15T13:10:00Z",
              wikitext: "S2vt",
              parsoidHtml: votetableHtml,
            },
          ];

          const state = makeFakeWikiState({
            pages: [...s1Pages, ...s2Pages, ...castaways, makeTribecolorPage()],
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["add-season", "1", "Survivor: Crestfall"]).pipe(
                  Effect.provide(env.layer),
                ),
              ),
            ),
          ).toBe(true);

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["add-season", "2", "Survivor: Meridian"]).pipe(
                  Effect.provide(env.layer),
                ),
              ),
            ),
          ).toBe(true);

          yield* fs.makeDirectory(env.overridesDir, { recursive: true });

          const s1OverridesPath = path.join(env.overridesDir, "1.json");
          const s2OverridesPath = path.join(env.overridesDir, "2.json");

          const takedownOverride = JSON.stringify(
            {
              overrides: [
                {
                  kind: "nullField",
                  wikiPageId: 70101,
                  field: "birthDate",
                  revision: 701001,
                  reason: "Removed at the Castaway's request.",
                },
              ],
            },
            null,
            2,
          );

          const correctionOverrideA = JSON.stringify(
            {
              overrides: [
                {
                  kind: "correction",
                  revision: 701001,
                  reason: "Birth date corrected to April 11.",
                  patch: {
                    table: "castaway",
                    wikiPageId: 70101,
                    field: "birthDate",
                    expected: "1983-04-12",
                    value: "1983-04-11",
                  },
                },
              ],
            },
            null,
            2,
          );

          const correctionOverrideB = JSON.stringify(
            {
              overrides: [
                {
                  kind: "correction",
                  revision: 701001,
                  reason: "Birth date corrected to April 10.",
                  patch: {
                    table: "castaway",
                    wikiPageId: 70101,
                    field: "birthDate",
                    expected: "1983-04-12",
                    value: "1983-04-10",
                  },
                },
              ],
            },
            null,
            2,
          );

          const readCalebBirthDate = () =>
            Effect.gen(function* () {
              const out = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
                yield* fs.readFileString(path.join(env.dataDir, "castaways.json")),
              );

              return out.castaways.find((c) => c.wikiPageId === 70101)?.birthDate;
            });

          // Order 1: takedown in earlier Season 1, no override in later Season 2 -> both publish, birthDate is null.
          yield* fs.writeFileString(s1OverridesPath, takedownOverride);
          yield* fs.remove(s2OverridesPath, { force: true });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);
          expect(yield* fs.readFileString(env.reportPath)).toContain("**Published:** 2");
          expect(yield* readCalebBirthDate()).toBeNull();

          // Order 2: no override in earlier Season 1, takedown in later Season 2 -> both publish, birthDate is null.
          yield* fs.remove(s1OverridesPath, { force: true });
          yield* fs.writeFileString(s2OverridesPath, takedownOverride);

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);
          expect(yield* fs.readFileString(env.reportPath)).toContain("**Published:** 2");
          expect(yield* readCalebBirthDate()).toBeNull();

          // Order 3: birthDate Correction in earlier Season 1, no override in later Season 2 -> both publish, 1983-04-11 holds.
          yield* fs.writeFileString(s1OverridesPath, correctionOverrideA);
          yield* fs.remove(s2OverridesPath, { force: true });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);
          expect(yield* fs.readFileString(env.reportPath)).toContain("**Published:** 2");
          expect(yield* readCalebBirthDate()).toBe("1983-04-11");

          // Order 4: no override in earlier Season 1, birthDate Correction in later Season 2 -> both publish, 1983-04-11 holds.
          yield* fs.remove(s1OverridesPath, { force: true });
          yield* fs.writeFileString(s2OverridesPath, correctionOverrideA);

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);
          expect(yield* fs.readFileString(env.reportPath)).toContain("**Published:** 2");
          expect(yield* readCalebBirthDate()).toBe("1983-04-11");

          // Conflict 1: takedown in Season 1 vs non-null Correction in Season 2 -> Season 2 blocked, takedown holds.
          yield* fs.writeFileString(s1OverridesPath, takedownOverride);
          yield* fs.writeFileString(s2OverridesPath, correctionOverrideA);

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          const takedownVsCorrectionReport = yield* fs.readFileString(env.reportPath);

          expect(takedownVsCorrectionReport).toContain("**Published:** 1");
          expect(takedownVsCorrectionReport).toContain("**Kept:** 1");
          expect(takedownVsCorrectionReport).toContain("**Blocked:** 0");
          expect(takedownVsCorrectionReport).toContain("override:override_conflict");
          expect(yield* readCalebBirthDate()).toBeNull();

          const castawaysBeforeConflict2 = yield* fs.readFileString(
            path.join(env.dataDir, "castaways.json"),
          );

          const season1BeforeConflict2 = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "1.json"),
          );

          const season2BeforeConflict2 = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "2.json"),
          );

          // Conflict 2: disagreeing Corrections across Seasons 1 & 2 -> both kept with override_conflict.
          yield* fs.writeFileString(s1OverridesPath, correctionOverrideA);
          yield* fs.writeFileString(s2OverridesPath, correctionOverrideB);

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          const disagreeingReport = yield* fs.readFileString(env.reportPath);

          expect(disagreeingReport).toContain("**Published:** 0");
          expect(disagreeingReport).toContain("**Kept:** 2");
          expect(disagreeingReport).toContain("**Blocked:** 0");
          expect(disagreeingReport).toContain("override:override_conflict");
          expect(yield* fs.readFileString(path.join(env.dataDir, "castaways.json"))).toBe(
            castawaysBeforeConflict2,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            season1BeforeConflict2,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "2.json"))).toBe(
            season2BeforeConflict2,
          );
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "applies Voted Out Corrections before link validation to repair a broken Voted Out link and still reports stale Correction keys",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          const castHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "cast", "plain-season.html"),
          );

          const epguideHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "epguide", "plain-season.html"),
          );

          const brokenVotetableHtml = (yield* fs.readFileString(
            path.join(FIXTURES_DIR, "votetable", "plain-season.html"),
          )).replace(
            '<a href="./Caleb_Stone" title="Caleb Stone">',
            '<a href="./Broken_Caleb_Link" title="Broken Caleb Link">',
          );

          const seasonInfobox = { location: "Coral Atoll", days: "16" };

          const castaways = [
            makeCastawayPage({ title: "Caleb Stone", pageId: 80101, revId: 801001 }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 80102, revId: 801002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 80103, revId: 801003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 80104, revId: 801004 }),
            makeCastawayPage({ title: "Devon Park", pageId: 80105, revId: 801005 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 80106, revId: 801006 }),
          ];

          const s1Pages = [
            {
              title: "Survivor: Crestfall",
              pageId: 81001,
              ns: 0,
              revId: 810001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "== Castaways ==\nS1",
              parsoidHtml: castHtml,
              infobox: seasonInfobox,
            },
            {
              title: "Template:S1epguide",
              pageId: 81002,
              ns: 10,
              revId: 810002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S1ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S1votetable",
              pageId: 81003,
              ns: 10,
              revId: 810003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S1vt",
              parsoidHtml: brokenVotetableHtml,
            },
          ];

          const state = makeFakeWikiState({
            pages: [...s1Pages, ...castaways, makeTribecolorPage()],
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["add-season", "1", "Survivor: Crestfall"]).pipe(
                  Effect.provide(env.layer),
                ),
              ),
            ),
          ).toBe(true);

          yield* fs.makeDirectory(env.overridesDir, { recursive: true });

          const overridesPath = path.join(env.overridesDir, "1.json");

          // 1. Exact Voted Out Correction repairs the broken link and allows Season 1 to publish.
          yield* fs.writeFileString(
            overridesPath,
            JSON.stringify(
              {
                overrides: [
                  {
                    kind: "correction",
                    revision: 810003,
                    reason: "Fix broken Voted Out link for Caleb.",
                    patch: {
                      table: "votetable",
                      episode: 1,
                      ordinal: 1,
                      field: "votedOut",
                      expected: {
                        text: "Caleb",
                        page: "Broken Caleb Link",
                        key: "kestrel",
                        marker: false,
                      },
                      value: {
                        text: "Caleb",
                        page: "Caleb Stone",
                        key: "kestrel",
                        marker: false,
                      },
                    },
                  },
                ],
              },
              null,
              2,
            ),
          );

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          const repairedReport = yield* fs.readFileString(env.reportPath);

          expect(repairedReport).toContain("**Published:** 1");
          expect(repairedReport).toContain("**Blocked:** 0");
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "1.json"))).toBe(true);

          const season1BeforeStale = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "1.json"),
          );

          const castawaysBeforeStale = yield* fs.readFileString(
            path.join(env.dataDir, "castaways.json"),
          );

          // 2. Stale Voted Out Correction keeps previously published Season 1 and still reports its stale key.
          yield* fs.writeFileString(
            overridesPath,
            JSON.stringify(
              {
                overrides: [
                  {
                    kind: "correction",
                    revision: 810003,
                    reason: "Stale expected page on broken Voted Out link.",
                    patch: {
                      table: "votetable",
                      episode: 1,
                      ordinal: 1,
                      field: "votedOut",
                      expected: {
                        text: "Caleb",
                        page: "Outdated Broken Link",
                        key: "kestrel",
                        marker: false,
                      },
                      value: {
                        text: "Caleb",
                        page: "Caleb Stone",
                        key: "kestrel",
                        marker: false,
                      },
                    },
                  },
                ],
              },
              null,
              2,
            ),
          );

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          const staleReport = yield* fs.readFileString(env.reportPath);

          expect(staleReport).toContain("**Published:** 0");
          expect(staleReport).toContain("**Kept:** 1");
          expect(staleReport).toContain("**Blocked:** 0");
          expect(staleReport).toContain("## Kept Seasons");
          expect(staleReport).toContain("override:override_stale");
          expect(staleReport).toContain("Template:S1votetable");
          expect(staleReport).toContain("rev 810003");
          expect(staleReport).toContain("correction:votetable:ep=1,ord=1:votedOut");
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            season1BeforeStale,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "castaways.json"))).toBe(
            castawaysBeforeStale,
          );
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );
});
