import { CalendarDate, type Castaway } from "@outwit/domain";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";
import {
  type AssembleSeasonInput,
  CastawayFact,
  CastRow,
  CastTribeCell,
  deriveSeasonTitle,
  EpisodeDeparture,
  EpisodeRow,
  FinishBlock,
  FinishEvent,
  PageSource,
  runSeasonPipeline,
  SeasonExtractedTables,
  SeasonInfobox,
  VoteCell,
  VoteColumn,
  VotedOutCell,
  VoterRow,
  VoteTable,
} from "../src/index.ts";

const seasonSource = PageSource.make({ page: "Survivor: Crestfall", revId: 990001 });
const epguideSource = PageSource.make({ page: "Template:S99epguide", revId: 990002 });
const votetableSource = PageSource.make({ page: "Template:S99votetable", revId: 990003 });

const date = (iso: string): CalendarDate => CalendarDate.make(iso);

const makePlainSeasonInput = (overrides?: {
  readonly seasonPageTitle?: string | undefined;
  readonly cast?: ReadonlyArray<CastRow> | undefined;
  readonly episodes?: ReadonlyArray<EpisodeRow> | undefined;
  readonly voteTable?: VoteTable | undefined;
  readonly seasonInfobox?: SeasonInfobox | undefined;
  readonly pageIdByTitle?: ReadonlyMap<string, number> | undefined;
  readonly castawaysByPageId?: ReadonlyMap<number, CastawayFact> | undefined;
  readonly tribeColors?: ReadonlyMap<string, string> | undefined;
  readonly existingCastawaysByPageId?: ReadonlyMap<number, Castaway> | undefined;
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
      votesAgainst: 3,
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
          day: null,
          raw: "Runner-Up",
        }),
      ],
      returnStatus: null,
      votesAgainst: 1,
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
          day: null,
          raw: "Sole Survivor",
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
                target: "Caleb",
                page: null,
                nullified: false,
                groupKey: "kestrel",
              }),
            ],
            [VoteCell.cases.absent.make({})],
            [
              VoteCell.cases.vote.make({
                target: "Owen",
                page: null,
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [
              VoteCell.cases.vote.make({
                target: "Tessa",
                page: null,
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
                target: "Owen",
                page: null,
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [
              VoteCell.cases.vote.make({
                target: "Tessa",
                page: null,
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
                target: "Owen",
                page: null,
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [VoteCell.cases.no_vote.make({})],
            [
              VoteCell.cases.vote.make({
                target: "Maya",
                page: null,
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [
              VoteCell.cases.vote.make({
                target: "Maya",
                page: null,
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
                target: "Caleb",
                page: null,
                nullified: false,
                groupKey: "kestrel",
              }),
            ],
            [VoteCell.cases.absent.make({})],
            [
              VoteCell.cases.vote.make({
                target: "Maya",
                page: null,
                nullified: true,
                groupKey: "vespera",
              }),
            ],
            [VoteCell.cases.out.make({})],
            [
              VoteCell.cases.vote.make({
                target: "Maya",
                page: null,
                nullified: false,
                groupKey: "vespera",
              }),
            ],
            [
              VoteCell.cases.vote.make({
                target: "Maya",
                page: null,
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
                target: "Owen",
                page: null,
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

  const tribeColors =
    overrides?.tribeColors ??
    new Map<string, string>([
      ["kestrel", "#C04020"],
      ["osprey", "#2060A0"],
      // Intentionally omit "vespera" in one test, include it by default here.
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
    });

  const tables = SeasonExtractedTables.make({
    season: 99,
    pages: {
      season: PageSource.make({
        page: overrides?.seasonPageTitle ?? seasonSource.page,
        revId: seasonSource.revId,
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
    existingCastawaysByPageId: overrides?.existingCastawaysByPageId,
  };
};

describe("Season pipeline (Seam 2: assemble + validate + derive)", () => {
  it("strips Survivor title prefixes and returns null for bare numbered titles", () => {
    expect(deriveSeasonTitle("Survivor: Borneo")).toBe("Borneo");
    expect(deriveSeasonTitle("Survivor 50: In the Hands of the Fans")).toBe(
      "In the Hands of the Fans",
    );
    expect(deriveSeasonTitle("Survivor 45")).toBeNull();
  });

  it.effect(
    "assembles, validates, and derives every entity of a plain Season from hand-written rows",
    () =>
      Effect.gen(function* () {
        const input = makePlainSeasonInput({
          tribeColors: new Map([
            ["kestrel", "#C04020"],
            ["osprey", "#2060A0"],
            // Vespera omitted from Tribecolor -> color must be null per #52.
          ]),
        });

        const result = yield* runSeasonPipeline(input).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(result.status).toBe("published");

        if (result.status !== "published") {
          return;
        }

        const { season, castaways, derivedSeason, notices } = result;

        expect(notices).toEqual([]);

        // Season facts from infobox + title derived from page title.
        expect(season.number).toBe(99);
        expect(season.title).toBe("Crestfall");
        expect(season.location).toBe("Coral Atoll, Veridia");
        expect(season.filmingStart).toBe("2025-03-01");
        expect(season.filmingEnd).toBe("2025-03-16");
        expect(season.premiereDate).toBe("2025-05-01");
        expect(season.finaleDate).toBe("2025-05-22");
        expect(season.dayCount).toBe(16);

        // Castaways carry resolved title, wikiPageId, and nullable birthDate.
        expect(castaways).toHaveLength(6);

        const nadiaCastaway = castaways.find((c) => c.wikiPageId === 102);

        expect(nadiaCastaway?.name).toBe("Nadia Reid");
        expect(nadiaCastaway?.birthDate).toBeNull();

        const mayaCastaway = castaways.find((c) => c.wikiPageId === 106);

        expect(mayaCastaway?.name).toBe("Maya Lin");
        expect(mayaCastaway?.birthDate).toBe("1992-08-30");

        // Appearances carry vote-table billedName and Billed facts (returnee occupation null).
        const mayaAppearance = season.appearances.find((a) => a.castawayId === mayaCastaway?.id);
        const devonCastaway = castaways.find((c) => c.wikiPageId === 105);
        const devonAppearance = season.appearances.find((a) => a.castawayId === devonCastaway?.id);

        expect(mayaAppearance?.billedName).toBe("Maya");
        expect(mayaAppearance?.age).toBe(33);
        expect(mayaAppearance?.hometown).toBe("Boston, Massachusetts");
        expect(mayaAppearance?.occupation).toBe("Oceanographer");

        expect(devonAppearance?.billedName).toBe("Devon");
        expect(devonAppearance?.occupation).toBeNull();

        // Episodes parse airDate to CalendarDate.
        expect(season.episodes.map((ep) => [ep.number, ep.kind, ep.title, ep.airDate])).toEqual([
          [1, "regular", "First Tide", "2025-05-01"],
          [2, "regular", "Broken Compass", "2025-05-08"],
          [3, "regular", "High Water", "2025-05-15"],
          [4, "regular", "Crestfall", "2025-05-22"],
        ]);

        // Tribes carry name and Tribecolor color (or null when absent).
        expect(season.tribes.map((tribe) => [tribe.name, tribe.color])).toEqual([
          ["Kestrel", "#C04020"],
          ["Osprey", "#2060A0"],
          ["Vespera", null],
        ]);

        // Original and Merged Phases start at the vote table's phase header Episodes.
        const ep1 = season.episodes[0]!;
        const ep3 = season.episodes[2]!;

        expect(
          season.phases.map((phase) => [phase.ordinal, phase.kind, phase.startEpisodeId]),
        ).toEqual([
          [1, "original", ep1.id],
          [2, "merged", ep3.id],
        ]);

        // 6 Original memberships + 4 Merged memberships (Caleb & Nadia were out before Merge).
        expect(season.tribeMemberships).toHaveLength(10);
        expect(season.tribeMemberships.every((m) => m.startEpisodeId === null)).toBe(true);

        // 3 Tribal Councils (Ep 2 evacuation had No vote -> no Tribal Council).
        expect(season.tribalCouncils).toHaveLength(3);
        expect(season.tribalCouncils.map((tc) => [tc.number, tc.day, tc.votes.length])).toEqual([
          [1, 3, 3],
          [2, 12, 4],
          [3, 15, 2],
        ]);

        // Idol-nullified vote preserved in Council 2.
        const nullifiedVotes = season.tribalCouncils[1]!.votes.filter((vote) => vote.nullified);

        expect(nullifiedVotes).toHaveLength(1);
        expect(nullifiedVotes[0]?.targetIds).toEqual([mayaAppearance!.id]);

        // 4 Exits in vote-table order; Nadia's medevac has tribalCouncilId: null.
        expect(
          season.exits.map((exit) => [
            exit.order,
            exit.kind,
            exit.day,
            exit.tribalCouncilId !== null,
          ]),
        ).toEqual([
          [1, "voted_out", 3, true],
          [2, "medevac", 6, false],
          [3, "voted_out", 12, true],
          [4, "voted_out", 15, true],
        ]);
        expect(season.returns).toEqual([]);

        // Final Tribal Council collapses spanned jury columns into 1 JuryVote per Juror.
        expect(season.finalTribalCouncil).not.toBeNull();
        expect(season.finalTribalCouncil?.day).toBe(16);
        expect(season.finalTribalCouncil?.winnerId).toBe(mayaAppearance!.id);
        expect(season.finalTribalCouncil?.juryVotes).toHaveLength(2);

        // Derived placements & winner flags from @outwit/domain.
        const derivedMaya = derivedSeason.appearances.find((a) => a.id === mayaAppearance!.id);
        const derivedDevon = derivedSeason.appearances.find((a) => a.id === devonAppearance!.id);

        expect(derivedMaya?.placement).toBe(1);
        expect(derivedMaya?.isWinner).toBe(true);
        expect(derivedMaya?.isFinalist).toBe(true);
        expect(derivedDevon?.placement).toBe(2);
        expect(derivedDevon?.isWinner).toBe(false);
        expect(derivedDevon?.isFinalist).toBe(true);
      }),
  );

  it.effect(
    "resolves redirected links across cast and vote tables to one canonical Castaway and reuses existing Castaway IDs",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Cast table links "Caleb_Stone" (redirect), while Voted Out links canonical "Caleb Stone-Wright".
        const cast = base.tables.cast.map((row) =>
          row.page === "Caleb Stone" ? CastRow.make({ ...row, page: "Caleb_Stone" }) : row,
        );

        const columns = base.tables.voteTable.columns.map((col) =>
          col.votedOut.page === "Caleb Stone"
            ? VoteColumn.make({
                ...col,
                votedOut: VotedOutCell.make({
                  ...col.votedOut,
                  page: "Caleb Stone-Wright",
                }),
              })
            : col,
        );

        const castawaysByPageId = new Map(base.castawaysByPageId);

        castawaysByPageId.set(
          101,
          CastawayFact.make({
            wikiPageId: 101,
            name: "Caleb Stone-Wright",
            birthDate: date("1983-04-12"),
            revId: 1010,
          }),
        );

        const pageIdByTitle = new Map(base.pageIdByTitle);

        pageIdByTitle.delete("Caleb Stone");
        pageIdByTitle.set("Caleb_Stone", 101);
        pageIdByTitle.set("Caleb Stone-Wright", 101);

        const firstRun = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            voteTable: VoteTable.make({ columns, voters: base.tables.voteTable.voters }),
            castawaysByPageId,
            pageIdByTitle,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(firstRun.status).toBe("published");

        if (firstRun.status !== "published") {
          return;
        }

        const caleb = firstRun.castaways.find((c) => c.wikiPageId === 101);

        expect(caleb?.name).toBe("Caleb Stone-Wright");

        const calebAppearance = firstRun.season.appearances.find((a) => a.castawayId === caleb?.id);

        expect(calebAppearance?.billedName).toBe("Caleb");

        // Reusing existingCastawaysByPageId keeps the exact same CastawayId for a Returnee.
        const secondRun = yield* runSeasonPipeline(
          makePlainSeasonInput({
            existingCastawaysByPageId: new Map([[101, caleb!]]),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(secondRun.status).toBe("published");

        if (secondRun.status !== "published") {
          return;
        }

        const reused = secondRun.castaways.find((c) => c.wikiPageId === 101);

        expect(reused?.id).toBe(caleb?.id);
      }),
  );

  it.effect(
    "falls back to canonical page title for billedName and emits a report notice when an Appearance has no vote-table short name",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // Remove Devon's voter row and remove Devon's Voted Out link (e.g. finalist who never voted
        // in a table that only linked the winning jury column).
        const columns = base.tables.voteTable.columns.filter(
          (col) => col.votedOut.text !== "Devon",
        );

        const voters = base.tables.voteTable.voters
          .filter((voter) => voter.name !== "Devon")
          .map((voter) =>
            VoterRow.make({
              ...voter,
              cells: voter.cells.filter((_, idx) => idx !== 4),
            }),
          );

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({ columns, voters }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status !== "published") {
          return;
        }

        const devonCastaway = result.castaways.find((c) => c.wikiPageId === 105);

        const devonAppearance = result.season.appearances.find(
          (a) => a.castawayId === devonCastaway?.id,
        );

        expect(devonAppearance?.billedName).toBe("Devon Park");
        expect(result.notices).toHaveLength(1);
        expect(result.notices[0]?.kind).toBe("billed_name_fallback");
        expect(result.notices[0]?.detail).toContain("Devon Park");
      }),
  );

  it.effect("blocks loudly on an unknown short name with page, revision, and cell", () =>
    Effect.gen(function* () {
      const base = makePlainSeasonInput();

      const voters = base.tables.voteTable.voters.map((voter) =>
        voter.name === "Maya"
          ? VoterRow.make({
              ...voter,
              cells: voter.cells.map((slot, idx) =>
                idx === 0
                  ? [
                      VoteCell.cases.vote.make({
                        target: "Mystery",
                        page: null,
                        nullified: false,
                        groupKey: "kestrel",
                      }),
                    ]
                  : slot,
              ),
            })
          : voter,
      );

      const result = yield* runSeasonPipeline(
        makePlainSeasonInput({
          voteTable: VoteTable.make({ columns: base.tables.voteTable.columns, voters }),
        }),
      ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

      expect(result.status).toBe("blocked");

      if (result.status !== "blocked") {
        return;
      }

      const sourceIssue = result.issues.find(
        (issue) => issue.kind === "source" && issue.errorKind === "unresolved_name",
      );

      expect(sourceIssue).toBeDefined();

      if (sourceIssue?.kind === "source") {
        expect(sourceIssue.page).toBe(votetableSource.page);
        expect(sourceIssue.revId).toBe(votetableSource.revId);
        expect(sourceIssue.cell).toContain("Maya");
        expect(sourceIssue.detail).toContain("Mystery");
      }
    }),
  );

  it.effect("blocks loudly on an ambiguous short name shared by two linked castaways", () =>
    Effect.gen(function* () {
      const base = makePlainSeasonInput();

      // Both Caleb and Nadia use the same short name "Cal" in Voted Out.
      const columns = base.tables.voteTable.columns.map((col) =>
        col.votedOut.text === "Caleb" || col.votedOut.text === "Nadia"
          ? VoteColumn.make({
              ...col,
              votedOut: VotedOutCell.make({ ...col.votedOut, text: "Cal" }),
            })
          : col,
      );

      const voters = base.tables.voteTable.voters.map((voter) =>
        voter.name === "Caleb" ? VoterRow.make({ ...voter, name: "Cal" }) : voter,
      );

      const result = yield* runSeasonPipeline(
        makePlainSeasonInput({
          voteTable: VoteTable.make({ columns, voters }),
        }),
      ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

      expect(result.status).toBe("blocked");

      if (result.status !== "blocked") {
        return;
      }

      expect(
        result.issues.some(
          (issue) => issue.kind === "source" && issue.errorKind === "ambiguous_name",
        ),
      ).toBe(true);
    }),
  );

  it.effect(
    "blocks loudly on unsupported plain-Season mechanics (swap, tie marker, recap, ambiguous Eliminated)",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // 1. Swap phase in vote table.
        const swapColumns = base.tables.voteTable.columns.map((col, idx) =>
          idx === 1 ? VoteColumn.make({ ...col, phaseLabel: "Switched Tribes" }) : col,
        );

        const swapResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({
              columns: swapColumns,
              voters: base.tables.voteTable.voters,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(swapResult.status).toBe("blocked");

        if (swapResult.status === "blocked") {
          expect(
            swapResult.issues.some(
              (issue) => issue.kind === "source" && issue.errorKind === "unsupported_mechanic",
            ),
          ).toBe(true);
        }

        // 2. Tie round marker.
        const tieColumns = base.tables.voteTable.columns.map((col, idx) =>
          idx === 0
            ? VoteColumn.make({
                ...col,
                votedOut: VotedOutCell.make({ ...col.votedOut, text: "Tie", marker: true }),
              })
            : col,
        );

        const tieResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({
              columns: tieColumns,
              voters: base.tables.voteTable.voters,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(tieResult.status).toBe("blocked");

        // 3. Recap Episode.
        const recapEpisodes = [
          ...base.tables.episodes,
          EpisodeRow.make({
            number: 5,
            title: "Closer Look",
            airDate: "May 29, 2025",
            kind: "recap",
            departures: [],
            sideDepartures: [],
          }),
        ];

        const recapResult = yield* runSeasonPipeline(
          makePlainSeasonInput({ episodes: recapEpisodes }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(recapResult.status).toBe("blocked");

        // 4. Ambiguous "Eliminated" Finish cell (and vote-table status also ambiguous).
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

        const ambiguousResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast: ambiguousCast,
            voteTable: VoteTable.make({
              columns: base.tables.voteTable.columns,
              voters: ambiguousVoters,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(ambiguousResult.status).toBe("blocked");
      }),
  );

  it.effect("surfaces domain validation violations with exact paths on the blocked path", () =>
    Effect.gen(function* () {
      const base = makePlainSeasonInput();

      // Split the 2 jury votes 1-1 between Maya and Devon so Maya does not have strictly more jury votes.
      const voters = base.tables.voteTable.voters.map((voter) =>
        voter.name === "Tessa"
          ? VoterRow.make({
              ...voter,
              cells: voter.cells.map((slot, idx) =>
                idx >= 4
                  ? [
                      VoteCell.cases.vote.make({
                        target: "Devon",
                        page: null,
                        nullified: false,
                        groupKey: "vespera",
                      }),
                    ]
                  : slot,
              ),
            })
          : voter,
      );

      const result = yield* runSeasonPipeline(
        makePlainSeasonInput({
          voteTable: VoteTable.make({ columns: base.tables.voteTable.columns, voters }),
        }),
      ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

      expect(result.status).toBe("blocked");

      if (result.status !== "blocked") {
        return;
      }

      const violation = result.issues.find((issue) => issue.kind === "validation");

      expect(violation).toBeDefined();

      if (violation?.kind === "validation") {
        expect(violation.path).toBe("seasons/99.json › finalTribalCouncil.winnerId");
        expect(violation.message).toContain("strictly more Jury Votes");
      }
    }),
  );
});
