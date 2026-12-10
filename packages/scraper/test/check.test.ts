import {
  CalendarDate,
  deriveDataset,
  FinalTribalCouncil,
  JuryVote,
  JuryVoteId,
  SeasonDataset,
} from "@outwit/domain";
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Path } from "effect";
import { SecureRandom } from "effect/crypto";
import {
  Acknowledgement,
  AcknowledgementSubject,
  AliasSupplement,
  type AssembleSeasonInput,
  CastawayFact,
  CastCorrectionPatch,
  CastRow,
  CastTribeCell,
  type CheckFinding,
  checkSeason,
  CorrectionOverride,
  countNonNullifiedVotesAgainst,
  EpisodeDeparture,
  EpisodeRow,
  expandVotesPerTarget,
  FinishBlock,
  FinishEvent,
  PageSource,
  runScraperCli,
  runSeasonPipeline,
  SeasonExtractedTables,
  SeasonInfobox,
  SeasonOverrides,
  type SeasonPipelineResult,
  VoteCell,
  VoteColumn,
  VotedOutCell,
  VoterRow,
  VoteTable,
} from "../src/index.ts";
import {
  handleMediaWikiApi,
  makeCastawayPage,
  makeCliTestEnv,
  makeFakeWikiState,
  makeTribecolorPage,
  runWithTestClock,
} from "./support/fake-wiki.ts";

const FIXTURES_DIR = new URL("./fixtures", import.meta.url).pathname;

const seasonSource = PageSource.make({ page: "Survivor: Crestfall", revId: 990001 });
const epguideSource = PageSource.make({ page: "Template:S99epguide", revId: 990002 });
const votetableSource = PageSource.make({ page: "Template:S99votetable", revId: 990003 });

const withInfobox = (
  infobox: SeasonInfobox,
  update: Partial<{
    readonly location: SeasonInfobox["location"];
    readonly filmingStart: SeasonInfobox["filmingStart"];
    readonly filmingEnd: SeasonInfobox["filmingEnd"];
    readonly premiereDate: SeasonInfobox["premiereDate"];
    readonly finaleDate: SeasonInfobox["finaleDate"];
    readonly dayCount: SeasonInfobox["dayCount"];
    readonly survivors: SeasonInfobox["survivors"];
    readonly episodes: SeasonInfobox["episodes"];
  }>,
): SeasonInfobox =>
  SeasonInfobox.make({
    location: update.location !== undefined ? update.location : infobox.location,
    filmingStart: update.filmingStart !== undefined ? update.filmingStart : infobox.filmingStart,
    filmingEnd: update.filmingEnd !== undefined ? update.filmingEnd : infobox.filmingEnd,
    premiereDate: update.premiereDate !== undefined ? update.premiereDate : infobox.premiereDate,
    finaleDate: update.finaleDate !== undefined ? update.finaleDate : infobox.finaleDate,
    dayCount: update.dayCount !== undefined ? update.dayCount : infobox.dayCount,
    survivors: update.survivors !== undefined ? update.survivors : infobox.survivors,
    episodes: update.episodes !== undefined ? update.episodes : infobox.episodes,
  });

const date = (iso: string): CalendarDate => CalendarDate.make(iso);

const vote = (target: string, groupKey: string, nullified = false): VoteCell =>
  VoteCell.cases.vote.make({
    targets: [{ name: target, page: null }],
    nullified,
    groupKey,
  });

const pairVote = (first: string, second: string, groupKey: string, nullified = false): VoteCell =>
  VoteCell.cases.vote.make({
    targets: [
      { name: first, page: null },
      { name: second, page: null },
    ],
    nullified,
    groupKey,
  });

const absent = (): VoteCell => VoteCell.cases.absent.make({});
const out = (): VoteCell => VoteCell.cases.out.make({});
const noVote = (): VoteCell => VoteCell.cases.no_vote.make({});
const juryFinalist = (): VoteCell => VoteCell.cases.jury_finalist.make({});

const makePlainSeasonInput = (overrides?: {
  readonly season?: number | undefined;
  readonly seasonRevId?: number | undefined;
  readonly cast?: ReadonlyArray<CastRow> | undefined;
  readonly episodes?: ReadonlyArray<EpisodeRow> | undefined;
  readonly voteTable?: VoteTable | undefined;
  readonly seasonInfobox?: SeasonInfobox | undefined;
  readonly pageIdByTitle?: ReadonlyMap<string, number> | undefined;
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
      votesAgainst: 0,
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
            [vote("Caleb", "kestrel")],
            [absent()],
            [vote("Owen", "vespera")],
            [vote("Tessa", "vespera")],
            [juryFinalist()],
            [juryFinalist()],
          ],
        }),
        VoterRow.make({
          name: "Devon",
          page: null,
          rows: [5],
          cells: [
            [absent()],
            [absent()],
            [vote("Owen", "vespera")],
            [vote("Tessa", "vespera")],
            [juryFinalist()],
            [juryFinalist()],
          ],
        }),
        VoterRow.make({
          name: "Tessa",
          page: null,
          rows: [6],
          cells: [
            [absent()],
            [absent()],
            [vote("Owen", "vespera")],
            [noVote()],
            [vote("Maya", "vespera")],
            [vote("Maya", "vespera")],
          ],
        }),
        VoterRow.make({
          name: "Owen",
          page: null,
          rows: [7],
          cells: [
            [vote("Caleb", "kestrel")],
            [absent()],
            [vote("Maya", "vespera", true)],
            [out()],
            [vote("Maya", "vespera")],
            [vote("Maya", "vespera")],
          ],
        }),
        VoterRow.make({
          name: "Nadia",
          page: null,
          rows: [8],
          cells: [
            [absent()],
            [VoteCell.cases.status.make({ status: "Evacuated" })],
            [out()],
            [out()],
            [out()],
            [out()],
          ],
        }),
        VoterRow.make({
          name: "Caleb",
          page: null,
          rows: [9],
          cells: [[vote("Owen", "kestrel")], [out()], [out()], [out()], [out()], [out()]],
        }),
      ],
    });

  const castawaysByPageId = new Map<number, CastawayFact>([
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
    season: overrides?.season ?? 99,
    pages: {
      season: PageSource.make({
        page: seasonSource.page,
        revId: overrides?.seasonRevId ?? seasonSource.revId,
      }),
      epguide: epguideSource,
      votetable: votetableSource,
    },
    cast,
    episodes,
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

const findingsOf = (result: SeasonPipelineResult): ReadonlyArray<CheckFinding> =>
  result.status === "blocked"
    ? result.issues.filter((issue): issue is CheckFinding => issue.kind === "finding")
    : [];

describe("Internal cross-checks at the Season pipeline seam (Seam 2, #68)", () => {
  it.effect("passes when every wiki table agrees on every checked fact", () =>
    Effect.gen(function* () {
      const result = yield* runSeasonPipeline(makePlainSeasonInput()).pipe(
        Effect.provide(SecureRandom.layerWebCrypto),
      );

      expect(result.status).toBe("published");
    }),
  );

  it.effect(
    "Check 1 (cast_finish_vs_exits): blocks on wrong per-kind ordinal and on Exit-kind disagreement with both origins",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // 1. Passing baseline verified above; now break Owen's voted_out ordinal (3rd instead of 2nd)
        //    and Nadia's Finish kind (Quit instead of Evacuated while vote table says Evacuated).
        const cast = base.tables.cast.map((row) => {
          if (row.page === "Owen Brooks") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.voted_out.make({ ordinal: 3 })],
                  juryOrdinal: 1,
                  day: 12,
                  raw: "3rd Voted Out / 1st Jury Member / Day 12",
                }),
              ],
            });
          }

          if (row.page === "Nadia Reid") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.quit.make({})],
                  juryOrdinal: null,
                  day: 6,
                  raw: "Quit / Day 6",
                }),
              ],
            });
          }

          return row;
        });

        const result = yield* runSeasonPipeline(makePlainSeasonInput({ cast })).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        expect(findings).toHaveLength(2);

        const nadiaFinding = findings.find(
          (f) =>
            f.check === "cast_finish_vs_exits" &&
            f.subject.kind === "castaway" &&
            f.subject.wikiPageId === 102,
        );

        expect(nadiaFinding).toBeDefined();
        expect(nadiaFinding?.ours).toEqual([{ kind: "evacuated", ordinals: [] }]);
        expect(nadiaFinding?.other).toEqual([{ kind: "quit", ordinals: [] }]);
        expect(nadiaFinding?.oursSource).toEqual({
          kind: "wiki",
          page: votetableSource.page,
          revId: votetableSource.revId,
          cell: "col 3 (ep 2) Voted Out / row 8 (Nadia) col 3 (ep 2)",
        });
        expect(nadiaFinding?.otherSource).toEqual({
          kind: "wiki",
          page: seasonSource.page,
          revId: seasonSource.revId,
          cell: "cast row 3 (Nadia Reid) Finish",
        });

        const owenFinding = findings.find(
          (f) =>
            f.check === "cast_finish_vs_exits" &&
            f.subject.kind === "castaway" &&
            f.subject.wikiPageId === 103,
        );

        expect(owenFinding).toBeDefined();
        expect(owenFinding?.ours).toEqual([{ kind: "voted_out", ordinals: [2] }]);
        expect(owenFinding?.other).toEqual([{ kind: "voted_out", ordinals: [3] }]);
        expect(owenFinding?.oursSource).toEqual({
          kind: "wiki",
          page: votetableSource.page,
          revId: votetableSource.revId,
          cell: "col 4 (ep 3) Voted Out",
        });
      }),
  );

  it.effect(
    "Check 1 regression (blocker #1): ballot-backed Voted Out council rejects disagreeing Quit Finish and cites real vote-table column",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Change ONLY Tessa's cast Finish on an ordinary 2-1 council (col 5, ep 4) to "Quit".
        const cast = base.tables.cast.map((row) =>
          row.page === "Tessa Cole"
            ? CastRow.make({
                ...row,
                finish: [
                  FinishBlock.make({
                    events: [FinishEvent.cases.quit.make({})],
                    juryOrdinal: 2,
                    day: 15,
                    raw: "Quit / 2nd Jury Member / Day 15",
                  }),
                ],
              })
            : row,
        );

        const result = yield* runSeasonPipeline(makePlainSeasonInput({ cast })).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({
          check: "cast_finish_vs_exits",
          subject: { kind: "castaway", wikiPageId: 104 },
          ours: [{ kind: "voted_out", ordinals: [3] }],
          other: [{ kind: "quit", ordinals: [] }],
          oursSource: {
            kind: "wiki",
            page: votetableSource.page,
            revId: votetableSource.revId,
            cell: "col 5 (ep 4) Voted Out",
          },
          otherSource: {
            kind: "wiki",
            page: seasonSource.page,
            revId: seasonSource.revId,
            cell: "cast row 5 (Tessa Cole) Finish",
          },
        });
      }),
  );

  it.effect(
    "Check 1 regression (blocker #3): rejects shared multi-exit Finish cell like '3rd & 299th Voted Out' on a single boot",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        const cast = base.tables.cast.map((row) =>
          row.page === "Tessa Cole"
            ? CastRow.make({
                ...row,
                finish: [
                  FinishBlock.make({
                    events: [
                      FinishEvent.cases.voted_out.make({ ordinal: 3 }),
                      FinishEvent.cases.voted_out.make({ ordinal: 299 }),
                    ],
                    juryOrdinal: 2,
                    day: 15,
                    raw: "3rd & 299th Voted Out / 2nd Jury Member / Day 15",
                  }),
                ],
              })
            : row,
        );

        const result = yield* runSeasonPipeline(makePlainSeasonInput({ cast })).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({
          check: "cast_finish_vs_exits",
          subject: { kind: "castaway", wikiPageId: 104 },
          ours: [{ kind: "voted_out", ordinals: [3] }],
          other: [{ kind: "voted_out", ordinals: [3, 299] }],
        });
      }),
  );

  it.effect(
    "Check 2 (epguide_vs_votetable_departures): blocks per Episode when episode guide departures disagree with vote table",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        const episodes = base.tables.episodes.map((ep) => {
          if (ep.number === 2) {
            return EpisodeRow.make({
              ...ep,
              departures: [
                EpisodeDeparture.make({
                  names: ["Caleb"],
                  pages: [null],
                  rounds: ["no vote"],
                  tribeKey: "osprey",
                  finish: [],
                }),
              ],
            });
          }

          if (ep.number === 3) {
            return EpisodeRow.make({ ...ep, departures: [] });
          }

          return ep;
        });

        const result = yield* runSeasonPipeline(makePlainSeasonInput({ episodes })).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        expect(findings).toHaveLength(2);

        const ep2 = findings.find(
          (f) =>
            f.check === "epguide_vs_votetable_departures" &&
            f.subject.kind === "episode" &&
            f.subject.episode === 2,
        );

        expect(ep2).toBeDefined();
        expect(ep2?.ours).toEqual(["Nadia Reid"]);
        expect(ep2?.other).toEqual(["Caleb Stone"]);
        expect(ep2?.oursSource.page).toBe(votetableSource.page);
        expect(ep2?.oursSource.revId).toBe(votetableSource.revId);
        expect(ep2?.otherSource.page).toBe(epguideSource.page);
        expect(ep2?.otherSource.revId).toBe(epguideSource.revId);

        const ep3 = findings.find(
          (f) =>
            f.check === "epguide_vs_votetable_departures" &&
            f.subject.kind === "episode" &&
            f.subject.episode === 3,
        );

        expect(ep3).toBeDefined();
        expect(ep3?.ours).toEqual(["Owen Brooks"]);
        expect(ep3?.other).toEqual([]);
      }),
  );

  it.effect(
    "Check 3 (votes_against_vs_votes): blocks when cast Votes Against disagrees with non-nullified Votes per target",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Owen has 4 non-nullified votes; Maya has 0 (Owen's Ep 3 ballot against Maya was nullified).
        const cast = base.tables.cast.map((row) => {
          if (row.page === "Owen Brooks") {
            return CastRow.make({ ...row, votesAgainst: 3 });
          }

          if (row.page === "Maya Lin") {
            return CastRow.make({ ...row, votesAgainst: 1 });
          }

          return row;
        });

        const result = yield* runSeasonPipeline(makePlainSeasonInput({ cast })).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        expect(findings).toHaveLength(2);

        const owen = findings.find(
          (f) =>
            f.check === "votes_against_vs_votes" &&
            f.subject.kind === "castaway" &&
            f.subject.wikiPageId === 103,
        );

        expect(owen?.ours).toBe(4);
        expect(owen?.other).toBe(3);
        expect(owen?.oursSource.page).toBe(votetableSource.page);
        expect(owen?.oursSource.cell).toBe(
          "row 9 (Caleb) col 2 (ep 1); row 4 (Maya) col 4 (ep 3); row 5 (Devon) col 4 (ep 3); row 6 (Tessa) col 4 (ep 3)",
        );
        expect(owen?.otherSource.page).toBe(seasonSource.page);
        expect(owen?.otherSource.cell).toContain("Votes Against");

        const maya = findings.find(
          (f) =>
            f.check === "votes_against_vs_votes" &&
            f.subject.kind === "castaway" &&
            f.subject.wikiPageId === 106,
        );

        expect(maya?.ours).toBe(0);
        expect(maya?.other).toBe(1);
        expect(maya?.oursSource.cell).toBe("no non-nullified ballots in vote table");
      }),
  );

  it.effect(
    "Check 3 (votes_against_vs_votes): applies the Double Duo pair-ballot convention without Acknowledgements and cites pair ballot cells for both partners on mismatch (#73)",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Replace Ep 3 + Ep 4 with a single Ep 3 Double Duo council voting out Owen & Tessa:
        // Maya & Devon cast non-nullified pair ballots for Owen & Tessa (+1 VA to Owen and Tessa each);
        // Owen casts a nullified pair ballot for Maya & Devon (0 VA to Maya and Devon);
        // Tessa plays Shot in the Dark (no_vote).
        const makeDoubleDuoInput = (votesAgainstOverrides?: Readonly<Record<string, number>>) => {
          const cast = base.tables.cast.map((row) => {
            if (row.page === "Caleb Stone") {
              return CastRow.make({
                ...row,
                votesAgainst: votesAgainstOverrides?.["Caleb Stone"] ?? 2,
              });
            }

            if (row.page === "Owen Brooks") {
              return CastRow.make({
                ...row,
                // 1 solo (Caleb Ep 1) + 2 non-nullified pair ballots (Maya & Devon Ep 3) = 3
                votesAgainst: votesAgainstOverrides?.["Owen Brooks"] ?? 3,
              });
            }

            if (row.page === "Tessa Cole") {
              return CastRow.make({
                ...row,
                finish: [
                  FinishBlock.make({
                    events: [FinishEvent.cases.voted_out.make({ ordinal: 3 })],
                    juryOrdinal: 2,
                    day: 12,
                    raw: "3rd Voted Out / 2nd Jury Member / Day 12",
                  }),
                ],
                // 2 non-nullified pair ballots (Maya & Devon Ep 3) = 2
                votesAgainst: votesAgainstOverrides?.["Tessa Cole"] ?? 2,
              });
            }

            if (row.page === "Devon Park") {
              return CastRow.make({
                ...row,
                // Owen's Ep 3 pair ballot against Maya & Devon is nullified -> 0 VA
                votesAgainst: votesAgainstOverrides?.["Devon Park"] ?? 0,
              });
            }

            if (row.page === "Maya Lin") {
              return CastRow.make({
                ...row,
                // Owen's Ep 3 pair ballot against Maya & Devon is nullified -> 0 VA
                votesAgainst: votesAgainstOverrides?.["Maya Lin"] ?? 0,
              });
            }

            return row;
          });

          const episodes = [
            base.tables.episodes[0]!,
            base.tables.episodes[1]!,
            EpisodeRow.make({
              number: 3,
              title: "Double Duo",
              airDate: "May 22, 2025",
              kind: "regular",
              departures: [
                EpisodeDeparture.make({
                  names: ["Owen", "Tessa"],
                  pages: [null, null],
                  rounds: ["2-0"],
                  tribeKey: "vespera",
                  finish: [
                    FinishBlock.make({
                      events: [
                        FinishEvent.cases.voted_out.make({ ordinal: 2 }),
                        FinishEvent.cases.voted_out.make({ ordinal: 3 }),
                      ],
                      juryOrdinal: 1,
                      day: 12,
                      raw: "2nd & 3rd Voted Out / 1st & 2nd Jury Members / Day 12",
                    }),
                  ],
                }),
              ],
              sideDepartures: [],
            }),
          ];

          const voteTable = VoteTable.make({
            columns: [
              base.tables.voteTable.columns[0]!,
              base.tables.voteTable.columns[1]!,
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
                tally: "2-0",
                tallyId: "3:4",
                isJury: false,
              }),
              VoteColumn.make({
                col: 5,
                phaseLabel: "Merged Tribe",
                episode: 3,
                votedOut: VotedOutCell.make({
                  text: "Tessa",
                  page: "Tessa Cole",
                  key: "vespera",
                  marker: false,
                }),
                tally: "2-0",
                tallyId: "3:4",
                isJury: false,
              }),
              VoteColumn.make({
                ...base.tables.voteTable.columns[4]!,
                episode: 3,
              }),
              VoteColumn.make({
                ...base.tables.voteTable.columns[5]!,
                episode: 3,
              }),
            ],
            voters: [
              VoterRow.make({
                name: "Maya",
                page: null,
                rows: [4],
                cells: [
                  [vote("Caleb", "kestrel")],
                  [absent()],
                  [pairVote("Owen", "Tessa", "vespera")],
                  [],
                  [juryFinalist()],
                  [juryFinalist()],
                ],
              }),
              VoterRow.make({
                name: "Devon",
                page: null,
                rows: [5],
                cells: [
                  [absent()],
                  [absent()],
                  [pairVote("Owen", "Tessa", "vespera")],
                  [],
                  [juryFinalist()],
                  [juryFinalist()],
                ],
              }),
              VoterRow.make({
                name: "Tessa",
                page: null,
                rows: [6],
                cells: [
                  [absent()],
                  [absent()],
                  [noVote()],
                  [noVote()],
                  [vote("Maya", "vespera")],
                  [vote("Maya", "vespera")],
                ],
              }),
              VoterRow.make({
                name: "Owen",
                page: null,
                rows: [7],
                cells: [
                  [vote("Caleb", "kestrel")],
                  [absent()],
                  [pairVote("Maya", "Devon", "vespera", true)],
                  [],
                  [vote("Maya", "vespera")],
                  [vote("Maya", "vespera")],
                ],
              }),
              VoterRow.make({
                name: "Nadia",
                page: null,
                rows: [8],
                cells: [
                  [absent()],
                  [VoteCell.cases.status.make({ status: "Evacuated" })],
                  [out()],
                  [out()],
                  [out()],
                  [out()],
                ],
              }),
              VoterRow.make({
                name: "Caleb",
                page: null,
                rows: [9],
                cells: [[vote("Owen", "kestrel")], [out()], [out()], [out()], [out()], [out()]],
              }),
            ],
          });

          return makePlainSeasonInput({
            cast,
            episodes,
            voteTable,
            seasonInfobox: withInfobox(base.seasonInfobox, { episodes: 3 }),
          });
        };

        // 1. Correct Double Duo Season publishes with zero findings and zero Acknowledgements.
        const cleanResult = yield* runSeasonPipeline(makeDoubleDuoInput()).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(cleanResult.status).toBe("published");

        if (cleanResult.status === "published") {
          const ep3Council = cleanResult.derivedSeason.tribalCouncils[1]!;

          // Reusable convention helpers: 3 ballots in the council expand to 6 scalar per-target
          // entries (2 per pair ballot), and non-nullified Votes Against credits each partner +1.
          expect(ep3Council.votes).toHaveLength(3);
          expect(expandVotesPerTarget(ep3Council.votes)).toHaveLength(6);

          const appByName = new Map(
            cleanResult.derivedSeason.appearances.map((a) => [a.billedName, a.id] as const),
          );

          const votesAgainst = countNonNullifiedVotesAgainst(
            cleanResult.derivedSeason.tribalCouncils,
          );

          expect(votesAgainst.get(appByName.get("Owen")!)).toBe(3);
          expect(votesAgainst.get(appByName.get("Tessa")!)).toBe(2);
          expect(votesAgainst.get(appByName.get("Maya")!)).toBeUndefined();
          expect(votesAgainst.get(appByName.get("Devon")!)).toBeUndefined();
        }

        // 2. Disagreement on either pair partner emits a votes_against_vs_votes finding citing
        //    the Double Duo ballot cells for both partners.
        const mismatchResult = yield* runSeasonPipeline(
          makeDoubleDuoInput({
            "Owen Brooks": 1,
            "Tessa Cole": 0,
            "Devon Park": 1,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(mismatchResult.status).toBe("blocked");

        const findings = findingsOf(mismatchResult);

        expect(findings).toHaveLength(3);

        const owen = findings.find(
          (f) =>
            f.check === "votes_against_vs_votes" &&
            f.subject.kind === "castaway" &&
            f.subject.wikiPageId === 103,
        );

        expect(owen?.ours).toBe(3);
        expect(owen?.other).toBe(1);
        expect(owen?.oursSource.cell).toBe(
          "row 9 (Caleb) col 2 (ep 1); row 4 (Maya) col 4 (ep 3); row 5 (Devon) col 4 (ep 3)",
        );

        const tessa = findings.find(
          (f) =>
            f.check === "votes_against_vs_votes" &&
            f.subject.kind === "castaway" &&
            f.subject.wikiPageId === 104,
        );

        expect(tessa?.ours).toBe(2);
        expect(tessa?.other).toBe(0);
        expect(tessa?.oursSource.cell).toBe(
          "row 4 (Maya) col 4 (ep 3); row 5 (Devon) col 4 (ep 3)",
        );

        const devon = findings.find(
          (f) =>
            f.check === "votes_against_vs_votes" &&
            f.subject.kind === "castaway" &&
            f.subject.wikiPageId === 105,
        );

        expect(devon?.ours).toBe(0);
        expect(devon?.other).toBe(1);
        expect(devon?.oursSource.cell).toBe("no non-nullified ballots in vote table");
      }),
  );

  it.effect(
    "Check 2 regression (blocker #5): Step 2 alias ambiguity stops epguide short-name resolution and fails loudly instead of falling through to Step 3",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Two vote-table links use short name "Jack" for Tessa and Maya (Step 2 ambiguity),
        // while Owen's cast-table printed name is "Jack Brooks" (Step 3 unique first name).
        const cast = base.tables.cast.map((row) =>
          row.page === "Owen Brooks" ? CastRow.make({ ...row, name: "Jack Brooks" }) : row,
        );

        const voters = base.tables.voteTable.voters.map((voter) => {
          if (voter.name === "Tessa") {
            return VoterRow.make({ ...voter, name: "Jack", page: "Tessa Cole" });
          }

          if (voter.name === "Maya") {
            return VoterRow.make({ ...voter, name: "Jack", page: "Maya Lin" });
          }

          return voter;
        });

        const episodes = base.tables.episodes.map((ep) =>
          ep.number === 3
            ? EpisodeRow.make({
                ...ep,
                departures: [
                  EpisodeDeparture.make({
                    names: ["Jack"],
                    pages: [null],
                    rounds: ["3-0"],
                    tribeKey: "vespera",
                    finish: [cast[2]!.finish[0]!],
                  }),
                ],
              })
            : ep,
        );

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            episodes,
            voteTable: VoteTable.make({ columns: base.tables.voteTable.columns, voters }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("blocked");

        if (result.status === "blocked") {
          const ambiguous = result.issues.find(
            (issue) =>
              issue.kind === "source" &&
              issue.stage === "check" &&
              issue.errorKind === "ambiguous_name" &&
              issue.page === epguideSource.page &&
              issue.cell === "episode 3 Eliminated",
          );

          expect(ambiguous).toBeDefined();
        }
      }),
  );

  it.effect(
    "Check 3 regression (blocker #4): underscore-form pageIdByTitle keys still join cast rows and catch Votes Against mismatches, and missing joins fail loudly",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        const castWithBadVotes = base.tables.cast.map((row) =>
          row.page === "Owen Brooks" ? CastRow.make({ ...row, votesAgainst: 990 }) : row,
        );

        // Pass underscore-form keys (e.g. "Owen_Brooks") while castRow.page uses spaces.
        const underscorePageIds = new Map<string, number>([
          ["Caleb_Stone", 101],
          ["Nadia_Reid", 102],
          ["Owen_Brooks", 103],
          ["Tessa_Cole", 104],
          ["Devon_Park", 105],
          ["Maya_Lin", 106],
        ]);

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: castWithBadVotes,
            pageIdByTitle: underscorePageIds,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({
          check: "votes_against_vs_votes",
          subject: { kind: "castaway", wikiPageId: 103 },
          ours: 4,
          other: 990,
        });

        // Directly verify checkSeason emits a visible missing_join issue if a cast row cannot join.
        const published = yield* runSeasonPipeline(makePlainSeasonInput()).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(published.status).toBe("published");

        if (published.status === "published") {
          const tablesWithUnmappedCastRow = SeasonExtractedTables.make({
            season: base.tables.season,
            pages: base.tables.pages,
            cast: base.tables.cast.map((row) =>
              row.page === "Owen Brooks" ? CastRow.make({ ...row, page: "Unmapped Ghost" }) : row,
            ),
            episodes: base.tables.episodes,
            voteTable: base.tables.voteTable,
          });

          const joinIssues = yield* checkSeason({
            tables: tablesWithUnmappedCastRow,
            seasonInfobox: base.seasonInfobox,
            derivedSeason: published.derivedSeason,
            castaways: published.castaways,
            pageIdByTitle: base.pageIdByTitle,
            aliasSupplements: [],
            acknowledgements: [],
          });

          expect(
            joinIssues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "check" &&
                issue.errorKind === "missing_join",
            ),
          ).toBe(true);
        }
      }),
  );

  it.effect(
    "Check 4 (finish_vs_jury_votes, blocker #2): keeps cast Sole Survivor as Winner authority, catches Finish vs Jury Vote mismatches, and respects tie convention",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // 1. Assemble-time guard: 0 Sole Survivor rows in cast table still fails in assemble.
        const noWinnerCast = base.tables.cast.map((row) =>
          row.page === "Maya Lin"
            ? CastRow.make({
                ...row,
                finish: [
                  FinishBlock.make({
                    events: [FinishEvent.cases.runner_up.make({ place: 2 })],
                    juryOrdinal: null,
                    day: 16,
                    raw: "Runner-Up / Day 16",
                  }),
                ],
              })
            : row,
        );

        const missingWinner = yield* runSeasonPipeline(
          makePlainSeasonInput({ cast: noWinnerCast }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(missingWinner.status).toBe("blocked");

        if (missingWinner.status === "blocked") {
          expect(
            missingWinner.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "assemble" &&
                issue.errorKind === "inconsistent_data" &&
                issue.detail.includes("Expected exactly 1 Sole Survivor"),
            ),
          ).toBe(true);
        }

        // 2. Cast Sole Survivor = Maya, 2 Jury Votes for Devon:
        //    - At runSeasonPipeline, Winner stays Maya (ADR 0003) and domain validation blocks (never flips Winner to Devon).
        //    - In checkSeason directly, Maya & Devon both emit finish_vs_jury_votes findings, and Acknowledgements
        //      silence them while preserving Maya as Winner.
        const devonJuryVoters = base.tables.voteTable.voters.map((voter) =>
          voter.name === "Owen" || voter.name === "Tessa"
            ? VoterRow.make({
                ...voter,
                cells: voter.cells.map((slot, idx) =>
                  idx >= 4 ? [vote("Devon", "vespera")] : slot,
                ),
              })
            : voter,
        );

        const beatenWinnerPipeline = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({
              columns: base.tables.voteTable.columns,
              voters: devonJuryVoters,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(beatenWinnerPipeline.status).toBe("blocked");

        if (beatenWinnerPipeline.status === "blocked") {
          expect(
            beatenWinnerPipeline.issues.some(
              (issue) =>
                issue.kind === "validation" &&
                issue.path === "seasons/99.json › finalTribalCouncil.winnerId",
            ),
          ).toBe(true);
        }

        const publishedBase = yield* runSeasonPipeline(makePlainSeasonInput()).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(publishedBase.status).toBe("published");

        if (publishedBase.status === "published") {
          const devonCastaway = publishedBase.castaways.find((c) => c.wikiPageId === 105)!;
          const mayaCastaway = publishedBase.castaways.find((c) => c.wikiPageId === 106)!;

          const devonApr = publishedBase.season.appearances.find(
            (a) => a.castawayId === devonCastaway.id,
          )!;

          const mayaApr = publishedBase.season.appearances.find(
            (a) => a.castawayId === mayaCastaway.id,
          )!;

          const baseFtc = publishedBase.season.finalTribalCouncil!;

          // Direct checkSeason: Maya is stored Winner (Sole Survivor), Devon received both Jury Votes.
          const devonVotesSeason = SeasonDataset.make({
            ...publishedBase.season,
            finalTribalCouncil: FinalTribalCouncil.make({
              ...baseFtc,
              winnerId: mayaApr.id,
              juryVotes: baseFtc.juryVotes.map((jv) =>
                JuryVote.make({ ...jv, finalistId: devonApr.id }),
              ),
            }),
          });

          const devonVotesDerived = deriveDataset({
            castaways: publishedBase.castaways,
            seasons: [devonVotesSeason],
          }).seasons[0]!;

          expect(devonVotesDerived.finalTribalCouncil?.winnerId).toBe(mayaApr.id);

          const winnerCheckIssues = yield* checkSeason({
            tables: base.tables,
            seasonInfobox: base.seasonInfobox,
            derivedSeason: devonVotesDerived,
            castaways: publishedBase.castaways,
            pageIdByTitle: base.pageIdByTitle,
            aliasSupplements: [],
            acknowledgements: [],
          });

          const winnerFindings = winnerCheckIssues.filter(
            (issue): issue is CheckFinding => issue.kind === "finding",
          );

          expect(winnerFindings).toHaveLength(2);
          expect(
            winnerFindings.find(
              (f) => f.subject.kind === "castaway" && f.subject.wikiPageId === 105,
            ),
          ).toMatchObject({
            check: "finish_vs_jury_votes",
            ours: "sole_survivor",
            other: "runner_up",
          });
          expect(
            winnerFindings.find(
              (f) => f.subject.kind === "castaway" && f.subject.wikiPageId === 106,
            ),
          ).toMatchObject({
            check: "finish_vs_jury_votes",
            ours: "runner_up",
            other: "sole_survivor",
          });

          // With Acknowledgements, checkSeason clears all issues while Winner remains Maya (never Devon).
          const ackedWinnerIssues = yield* checkSeason({
            tables: base.tables,
            seasonInfobox: base.seasonInfobox,
            derivedSeason: devonVotesDerived,
            castaways: publishedBase.castaways,
            pageIdByTitle: base.pageIdByTitle,
            aliasSupplements: [],
            acknowledgements: [
              Acknowledgement.make({
                check: "finish_vs_jury_votes",
                subject: AcknowledgementSubject.cases.castaway.make({ wikiPageId: 105 }),
                ours: "sole_survivor",
                other: "runner_up",
                revision: 990001,
                reason: "Acknowledged test discrepancy; Maya stands as Winner.",
              }),
              Acknowledgement.make({
                check: "finish_vs_jury_votes",
                subject: AcknowledgementSubject.cases.castaway.make({ wikiPageId: 106 }),
                ours: "runner_up",
                other: "sole_survivor",
                revision: 990001,
                reason: "Acknowledged test discrepancy; Maya stands as Winner.",
              }),
            ],
          });

          expect(ackedWinnerIssues).toEqual([]);
          expect(devonVotesDerived.finalTribalCouncil?.winnerId).toBe(mayaApr.id);

          // Tie convention: 1-1 tie where Finish Winner Maya is among the leaders is NOT a mismatch.
          const tiedSeason = SeasonDataset.make({
            ...publishedBase.season,
            finalTribalCouncil: FinalTribalCouncil.make({
              ...baseFtc,
              winnerId: mayaApr.id,
              juryVotes: [
                baseFtc.juryVotes[0]!,
                JuryVote.make({
                  id: JuryVoteId.make(baseFtc.juryVotes[1]!.id),
                  jurorId: baseFtc.juryVotes[1]!.jurorId,
                  finalistId: devonApr.id,
                }),
              ],
            }),
          });

          const tiedDerived = deriveDataset({
            castaways: publishedBase.castaways,
            seasons: [tiedSeason],
          }).seasons[0]!;

          const tiedCheckIssues = yield* checkSeason({
            tables: base.tables,
            seasonInfobox: base.seasonInfobox,
            derivedSeason: tiedDerived,
            castaways: publishedBase.castaways,
            pageIdByTitle: base.pageIdByTitle,
            aliasSupplements: [],
            acknowledgements: [],
          });

          expect(tiedCheckIssues).toEqual([]);
        }

        // 3. Final 3 Runner-Up vs Second Runner-Up mismatch at Seam 2 (Maya 2, Devon 1, Tessa 0):
        //    blocks with finish_vs_jury_votes findings, and publishes with Maya as Winner once acknowledged.
        const f3Cast = base.tables.cast.map((row) => {
          if (row.page === "Tessa Cole") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.runner_up.make({ place: 2 })],
                  juryOrdinal: null,
                  day: 16,
                  raw: "Runner-Up / Day 16",
                }),
              ],
              votesAgainst: 0,
            });
          }

          if (row.page === "Devon Park") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.runner_up.make({ place: 3 })],
                  juryOrdinal: null,
                  day: 16,
                  raw: "Second Runner-Up / Day 16",
                }),
              ],
              votesAgainst: 0,
            });
          }

          return row;
        });

        const f3Episodes = base.tables.episodes.slice(0, 3);

        const f3VoteTable = VoteTable.make({
          columns: [
            ...base.tables.voteTable.columns.slice(0, 3),
            VoteColumn.make({
              col: 5,
              phaseLabel: "Merged Tribe",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Tessa",
                page: "Tessa Cole",
                key: "vespera",
                marker: false,
              }),
              tally: "2-1-0",
              tallyId: "3:5",
              isJury: true,
            }),
            VoteColumn.make({
              col: 6,
              phaseLabel: "Merged Tribe",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Devon",
                page: "Devon Park",
                key: "vespera",
                marker: false,
              }),
              tally: "2-1-0",
              tallyId: "3:5",
              isJury: true,
            }),
            VoteColumn.make({
              col: 7,
              phaseLabel: "Merged Tribe",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Maya",
                page: "Maya Lin",
                key: "vespera",
                marker: false,
              }),
              tally: "2-1-0",
              tallyId: "3:5",
              isJury: true,
            }),
          ],
          voters: [
            VoterRow.make({
              name: "Maya",
              page: null,
              rows: [4],
              cells: [
                [vote("Caleb", "kestrel")],
                [absent()],
                [vote("Owen", "vespera")],
                [juryFinalist()],
                [juryFinalist()],
                [juryFinalist()],
              ],
            }),
            VoterRow.make({
              name: "Devon",
              page: null,
              rows: [5],
              cells: [
                [absent()],
                [absent()],
                [vote("Owen", "vespera")],
                [juryFinalist()],
                [juryFinalist()],
                [juryFinalist()],
              ],
            }),
            VoterRow.make({
              name: "Tessa",
              page: null,
              rows: [6],
              cells: [
                [absent()],
                [absent()],
                [vote("Owen", "vespera")],
                [juryFinalist()],
                [juryFinalist()],
                [juryFinalist()],
              ],
            }),
            VoterRow.make({
              name: "Owen",
              page: null,
              rows: [7],
              cells: [
                [vote("Caleb", "kestrel")],
                [absent()],
                [vote("Maya", "vespera", true)],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Nadia",
              page: null,
              rows: [8],
              cells: [
                [absent()],
                [VoteCell.cases.status.make({ status: "Evacuated" })],
                [out()],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Caleb",
              page: null,
              rows: [9],
              cells: [
                [vote("Owen", "kestrel")],
                [out()],
                [out()],
                [vote("Devon", "vespera")],
                [vote("Devon", "vespera")],
                [vote("Devon", "vespera")],
              ],
            }),
          ],
        });

        const runnerUpMismatch = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: f3Cast,
            episodes: f3Episodes,
            voteTable: f3VoteTable,
            seasonInfobox: withInfobox(base.seasonInfobox, {
              finaleDate: date("2025-05-15"),
              episodes: 3,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(runnerUpMismatch.status).toBe("blocked");

        const runnerUpFindings = findingsOf(runnerUpMismatch);

        expect(runnerUpFindings).toHaveLength(2);
        expect(
          runnerUpFindings.find(
            (f) => f.subject.kind === "castaway" && f.subject.wikiPageId === 105,
          ),
        ).toMatchObject({
          check: "finish_vs_jury_votes",
          ours: "runner_up",
          other: "second_runner_up",
        });
        expect(
          runnerUpFindings.find(
            (f) => f.subject.kind === "castaway" && f.subject.wikiPageId === 104,
          ),
        ).toMatchObject({
          check: "finish_vs_jury_votes",
          ours: "second_runner_up",
          other: "runner_up",
        });

        const runnerUpAcked = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: f3Cast,
            episodes: f3Episodes,
            voteTable: f3VoteTable,
            seasonInfobox: withInfobox(base.seasonInfobox, {
              finaleDate: date("2025-05-15"),
              episodes: 3,
            }),
            seasonOverrides: SeasonOverrides.make({
              overrides: [],
              acknowledgements: [
                Acknowledgement.make({
                  check: "finish_vs_jury_votes",
                  subject: AcknowledgementSubject.cases.castaway.make({ wikiPageId: 105 }),
                  ours: "runner_up",
                  other: "second_runner_up",
                  revision: 990001,
                  reason: "Acknowledged cast-table Runner-Up label swap.",
                }),
                Acknowledgement.make({
                  check: "finish_vs_jury_votes",
                  subject: AcknowledgementSubject.cases.castaway.make({ wikiPageId: 104 }),
                  ours: "second_runner_up",
                  other: "runner_up",
                  revision: 990001,
                  reason: "Acknowledged cast-table Runner-Up label swap.",
                }),
              ],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(runnerUpAcked.status).toBe("published");

        if (runnerUpAcked.status === "published") {
          const mayaCastaway = runnerUpAcked.castaways.find((c) => c.wikiPageId === 106)!;

          const mayaApr = runnerUpAcked.season.appearances.find(
            (a) => a.castawayId === mayaCastaway.id,
          )!;

          expect(runnerUpAcked.season.finalTribalCouncil?.winnerId).toBe(mayaApr.id);
        }
      }),
  );

  it.effect(
    "Check 5 (premiereDate / finaleDate): blocks when premiereDate or finaleDate disagrees with first or last Episode airDate",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonInfobox: withInfobox(base.seasonInfobox, {
              premiereDate: date("2025-05-02"),
              finaleDate: date("2025-05-23"),
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        expect(findings).toHaveLength(2);

        const premiere = findings.find((f) => f.check === "premiere_date_vs_first_episode");

        expect(premiere).toMatchObject({
          subject: { kind: "season" },
          ours: "2025-05-02",
          other: "2025-05-01",
          oursSource: {
            kind: "wiki",
            page: seasonSource.page,
            revId: seasonSource.revId,
            cell: "infobox seasonrun (premiere)",
          },
          otherSource: {
            kind: "wiki",
            page: epguideSource.page,
            revId: epguideSource.revId,
            cell: "episode 1 Air Date",
          },
        });

        const finale = findings.find((f) => f.check === "finale_date_vs_last_episode");

        expect(finale).toMatchObject({
          subject: { kind: "season" },
          ours: "2025-05-23",
          other: "2025-05-22",
          oursSource: {
            kind: "wiki",
            page: seasonSource.page,
            revId: seasonSource.revId,
            cell: "infobox seasonrun (finale)",
          },
          otherSource: {
            kind: "wiki",
            page: epguideSource.page,
            revId: epguideSource.revId,
            cell: "episode 4 Air Date",
          },
        });
      }),
  );

  it.effect(
    "Check 6 (day_count_vs_last_finish_day): blocks when dayCount disagrees with the last Finish Day",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Finalists omit Finish Day so the last Finish Day in the cast table is Tessa's Day 15 vs dayCount 16.
        const castWithoutFinalistDays = base.tables.cast.map((row) =>
          row.page === "Devon Park" || row.page === "Maya Lin"
            ? CastRow.make({
                ...row,
                finish: [FinishBlock.make({ ...row.finish[0]!, day: null })],
              })
            : row,
        );

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({ cast: castWithoutFinalistDays }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({
          check: "day_count_vs_last_finish_day",
          subject: { kind: "season" },
          ours: 16,
          other: 15,
          oursSource: {
            kind: "wiki",
            page: seasonSource.page,
            revId: seasonSource.revId,
            cell: "infobox days",
          },
          otherSource: {
            kind: "wiki",
            page: seasonSource.page,
            revId: seasonSource.revId,
            cell: "cast row 5 (Tessa Cole) Finish",
          },
        });
      }),
  );

  it.effect(
    "Check 7 (ftc_day_vs_finalist_finish_day): blocks when a Finalist's Finish Day disagrees with Final Tribal Council Day",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Maya keeps Day 16 (so last Finish Day is still 16 == dayCount), while Runner-Up Devon shows Day 15.
        const cast = base.tables.cast.map((row) =>
          row.page === "Devon Park"
            ? CastRow.make({
                ...row,
                finish: [
                  FinishBlock.make({
                    ...row.finish[0]!,
                    day: 15,
                    raw: "Runner-Up / Day 15",
                  }),
                ],
              })
            : row,
        );

        const result = yield* runSeasonPipeline(makePlainSeasonInput({ cast })).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({
          check: "ftc_day_vs_finalist_finish_day",
          subject: { kind: "castaway", wikiPageId: 105 },
          ours: 16,
          other: 15,
          oursSource: {
            kind: "wiki",
            page: seasonSource.page,
            revId: seasonSource.revId,
            cell: "Final Tribal Council day (infobox days)",
          },
          otherSource: {
            kind: "wiki",
            page: seasonSource.page,
            revId: seasonSource.revId,
            cell: "cast row 6 (Devon Park) Finish",
          },
        });
      }),
  );

  it.effect(
    "Check 8 (infobox_survivors_vs_cast_count): blocks when infobox survivors disagrees with cast-row count",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonInfobox: withInfobox(base.seasonInfobox, {
              survivors: 8,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({
          check: "infobox_survivors_vs_cast_count",
          subject: { kind: "season" },
          ours: 6,
          other: 8,
          oursSource: {
            kind: "wiki",
            page: seasonSource.page,
            revId: seasonSource.revId,
            cell: "cast table rows",
          },
          otherSource: {
            kind: "wiki",
            page: seasonSource.page,
            revId: seasonSource.revId,
            cell: "infobox survivors",
          },
        });
      }),
  );

  it.effect(
    "Check 9 (infobox_episodes_vs_episode_count): blocks when infobox episodes disagrees with Episode count",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonInfobox: withInfobox(base.seasonInfobox, {
              episodes: 5,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({
          check: "infobox_episodes_vs_episode_count",
          subject: { kind: "season" },
          ours: 4,
          other: 5,
          oursSource: {
            kind: "wiki",
            page: epguideSource.page,
            revId: epguideSource.revId,
            cell: "episode guide rows",
          },
          otherSource: {
            kind: "wiki",
            page: seasonSource.page,
            revId: seasonSource.revId,
            cell: "infobox episodes",
          },
        });
      }),
  );

  it.effect(
    "Acknowledgements silence only exact matches (surviving revision bumps), flag again on changed values, and fail when stale, unmatched, or duplicated",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        const castWithOwenVotesOff = (votesAgainst: number): ReadonlyArray<CastRow> =>
          base.tables.cast.map((row) =>
            row.page === "Owen Brooks" ? CastRow.make({ ...row, votesAgainst }) : row,
          );

        const exactAck = Acknowledgement.make({
          check: "votes_against_vs_votes",
          subject: AcknowledgementSubject.cases.castaway.make({ wikiPageId: 103 }),
          ours: 4,
          other: 3,
          revision: 500001,
          reason: "Wiki cast table under-counts Owen's Episode 1 vote; verified against broadcast.",
        });

        // 1. Exact match silences the finding even though revision (500001) != current revId (999999).
        const silenced = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonRevId: 999999,
            cast: castWithOwenVotesOff(3),
            seasonOverrides: SeasonOverrides.make({
              overrides: [],
              acknowledgements: [exactAck],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(silenced.status).toBe("published");

        // 2. Changed `other` value (3 -> 5) flags the new finding AND fails the Acknowledgement as stale.
        const changedOther = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: castWithOwenVotesOff(5),
            seasonOverrides: SeasonOverrides.make({
              overrides: [],
              acknowledgements: [exactAck],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(changedOther.status).toBe("blocked");

        if (changedOther.status === "blocked") {
          expect(
            changedOther.issues.some(
              (issue) =>
                issue.kind === "finding" &&
                issue.check === "votes_against_vs_votes" &&
                issue.ours === 4 &&
                issue.other === 5,
            ),
          ).toBe(true);
          expect(
            changedOther.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "override" &&
                issue.errorKind === "override_stale" &&
                issue.cell === "acknowledgement:votes_against_vs_votes:castaway:wikiPageId=103",
            ),
          ).toBe(true);
        }

        // 3. Changed `ours` value (Caleb's Ep 1 vote removed -> Owen has 3 non-nullified votes vs cast 2)
        //    flags the new finding AND fails the Acknowledgement as stale.
        const votersWithoutCalebVote = base.tables.voteTable.voters.map((voter) =>
          voter.name === "Caleb"
            ? VoterRow.make({
                ...voter,
                cells: [[noVote()], ...voter.cells.slice(1)],
              })
            : voter,
        );

        const changedOurs = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: castWithOwenVotesOff(2),
            voteTable: VoteTable.make({
              columns: base.tables.voteTable.columns,
              voters: votersWithoutCalebVote,
            }),
            seasonOverrides: SeasonOverrides.make({
              overrides: [],
              acknowledgements: [exactAck],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(changedOurs.status).toBe("blocked");

        if (changedOurs.status === "blocked") {
          expect(
            changedOurs.issues.some(
              (issue) =>
                issue.kind === "finding" &&
                issue.check === "votes_against_vs_votes" &&
                issue.ours === 3 &&
                issue.other === 2,
            ),
          ).toBe(true);
          expect(
            changedOurs.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "override" &&
                issue.errorKind === "override_stale",
            ),
          ).toBe(true);
        }

        // 4. Mismatch gone (wiki fixed Owen's votesAgainst back to 4) -> Acknowledgement fails as stale.
        const mismatchGone = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [],
              acknowledgements: [exactAck],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(mismatchGone.status).toBe("blocked");

        if (mismatchGone.status === "blocked") {
          expect(
            mismatchGone.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "override" &&
                issue.errorKind === "override_stale" &&
                issue.detail.includes("mismatch no longer exists"),
            ),
          ).toBe(true);
        }

        // 5. Subject no longer exists (unknown wikiPageId / episode / tribalCouncil) -> override_unmatched.
        const missingSubjects = yield* runSeasonPipeline(
          makePlainSeasonInput({
            seasonOverrides: SeasonOverrides.make({
              overrides: [],
              acknowledgements: [
                Acknowledgement.make({
                  check: "votes_against_vs_votes",
                  subject: AcknowledgementSubject.cases.castaway.make({ wikiPageId: 999 }),
                  ours: 4,
                  other: 3,
                  revision: 990001,
                  reason: "Castaway no longer in Season.",
                }),
                Acknowledgement.make({
                  check: "epguide_vs_votetable_departures",
                  subject: AcknowledgementSubject.cases.episode.make({ episode: 99 }),
                  ours: [],
                  other: ["Ghost"],
                  revision: 990002,
                  reason: "Episode no longer exists.",
                }),
                Acknowledgement.make({
                  check: "council_ballots",
                  subject: AcknowledgementSubject.cases.tribalCouncil.make({
                    episode: 1,
                    ordinal: 9,
                  }),
                  ours: 3,
                  other: 2,
                  revision: 990003,
                  reason: "Tribal Council no longer exists.",
                }),
                Acknowledgement.make({
                  check: "phase_check",
                  subject: AcknowledgementSubject.cases.phase.make({ phaseLabel: "Nonexistent" }),
                  ours: "a",
                  other: "b",
                  revision: 990001,
                  reason: "Phase no longer exists.",
                }),
                Acknowledgement.make({
                  check: "tribe_check",
                  subject: AcknowledgementSubject.cases.tribe.make({ tribeLabel: "Nonexistent" }),
                  ours: "a",
                  other: "b",
                  revision: 990001,
                  reason: "Tribe no longer exists.",
                }),
                Acknowledgement.make({
                  check: "membership_check",
                  subject: AcknowledgementSubject.cases.membership.make({
                    wikiPageId: 101,
                    phaseLabel: "Nonexistent",
                  }),
                  ours: "a",
                  other: "b",
                  revision: 990001,
                  reason: "Membership phase no longer exists.",
                }),
              ],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(missingSubjects.status).toBe("blocked");

        if (missingSubjects.status === "blocked") {
          const unmatched = missingSubjects.issues.filter(
            (issue) =>
              issue.kind === "source" &&
              issue.stage === "override" &&
              issue.errorKind === "override_unmatched",
          );

          expect(unmatched).toHaveLength(6);
        }

        // 6. Duplicate Acknowledgements for the same (check, subject) -> override_conflict.
        const duplicateAck = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: castWithOwenVotesOff(3),
            seasonOverrides: SeasonOverrides.make({
              overrides: [],
              acknowledgements: [exactAck, exactAck],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(duplicateAck.status).toBe("blocked");

        if (duplicateAck.status === "blocked") {
          expect(
            duplicateAck.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "override" &&
                issue.errorKind === "override_conflict",
            ),
          ).toBe(true);
        }

        // 7. Correction fixes the source before check runs -> passes without any Acknowledgement.
        const fixedByCorrection = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: castWithOwenVotesOff(3),
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                CorrectionOverride.make({
                  revision: 990001,
                  reason: "Owen received 4 non-nullified votes (1 in Ep 1 + 3 in Ep 3).",
                  patch: CastCorrectionPatch.cases.votesAgainst.make({
                    wikiPageId: 103,
                    expected: 3,
                    value: 4,
                  }),
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(fixedByCorrection.status).toBe("published");
      }),
  );

  it.effect(
    "Regression (re-review #1): explicit vote-table Fire-making status/tally (and rock draw Draw/Lottery) overrides disagreeing Quit Finish in pre-S35 F4 and emits cast_finish_vs_exits",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Pre-S35 (Season 30) final four (Ep 3, 4 castaways left: Maya, Devon, Tessa, Owen):
        // Episode 1 boots Caleb, Episode 2 evacuates Nadia, Episode 3 has a Fire-making F4 where
        // terminal tally and Owen's status cell both say "Fire-making", while cast Finish says "Quit".
        // Tessa, Devon, and Maya reach FTC (3-person FTC on Day 16).
        const fireMakingCast = base.tables.cast.map((row) => {
          if (row.page === "Owen Brooks") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.quit.make({})],
                  juryOrdinal: 1,
                  day: 12,
                  raw: "Quit / 1st Jury Member / Day 12",
                }),
              ],
              votesAgainst: 1,
            });
          }

          if (row.page === "Tessa Cole") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.runner_up.make({ place: 2 })],
                  juryOrdinal: null,
                  day: 16,
                  raw: "Runner-Up / Day 16",
                }),
              ],
              votesAgainst: 0,
            });
          }

          return row;
        });

        const fireMakingEpisodes: ReadonlyArray<EpisodeRow> = [
          base.tables.episodes[0]!,
          base.tables.episodes[1]!,
          EpisodeRow.make({
            number: 3,
            title: "High Water",
            airDate: "May 22, 2025",
            kind: "regular",
            departures: [
              EpisodeDeparture.make({
                names: ["Owen"],
                pages: [null],
                rounds: ["Fire-making"],
                tribeKey: "vespera",
                finish: [fireMakingCast[2]!.finish[0]!],
              }),
            ],
            sideDepartures: [],
          }),
        ];

        const fireMakingColumns: ReadonlyArray<VoteColumn> = [
          base.tables.voteTable.columns[0]!,
          base.tables.voteTable.columns[1]!,
          VoteColumn.make({
            col: 4,
            phaseLabel: "Merged",
            episode: 3,
            votedOut: VotedOutCell.make({
              text: "Owen",
              page: "Owen Brooks",
              key: "vespera",
              marker: false,
            }),
            tally: "Fire-making",
            tallyId: "3:4",
            isJury: false,
          }),
          VoteColumn.make({
            col: 5,
            phaseLabel: "Merged",
            episode: 3,
            votedOut: VotedOutCell.make({
              text: "Tessa",
              page: "Tessa Cole",
              key: "vespera",
              marker: false,
            }),
            tally: "1-0-0",
            tallyId: "3:5",
            isJury: true,
          }),
          VoteColumn.make({
            col: 6,
            phaseLabel: "Merged",
            episode: 3,
            votedOut: VotedOutCell.make({
              text: "Devon",
              page: "Devon Park",
              key: "vespera",
              marker: false,
            }),
            tally: "1-0-0",
            tallyId: "3:5",
            isJury: true,
          }),
          VoteColumn.make({
            col: 7,
            phaseLabel: "Merged",
            episode: 3,
            votedOut: VotedOutCell.make({
              text: "Maya",
              page: "Maya Lin",
              key: "vespera",
              marker: false,
            }),
            tally: "1-0-0",
            tallyId: "3:5",
            isJury: true,
          }),
        ];

        const fireMakingVoters: ReadonlyArray<VoterRow> = [
          VoterRow.make({
            name: "Maya",
            page: null,
            rows: [5],
            cells: [
              [absent()],
              [absent()],
              [noVote()],
              [juryFinalist()],
              [juryFinalist()],
              [juryFinalist()],
            ],
          }),
          VoterRow.make({
            name: "Devon",
            page: null,
            rows: [6],
            cells: [
              [absent()],
              [absent()],
              [noVote()],
              [juryFinalist()],
              [juryFinalist()],
              [juryFinalist()],
            ],
          }),
          VoterRow.make({
            name: "Tessa",
            page: null,
            rows: [7],
            cells: [
              [vote("Caleb", "kestrel")],
              [absent()],
              [VoteCell.cases.status.make({ status: "Win" })],
              [juryFinalist()],
              [juryFinalist()],
              [juryFinalist()],
            ],
          }),
          VoterRow.make({
            name: "Owen",
            page: null,
            rows: [8],
            cells: [
              [vote("Caleb", "kestrel")],
              [absent()],
              [VoteCell.cases.status.make({ status: "Fire-making" })],
              [absent()],
              [absent()],
              [vote("Maya", "vespera")],
            ],
          }),
          VoterRow.make({
            name: "Nadia",
            page: null,
            rows: [9],
            cells: [
              [absent()],
              [VoteCell.cases.status.make({ status: "Evacuated" })],
              [out()],
              [out()],
              [out()],
              [out()],
            ],
          }),
          VoterRow.make({
            name: "Caleb",
            page: null,
            rows: [10],
            cells: [[vote("Owen", "kestrel")], [out()], [out()], [out()], [out()], [out()]],
          }),
        ];

        const fireMakingInfobox = withInfobox(base.seasonInfobox, { episodes: 3 });

        // 1. Pre-S35 F4 with Fire-making tally + status vs cast Finish Quit must block with cast_finish_vs_exits
        //    (never publish quit!).
        const fireResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 30,
            cast: fireMakingCast,
            episodes: fireMakingEpisodes,
            voteTable: VoteTable.make({ columns: fireMakingColumns, voters: fireMakingVoters }),
            seasonInfobox: fireMakingInfobox,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(fireResult.status).toBe("blocked");

        const fireFindings = findingsOf(fireResult);

        expect(fireFindings).toHaveLength(1);
        expect(fireFindings[0]).toMatchObject({
          check: "cast_finish_vs_exits",
          subject: { kind: "castaway", wikiPageId: 103 },
          ours: [{ kind: "eliminated", ordinals: [1] }],
          other: [{ kind: "quit", ordinals: [] }],
          oursSource: {
            kind: "wiki",
            page: votetableSource.page,
            revId: votetableSource.revId,
            cell: "col 4 (ep 3) Voted Out / row 8 (Owen) col 4 (ep 3)",
          },
        });

        // 2. When acknowledged, Owen's Exit kind is "fire_making" (never "quit").
        const fireAcked = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 30,
            cast: fireMakingCast,
            episodes: fireMakingEpisodes,
            voteTable: VoteTable.make({ columns: fireMakingColumns, voters: fireMakingVoters }),
            seasonInfobox: fireMakingInfobox,
            seasonOverrides: SeasonOverrides.make({
              overrides: [],
              acknowledgements: [
                Acknowledgement.make({
                  check: "cast_finish_vs_exits",
                  subject: AcknowledgementSubject.cases.castaway.make({ wikiPageId: 103 }),
                  ours: [{ kind: "eliminated", ordinals: [1] }],
                  other: [{ kind: "quit", ordinals: [] }],
                  revision: 990001,
                  reason: "Cast table mistakenly says Quit for fire-making loser Owen.",
                }),
              ],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(fireAcked.status).toBe("published");

        if (fireAcked.status === "published") {
          const owen = fireAcked.castaways.find((c) => c.wikiPageId === 103)!;
          const owenApr = fireAcked.season.appearances.find((a) => a.castawayId === owen.id)!;
          const owenExit = fireAcked.season.exits.find((e) => e.appearanceId === owenApr.id);

          expect(owenExit?.kind).toBe("fire_making");
        }

        // 3. Rock draw (tally "Lottery" + status "Draw") vs disagreeing cast Finish "Quit" also produces
        //    cast_finish_vs_exits and resolves Exit.kind to "rock_draw".
        const rockColumns = fireMakingColumns.map((col) =>
          col.col === 4
            ? VoteColumn.make({
                col: col.col,
                phaseLabel: col.phaseLabel,
                episode: col.episode,
                votedOut: col.votedOut,
                tally: "Lottery",
                tallyId: col.tallyId,
                isJury: col.isJury,
              })
            : col,
        );

        const rockVoters = fireMakingVoters.map((voter) =>
          voter.name === "Owen"
            ? VoterRow.make({
                name: voter.name,
                page: voter.page,
                rows: voter.rows,
                cells: voter.cells.map((slot, idx) =>
                  idx === 2 ? [VoteCell.cases.status.make({ status: "Draw" })] : slot,
                ),
              })
            : voter,
        );

        const rockResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 30,
            cast: fireMakingCast,
            episodes: fireMakingEpisodes,
            voteTable: VoteTable.make({ columns: rockColumns, voters: rockVoters }),
            seasonInfobox: fireMakingInfobox,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(rockResult.status).toBe("blocked");

        const rockFindings = findingsOf(rockResult);

        expect(rockFindings).toHaveLength(1);
        expect(rockFindings[0]).toMatchObject({
          check: "cast_finish_vs_exits",
          subject: { kind: "castaway", wikiPageId: 103 },
          ours: [{ kind: "eliminated", ordinals: [1] }],
          other: [{ kind: "quit", ordinals: [] }],
        });
      }),
  );

  it.effect(
    "Regression (re-review #2): Acknowledgement on a solo boot becomes stale and flags again when the event changes to a shared multi-boot",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // 1. Solo boot: Tessa is solo 3rd Voted Out (ordinals: [3]), cast Finish mismatches as "Quit".
        const castWithTessaQuit = base.tables.cast.map((row) =>
          row.page === "Tessa Cole"
            ? CastRow.make({
                ...row,
                finish: [
                  FinishBlock.make({
                    events: [FinishEvent.cases.quit.make({})],
                    juryOrdinal: 2,
                    day: 15,
                    raw: "Quit / 2nd Jury Member / Day 15",
                  }),
                ],
              })
            : row,
        );

        const soloBootAck = Acknowledgement.make({
          check: "cast_finish_vs_exits",
          subject: AcknowledgementSubject.cases.castaway.make({ wikiPageId: 104 }),
          ours: [{ kind: "voted_out", ordinals: [3] }],
          other: [{ kind: "quit", ordinals: [] }],
          revision: 990001,
          reason: "Acknowledged against solo 3rd Voted Out.",
        });

        const soloAcked = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: castWithTessaQuit,
            seasonOverrides: SeasonOverrides.make({
              overrides: [],
              acknowledgements: [soloBootAck],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(soloAcked.status).toBe("published");

        // 2. Now the departure becomes a shared 2nd & 3rd Voted Out double-boot council (Owen & Tessa
        //    under the same tallyId in Episode 3). The old solo-boot Acknowledgement ([3]) must NOT
        //    suppress the new shared-event finding ([2, 3]) and must fail as override_stale!
        const sharedCast = base.tables.cast.map((row) => {
          if (row.page === "Owen Brooks") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  events: [
                    FinishEvent.cases.voted_out.make({ ordinal: 2 }),
                    FinishEvent.cases.voted_out.make({ ordinal: 3 }),
                  ],
                  juryOrdinal: 1,
                  day: 12,
                  raw: "2nd & 3rd Voted Out / 1st Jury Member / Day 12",
                }),
              ],
              votesAgainst: 3,
            });
          }

          if (row.page === "Tessa Cole") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.quit.make({})],
                  juryOrdinal: 2,
                  day: 12,
                  raw: "Quit / 2nd Jury Member / Day 12",
                }),
              ],
              votesAgainst: 1,
            });
          }

          return row;
        });

        const sharedEpisodes: ReadonlyArray<EpisodeRow> = [
          base.tables.episodes[0]!,
          base.tables.episodes[1]!,
          EpisodeRow.make({
            number: 3,
            title: "High Water",
            airDate: "May 22, 2025",
            kind: "regular",
            departures: [
              EpisodeDeparture.make({
                names: ["Owen", "Tessa"],
                pages: [null, null],
                rounds: ["2-1-1"],
                tribeKey: "vespera",
                finish: [sharedCast[2]!.finish[0]!],
              }),
            ],
            sideDepartures: [],
          }),
        ];

        const sharedVoteTable = VoteTable.make({
          columns: [
            base.tables.voteTable.columns[0]!,
            base.tables.voteTable.columns[1]!,
            VoteColumn.make({
              col: 4,
              phaseLabel: "Merged",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Owen",
                page: "Owen Brooks",
                key: "vespera",
                marker: false,
              }),
              tally: "2-1-1",
              tallyId: "3:4",
              isJury: false,
            }),
            VoteColumn.make({
              col: 5,
              phaseLabel: "Merged",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Tessa",
                page: "Tessa Cole",
                key: "vespera",
                marker: false,
              }),
              tally: "2-1-1",
              tallyId: "3:4",
              isJury: false,
            }),
            VoteColumn.make({
              col: 6,
              phaseLabel: "Merged",
              episode: 3,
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
              phaseLabel: "Merged",
              episode: 3,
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
              rows: [5],
              cells: [
                [absent()],
                [absent()],
                [vote("Owen", "vespera")],
                [],
                [juryFinalist()],
                [juryFinalist()],
              ],
            }),
            VoterRow.make({
              name: "Devon",
              page: null,
              rows: [6],
              cells: [
                [absent()],
                [absent()],
                [vote("Tessa", "vespera")],
                [],
                [juryFinalist()],
                [juryFinalist()],
              ],
            }),
            VoterRow.make({
              name: "Tessa",
              page: null,
              rows: [7],
              cells: [
                [vote("Caleb", "kestrel")],
                [absent()],
                [vote("Owen", "vespera")],
                [],
                [absent()],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Owen",
              page: null,
              rows: [8],
              cells: [
                [vote("Caleb", "kestrel")],
                [absent()],
                [vote("Maya", "vespera", true)],
                [],
                [absent()],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Nadia",
              page: null,
              rows: [9],
              cells: [
                [absent()],
                [VoteCell.cases.status.make({ status: "Evacuated" })],
                [out()],
                [out()],
                [out()],
                [out()],
              ],
            }),
            VoterRow.make({
              name: "Caleb",
              page: null,
              rows: [10],
              cells: [[vote("Owen", "kestrel")], [out()], [out()], [out()], [out()], [out()]],
            }),
          ],
        });

        const sharedResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: sharedCast,
            episodes: sharedEpisodes,
            voteTable: sharedVoteTable,
            seasonInfobox: withInfobox(base.seasonInfobox, { episodes: 3 }),
            seasonOverrides: SeasonOverrides.make({
              overrides: [],
              acknowledgements: [soloBootAck],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(sharedResult.status).toBe("blocked");

        if (sharedResult.status === "blocked") {
          expect(
            sharedResult.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "override" &&
                issue.errorKind === "override_stale" &&
                issue.cell === "acknowledgement:cast_finish_vs_exits:castaway:wikiPageId=104",
            ),
          ).toBe(true);

          const finding = sharedResult.issues.find(
            (issue) =>
              issue.kind === "finding" &&
              issue.check === "cast_finish_vs_exits" &&
              issue.subject.kind === "castaway" &&
              issue.subject.wikiPageId === 104,
          );

          expect(finding).toMatchObject({
            kind: "finding",
            check: "cast_finish_vs_exits",
            ours: [{ kind: "voted_out", ordinals: [2, 3] }],
            other: [{ kind: "quit", ordinals: [] }],
          });
        }
      }),
  );

  it.effect(
    "Regression (re-review #3): resolves epguide departures link-first so display text Caleb linked to Nadia Reid blocks with epguide_vs_votetable_departures",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Epguide Episode 1 displays "Caleb" but links to "Nadia Reid", while vote table says Caleb.
        const episodesWrongLink = base.tables.episodes.map((ep) =>
          ep.number === 1
            ? EpisodeRow.make({
                ...ep,
                departures: [
                  EpisodeDeparture.make({
                    names: ["Caleb"],
                    pages: ["Nadia Reid"],
                    rounds: ["2-1"],
                    tribeKey: "kestrel",
                    finish: ep.departures[0]!.finish,
                  }),
                ],
              })
            : ep,
        );

        const wrongLinkResult = yield* runSeasonPipeline(
          makePlainSeasonInput({ episodes: episodesWrongLink }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(wrongLinkResult.status).toBe("blocked");

        const findings = findingsOf(wrongLinkResult);

        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({
          check: "epguide_vs_votetable_departures",
          subject: { kind: "episode", episode: 1 },
          ours: ["Caleb Stone"],
          other: ["Nadia Reid"],
          otherSource: {
            kind: "wiki",
            page: epguideSource.page,
            revId: epguideSource.revId,
            cell: "episode 1 Eliminated",
          },
        });

        // A link targeting a page not in this Season fails loudly as unknown_castaway SourceIssue.
        const episodesUnknownLink = base.tables.episodes.map((ep) =>
          ep.number === 1
            ? EpisodeRow.make({
                ...ep,
                departures: [
                  EpisodeDeparture.make({
                    names: ["Caleb"],
                    pages: ["Mystery Castaway"],
                    rounds: ["2-1"],
                    tribeKey: "kestrel",
                    finish: ep.departures[0]!.finish,
                  }),
                ],
              })
            : ep,
        );

        const unknownLinkResult = yield* runSeasonPipeline(
          makePlainSeasonInput({ episodes: episodesUnknownLink }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(unknownLinkResult.status).toBe("blocked");

        if (unknownLinkResult.status === "blocked") {
          expect(
            unknownLinkResult.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "check" &&
                issue.errorKind === "unknown_castaway" &&
                issue.page === epguideSource.page &&
                issue.cell === "episode 1 Eliminated",
            ),
          ).toBe(true);
          expect(findingsOf(unknownLinkResult)).toHaveLength(0);
        }
      }),
  );

  it.effect(
    "Regression (re-review #4): unresolved epguide departure name fails as blocking SourceIssue (never acknowledgeable), and an epguide-only alias Supplement counts as consumed and publishes",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Epguide Episode 1 uses unlinked nickname "Scout" for Caleb, while vote table says "Caleb".
        const episodesWithNickname = base.tables.episodes.map((ep) =>
          ep.number === 1
            ? EpisodeRow.make({
                ...ep,
                departures: [
                  EpisodeDeparture.make({
                    names: ["Scout"],
                    pages: [null],
                    rounds: ["2-1"],
                    tribeKey: "kestrel",
                    finish: ep.departures[0]!.finish,
                  }),
                ],
              })
            : ep,
        );

        // 1. Without an alias Supplement, "Scout" fails with a blocking unresolved_name SourceIssue
        //    (NOT an acknowledgeable epguide_vs_votetable_departures finding).
        const unresolvedResult = yield* runSeasonPipeline(
          makePlainSeasonInput({ episodes: episodesWithNickname }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(unresolvedResult.status).toBe("blocked");

        if (unresolvedResult.status === "blocked") {
          expect(
            unresolvedResult.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "check" &&
                issue.errorKind === "unresolved_name" &&
                issue.page === epguideSource.page &&
                issue.revId === epguideSource.revId &&
                issue.cell === "episode 1 Eliminated",
            ),
          ).toBe(true);
          expect(findingsOf(unresolvedResult)).toHaveLength(0);
        }

        // 2. Providing an alias Supplement "Scout" -> Caleb (101) used ONLY in epguide counts as
        //    consumed (no override_unused) and publishes cleanly.
        const resolvedWithAlias = yield* runSeasonPipeline(
          makePlainSeasonInput({
            episodes: episodesWithNickname,
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                AliasSupplement.make({
                  shortName: "Scout",
                  wikiPageId: 101,
                  revision: 990002,
                  reason: "Episode guide uses nickname 'Scout' for Caleb Stone.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(resolvedWithAlias.status).toBe("published");
      }),
  );

  it.effect(
    "Regression (re-review #5): cites the actual second row of a two-row voter status cell and lists exact contributing ballot locations in votes_against_vs_votes",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Make Nadia a two-row voter (rows: [9, 10]) whose Evacuated status cell sits on the SECOND
        // row (row 10), and give Maya an Extra Vote (two-row voter rows: [4, 5] casting 2 ballots
        // against Owen in Ep 3 -> Owen has 5 non-nullified ballots vs cast Votes Against 4).
        const cast = base.tables.cast.map((row) =>
          row.page === "Nadia Reid"
            ? CastRow.make({
                ...row,
                finish: [
                  FinishBlock.make({
                    events: [FinishEvent.cases.quit.make({})],
                    juryOrdinal: null,
                    day: 6,
                    raw: "Quit / Day 6",
                  }),
                ],
              })
            : row,
        );

        const voters = base.tables.voteTable.voters.map((voter) => {
          if (voter.name === "Maya") {
            return VoterRow.make({
              name: voter.name,
              page: voter.page,
              rows: [4, 5],
              cells: voter.cells.map((slot, idx) =>
                idx === 2 ? [vote("Owen", "vespera"), vote("Owen", "vespera")] : slot,
              ),
            });
          }

          if (voter.name === "Devon") {
            return VoterRow.make({
              name: voter.name,
              page: voter.page,
              rows: [6],
              cells: voter.cells,
            });
          }

          if (voter.name === "Tessa") {
            return VoterRow.make({
              name: voter.name,
              page: voter.page,
              rows: [7],
              cells: voter.cells,
            });
          }

          if (voter.name === "Owen") {
            return VoterRow.make({
              name: voter.name,
              page: voter.page,
              rows: [8],
              cells: voter.cells,
            });
          }

          if (voter.name === "Nadia") {
            return VoterRow.make({
              name: voter.name,
              page: voter.page,
              rows: [9, 10],
              cells: voter.cells.map((slot, idx) =>
                idx === 1 ? [absent(), VoteCell.cases.status.make({ status: "Evacuated" })] : slot,
              ),
            });
          }

          if (voter.name === "Caleb") {
            return VoterRow.make({
              name: voter.name,
              page: voter.page,
              rows: [11],
              cells: voter.cells,
            });
          }

          return voter;
        });

        const columns = base.tables.voteTable.columns.map((col) =>
          col.col === 4
            ? VoteColumn.make({
                col: col.col,
                phaseLabel: col.phaseLabel,
                episode: col.episode,
                votedOut: col.votedOut,
                tally: "4-0",
                tallyId: col.tallyId,
                isJury: col.isJury,
              })
            : col,
        );

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            voteTable: VoteTable.make({ columns, voters }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("blocked");

        const findings = findingsOf(result);

        const nadiaStatusFinding = findings.find(
          (f) =>
            f.check === "cast_finish_vs_exits" &&
            f.subject.kind === "castaway" &&
            f.subject.wikiPageId === 102,
        );

        // Must cite row 10 (second row), NOT row 9 (voter.rows[0])!
        expect(nadiaStatusFinding?.oursSource).toEqual({
          kind: "wiki",
          page: votetableSource.page,
          revId: votetableSource.revId,
          cell: "col 3 (ep 2) Voted Out / row 10 (Nadia) col 3 (ep 2)",
        });

        const owenVotesFinding = findings.find(
          (f) =>
            f.check === "votes_against_vs_votes" &&
            f.subject.kind === "castaway" &&
            f.subject.wikiPageId === 103,
        );

        expect(owenVotesFinding?.ours).toBe(5);
        expect(owenVotesFinding?.other).toBe(4);
        // Must list every contributing non-nullified ballot location including Maya's second row (row 5).
        expect(owenVotesFinding?.oursSource).toEqual({
          kind: "wiki",
          page: votetableSource.page,
          revId: votetableSource.revId,
          cell: "row 11 (Caleb) col 2 (ep 1); row 4 (Maya) col 4 (ep 3); row 5 (Maya) col 4 (ep 3); row 6 (Devon) col 4 (ep 3); row 7 (Tessa) col 4 (ep 3)",
        });
      }),
  );
});

describe("check stage findings and Acknowledgements in scraper build (Seam 3, #68)", () => {
  it.effect(
    "blocks a Season with actionable findings in the report, unblocks it via overrides/<n>.json Acknowledgements, and blocks again when stale",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const cleanCastHtml = yield* fs.readFileString(
          path.join(FIXTURES_DIR, "cast", "plain-season.html"),
        );

        const brokenCastHtml = cleanCastHtml.replace(
          "<td>2nd Voted Out<br />1st Jury Member<br />Day 12</td>\n        <td>4</td>",
          "<td>2nd Voted Out<br />1st Jury Member<br />Day 12</td>\n        <td>3</td>",
        );

        expect(brokenCastHtml).not.toBe(cleanCastHtml);

        const epguideHtml = yield* fs.readFileString(
          path.join(FIXTURES_DIR, "epguide", "plain-season.html"),
        );

        const votetableHtml = yield* fs.readFileString(
          path.join(FIXTURES_DIR, "votetable", "plain-season.html"),
        );

        const makeSeasonInfoboxProps = (survivors: string) => ({
          infoboxes: JSON.stringify([
            {
              type: "infobox",
              data: [
                {
                  type: "group",
                  data: {
                    value: [
                      { type: "data", data: { source: "location", value: "Coral Atoll, Veridia" } },
                      {
                        type: "data",
                        data: { source: "filmingdates", value: "March 1 – March 16, 2025" },
                      },
                      {
                        type: "data",
                        data: { source: "seasonrun", value: "May 1 – May 22, 2025" },
                      },
                      { type: "data", data: { source: "days", value: "16" } },
                      { type: "data", data: { source: "survivors", value: survivors } },
                      { type: "data", data: { source: "episodes", value: "4" } },
                    ],
                  },
                },
              ],
            },
          ]),
        });

        const castawaySpecs = [
          { title: "Caleb Stone", pageId: 101, revId: 1010, birthDateHtml: "1983-04-12" },
          { title: "Nadia Reid", pageId: 102, revId: 1020 },
          { title: "Owen Brooks", pageId: 103, revId: 1030, birthDateHtml: "1990-07-19" },
          { title: "Tessa Cole", pageId: 104, revId: 1040, birthDateHtml: "1998-01-25" },
          { title: "Devon Park", pageId: 105, revId: 1050, birthDateHtml: "1994-11-03" },
          { title: "Maya Lin", pageId: 106, revId: 1060, birthDateHtml: "1992-08-30" },
        ];

        const makeWikiForSeason2 = (s2CastHtml: string, s2Survivors: string) =>
          makeFakeWikiState({
            pages: [
              // Season 1: clean
              {
                title: "Survivor: Crestfall",
                pageId: 1001,
                revId: 10001,
                revTimestamp: "2026-11-15T12:00:00Z",
                wikitext: "== Castaways ==\nSeason 1",
                parsoidHtml: cleanCastHtml,
                properties: makeSeasonInfoboxProps("6"),
              },
              {
                title: "Template:S1epguide",
                pageId: 1002,
                ns: 10,
                revId: 10002,
                revTimestamp: "2026-11-15T12:05:00Z",
                wikitext: "epguide 1",
                parsoidHtml: epguideHtml,
              },
              {
                title: "Template:S1votetable",
                pageId: 1003,
                ns: 10,
                revId: 10003,
                revTimestamp: "2026-11-15T12:10:00Z",
                wikitext: "votetable 1",
                parsoidHtml: votetableHtml,
              },
              // Season 2: initially has Votes Against and infobox survivors findings
              {
                title: "Survivor: Tidebreak",
                pageId: 2001,
                revId: 20001,
                revTimestamp: "2026-11-16T12:00:00Z",
                wikitext: "== Castaways ==\nSeason 2",
                parsoidHtml: s2CastHtml,
                properties: makeSeasonInfoboxProps(s2Survivors),
              },
              {
                title: "Template:S2epguide",
                pageId: 2002,
                ns: 10,
                revId: 20002,
                revTimestamp: "2026-11-16T12:05:00Z",
                wikitext: "epguide 2",
                parsoidHtml: epguideHtml,
              },
              {
                title: "Template:S2votetable",
                pageId: 2003,
                ns: 10,
                revId: 20003,
                revTimestamp: "2026-11-16T12:10:00Z",
                wikitext: "votetable 2",
                parsoidHtml: votetableHtml,
              },
              makeTribecolorPage(),
              ...castawaySpecs.map((spec) => makeCastawayPage(spec)),
            ],
          });

        const wikiState = makeWikiForSeason2(brokenCastHtml, "8");

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(wikiState, req, url)),
        });

        // Add both Seasons.
        for (const args of [
          ["add-season", "1", "Survivor: Crestfall"],
          ["add-season", "2", "Survivor: Tidebreak"],
        ]) {
          const exit = yield* runWithTestClock(runScraperCli(args).pipe(Effect.provide(env.layer)));

          expect(Exit.isSuccess(exit)).toBe(true);
        }

        // 1. First build: Season 1 publishes, Season 2 blocks with both findings in the Markdown report.
        const firstBuild = yield* runWithTestClock(
          runScraperCli(["build"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(firstBuild)).toBe(true);
        expect(yield* fs.exists(path.join(env.dataDir, "seasons", "1.json"))).toBe(true);
        expect(yield* fs.exists(path.join(env.dataDir, "seasons", "2.json"))).toBe(false);

        const blockedReport = yield* fs.readFileString(env.reportPath);

        expect(blockedReport).toContain("## Blocked Seasons");
        expect(blockedReport).toContain("### Season 2: Tidebreak");
        expect(blockedReport).toContain("[check:votes_against_vs_votes]");
        expect(blockedReport).toContain("castaway:wikiPageId=103");
        expect(blockedReport).toContain("Template:S2votetable @ rev 20003");
        expect(blockedReport).toContain("row 9 (Caleb) col 2 (ep 1)");
        expect(blockedReport).toContain("row 4 (Maya) col 4 (ep 3)");
        expect(blockedReport).toContain("row 5 (Devon) col 4 (ep 3)");
        expect(blockedReport).toContain("row 6 (Tessa) col 4 (ep 3)");
        expect(blockedReport).toContain("Survivor: Tidebreak @ rev 20001");
        expect(blockedReport).toContain("cast row 4 (Owen Brooks) Votes Against");
        expect(blockedReport).toContain("**Ours:** `4`");
        expect(blockedReport).toContain("**Other:** `3`");
        expect(blockedReport).toContain("[check:infobox_survivors_vs_cast_count]");
        expect(blockedReport).toContain("**Ours:** `6`");
        expect(blockedReport).toContain("**Other:** `8`");
        expect(blockedReport).toContain("infobox survivors");

        // 2. Commit exact Acknowledgements for Season 2 -> Season 2 now publishes cleanly.
        const overridesPath = path.join(env.overridesDir, "2.json");

        yield* fs.makeDirectory(env.overridesDir, { recursive: true });
        yield* fs.writeFileString(
          overridesPath,
          JSON.stringify(
            {
              acknowledgements: [
                {
                  check: "votes_against_vs_votes",
                  subject: { kind: "castaway", wikiPageId: 103 },
                  ours: 4,
                  other: 3,
                  revision: 20001,
                  reason: "Cast table omits Owen's Episode 1 vote; verified against broadcast.",
                },
                {
                  check: "infobox_survivors_vs_cast_count",
                  subject: { kind: "season" },
                  ours: 6,
                  other: 8,
                  revision: 20001,
                  reason: "Infobox typo lists 8 survivors instead of 6.",
                },
              ],
            },
            null,
            2,
          ),
        );

        const ackedBuild = yield* runWithTestClock(
          runScraperCli(["build"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(ackedBuild)).toBe(true);
        expect(yield* fs.exists(path.join(env.dataDir, "seasons", "1.json"))).toBe(true);
        expect(yield* fs.exists(path.join(env.dataDir, "seasons", "2.json"))).toBe(true);

        const season1BeforeStale = yield* fs.readFileString(
          path.join(env.dataDir, "seasons", "1.json"),
        );

        // 3. Add a stale Acknowledgement for previously published Season 1 -> Season 1 is kept
        //    at its last good data with the stale finding in the report; Season 2 still publishes!
        yield* fs.writeFileString(
          path.join(env.overridesDir, "1.json"),
          JSON.stringify(
            {
              acknowledgements: [
                {
                  check: "infobox_survivors_vs_cast_count",
                  subject: { kind: "season" },
                  ours: 6,
                  other: 7,
                  revision: 10001,
                  reason: "Wiki fixed survivors to 6; this acknowledgement is now stale.",
                },
              ],
            },
            null,
            2,
          ),
        );

        const staleBuild = yield* runWithTestClock(
          runScraperCli(["build"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(staleBuild)).toBe(true);
        expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
          season1BeforeStale,
        );
        expect(yield* fs.exists(path.join(env.dataDir, "seasons", "2.json"))).toBe(true);

        const staleReport = yield* fs.readFileString(env.reportPath);

        expect(staleReport).toContain("**Published:** 1");
        expect(staleReport).toContain("**Kept:** 1");
        expect(staleReport).toContain("**Blocked:** 0");
        expect(staleReport).toContain("## Kept Seasons");
        expect(staleReport).toContain("### Season 1: Crestfall");
        expect(staleReport).toContain("[override:override_stale]");
        expect(staleReport).toContain("acknowledgement:infobox_survivors_vs_cast_count:season");
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
