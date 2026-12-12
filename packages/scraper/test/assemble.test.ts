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
  ExitKindSupplement,
  FinishBlock,
  FinishEvent,
  NotAPhaseSupplement,
  PageSource,
  runSeasonPipeline,
  SeasonExtractedTables,
  SeasonInfobox,
  SeasonOverrides,
  VoteCell,
  VoteColumn,
  VoteBackSupplement,
  VotedOutCell,
  VoterRow,
  VoteTable,
} from "../src/index.ts";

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

const makePlainSeasonInput = (overrides?: {
  readonly season?: number | undefined;
  readonly seasonPageTitle?: string | undefined;
  readonly cast?: ReadonlyArray<CastRow> | undefined;
  readonly episodes?: ReadonlyArray<EpisodeRow> | undefined;
  readonly voteTable?: VoteTable | undefined;
  readonly seasonInfobox?: SeasonInfobox | undefined;
  readonly pageIdByTitle?: ReadonlyMap<string, number> | undefined;
  readonly castawaysByPageId?: ReadonlyMap<number, CastawayFact> | undefined;
  readonly tribeColors?: ReadonlyMap<string, string> | undefined;
  readonly seasonOverrides?: SeasonOverrides | undefined;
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
      survivors: cast.length,
      episodes: episodes.length,
    });

  const tables = SeasonExtractedTables.make({
    season: overrides?.season ?? 99,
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

        const cast = base.tables.cast.map((row) => {
          if (row.page === "Owen Brooks") {
            return CastRow.make({ ...row, votesAgainst: 3 });
          }

          if (row.page === "Tessa Cole") {
            return CastRow.make({ ...row, votesAgainst: 1 });
          }

          return row;
        });

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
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
                        targets: [{ name: "Mystery", page: null }],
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

  it.effect("blocks loudly on still-unsupported mechanics (Outcasts, ambiguous Eliminated)", () =>
    Effect.gen(function* () {
      const base = makePlainSeasonInput();

      // 1. Outcasts phase in vote table (Season 7, #76).
      const outcastsColumns = base.tables.voteTable.columns.map((col, idx) =>
        idx === 1 ? VoteColumn.make({ ...col, phaseLabel: "Outcasts Twist" }) : col,
      );

      const outcastsResult = yield* runSeasonPipeline(
        makePlainSeasonInput({
          voteTable: VoteTable.make({
            columns: outcastsColumns,
            voters: base.tables.voteTable.voters,
          }),
        }),
      ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

      expect(outcastsResult.status).toBe("blocked");

      if (outcastsResult.status === "blocked") {
        expect(
          outcastsResult.issues.some(
            (issue) => issue.kind === "source" && issue.errorKind === "unsupported_mechanic",
          ),
        ).toBe(true);
      }

      // 2. Ambiguous "Eliminated" Finish cell with no structural rule or exitKind override.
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

      if (ambiguousResult.status === "blocked") {
        expect(
          ambiguousResult.issues.some(
            (issue) => issue.kind === "source" && issue.errorKind === "ambiguous_exit_kind",
          ),
        ).toBe(true);
      }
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
                        targets: [{ name: "Devon", page: null }],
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

describe("Season pipeline (Seam 2): Swaps, Revotes, and complex councils (#71)", () => {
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
  const status = (text: string): VoteCell => VoteCell.cases.status.make({ status: text });
  const juryFinalist = (): VoteCell => VoteCell.cases.jury_finalist.make({});

  const tribeCell = (
    phaseLabel: string,
    slug: string | null,
    name: string | null,
    cellStatus: string | null = null,
  ): CastTribeCell => CastTribeCell.make({ phaseLabel, slug, name, status: cellStatus });

  it.effect(
    "assembles multi-Swap Phases, Tribe continuity across Swaps, and ragged trailing Merged phase headers",
    () =>
      Effect.gen(function* () {
        // 7 castaways, 5 episodes, 4 Phases: Original (Ep 1) -> Expanded (Ep 2) -> Switched (Ep 3) -> Merged (Ep 4..5).
        // Kestrel persists through Original, Expanded, and Switched; Falcon is introduced at Expanded.
        const base = makePlainSeasonInput();

        const extraFact = CastawayFact.make({
          wikiPageId: 107,
          name: "Liam Grant",
          birthDate: date("1991-02-14"),
          revId: 1070,
        });

        const pageIdByTitle = new Map(base.pageIdByTitle);
        pageIdByTitle.set("Liam Grant", 107);
        const castawaysByPageId = new Map(base.castawaysByPageId);
        castawaysByPageId.set(107, extraFact);

        const dep = (name: string): EpisodeDeparture =>
          EpisodeDeparture.make({
            names: [name],
            pages: [null],
            rounds: ["2-1"],
            tribeKey: "kestrel",
            finish: [],
          });

        const cast: ReadonlyArray<CastRow> = [
          CastRow.make({
            ...base.tables.cast[0]!,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Expanded", null, null, "out"),
              tribeCell("Switched", null, null, "out"),
              tribeCell("Merged", null, null, "out"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 1 })],
                juryOrdinal: null,
                day: 3,
                raw: "1st Voted Out / Day 3",
              }),
            ],
            votesAgainst: 3,
          }),
          CastRow.make({
            ...base.tables.cast[1]!,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Expanded", "falcon", "Falcon"),
              tribeCell("Switched", null, null, "out"),
              tribeCell("Merged", null, null, "out"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 2 })],
                juryOrdinal: null,
                day: 6,
                raw: "2nd Voted Out / Day 6",
              }),
            ],
            votesAgainst: 2,
          }),
          CastRow.make({
            row: 4,
            page: "Liam Grant",
            name: "Liam Grant",
            age: 34,
            hometown: "Miami, Florida",
            occupation: "Chef",
            isReturnee: false,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Expanded", "falcon", "Falcon"),
              tribeCell("Switched", "kestrel", "Kestrel"),
              tribeCell("Merged", null, null, "out"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 3 })],
                juryOrdinal: null,
                day: 9,
                raw: "3rd Voted Out / Day 9",
              }),
            ],
            returnStatus: null,
            votesAgainst: 3,
          }),
          CastRow.make({
            ...base.tables.cast[2]!,
            row: 5,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Expanded", "kestrel", "Kestrel"),
              tribeCell("Switched", "kestrel", "Kestrel"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 4 })],
                juryOrdinal: 1,
                day: 12,
                raw: "4th Voted Out / 1st Jury Member / Day 12",
              }),
            ],
            votesAgainst: 5,
          }),
          CastRow.make({
            ...base.tables.cast[3]!,
            row: 6,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Expanded", "osprey", "Osprey"),
              tribeCell("Switched", "osprey", "Osprey"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 5 })],
                juryOrdinal: 2,
                day: 15,
                raw: "5th Voted Out / 2nd Jury Member / Day 15",
              }),
            ],
            votesAgainst: 2,
          }),
          CastRow.make({
            ...base.tables.cast[4]!,
            row: 7,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Expanded", "osprey", "Osprey"),
              tribeCell("Switched", "kestrel", "Kestrel"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            votesAgainst: 2,
          }),
          CastRow.make({
            ...base.tables.cast[5]!,
            row: 8,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Expanded", "falcon", "Falcon"),
              tribeCell("Switched", "osprey", "Osprey"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            votesAgainst: 0,
          }),
        ];

        const episodes: ReadonlyArray<EpisodeRow> = [
          EpisodeRow.make({
            number: 1,
            title: "Ep 1",
            airDate: "May 1, 2025",
            kind: "regular",
            departures: [dep("Caleb")],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 2,
            title: "Ep 2",
            airDate: "May 8, 2025",
            kind: "regular",
            departures: [dep("Nadia")],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 3,
            title: "Ep 3",
            airDate: "May 15, 2025",
            kind: "regular",
            departures: [dep("Liam")],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 4,
            title: "Ep 4",
            airDate: "May 22, 2025",
            kind: "regular",
            departures: [dep("Owen")],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 5,
            title: "Ep 5",
            airDate: "May 29, 2025",
            kind: "regular",
            departures: [dep("Tessa")],
            sideDepartures: [],
          }),
        ];

        const voteTable = VoteTable.make({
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
              tally: "3-1",
              tallyId: "3:2",
              isJury: false,
            }),
            VoteColumn.make({
              col: 3,
              phaseLabel: "Expanded Tribes",
              episode: 2,
              votedOut: VotedOutCell.make({
                text: "Nadia",
                page: "Nadia Reid",
                key: "falcon",
                marker: false,
              }),
              tally: "2-1",
              tallyId: "3:3",
              isJury: false,
            }),
            VoteColumn.make({
              col: 4,
              phaseLabel: "Switched Tribes",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Liam",
                page: "Liam Grant",
                key: "kestrel",
                marker: false,
              }),
              tally: "2-1",
              tallyId: "3:4",
              isJury: false,
            }),
            // Omitted phaseLabel on Merged columns (ragged phase header row, as in Season 50).
            VoteColumn.make({
              col: 5,
              phaseLabel: "",
              episode: 4,
              votedOut: VotedOutCell.make({
                text: "Owen",
                page: "Owen Brooks",
                key: "vespera",
                marker: false,
              }),
              tally: "3-1",
              tallyId: "3:5",
              isJury: false,
            }),
            VoteColumn.make({
              col: 6,
              phaseLabel: "",
              episode: 5,
              votedOut: VotedOutCell.make({
                text: "Tessa",
                page: "Tessa Cole",
                key: "vespera",
                marker: false,
              }),
              tally: "2-1",
              tallyId: "3:6",
              isJury: false,
            }),
            VoteColumn.make({
              col: 7,
              phaseLabel: "",
              episode: 5,
              votedOut: VotedOutCell.make({
                text: "Devon",
                page: "Devon Park",
                key: "vespera",
                marker: false,
              }),
              tally: "2-0",
              tallyId: "3:7",
              isJury: true,
            }),
            VoteColumn.make({
              col: 8,
              phaseLabel: "",
              episode: 5,
              votedOut: VotedOutCell.make({
                text: "Maya",
                page: "Maya Lin",
                key: "vespera",
                marker: false,
              }),
              tally: "2-0",
              tallyId: "3:7",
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
                [vote("Nadia", "falcon")],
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
                [vote("Liam", "kestrel")],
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
                [absent()],
                [vote("Owen", "vespera")],
                [vote("Devon", "vespera")],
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
                [vote("Liam", "kestrel")],
                [vote("Devon", "vespera")],
                [out()],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Liam",
              page: null,
              rows: [8],
              cells: [
                [vote("Caleb", "kestrel")],
                [vote("Nadia", "falcon")],
                [vote("Owen", "kestrel")],
                [out()],
                [out()],
                [out()],
                [out()],
              ],
            }),
            VoterRow.make({
              name: "Nadia",
              page: null,
              rows: [9],
              cells: [
                [absent()],
                [vote("Liam", "falcon")],
                [out()],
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
              cells: [
                [vote("Owen", "kestrel")],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
              ],
            }),
          ],
        });

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            episodes,
            voteTable,
            seasonInfobox: withInfobox(base.seasonInfobox, {
              finaleDate: date("2025-05-29"),
              survivors: cast.length,
              episodes: episodes.length,
            }),
            pageIdByTitle,
            castawaysByPageId,
            tribeColors: new Map([
              ["kestrel", "#C04020"],
              ["osprey", "#2060A0"],
              ["falcon", "#208040"],
              ["vespera", "#503080"],
            ]),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status !== "published") {
          return;
        }

        const { season } = result;
        const epNumById = new Map(season.episodes.map((e) => [e.id, e.number]));

        expect(
          season.phases.map((p) => [p.ordinal, p.kind, epNumById.get(p.startEpisodeId)]),
        ).toEqual([
          [1, "original", 1],
          [2, "swap", 2],
          [3, "swap", 3],
          [4, "merged", 4],
        ]);
        // Tribe continuity: Kestrel is ONE Tribe reused across Original, Expanded, and Switched.
        expect(season.tribes.map((t) => t.name)).toEqual([
          "Kestrel",
          "Osprey",
          "Falcon",
          "Vespera",
        ]);
        expect(season.tribeMemberships.every((m) => m.startEpisodeId === null)).toBe(true);
      }),
  );

  it.effect(
    "assembles mid-phase moves (Post-Mutiny) and late joins from Exile as Tribe Memberships with a start Episode",
    () =>
      Effect.gen(function* () {
        // 6 castaways, 5 episodes, 2 Phases (Original Ep 1..3, Merged Ep 4..5).
        // - Devon starts Original on Exile in Ep 1, joins Osprey in Ep 2 (single Phase 1 membership with startEpisodeId = Ep 2).
        // - Owen mutinies from Kestrel to Osprey in Ep 3 (second Phase 1 membership with startEpisodeId = Ep 3; no extra Phase).
        const base = makePlainSeasonInput();

        const dep = (name: string): EpisodeDeparture =>
          EpisodeDeparture.make({
            names: [name],
            pages: [null],
            rounds: ["2-1"],
            tribeKey: "kestrel",
            finish: [],
          });

        const cast: ReadonlyArray<CastRow> = [
          CastRow.make({
            ...base.tables.cast[0]!,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Post-Mutiny", null, null, "out"),
              tribeCell("Merged", null, null, "out"),
            ],
            votesAgainst: 2,
          }),
          CastRow.make({
            ...base.tables.cast[1]!,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Post-Mutiny", null, null, "out"),
              tribeCell("Merged", null, null, "out"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 2 })],
                juryOrdinal: null,
                day: 6,
                raw: "2nd Voted Out / Day 6",
              }),
            ],
            votesAgainst: 2,
          }),
          CastRow.make({
            ...base.tables.cast[2]!,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Post-Mutiny", "osprey", "Osprey"),
              tribeCell("Merged", null, null, "out"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 3 })],
                juryOrdinal: 1,
                day: 9,
                raw: "3rd Voted Out / 1st Jury Member / Day 9",
              }),
            ],
            votesAgainst: 3,
          }),
          CastRow.make({
            ...base.tables.cast[3]!,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Post-Mutiny", "osprey", "Osprey"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 4 })],
                juryOrdinal: 2,
                day: 12,
                raw: "4th Voted Out / 2nd Jury Member / Day 12",
              }),
            ],
            votesAgainst: 3,
          }),
          CastRow.make({
            ...base.tables.cast[4]!,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Post-Mutiny", "osprey", "Osprey"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            votesAgainst: 2,
          }),
          CastRow.make({
            ...base.tables.cast[5]!,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Post-Mutiny", "kestrel", "Kestrel"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            votesAgainst: 0,
          }),
        ];

        const episodes: ReadonlyArray<EpisodeRow> = [
          EpisodeRow.make({
            number: 1,
            title: "Ep 1",
            airDate: "May 1, 2025",
            kind: "regular",
            departures: [dep("Caleb")],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 2,
            title: "Ep 2",
            airDate: "May 8, 2025",
            kind: "regular",
            departures: [dep("Nadia")],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 3,
            title: "Ep 3",
            airDate: "May 15, 2025",
            kind: "regular",
            departures: [dep("Owen")],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 4,
            title: "Ep 4",
            airDate: "May 22, 2025",
            kind: "regular",
            departures: [dep("Tessa")],
            sideDepartures: [],
          }),
        ];

        const voteTable = VoteTable.make({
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
              tally: "2-1",
              tallyId: "3:3",
              isJury: false,
            }),
            VoteColumn.make({
              col: 4,
              phaseLabel: "Post-Mutiny",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Owen",
                page: "Owen Brooks",
                key: "osprey",
                marker: false,
              }),
              tally: "2-1",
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
            // Maya is Exiled mid-phase in Ep 2 (NOT Ep 1), so her Original membership stays startEpisodeId: null.
            VoterRow.make({
              name: "Maya",
              page: null,
              rows: [4],
              cells: [
                [vote("Caleb", "kestrel")],
                [status("Exiled")],
                [absent()],
                [vote("Tessa", "vespera")],
                [juryFinalist()],
                [juryFinalist()],
              ],
            }),
            // Devon starts Original on Exile in Ep 1 and joins Osprey in Ep 2.
            VoterRow.make({
              name: "Devon",
              page: null,
              rows: [5],
              cells: [
                [status("Exiled")],
                [vote("Nadia", "osprey")],
                [vote("Owen", "osprey")],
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
                [vote("Nadia", "osprey")],
                [vote("Owen", "osprey")],
                [vote("Devon", "vespera")],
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
                [vote("Devon", "osprey")],
                [out()],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Nadia",
              page: null,
              rows: [8],
              cells: [[absent()], [vote("Tessa", "osprey")], [out()], [out()], [out()], [out()]],
            }),
            VoterRow.make({
              name: "Caleb",
              page: null,
              rows: [9],
              cells: [[vote("Owen", "kestrel")], [out()], [out()], [out()], [out()], [out()]],
            }),
          ],
        });

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({ cast, episodes, voteTable }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status !== "published") {
          return;
        }

        const { season } = result;
        const epNumById = new Map(season.episodes.map((e) => [e.id, e.number]));
        const tribeNameById = new Map(season.tribes.map((t) => [t.id, t.name]));
        const appearanceByName = new Map(season.appearances.map((a) => [a.billedName, a.id]));

        // Post-Mutiny does NOT create a new Phase (ADR 0002).
        expect(season.phases).toHaveLength(2);
        expect(season.phases.map((p) => p.kind)).toEqual(["original", "merged"]);

        const originalPhaseId = season.phases[0]!.id;

        // Devon: late join from Exile -> 1 Phase 1 membership starting at Ep 2.
        const devonPhase1 = season.tribeMemberships.filter(
          (m) => m.appearanceId === appearanceByName.get("Devon") && m.phaseId === originalPhaseId,
        );

        expect(
          devonPhase1.map((m) => [
            tribeNameById.get(m.tribeId),
            m.startEpisodeId === null ? null : epNumById.get(m.startEpisodeId),
          ]),
        ).toEqual([["Osprey", 2]]);

        // Owen: mutiny within Phase 1 -> 2 Phase 1 memberships (Kestrel at start, Osprey at Ep 3).
        const owenPhase1 = season.tribeMemberships.filter(
          (m) => m.appearanceId === appearanceByName.get("Owen") && m.phaseId === originalPhaseId,
        );

        expect(
          owenPhase1.map((m) => [
            tribeNameById.get(m.tribeId),
            m.startEpisodeId === null ? null : epNumById.get(m.startEpisodeId),
          ]),
        ).toEqual([
          ["Kestrel", null],
          ["Osprey", 3],
        ]);

        // Maya (mid-phase Exile in Ep 2) and Tessa (did not mutiny): 1 Phase 1 membership with null start.
        const mayaPhase1 = season.tribeMemberships.filter(
          (m) => m.appearanceId === appearanceByName.get("Maya") && m.phaseId === originalPhaseId,
        );

        expect(mayaPhase1.map((m) => m.startEpisodeId)).toEqual([null]);

        const tessaPhase1 = season.tribeMemberships.filter(
          (m) => m.appearanceId === appearanceByName.get("Tessa") && m.phaseId === originalPhaseId,
        );

        expect(tessaPhase1).toHaveLength(1);
        expect(tessaPhase1[0]?.startEpisodeId).toBeNull();
      }),
  );

  it.effect(
    "checks Exile only in the new Phase when an earlier departure shares its first Episode",
    () =>
      Effect.gen(function* () {
        const { cast, episodes, voteTable } = makePlainSeasonInput().tables;

        // Nadia's evacuation precedes the Merge in Episode 3. Maya is Exiled
        // for the first merged council, then joins Vespera in Episode 4.
        const input = makePlainSeasonInput({
          cast: cast.map((row) =>
            row.page === "Owen Brooks" ? CastRow.make({ ...row, votesAgainst: 3 }) : row,
          ),
          episodes: episodes.with(1, EpisodeRow.make({ ...episodes[1]!, departures: [] })).with(
            2,
            EpisodeRow.make({
              ...episodes[2]!,
              departures: [
                ...episodes[1]!.departures,
                EpisodeDeparture.make({ ...episodes[2]!.departures[0]!, rounds: ["2-0"] }),
              ],
            }),
          ),
          voteTable: VoteTable.make({
            columns: voteTable.columns
              .with(1, VoteColumn.make({ ...voteTable.columns[1]!, episode: 3 }))
              .with(2, VoteColumn.make({ ...voteTable.columns[2]!, tally: "2-0" })),
            voters: voteTable.voters.map((row) =>
              row.name === "Maya"
                ? VoterRow.make({ ...row, cells: row.cells.with(2, [status("Exiled")]) })
                : row,
            ),
          }),
        });

        const result = yield* runSeasonPipeline(input).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
        );

        expect(result.status).toBe("published");

        if (result.status === "published") {
          const { appearances, tribeMemberships, phases, episodes: aired } = result.season;

          expect(tribeMemberships).toContainEqual(
            expect.objectContaining({
              appearanceId: appearances.find((a) => a.billedName === "Maya")?.id,
              phaseId: phases[1]?.id,
              startEpisodeId: aired[3]?.id,
            }),
          );
        }
      }),
  );

  it.effect(
    "folds Mergatory into the merged Phase and lists the merged Tribe on Mergatory and split merge councils",
    () =>
      Effect.gen(function* () {
        // 6 castaways, 3 episodes:
        // Ep 1 (Original): Caleb voted out.
        // Ep 2 (Mergatory, key="none"): Nadia voted out by losing group -> folded into merged Phase, tribeIds=[Vespera].
        // Ep 3 (Merged Tribe, split councils): Owen voted out in group 1 (vespera) and Tessa in group 2 (key="none") -> both list [Vespera].
        const base = makePlainSeasonInput();

        const dep = (names: readonly [string, ...Array<string>]): EpisodeDeparture =>
          EpisodeDeparture.make({
            names: [...names],
            pages: [null, ...names.slice(1).map(() => null)],
            rounds: ["2-1"],
            tribeKey: "kestrel",
            finish: [],
          });

        const cast: ReadonlyArray<CastRow> = [
          base.tables.cast[0]!,
          CastRow.make({
            ...base.tables.cast[1]!,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 2 })],
                juryOrdinal: null,
                day: 6,
                raw: "2nd Voted Out / Day 6",
              }),
            ],
            votesAgainst: 2,
          }),
          CastRow.make({
            ...base.tables.cast[2]!,
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 3 })],
                juryOrdinal: 1,
                day: 12,
                raw: "3rd Voted Out / 1st Jury Member / Day 12",
              }),
            ],
            votesAgainst: 2,
          }),
          CastRow.make({
            ...base.tables.cast[3]!,
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 4 })],
                juryOrdinal: 2,
                day: 12,
                raw: "4th Voted Out / 2nd Jury Member / Day 12",
              }),
            ],
            votesAgainst: 2,
          }),
          base.tables.cast[4]!,
          CastRow.make({ ...base.tables.cast[5]!, votesAgainst: 0 }),
        ];

        const episodes: ReadonlyArray<EpisodeRow> = [
          EpisodeRow.make({
            number: 1,
            title: "Ep 1",
            airDate: "May 1, 2025",
            kind: "regular",
            departures: [dep(["Caleb"])],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 2,
            title: "Ep 2",
            airDate: "May 8, 2025",
            kind: "regular",
            departures: [dep(["Nadia"])],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 3,
            title: "Ep 3",
            airDate: "May 15, 2025",
            kind: "regular",
            departures: [dep(["Owen"]), dep(["Tessa"])],
            sideDepartures: [],
          }),
        ];

        const voteTable = VoteTable.make({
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
              phaseLabel: "Mergatory",
              episode: 2,
              votedOut: VotedOutCell.make({
                text: "Nadia",
                page: "Nadia Reid",
                key: "none",
                marker: false,
              }),
              tally: "2-1",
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
              tally: "1-0",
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
                key: "none",
                marker: false,
              }),
              tally: "1-0",
              tallyId: "3:5",
              isJury: false,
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
              tally: "2-0",
              tallyId: "3:6",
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
                [vote("Nadia", "none")],
                [vote("Owen", "vespera")],
                [absent()],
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
                [absent()],
                [vote("Tessa", "none")],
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
                [vote("Nadia", "none")],
                [absent()],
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
                [noVote()],
                [out()],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Nadia",
              page: null,
              rows: [8],
              cells: [[absent()], [vote("Tessa", "none")], [out()], [out()], [out()], [out()]],
            }),
            VoterRow.make({
              name: "Caleb",
              page: null,
              rows: [9],
              cells: [[vote("Owen", "kestrel")], [out()], [out()], [out()], [out()], [out()]],
            }),
          ],
        });

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            episodes,
            voteTable,
            seasonInfobox: withInfobox(base.seasonInfobox, {
              finaleDate: date("2025-05-15"),
              survivors: cast.length,
              episodes: episodes.length,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status !== "published") {
          return;
        }

        const { season } = result;
        const epNumById = new Map(season.episodes.map((e) => [e.id, e.number]));
        const vespera = season.tribes.find((t) => t.name === "Vespera")!;

        // Only 2 Phases; merged Phase starts at Ep 2 (Mergatory).
        expect(
          season.phases.map((p) => [p.ordinal, p.kind, epNumById.get(p.startEpisodeId)]),
        ).toEqual([
          [1, "original", 1],
          [2, "merged", 2],
        ]);
        // Councils 2 (Mergatory), 3 (split group 1), and 4 (split group 2) all list [Vespera].
        expect(season.tribalCouncils).toHaveLength(4);
        expect(season.tribalCouncils[1]?.tribeIds).toEqual([vespera.id]);
        expect(season.tribalCouncils[2]?.tribeIds).toEqual([vespera.id]);
        expect(season.tribalCouncils[3]?.tribeIds).toEqual([vespera.id]);
      }),
  );

  it.effect(
    "assembles one council with several Exits (distinct orders), two-row voters, and Revote rounds (Tie / Null / Deadlock)",
    () =>
      Effect.gen(function* () {
        // 6 castaways, 3 episodes:
        // Ep 1 (Original): Tie (2-2) -> Revote (2-0) voting out Caleb; Maya is a two-row voter with 2 ballots in round 1.
        // Ep 2 (Merged): Null (0-0) -> Deadlock (2-2) -> Nadia voted out by consensus (Voted Out, No vote).
        // Ep 3 (Merged): One council with TWO Exits (Owen & Tessa under shared tallyId, 3rd & 4th Voted Out).
        const base = makePlainSeasonInput();

        const dep = (names: readonly [string, ...Array<string>]): EpisodeDeparture =>
          EpisodeDeparture.make({
            names: [...names],
            pages: [null, ...names.slice(1).map(() => null)],
            rounds: ["2-1"],
            tribeKey: "kestrel",
            finish: [],
          });

        const cast: ReadonlyArray<CastRow> = [
          CastRow.make({
            ...base.tables.cast[0]!,
            votesAgainst: 4,
          }),
          CastRow.make({
            ...base.tables.cast[1]!,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 2 })],
                juryOrdinal: null,
                day: 6,
                raw: "2nd Voted Out / Day 6",
              }),
            ],
            votesAgainst: 4,
          }),
          CastRow.make({
            ...base.tables.cast[2]!,
            finish: [
              FinishBlock.make({
                events: [
                  FinishEvent.cases.voted_out.make({ ordinal: 3 }),
                  FinishEvent.cases.voted_out.make({ ordinal: 4 }),
                ],
                juryOrdinal: 1,
                day: 12,
                raw: "3rd & 4th Voted Out / 1st & 2nd Jury Members / Day 12",
              }),
            ],
            votesAgainst: 4,
          }),
          CastRow.make({
            ...base.tables.cast[3]!,
            finish: [
              FinishBlock.make({
                events: [
                  FinishEvent.cases.voted_out.make({ ordinal: 3 }),
                  FinishEvent.cases.voted_out.make({ ordinal: 4 }),
                ],
                juryOrdinal: 1,
                day: 12,
                raw: "3rd & 4th Voted Out / 1st & 2nd Jury Members / Day 12",
              }),
            ],
            votesAgainst: 1,
          }),
          base.tables.cast[4]!,
          CastRow.make({
            ...base.tables.cast[5]!,
            votesAgainst: 6,
          }),
        ];

        const episodes: ReadonlyArray<EpisodeRow> = [
          EpisodeRow.make({
            number: 1,
            title: "Ep 1",
            airDate: "May 1, 2025",
            kind: "regular",
            departures: [dep(["Caleb"])],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 2,
            title: "Ep 2",
            airDate: "May 8, 2025",
            kind: "regular",
            departures: [dep(["Nadia"])],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 3,
            title: "Ep 3",
            airDate: "May 15, 2025",
            kind: "regular",
            departures: [dep(["Owen", "Tessa"])],
            sideDepartures: [],
          }),
        ];

        const voteTable = VoteTable.make({
          columns: [
            // Council 1: Tie -> Caleb (Ep 1)
            VoteColumn.make({
              col: 2,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({ text: "Tie", page: null, key: "tie", marker: true }),
              tally: "2-2",
              tallyId: "3:2",
              isJury: false,
            }),
            VoteColumn.make({
              col: 3,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({
                text: "Caleb",
                page: "Caleb Stone",
                key: "kestrel",
                marker: false,
              }),
              tally: "2-0",
              tallyId: "3:3",
              isJury: false,
            }),
            // Council 2: Null -> Deadlock -> Nadia (consensus Voted Out, Ep 2)
            VoteColumn.make({
              col: 4,
              phaseLabel: "Merged Tribe",
              episode: 2,
              votedOut: VotedOutCell.make({ text: "Null", page: null, key: "tie", marker: true }),
              tally: "0-0",
              tallyId: "3:4",
              isJury: false,
            }),
            VoteColumn.make({
              col: 5,
              phaseLabel: "Merged Tribe",
              episode: 2,
              votedOut: VotedOutCell.make({
                text: "Deadlock",
                page: null,
                key: "tie",
                marker: true,
              }),
              tally: "2-2",
              tallyId: "3:5",
              isJury: false,
            }),
            VoteColumn.make({
              col: 6,
              phaseLabel: "Merged Tribe",
              episode: 2,
              votedOut: VotedOutCell.make({
                text: "Nadia",
                page: "Nadia Reid",
                key: "vespera",
                marker: false,
              }),
              tally: "No vote",
              tallyId: "3:6",
              isJury: false,
            }),
            // Council 3: Double boot (Owen & Tessa share tallyId "3:7", Ep 3)
            VoteColumn.make({
              col: 7,
              phaseLabel: "Merged Tribe",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Owen",
                page: "Owen Brooks",
                key: "vespera",
                marker: false,
              }),
              tally: "2-1-1",
              tallyId: "3:7",
              isJury: false,
            }),
            VoteColumn.make({
              col: 8,
              phaseLabel: "Merged Tribe",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Tessa",
                page: "Tessa Cole",
                key: "vespera",
                marker: false,
              }),
              tally: "2-1-1",
              tallyId: "3:7",
              isJury: false,
            }),
            // Jury Vote (Ep 3)
            VoteColumn.make({
              col: 9,
              phaseLabel: "Merged Tribe",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Devon",
                page: "Devon Park",
                key: "vespera",
                marker: false,
              }),
              tally: "2-0",
              tallyId: "3:9",
              isJury: true,
            }),
            VoteColumn.make({
              col: 10,
              phaseLabel: "Merged Tribe",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Maya",
                page: "Maya Lin",
                key: "vespera",
                marker: false,
              }),
              tally: "2-0",
              tallyId: "3:9",
              isJury: true,
            }),
          ],
          voters: [
            // Two-row voter Maya casts 2 ballots in Council 1 Round 1 (col 0), 1 spanned ballot in Council 3 (col 5 has [vote], col 6 has []).
            VoterRow.make({
              name: "Maya",
              page: null,
              rows: [4, 5],
              cells: [
                [vote("Caleb", "kestrel"), vote("Caleb", "kestrel")],
                [vote("Caleb", "kestrel")],
                [vote("Nadia", "vespera", true)],
                [vote("Nadia", "vespera")],
                [noVote()],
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
                [vote("Nadia", "vespera", true)],
                [vote("Nadia", "vespera")],
                [noVote()],
                [vote("Owen", "vespera")],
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
                [absent()],
                [absent()],
                [vote("Maya", "vespera", true)],
                [vote("Owen", "vespera")],
                [noVote()],
                [vote("Tessa", "vespera")],
                [],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Owen",
              page: null,
              rows: [8],
              cells: [
                [vote("Maya", "kestrel")],
                [vote("Caleb", "kestrel")],
                [vote("Maya", "vespera", true)],
                [vote("Owen", "vespera")],
                [noVote()],
                [vote("Maya", "vespera")],
                [],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Nadia",
              page: null,
              rows: [9],
              cells: [
                [absent()],
                [absent()],
                [vote("Maya", "vespera", true)],
                [noVote()],
                [status("Voted Out")],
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
              cells: [
                [vote("Maya", "kestrel")],
                [noVote()],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
              ],
            }),
          ],
        });

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            cast,
            episodes,
            voteTable,
            seasonInfobox: withInfobox(base.seasonInfobox, {
              finaleDate: date("2025-05-15"),
              survivors: cast.length,
              episodes: episodes.length,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status !== "published") {
          return;
        }

        const { season, derivedSeason } = result;
        const appearanceByName = new Map(season.appearances.map((a) => [a.billedName, a.id]));

        // 3 Tribal Councils total (Tie+Revote = 1, Null+Deadlock+Consensus = 1, Double Boot = 1).
        expect(season.tribalCouncils).toHaveLength(3);

        // Council 1: round 1 has 4 votes (2 from Maya + Owen + Caleb), round 2 has 2 votes.
        const tc1 = season.tribalCouncils[0]!;

        const tc1MayaR1 = tc1.votes.filter(
          (v) => v.round === 1 && v.voterId === appearanceByName.get("Maya"),
        );

        expect(tc1MayaR1).toHaveLength(2);
        expect(tc1.votes.filter((v) => v.round === 1)).toHaveLength(4);
        expect(tc1.votes.filter((v) => v.round === 2)).toHaveLength(2);

        // Council 2: round 1 has 5 nullified votes, round 2 has 4 revote ballots; Nadia's Exit is voted_out linked to tc2.
        const tc2 = season.tribalCouncils[1]!;

        expect(tc2.votes.filter((v) => v.round === 1 && v.nullified)).toHaveLength(5);
        expect(tc2.votes.filter((v) => v.round === 2 && !v.nullified)).toHaveLength(4);

        const nadiaExit = season.exits.find(
          (e) => e.appearanceId === appearanceByName.get("Nadia"),
        );

        expect(nadiaExit?.kind).toBe("voted_out");
        expect(nadiaExit?.tribalCouncilId).toBe(tc2.id);

        // Council 3: 4 votes in round 1 (no double-counting from spanned cells), TWO Exits (Owen order 3, Tessa order 4) linked to tc3.
        const tc3 = season.tribalCouncils[2]!;

        expect(tc3.votes).toHaveLength(4);

        const owenExit = season.exits.find((e) => e.appearanceId === appearanceByName.get("Owen"));

        const tessaExit = season.exits.find(
          (e) => e.appearanceId === appearanceByName.get("Tessa"),
        );

        expect(owenExit?.tribalCouncilId).toBe(tc3.id);
        expect(tessaExit?.tribalCouncilId).toBe(tc3.id);
        expect(owenExit?.order).toBe(3);
        expect(tessaExit?.order).toBe(4);

        const derivedOwen = derivedSeason.appearances.find(
          (a) => a.id === appearanceByName.get("Owen"),
        );

        const derivedTessa = derivedSeason.appearances.find(
          (a) => a.id === appearanceByName.get("Tessa"),
        );

        expect(derivedOwen?.bootOrder).toBe(3);
        expect(derivedTessa?.bootOrder).toBe(4);
      }),
  );

  it.effect(
    "applies structural Exit-kind rules (deadlocked Revote -> rock_draw / fire_making at F4; zero-ballot F4 in S35-50 -> fire_making) and rejects ambiguous departures otherwise",
    () =>
      Effect.gen(function* () {
        // 6 castaways, 4 episodes:
        // Ep 1 (6 left): Caleb voted out.
        // Ep 2 (5 left, Merged): Tie -> Deadlock -> Nadia (Eliminated / Tiebreaker) => rock_draw!
        // Ep 3 (4 left, Merged): Owen (Eliminated / No vote, zero ballots):
        //   - in Season 45 (35-50) => fire_making with a zero-ballot Tribal Council!
        //   - in Season 34 (pre-35) => blocked with ambiguous_exit_kind!
        // Ep 4 (3 left, Merged): Tessa voted out (or F3 FTC with Devon & Maya; here 2 finalists so Tessa voted out at F3? Wait: if Owen leaves at F4, 3 remain -> F3 FTC!).
        // Let's use 3 Finalists (Maya winner, Devon & Tessa runners-up) so Ep 3 is literally F4 -> F3!
        const base = makePlainSeasonInput();

        const dep = (name: string): EpisodeDeparture =>
          EpisodeDeparture.make({
            names: [name],
            pages: [null],
            rounds: ["2-1"],
            tribeKey: "kestrel",
            finish: [],
          });

        const makeCast = (f4Deadlock: boolean): ReadonlyArray<CastRow> => [
          base.tables.cast[0]!,
          CastRow.make({
            ...base.tables.cast[1]!,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.eliminated.make({ ordinal: 1 })],
                juryOrdinal: 1,
                day: 10,
                raw: "1st Eliminated / 1st Jury Member / Day 10",
              }),
            ],
            votesAgainst: 0,
          }),
          CastRow.make({
            ...base.tables.cast[2]!,
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.eliminated.make({ ordinal: 2 })],
                juryOrdinal: 2,
                day: 14,
                raw: "2nd Eliminated / 2nd Jury Member / Day 14",
              }),
            ],
            votesAgainst: f4Deadlock ? 7 : 5,
          }),
          CastRow.make({
            ...base.tables.cast[3]!,
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.runner_up.make({ place: 2 })],
                juryOrdinal: null,
                day: 16,
                raw: "Co-Runners-Up / Day 16",
              }),
            ],
            votesAgainst: 0,
          }),
          CastRow.make({
            ...base.tables.cast[4]!,
            votesAgainst: f4Deadlock ? 6 : 4,
          }),
          CastRow.make({
            ...base.tables.cast[5]!,
            votesAgainst: 1,
          }),
        ];

        const cast = makeCast(false);

        const episodes: ReadonlyArray<EpisodeRow> = [
          EpisodeRow.make({
            number: 1,
            title: "Ep 1",
            airDate: "May 1, 2025",
            kind: "regular",
            departures: [dep("Caleb")],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 2,
            title: "Ep 2",
            airDate: "May 8, 2025",
            kind: "regular",
            departures: [dep("Nadia")],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 3,
            title: "Ep 3",
            airDate: "May 15, 2025",
            kind: "regular",
            departures: [dep("Owen")],
            sideDepartures: [],
          }),
        ];

        const threeEpInfobox = withInfobox(base.seasonInfobox, {
          finaleDate: date("2025-05-15"),
          survivors: cast.length,
          episodes: episodes.length,
        });

        const makeVoteTable = (f4Deadlock: boolean): VoteTable =>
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
              // Ep 2 (5 left): Tie -> Deadlock -> Nadia (Eliminated / Tiebreaker) => rock_draw.
              VoteColumn.make({
                col: 3,
                phaseLabel: "Merged Tribe",
                episode: 2,
                votedOut: VotedOutCell.make({ text: "Tie", page: null, key: "tie", marker: true }),
                tally: "2-2-1",
                tallyId: "3:3",
                isJury: false,
              }),
              VoteColumn.make({
                col: 4,
                phaseLabel: "Merged Tribe",
                episode: 2,
                votedOut: VotedOutCell.make({
                  text: "Deadlock",
                  page: null,
                  key: "tie",
                  marker: true,
                }),
                tally: "2-2",
                tallyId: "3:4",
                isJury: false,
              }),
              VoteColumn.make({
                col: 5,
                phaseLabel: "Merged Tribe",
                episode: 2,
                votedOut: VotedOutCell.make({
                  text: "Nadia",
                  page: "Nadia Reid",
                  key: "vespera",
                  marker: false,
                }),
                tally: "Tiebreaker",
                tallyId: "3:5",
                isJury: false,
              }),
              // Ep 3 (4 left): either Tie -> Deadlock -> Owen (F4 deadlocked fire_making) OR zero-ballot F4 council.
              ...(f4Deadlock
                ? [
                    VoteColumn.make({
                      col: 6,
                      phaseLabel: "Merged Tribe",
                      episode: 3,
                      votedOut: VotedOutCell.make({
                        text: "Tie",
                        page: null,
                        key: "tie",
                        marker: true,
                      }),
                      tally: "2-2",
                      tallyId: "3:6",
                      isJury: false,
                    }),
                    VoteColumn.make({
                      col: 7,
                      phaseLabel: "Merged Tribe",
                      episode: 3,
                      votedOut: VotedOutCell.make({
                        text: "Owen",
                        page: "Owen Brooks",
                        key: "vespera",
                        marker: false,
                      }),
                      tally: "Tiebreaker",
                      tallyId: "3:7",
                      isJury: false,
                    }),
                  ]
                : [
                    VoteColumn.make({
                      col: 6,
                      phaseLabel: "Merged Tribe",
                      episode: 3,
                      votedOut: VotedOutCell.make({
                        text: "Owen",
                        page: "Owen Brooks",
                        key: "vespera",
                        marker: false,
                      }),
                      tally: "No vote",
                      tallyId: "3:6",
                      isJury: false,
                    }),
                  ]),
              VoteColumn.make({
                col: f4Deadlock ? 8 : 7,
                phaseLabel: "Merged Tribe",
                episode: 3,
                votedOut: VotedOutCell.make({
                  text: "Tessa",
                  page: "Tessa Cole",
                  key: "vespera",
                  marker: false,
                }),
                tally: "2-0-0",
                tallyId: "3:9",
                isJury: true,
              }),
              VoteColumn.make({
                col: f4Deadlock ? 9 : 8,
                phaseLabel: "Merged Tribe",
                episode: 3,
                votedOut: VotedOutCell.make({
                  text: "Devon",
                  page: "Devon Park",
                  key: "vespera",
                  marker: false,
                }),
                tally: "2-0-0",
                tallyId: "3:9",
                isJury: true,
              }),
              VoteColumn.make({
                col: f4Deadlock ? 10 : 9,
                phaseLabel: "Merged Tribe",
                episode: 3,
                votedOut: VotedOutCell.make({
                  text: "Maya",
                  page: "Maya Lin",
                  key: "vespera",
                  marker: false,
                }),
                tally: "2-0-0",
                tallyId: "3:9",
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
                  [vote("Owen", "vespera")],
                  [vote("Owen", "vespera")],
                  [noVote()],
                  ...(f4Deadlock ? [[vote("Owen", "vespera")], [noVote()]] : [[noVote()]]),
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
                  [vote("Owen", "vespera")],
                  [vote("Owen", "vespera")],
                  [noVote()],
                  ...(f4Deadlock ? [[vote("Owen", "vespera")], [noVote()]] : [[noVote()]]),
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
                  [vote("Devon", "vespera")],
                  [vote("Devon", "vespera")],
                  [noVote()],
                  ...(f4Deadlock
                    ? [[vote("Devon", "vespera")], [status("Win")]]
                    : [[status("Win")]]),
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
                  [vote("Devon", "vespera")],
                  [vote("Devon", "vespera")],
                  [noVote()],
                  ...(f4Deadlock
                    ? [[vote("Devon", "vespera")], [status("Eliminated")]]
                    : [[status("Eliminated")]]),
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
                  [vote("Maya", "vespera")],
                  [noVote()],
                  [status("Eliminated")],
                  ...(f4Deadlock ? [[out()], [out()]] : [[out()]]),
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
                  [out()],
                  ...(f4Deadlock ? [[out()], [out()]] : [[out()]]),
                  [out()],
                  [out()],
                  [out()],
                ],
              }),
            ],
          });

        // 1. Season 45 (35-50) with zero-ballot F4 council: Nadia = rock_draw, Owen = fire_making (zero-ballot TC).
        const s45 = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 45,
            cast,
            episodes,
            voteTable: makeVoteTable(false),
            seasonInfobox: threeEpInfobox,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(s45.status).toBe("published");

        if (s45.status === "published") {
          const appByName = new Map(s45.season.appearances.map((a) => [a.billedName, a.id]));
          const nadiaExit = s45.season.exits.find((e) => e.appearanceId === appByName.get("Nadia"));
          const owenExit = s45.season.exits.find((e) => e.appearanceId === appByName.get("Owen"));

          expect(nadiaExit?.kind).toBe("rock_draw");
          expect(nadiaExit?.tribalCouncilId).not.toBeNull();
          expect(owenExit?.kind).toBe("fire_making");
          expect(owenExit?.tribalCouncilId).not.toBeNull();

          const owenTc = s45.season.tribalCouncils.find((c) => c.id === owenExit?.tribalCouncilId);

          expect(owenTc?.votes).toEqual([]);
          expect(owenTc?.tribeIds).toHaveLength(1);
        }

        // 2. Redundant exitKind override on structurally-resolved fire_making fails with override_redundant.
        const redundant = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 45,
            cast,
            episodes,
            voteTable: makeVoteTable(false),
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 103,
                  episode: 3,
                  exitKind: "fire_making",
                  revision: 990003,
                  reason: "Structural rule already supplies fire_making.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(redundant.status).toBe("blocked");

        if (redundant.status === "blocked") {
          expect(
            redundant.issues.some(
              (i) =>
                i.kind === "source" &&
                i.stage === "override" &&
                i.errorKind === "override_redundant",
            ),
          ).toBe(true);
        }

        // 3. Season 34 (outside 35-50) with zero-ballot F4 council: Owen is ambiguous and blocks.
        const s34ZeroBallot = yield* runSeasonPipeline(
          makePlainSeasonInput({ season: 34, cast, episodes, voteTable: makeVoteTable(false) }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(s34ZeroBallot.status).toBe("blocked");

        if (s34ZeroBallot.status === "blocked") {
          expect(
            s34ZeroBallot.issues.some(
              (i) => i.kind === "source" && i.errorKind === "ambiguous_exit_kind",
            ),
          ).toBe(true);
        }

        // 4. Season 30 (pre-35) with deadlocked F4 Tie -> Tiebreaker: Nadia = rock_draw, Owen = fire_making!
        const s30DeadlockF4 = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 30,
            cast: makeCast(true),
            episodes,
            voteTable: makeVoteTable(true),
            seasonInfobox: threeEpInfobox,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(s30DeadlockF4.status).toBe("published");

        if (s30DeadlockF4.status === "published") {
          const appByName = new Map(
            s30DeadlockF4.season.appearances.map((a) => [a.billedName, a.id]),
          );

          const nadiaExit = s30DeadlockF4.season.exits.find(
            (e) => e.appearanceId === appByName.get("Nadia"),
          );

          const owenExit = s30DeadlockF4.season.exits.find(
            (e) => e.appearanceId === appByName.get("Owen"),
          );

          expect(nadiaExit?.kind).toBe("rock_draw");
          expect(owenExit?.kind).toBe("fire_making");
          expect(owenExit?.tribalCouncilId).not.toBeNull();
        }

        // 5. Season 12's shape: Episode 3 ends on the F4 tie, and the fire-making airs in Episode 4.
        const splitVoteTable = makeVoteTable(true);

        const runSplitTie = (endsOnCliffhanger: boolean) =>
          runSeasonPipeline(
            makePlainSeasonInput({
              season: 12,
              cast: makeCast(true),
              episodes: [
                ...episodes.slice(0, 2),
                EpisodeRow.make({
                  number: 3,
                  title: "Ep 3",
                  airDate: "May 15, 2025",
                  kind: "regular",
                  departures: [],
                  sideDepartures: [],
                  endsOnCliffhanger,
                }),
                EpisodeRow.make({
                  number: 4,
                  title: "Ep 4",
                  airDate: "May 22, 2025",
                  kind: "regular",
                  departures: [dep("Owen")],
                  sideDepartures: [],
                }),
              ],
              voteTable: VoteTable.make({
                columns: splitVoteTable.columns.map((column) =>
                  column.col >= 7 ? VoteColumn.make({ ...column, episode: 4 }) : column,
                ),
                voters: splitVoteTable.voters,
              }),
              seasonInfobox: withInfobox(base.seasonInfobox, {
                finaleDate: date("2025-05-22"),
                survivors: cast.length,
                episodes: 4,
              }),
            }),
          ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        const splitTie = yield* runSplitTie(true);

        expect(splitTie.status).toBe("published");

        if (splitTie.status === "published") {
          const { season } = splitTie;
          const owenId = season.appearances.find((a) => a.billedName === "Owen")?.id;
          const owenExit = season.exits.find((e) => e.appearanceId === owenId);
          const council = season.tribalCouncils.find((c) => c.id === owenExit?.tribalCouncilId);

          const episodeNumber = (id: string | undefined) =>
            season.episodes.find((episode) => episode.id === id)?.number;

          expect(owenExit?.kind).toBe("fire_making");
          expect(council?.votes).toHaveLength(4);
          expect(episodeNumber(council?.episodeId)).toBe(3);
          expect(episodeNumber(owenExit?.episodeId)).toBe(4);
        }

        // Without the guide's "TBD", a tie with no Exit in its own Episode is a broken vote table.
        const unexplained = yield* runSplitTie(false);

        expect(unexplained.status).toBe("blocked");

        if (unexplained.status === "blocked") {
          expect(
            unexplained.issues.some(
              (i) => i.kind === "source" && i.detail.includes("unresolved round marker"),
            ),
          ).toBe(true);
        }
      }),
  );

  it.effect(
    "starts a Phase in the Episode that ended on a cliffhanger before its first council",
    () =>
      Effect.gen(function* () {
        // S41/S42 shape: the buffs drop in Episode 3, whose council is only in Episode 4.
        const base = makePlainSeasonInput();
        const [ep1, ep2, ep3, ep4] = base.tables.episodes;

        const run = (endsOnCliffhanger: boolean) => {
          const episodes: ReadonlyArray<EpisodeRow> = [
            ep1!,
            ep2!,
            EpisodeRow.make({
              number: 3,
              title: "Broken Hourglass",
              airDate: "May 15, 2025",
              kind: "regular",
              departures: [],
              sideDepartures: [],
              endsOnCliffhanger,
            }),
            EpisodeRow.make({ ...ep3!, number: 4, airDate: "May 22, 2025" }),
            EpisodeRow.make({ ...ep4!, number: 5, airDate: "May 29, 2025" }),
          ];

          return runSeasonPipeline(
            makePlainSeasonInput({
              episodes,
              voteTable: VoteTable.make({
                columns: base.tables.voteTable.columns.map((col) =>
                  VoteColumn.make({
                    ...col,
                    episode: col.episode >= 3 ? col.episode + 1 : col.episode,
                  }),
                ),
                voters: base.tables.voteTable.voters,
              }),
              seasonInfobox: withInfobox(base.seasonInfobox, {
                finaleDate: date("2025-05-29"),
                episodes: episodes.length,
              }),
            }),
          ).pipe(Effect.provide(SecureRandom.layerWebCrypto));
        };

        for (const [endsOnCliffhanger, mergeEpisode] of [
          [true, 3],
          [false, 4],
        ] as const) {
          const result = yield* run(endsOnCliffhanger);

          expect(result.status).toBe("published");

          if (result.status === "published") {
            const merge = result.season.phases.find((phase) => phase.kind === "merged");

            expect(
              result.season.episodes.find((episode) => episode.id === merge?.startEpisodeId)
                ?.number,
            ).toBe(mergeEpisode);
          }
        }
      }),
  );

  it.effect(
    "assembles a mid-season recap Episode with kind 'recap' and no game events when vote-table columns skip its number",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();
        const [ep1, ep2, ep3, ep4] = base.tables.episodes;

        // Insert a mid-season recap at Episode 3 and shift subsequent Episodes to 4 and 5;
        // the vote table has no column for Episode 3 (jumps from 2 to 4).
        const episodes: ReadonlyArray<EpisodeRow> = [
          ep1!,
          ep2!,
          EpisodeRow.make({
            number: 3,
            title: "Closer Look",
            airDate: "May 15, 2025",
            kind: "recap",
            departures: [],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            ...ep3!,
            number: 4,
            airDate: "May 22, 2025",
          }),
          EpisodeRow.make({
            ...ep4!,
            number: 5,
            airDate: "May 29, 2025",
          }),
        ];

        const shiftedColumns = base.tables.voteTable.columns.map((col) =>
          VoteColumn.make({
            ...col,
            episode: col.episode >= 3 ? col.episode + 1 : col.episode,
          }),
        );

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            episodes,
            voteTable: VoteTable.make({
              columns: shiftedColumns,
              voters: base.tables.voteTable.voters,
            }),
            seasonInfobox: withInfobox(base.seasonInfobox, {
              finaleDate: date("2025-05-29"),
              episodes: episodes.length,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status === "published") {
          const { season } = result;

          expect(season.episodes.map((ep) => [ep.number, ep.kind, ep.title, ep.airDate])).toEqual([
            [1, "regular", "First Tide", date("2025-05-01")],
            [2, "regular", "Broken Compass", date("2025-05-08")],
            [3, "recap", "Closer Look", date("2025-05-15")],
            [4, "regular", "High Water", date("2025-05-22")],
            [5, "regular", "Crestfall", date("2025-05-29")],
          ]);

          const epByNumber = new Map(season.episodes.map((ep) => [ep.number, ep]));
          const recapId = epByNumber.get(3)!.id;

          // No game events or Phase starts reference the recap Episode.
          expect(season.tribalCouncils.some((tc) => tc.episodeId === recapId)).toBe(false);
          expect(season.exits.some((exit) => exit.episodeId === recapId)).toBe(false);
          expect(season.phases.some((phase) => phase.startEpisodeId === recapId)).toBe(false);
          expect(season.tribeMemberships.some((m) => m.startEpisodeId === recapId)).toBe(false);
          expect(season.finalTribalCouncil?.episodeId).not.toBe(recapId);

          // Phases, Tribal Councils, Exits, and FTC map to the shifted regular Episodes (1, 2, 4, 5).
          expect(season.phases.map((p) => [p.kind, p.startEpisodeId])).toEqual([
            ["original", epByNumber.get(1)!.id],
            ["merged", epByNumber.get(4)!.id],
          ]);
          expect(season.tribalCouncils.map((tc) => tc.episodeId)).toEqual([
            epByNumber.get(1)!.id,
            epByNumber.get(4)!.id,
            epByNumber.get(5)!.id,
          ]);
          expect(season.exits.map((e) => e.episodeId)).toEqual([
            epByNumber.get(1)!.id,
            epByNumber.get(2)!.id,
            epByNumber.get(4)!.id,
            epByNumber.get(5)!.id,
          ]);
          expect(season.finalTribalCouncil?.episodeId).toBe(epByNumber.get(5)!.id);
        }
      }),
  );

  it.effect(
    "blocks when a recap Episode carries departures or is referenced by a vote-table game event",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();
        const [ep1, ep2, ep3, ep4] = base.tables.episodes;

        // 1. Recap EpisodeRow with non-empty departures fails assembly with inconsistent_data.
        const recapWithDeparture = yield* runSeasonPipeline(
          makePlainSeasonInput({
            episodes: [
              ep1!,
              ep2!,
              EpisodeRow.make({
                number: 3,
                title: "Closer Look",
                airDate: "May 15, 2025",
                kind: "recap",
                departures: ep3!.departures,
                sideDepartures: [],
              }),
              EpisodeRow.make({ ...ep3!, number: 4 }),
              EpisodeRow.make({ ...ep4!, number: 5 }),
            ],
            voteTable: VoteTable.make({
              columns: base.tables.voteTable.columns.map((col) =>
                VoteColumn.make({
                  ...col,
                  episode: col.episode >= 3 ? col.episode + 1 : col.episode,
                }),
              ),
              voters: base.tables.voteTable.voters,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(recapWithDeparture.status).toBe("blocked");

        if (recapWithDeparture.status === "blocked") {
          expect(
            recapWithDeparture.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "assemble" &&
                issue.errorKind === "inconsistent_data" &&
                issue.cell === "ep 3",
            ),
          ).toBe(true);
        }

        // 2. Vote table referencing the recap Episode (Ep 3) is rejected by domain validation.
        const voteRefersToRecap = yield* runSeasonPipeline(
          makePlainSeasonInput({
            episodes: [
              ep1!,
              ep2!,
              EpisodeRow.make({
                number: 3,
                title: "Closer Look",
                airDate: "May 15, 2025",
                kind: "recap",
                departures: [],
                sideDepartures: [],
              }),
              ep4!,
            ],
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(voteRefersToRecap.status).toBe("blocked");

        if (voteRefersToRecap.status === "blocked") {
          expect(
            voteRefersToRecap.issues.some(
              (issue) => issue.kind === "validation" && issue.message.includes("recap Episode 3"),
            ),
          ).toBe(true);
        }
      }),
  );

  it.effect(
    "assembles a Double Duo council into single pair-target Votes counted once with two distinct-order Exits (#73)",
    () =>
      Effect.gen(function* () {
        const cast = [
          CastRow.make({
            row: 2,
            page: "Caleb Stone",
            name: "Caleb Stone",
            age: 42,
            hometown: "Portland, Oregon",
            occupation: "Carpenter",
            isReturnee: false,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Merged", null, null, "out"),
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
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Merged", null, null, "out"),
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
            occupation: "Teacher",
            isReturnee: false,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Merged", "vespera", "Vespera"),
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
            age: 26,
            hometown: "Seattle, Washington",
            occupation: "Analyst",
            isReturnee: false,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 3 })],
                juryOrdinal: 2,
                day: 12,
                raw: "3rd Voted Out / 2nd Jury Member / Day 12",
              }),
            ],
            returnStatus: null,
            votesAgainst: 3,
          }),
          CastRow.make({
            row: 6,
            page: "Sora Hale",
            name: "Sora Hale",
            age: 28,
            hometown: "Miami, Florida",
            occupation: "Pilot",
            isReturnee: false,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 4 })],
                juryOrdinal: 3,
                day: 14,
                raw: "4th Voted Out / 3rd Jury Member / Day 14",
              }),
            ],
            returnStatus: null,
            votesAgainst: 3,
          }),
          CastRow.make({
            row: 7,
            page: "Devon Park",
            name: "Devon Park",
            age: 31,
            hometown: "Chicago, Illinois",
            occupation: null,
            isReturnee: true,
            tribes: [
              tribeCell("Original", "osprey", "Osprey"),
              tribeCell("Merged", "vespera", "Vespera"),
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
            votesAgainst: 1,
          }),
          CastRow.make({
            row: 8,
            page: "Maya Lin",
            name: "Maya Lin",
            age: 34,
            hometown: "Boston, Massachusetts",
            occupation: "Architect",
            isReturnee: false,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Merged", "vespera", "Vespera"),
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
            votesAgainst: 4,
          }),
        ];

        const episodes = [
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
                finish: cast[0]!.finish,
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
                rounds: ["No vote"],
                tribeKey: "osprey",
                finish: cast[1]!.finish,
              }),
            ],
            sideDepartures: [],
          }),
          EpisodeRow.make({
            number: 3,
            title: "Double Duo",
            airDate: "May 15, 2025",
            kind: "regular",
            departures: [
              EpisodeDeparture.make({
                names: ["Owen", "Tessa"],
                pages: [null, null],
                rounds: ["3-1-0"],
                tribeKey: "vespera",
                finish: [
                  FinishBlock.make({
                    events: [
                      FinishEvent.cases.voted_out.make({ ordinal: 2 }),
                      FinishEvent.cases.voted_out.make({ ordinal: 3 }),
                    ],
                    juryOrdinal: 1,
                    day: 12,
                    raw: "2nd & 3rd Voted Out / Day 12",
                  }),
                ],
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
                names: ["Sora"],
                pages: [null],
                rounds: ["2-1"],
                tribeKey: "vespera",
                finish: cast[4]!.finish,
              }),
            ],
            sideDepartures: [],
          }),
        ];

        const voteTable = VoteTable.make({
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
              tally: "3-1-0",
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
              tally: "3-1-0",
              tallyId: "3:4",
              isJury: false,
            }),
            VoteColumn.make({
              col: 6,
              phaseLabel: "Merged Tribe",
              episode: 4,
              votedOut: VotedOutCell.make({
                text: "Sora",
                page: "Sora Hale",
                key: "vespera",
                marker: false,
              }),
              tally: "2-1",
              tallyId: "3:6",
              isJury: false,
            }),
            VoteColumn.make({
              col: 7,
              phaseLabel: "Merged Tribe",
              episode: 4,
              votedOut: VotedOutCell.make({
                text: "Devon",
                page: "Devon Park",
                key: "vespera",
                marker: false,
              }),
              tally: "3-0",
              tallyId: "3:7",
              isJury: true,
            }),
            VoteColumn.make({
              col: 8,
              phaseLabel: "Merged Tribe",
              episode: 4,
              votedOut: VotedOutCell.make({
                text: "Maya",
                page: "Maya Lin",
                key: "vespera",
                marker: false,
              }),
              tally: "3-0",
              tallyId: "3:7",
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
                [pairVote("Owen", "Tessa", "vespera")],
                [],
                [vote("Sora", "vespera")],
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
                [vote("Sora", "vespera")],
                [juryFinalist()],
                [juryFinalist()],
              ],
            }),
            VoterRow.make({
              name: "Sora",
              page: null,
              rows: [6],
              cells: [
                [absent()],
                [absent()],
                [pairVote("Owen", "Tessa", "vespera")],
                [],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Tessa",
              page: null,
              rows: [7],
              cells: [
                [absent()],
                [absent()],
                [pairVote("Maya", "Sora", "vespera")],
                [],
                [out()],
                [vote("Maya", "vespera")],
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
                [pairVote("Maya", "Devon", "vespera", true)],
                [],
                [out()],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Nadia",
              page: null,
              rows: [9],
              cells: [
                [absent()],
                [status("Evacuated")],
                [out()],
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
              cells: [
                [vote("Maya", "kestrel")],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
              ],
            }),
          ],
        });

        const base = makePlainSeasonInput();
        const pageIdByTitle = new Map(base.pageIdByTitle);

        pageIdByTitle.set("Sora Hale", 1007);

        const castawaysByPageId = new Map(base.castawaysByPageId);

        castawaysByPageId.set(
          1007,
          CastawayFact.make({
            wikiPageId: 1007,
            name: "Sora Hale",
            birthDate: date("1997-04-04"),
            revId: 9007,
          }),
        );

        const result = yield* runSeasonPipeline({
          ...base,
          tables: SeasonExtractedTables.make({
            season: base.tables.season,
            pages: base.tables.pages,
            cast,
            episodes,
            postGameBroadcasts: 0,
            unairedEpisodes: [],
            voteTable,
          }),
          seasonInfobox: withInfobox(base.seasonInfobox, {
            survivors: 7,
            episodes: 4,
            dayCount: 16,
          }),
          pageIdByTitle,
          castawaysByPageId,
        }).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status !== "published") {
          return;
        }

        const { season, derivedSeason } = result;
        const appByName = new Map(season.appearances.map((a) => [a.billedName, a.id] as const));
        const ep3Id = season.episodes.find((ep) => ep.number === 3)!.id;

        const ep3Councils = season.tribalCouncils.filter((tc) => tc.episodeId === ep3Id);

        expect(ep3Councils).toHaveLength(1);

        const duoCouncil = ep3Councils[0]!;

        // 5 ballots total (counted once per ballot, never doubled).
        expect(duoCouncil.votes).toHaveLength(5);
        expect(
          duoCouncil.votes.map((v) => ({
            voterId: v.voterId,
            targetIds: v.targetIds,
            nullified: v.nullified,
          })),
        ).toEqual([
          {
            voterId: appByName.get("Maya"),
            targetIds: [appByName.get("Owen"), appByName.get("Tessa")],
            nullified: false,
          },
          {
            voterId: appByName.get("Devon"),
            targetIds: [appByName.get("Owen"), appByName.get("Tessa")],
            nullified: false,
          },
          {
            voterId: appByName.get("Sora"),
            targetIds: [appByName.get("Owen"), appByName.get("Tessa")],
            nullified: false,
          },
          {
            voterId: appByName.get("Tessa"),
            targetIds: [appByName.get("Maya"), appByName.get("Sora")],
            nullified: false,
          },
          {
            voterId: appByName.get("Owen"),
            targetIds: [appByName.get("Maya"), appByName.get("Devon")],
            nullified: true,
          },
        ]);

        // Both Exits point to the same council and keep distinct chronological orders.
        const ep3Exits = season.exits.filter((exit) => exit.tribalCouncilId === duoCouncil.id);

        expect(ep3Exits.map((exit) => [exit.appearanceId, exit.kind, exit.order])).toEqual([
          [appByName.get("Owen"), "voted_out", 3],
          [appByName.get("Tessa"), "voted_out", 4],
        ]);

        const derivedByName = new Map(
          derivedSeason.appearances.map((a) => [a.billedName, a] as const),
        );

        expect(derivedByName.get("Owen")?.bootOrder).toBe(3);
        expect(derivedByName.get("Tessa")?.bootOrder).toBe(4);
      }),
  );

  it.effect(
    "blocks loudly on invalid pair ballots in Season pipeline (duplicate partner, unresolved partner, or jury pair)",
    () =>
      Effect.gen(function* () {
        const base = makePlainSeasonInput();

        // 1. Pair ballot naming the same Castaway twice.
        const dupVoters = base.tables.voteTable.voters.map((voter) =>
          voter.name === "Maya"
            ? VoterRow.make({
                ...voter,
                cells: voter.cells.map((slot, idx) =>
                  idx === 0 ? [pairVote("Caleb", "Caleb", "kestrel")] : slot,
                ),
              })
            : voter,
        );

        const dupResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({
              columns: base.tables.voteTable.columns,
              voters: dupVoters,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(dupResult.status).toBe("blocked");

        if (dupResult.status === "blocked") {
          expect(
            dupResult.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "assemble" &&
                issue.errorKind === "inconsistent_data" &&
                issue.detail.includes("same castaway twice"),
            ),
          ).toBe(true);
        }

        // 2. Pair ballot with an unresolved second partner.
        const unresolvedVoters = base.tables.voteTable.voters.map((voter) =>
          voter.name === "Maya"
            ? VoterRow.make({
                ...voter,
                cells: voter.cells.map((slot, idx) =>
                  idx === 0 ? [pairVote("Caleb", "Mystery", "kestrel")] : slot,
                ),
              })
            : voter,
        );

        const unresolvedResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({
              columns: base.tables.voteTable.columns,
              voters: unresolvedVoters,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(unresolvedResult.status).toBe("blocked");

        if (unresolvedResult.status === "blocked") {
          expect(
            unresolvedResult.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "assemble" &&
                issue.errorKind === "unresolved_name" &&
                issue.detail.includes("Mystery"),
            ),
          ).toBe(true);
        }

        // 3. Pair ballot in a Jury Vote column.
        const juryPairVoters = base.tables.voteTable.voters.map((voter) =>
          voter.name === "Tessa"
            ? VoterRow.make({
                ...voter,
                cells: voter.cells.map((slot, idx) =>
                  idx >= 4 ? [pairVote("Maya", "Devon", "vespera")] : slot,
                ),
              })
            : voter,
        );

        const juryPairResult = yield* runSeasonPipeline(
          makePlainSeasonInput({
            voteTable: VoteTable.make({
              columns: base.tables.voteTable.columns,
              voters: juryPairVoters,
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(juryPairResult.status).toBe("blocked");

        if (juryPairResult.status === "blocked") {
          expect(
            juryPairResult.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "assemble" &&
                issue.errorKind === "inconsistent_data" &&
                issue.detail.includes("Jury Vote"),
            ),
          ).toBe(true);
        }
      }),
  );

  it.effect(
    "assembles Past votes tally as past_votes even when voter cell says Voted Out, and preserves Voted Out Finish ordinals",
    () =>
      Effect.gen(function* () {
        // Real wiki shape (Season 2 Mitchell/Jeff, Season 3 Lindsey):
        // Ep 1 (Original): Tie (2-2) -> Deadlock (1-1) -> Caleb (tally "Past votes", status "Voted Out"),
        //   Cast Finish "1st Voted Out / Day 3".
        // Ep 2 (Original): Nadia medevac (No vote / Evacuated).
        // Ep 3 (Merged): Owen "2nd Voted Out / 1st Jury Member / Day 12" (ordinal continues after past_votes!).
        // Ep 4 (Merged): Tessa "3rd Voted Out / 2nd Jury Member / Day 15".
        const base = makePlainSeasonInput({ season: 2 });

        const cast: ReadonlyArray<CastRow> = [
          CastRow.make({
            ...base.tables.cast[0]!,
            votesAgainst: 3,
          }),
          base.tables.cast[1]!,
          CastRow.make({
            ...base.tables.cast[2]!,
            votesAgainst: 6,
          }),
          base.tables.cast[3]!,
          base.tables.cast[4]!,
          base.tables.cast[5]!,
        ];

        const episodes: ReadonlyArray<EpisodeRow> = [
          EpisodeRow.make({
            ...base.tables.episodes[0]!,
            departures: [
              EpisodeDeparture.make({
                names: ["Caleb"],
                pages: [null],
                rounds: ["2-2", "1-1", "Tiebreaker"],
                tribeKey: "kestrel",
                finish: [cast[0]!.finish[0]!],
              }),
            ],
          }),
          ...base.tables.episodes.slice(1),
        ];

        const voteTable = VoteTable.make({
          columns: [
            VoteColumn.make({
              col: 2,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({ text: "Tie", page: null, key: "tie", marker: true }),
              tally: "2-2",
              tallyId: "3:2",
              isJury: false,
            }),
            VoteColumn.make({
              col: 3,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({
                text: "Deadlock",
                page: null,
                key: "tie",
                marker: true,
              }),
              tally: "1-1",
              tallyId: "3:3",
              isJury: false,
            }),
            VoteColumn.make({
              col: 4,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({
                text: "Caleb",
                page: "Caleb Stone",
                key: "kestrel",
                marker: false,
              }),
              tally: "Past votes",
              tallyId: "3:4",
              isJury: false,
            }),
            ...base.tables.voteTable.columns.slice(1).map((col, idx) =>
              VoteColumn.make({
                ...col,
                col: idx + 5,
                tallyId: col.isJury ? "3:8" : `3:${idx + 5}`,
              }),
            ),
          ],
          voters: base.tables.voteTable.voters.map((voter) => {
            const rest = voter.cells.slice(1);

            switch (voter.name) {
              case "Maya":
                return VoterRow.make({
                  ...voter,
                  cells: [
                    [vote("Caleb", "kestrel")],
                    [vote("Caleb", "kestrel")],
                    [noVote()],
                    ...rest,
                  ],
                });

              case "Owen":
                return VoterRow.make({
                  ...voter,
                  cells: [[vote("Caleb", "kestrel")], [noVote()], [noVote()], ...rest],
                });

              case "Caleb":
                return VoterRow.make({
                  ...voter,
                  cells: [[vote("Owen", "kestrel")], [noVote()], [status("Voted Out")], ...rest],
                });

              case "Devon":
                return VoterRow.make({
                  ...voter,
                  cells: [
                    [vote("Owen", "kestrel")],
                    [vote("Owen", "kestrel")],
                    [noVote()],
                    ...rest,
                  ],
                });

              default:
                return VoterRow.make({
                  ...voter,
                  cells: [[absent()], [absent()], [absent()], ...rest],
                });
            }
          }),
        });

        // Devon is on Kestrel for this test so he can vote at the Ep 1 Kestrel council.
        const adjustedCast: ReadonlyArray<CastRow> = [
          ...cast.slice(0, 4),
          CastRow.make({
            ...base.tables.cast[4]!,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
          }),
          ...cast.slice(5),
        ];

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 2,
            cast: adjustedCast,
            episodes,
            voteTable,
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status === "published") {
          const appByName = new Map(result.season.appearances.map((a) => [a.billedName, a.id]));

          const calebExit = result.season.exits.find(
            (e) => e.appearanceId === appByName.get("Caleb"),
          );

          expect(calebExit?.kind).toBe("past_votes");
          expect(calebExit?.tribalCouncilId).not.toBeNull();

          const tc = result.season.tribalCouncils.find((c) => c.id === calebExit?.tribalCouncilId);

          expect(tc?.votes.filter((v) => v.round === 1)).toHaveLength(4);
          expect(tc?.votes.filter((v) => v.round === 2)).toHaveLength(2);
        }

        // A redundant exitKind Supplement fails because the vote table already states "Past votes".
        const redundant = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 2,
            cast: adjustedCast,
            episodes,
            voteTable,
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 101,
                  episode: 1,
                  exitKind: "past_votes",
                  revision: 990003,
                  reason: "Vote table already states Past votes.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(redundant.status).toBe("blocked");

        if (redundant.status === "blocked") {
          expect(
            redundant.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.stage === "override" &&
                issue.errorKind === "override_redundant",
            ),
          ).toBe(true);
        }
      }),
  );

  it.effect(
    "requires an exitKind override for a pre-Season-4 deadlocked Tiebreaker and assembles tiebreaker_challenge at a Tribal Council",
    () =>
      Effect.gen(function* () {
        // Real wiki shape (Season 3 Carl): pre-Season-4 (before Rock Draw existed)
        // Tie (2-2) -> Deadlock (1-1) -> Caleb (tally "Tiebreaker", status "Eliminated"),
        // Cast Finish "Eliminated / Day 3"; later Voted Out ordinals start at 1st Voted Out.
        const base = makePlainSeasonInput({ season: 3 });

        const cast: ReadonlyArray<CastRow> = [
          CastRow.make({
            ...base.tables.cast[0]!,
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.eliminated.make({ ordinal: null })],
                juryOrdinal: null,
                day: 3,
                raw: "Eliminated / Day 3",
              }),
            ],
            votesAgainst: 3,
          }),
          base.tables.cast[1]!,
          CastRow.make({
            ...base.tables.cast[2]!,
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 1 })],
                juryOrdinal: 1,
                day: 12,
                raw: "1st Voted Out / 1st Jury Member / Day 12",
              }),
            ],
            votesAgainst: 6,
          }),
          CastRow.make({
            ...base.tables.cast[3]!,
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.voted_out.make({ ordinal: 2 })],
                juryOrdinal: 2,
                day: 15,
                raw: "2nd Voted Out / 2nd Jury Member / Day 15",
              }),
            ],
          }),
          CastRow.make({
            ...base.tables.cast[4]!,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
          }),
          base.tables.cast[5]!,
        ];

        const episodes: ReadonlyArray<EpisodeRow> = [
          EpisodeRow.make({
            ...base.tables.episodes[0]!,
            departures: [
              EpisodeDeparture.make({
                names: ["Caleb"],
                pages: [null],
                rounds: ["2-2", "1-1", "Tiebreaker"],
                tribeKey: "kestrel",
                finish: [cast[0]!.finish[0]!],
              }),
            ],
          }),
          ...base.tables.episodes.slice(1),
        ];

        const voteTable = VoteTable.make({
          columns: [
            VoteColumn.make({
              col: 2,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({ text: "Tie", page: null, key: "tie", marker: true }),
              tally: "2-2",
              tallyId: "3:2",
              isJury: false,
            }),
            VoteColumn.make({
              col: 3,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({
                text: "Deadlock",
                page: null,
                key: "tie",
                marker: true,
              }),
              tally: "1-1",
              tallyId: "3:3",
              isJury: false,
            }),
            VoteColumn.make({
              col: 4,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({
                text: "Caleb",
                page: "Caleb Stone",
                key: "kestrel",
                marker: false,
              }),
              tally: "Tiebreaker",
              tallyId: "3:4",
              isJury: false,
            }),
            ...base.tables.voteTable.columns.slice(1).map((col, idx) =>
              VoteColumn.make({
                ...col,
                col: idx + 5,
                tallyId: col.isJury ? "3:8" : `3:${idx + 5}`,
              }),
            ),
          ],
          voters: base.tables.voteTable.voters.map((voter) => {
            const rest = voter.cells.slice(1);

            switch (voter.name) {
              case "Maya":
                return VoterRow.make({
                  ...voter,
                  cells: [
                    [vote("Caleb", "kestrel")],
                    [vote("Caleb", "kestrel")],
                    [absent()],
                    ...rest,
                  ],
                });

              case "Owen":
                return VoterRow.make({
                  ...voter,
                  cells: [[vote("Caleb", "kestrel")], [noVote()], [absent()], ...rest],
                });

              case "Caleb":
                return VoterRow.make({
                  ...voter,
                  cells: [[vote("Owen", "kestrel")], [noVote()], [status("Eliminated")], ...rest],
                });

              case "Devon":
                return VoterRow.make({
                  ...voter,
                  cells: [
                    [vote("Owen", "kestrel")],
                    [vote("Owen", "kestrel")],
                    [absent()],
                    ...rest,
                  ],
                });

              default:
                return VoterRow.make({
                  ...voter,
                  cells: [[absent()], [absent()], [absent()], ...rest],
                });
            }
          }),
        });

        // 1. Without an override, pre-Season-4 deadlocked Tiebreaker must NOT guess rock_draw.
        const blocked = yield* runSeasonPipeline(
          makePlainSeasonInput({ season: 3, cast, episodes, voteTable }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(blocked.status).toBe("blocked");

        if (blocked.status === "blocked") {
          expect(
            blocked.issues.some(
              (issue) => issue.kind === "source" && issue.errorKind === "ambiguous_exit_kind",
            ),
          ).toBe(true);
        }

        // 2. With an exitKind: "tiebreaker_challenge" Supplement, it publishes cleanly at a Tribal Council.
        const published = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 3,
            cast,
            episodes,
            voteTable,
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 101,
                  episode: 1,
                  exitKind: "tiebreaker_challenge",
                  revision: 990003,
                  reason: "Season 3 Episode 1 deadlock settled by trivia tiebreaker challenge.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(published.status).toBe("published");

        if (published.status === "published") {
          const appByName = new Map(published.season.appearances.map((a) => [a.billedName, a.id]));

          const calebExit = published.season.exits.find(
            (e) => e.appearanceId === appByName.get("Caleb"),
          );

          expect(calebExit?.kind).toBe("tiebreaker_challenge");
          expect(calebExit?.tribalCouncilId).not.toBeNull();
        }
      }),
  );

  it.effect(
    "folds Tribe Selection into Phase 1 and assembles Season 10 unpicked Appearances with no Tribe Membership and no Tribal Council",
    () =>
      Effect.gen(function* () {
        // Real wiki shape (Season 10 Palau):
        // - Cast phases: [Original Tribe, Absorbed Tribe] (no Merged column; Absorbed Tribe names one Tribe, so it is the Merge).
        // - Vote table headers: "Tribe Selection" (Ep 1 Briar & Linden, shared No vote tally, key "none")
        //   -> "Original Tribes" (Ep 1 Caleb voted out; Ep 2 Nadia fire_making via override)
        //   -> "Absorbed Tribe" (Ep 3 Owen voted out; Ep 4 Tessa voted out; FTC Devon & Maya).
        // - Multiple bare "Eliminated" Finish cells (Briar, Linden, Nadia) pass cast_finish_vs_exits.
        const base = makePlainSeasonInput({ season: 10 });

        const briarRow = CastRow.make({
          row: 2,
          page: "Briar Vance",
          name: "Briar Vance",
          age: 23,
          hometown: "Dallas, Texas",
          occupation: "Analyst",
          isReturnee: false,
          tribes: [
            CastTribeCell.make({
              phaseLabel: "Original Tribe",
              slug: null,
              name: null,
              status: "out",
            }),
            CastTribeCell.make({
              phaseLabel: "Absorbed Tribe",
              slug: null,
              name: null,
              status: "out",
            }),
          ],
          finish: [
            FinishBlock.make({
              events: [FinishEvent.cases.eliminated.make({ ordinal: null })],
              juryOrdinal: null,
              day: 2,
              raw: "Eliminated / Day 2",
            }),
          ],
          returnStatus: null,
          votesAgainst: 0,
        });

        const lindenRow = CastRow.make({
          row: 3,
          page: "Linden Hale",
          name: "Linden Hale",
          age: 55,
          hometown: "Ulysses, Pennsylvania",
          occupation: "Teacher",
          isReturnee: false,
          tribes: [
            CastTribeCell.make({
              phaseLabel: "Original Tribe",
              slug: null,
              name: null,
              status: "out",
            }),
            CastTribeCell.make({
              phaseLabel: "Absorbed Tribe",
              slug: null,
              name: null,
              status: "out",
            }),
          ],
          finish: [
            FinishBlock.make({
              events: [FinishEvent.cases.eliminated.make({ ordinal: null })],
              juryOrdinal: null,
              day: 2,
              raw: "Eliminated / Day 2",
            }),
          ],
          returnStatus: null,
          votesAgainst: 0,
        });

        const cast: ReadonlyArray<CastRow> = [
          briarRow,
          lindenRow,
          CastRow.make({
            ...base.tables.cast[0]!,
            row: 4,
            tribes: [
              tribeCell("Original Tribe", "kestrel", "Kestrel"),
              CastTribeCell.make({
                phaseLabel: "Absorbed Tribe",
                slug: null,
                name: null,
                status: "out",
              }),
            ],
          }),
          CastRow.make({
            ...base.tables.cast[1]!,
            row: 5,
            tribes: [
              tribeCell("Original Tribe", "kestrel", "Kestrel"),
              CastTribeCell.make({
                phaseLabel: "Absorbed Tribe",
                slug: null,
                name: null,
                status: "out",
              }),
            ],
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.eliminated.make({ ordinal: null })],
                juryOrdinal: null,
                day: 6,
                raw: "Eliminated / Day 6",
              }),
            ],
          }),
          CastRow.make({
            ...base.tables.cast[2]!,
            row: 6,
            tribes: [
              tribeCell("Original Tribe", "kestrel", "Kestrel"),
              tribeCell("Absorbed Tribe", "osprey", "Osprey"),
            ],
            votesAgainst: 5,
          }),
          CastRow.make({
            ...base.tables.cast[3]!,
            row: 7,
            tribes: [
              tribeCell("Original Tribe", "osprey", "Osprey"),
              tribeCell("Absorbed Tribe", "osprey", "Osprey"),
            ],
          }),
          CastRow.make({
            ...base.tables.cast[4]!,
            row: 8,
            tribes: [
              tribeCell("Original Tribe", "osprey", "Osprey"),
              tribeCell("Absorbed Tribe", "osprey", "Osprey"),
            ],
          }),
          CastRow.make({
            ...base.tables.cast[5]!,
            row: 9,
            tribes: [
              tribeCell("Original Tribe", "kestrel", "Kestrel"),
              tribeCell("Absorbed Tribe", "osprey", "Osprey"),
            ],
            votesAgainst: 1,
          }),
        ];

        const episodes: ReadonlyArray<EpisodeRow> = [
          EpisodeRow.make({
            ...base.tables.episodes[0]!,
            departures: [
              EpisodeDeparture.make({
                names: ["Briar"],
                pages: [null],
                rounds: ["no vote"],
                tribeKey: "none",
                finish: [briarRow.finish[0]!],
              }),
              EpisodeDeparture.make({
                names: ["Linden"],
                pages: [null],
                rounds: ["no vote"],
                tribeKey: "none",
                finish: [lindenRow.finish[0]!],
              }),
              base.tables.episodes[0]!.departures[0]!,
            ],
          }),
          EpisodeRow.make({
            ...base.tables.episodes[1]!,
            departures: [
              EpisodeDeparture.make({
                names: ["Nadia"],
                pages: [null],
                rounds: ["no vote"],
                tribeKey: "kestrel",
                finish: [cast[3]!.finish[0]!],
              }),
            ],
          }),
          ...base.tables.episodes.slice(2),
        ];

        const voteTable = VoteTable.make({
          columns: [
            VoteColumn.make({
              col: 2,
              phaseLabel: "Tribe Selection",
              episode: 1,
              votedOut: VotedOutCell.make({
                text: "Briar",
                page: "Briar Vance",
                key: "none",
                marker: false,
              }),
              tally: "No vote",
              tallyId: "3:2",
              isJury: false,
            }),
            VoteColumn.make({
              col: 3,
              phaseLabel: "Tribe Selection",
              episode: 1,
              votedOut: VotedOutCell.make({
                text: "Linden",
                page: "Linden Hale",
                key: "none",
                marker: false,
              }),
              tally: "No vote",
              tallyId: "3:2",
              isJury: false,
            }),
            VoteColumn.make({
              col: 4,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({
                text: "Caleb",
                page: "Caleb Stone",
                key: "kestrel",
                marker: false,
              }),
              tally: "2-1-1",
              tallyId: "3:4",
              isJury: false,
            }),
            VoteColumn.make({
              col: 5,
              phaseLabel: "Original Tribes",
              episode: 2,
              votedOut: VotedOutCell.make({
                text: "Nadia",
                page: "Nadia Reid",
                key: "kestrel",
                marker: false,
              }),
              tally: "No vote",
              tallyId: "3:5",
              isJury: false,
            }),
            VoteColumn.make({
              col: 6,
              phaseLabel: "Absorbed Tribe",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Owen",
                page: "Owen Brooks",
                key: "osprey",
                marker: false,
              }),
              tally: "3-0",
              tallyId: "3:6",
              isJury: false,
            }),
            VoteColumn.make({
              col: 7,
              phaseLabel: "Absorbed Tribe",
              episode: 4,
              votedOut: VotedOutCell.make({
                text: "Tessa",
                page: "Tessa Cole",
                key: "osprey",
                marker: false,
              }),
              tally: "2-1",
              tallyId: "3:7",
              isJury: false,
            }),
            VoteColumn.make({
              col: 8,
              phaseLabel: "Absorbed Tribe",
              episode: 4,
              votedOut: VotedOutCell.make({
                text: "Devon",
                page: "Devon Park",
                key: "osprey",
                marker: false,
              }),
              tally: "2-0",
              tallyId: "3:8",
              isJury: true,
            }),
            VoteColumn.make({
              col: 9,
              phaseLabel: "Absorbed Tribe",
              episode: 4,
              votedOut: VotedOutCell.make({
                text: "Maya",
                page: "Maya Lin",
                key: "osprey",
                marker: false,
              }),
              tally: "2-0",
              tallyId: "3:8",
              isJury: true,
            }),
          ],
          voters: [
            VoterRow.make({
              name: "Maya",
              page: null,
              rows: [4],
              cells: [
                [absent()],
                [absent()],
                [vote("Caleb", "kestrel")],
                [absent()],
                [vote("Owen", "osprey")],
                [vote("Tessa", "osprey")],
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
                [absent()],
                [absent()],
                [vote("Owen", "osprey")],
                [vote("Tessa", "osprey")],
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
                [absent()],
                [absent()],
                [vote("Owen", "osprey")],
                [vote("Maya", "osprey")],
                [vote("Maya", "osprey")],
                [vote("Maya", "osprey")],
              ],
            }),
            VoterRow.make({
              name: "Owen",
              page: null,
              rows: [7],
              cells: [
                [absent()],
                [absent()],
                [vote("Caleb", "kestrel")],
                [absent()],
                [noVote()],
                [out()],
                [vote("Maya", "osprey")],
                [vote("Maya", "osprey")],
              ],
            }),
            VoterRow.make({
              name: "Nadia",
              page: null,
              rows: [8],
              cells: [
                [absent()],
                [absent()],
                [vote("Owen", "kestrel")],
                [status("Eliminated")],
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
              cells: [
                [absent()],
                [absent()],
                [vote("Owen", "kestrel")],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
              ],
            }),
            VoterRow.make({
              name: "Linden",
              page: null,
              rows: [10],
              cells: [
                [status("Eliminated")],
                [status("Eliminated")],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
              ],
            }),
            VoterRow.make({
              name: "Briar",
              page: null,
              rows: [11],
              cells: [
                [status("Eliminated")],
                [status("Eliminated")],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
              ],
            }),
          ],
        });

        const pageIdByTitle = new Map([
          ...base.pageIdByTitle,
          ["Briar Vance", 107],
          ["Linden Hale", 108],
        ]);

        const castawaysByPageId = new Map([
          ...base.castawaysByPageId,
          [
            107,
            CastawayFact.make({
              wikiPageId: 107,
              name: "Briar Vance",
              birthDate: date("1981-01-01"),
              revId: 900107,
            }),
          ],
          [
            108,
            CastawayFact.make({
              wikiPageId: 108,
              name: "Linden Hale",
              birthDate: date("1949-01-01"),
              revId: 900108,
            }),
          ],
        ]);

        const infobox = withInfobox(base.seasonInfobox, { survivors: cast.length });

        const result = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 10,
            cast,
            episodes,
            voteTable,
            seasonInfobox: infobox,
            pageIdByTitle,
            castawaysByPageId,
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 107,
                  episode: 1,
                  exitKind: "unpicked",
                  revision: 990003,
                  reason: "Unpicked at the schoolyard pick.",
                }),
                ExitKindSupplement.make({
                  wikiPageId: 108,
                  episode: 1,
                  exitKind: "unpicked",
                  revision: 990003,
                  reason: "Unpicked at the schoolyard pick.",
                }),
                ExitKindSupplement.make({
                  wikiPageId: 102,
                  episode: 2,
                  exitKind: "fire_making",
                  revision: 990003,
                  reason: "Two-person tribe fire-making challenge.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status).toBe("published");

        if (result.status === "published") {
          expect(result.season.phases.map((p) => p.kind)).toEqual(["original", "merged"]);

          // The Merge is on the surviving Tribe, which keeps its identity from the Original Phase.
          const osprey = result.season.tribes.find((t) => t.name === "Osprey");
          const merge = result.season.phases.at(-1);

          expect(result.season.tribes).toHaveLength(2);
          expect(
            result.season.tribeMemberships
              .filter((m) => m.phaseId === merge?.id)
              .map((m) => m.tribeId),
          ).toEqual([osprey?.id, osprey?.id, osprey?.id, osprey?.id]);

          const appByName = new Map(result.season.appearances.map((a) => [a.billedName, a.id]));
          const ep1 = result.season.episodes.find((e) => e.number === 1);
          const briarId = appByName.get("Briar");
          const lindenId = appByName.get("Linden");
          const nadiaId = appByName.get("Nadia");

          expect(result.season.tribeMemberships.filter((m) => m.appearanceId === briarId)).toEqual(
            [],
          );
          expect(result.season.tribeMemberships.filter((m) => m.appearanceId === lindenId)).toEqual(
            [],
          );

          const briarExit = result.season.exits.find((e) => e.appearanceId === briarId);
          const lindenExit = result.season.exits.find((e) => e.appearanceId === lindenId);
          const nadiaExit = result.season.exits.find((e) => e.appearanceId === nadiaId);

          expect(briarExit?.kind).toBe("unpicked");
          expect(briarExit?.episodeId).toBe(ep1?.id);
          expect(briarExit?.tribalCouncilId).toBeNull();
          expect(briarExit?.day).toBe(2);

          expect(lindenExit?.kind).toBe("unpicked");
          expect(lindenExit?.episodeId).toBe(ep1?.id);
          expect(lindenExit?.tribalCouncilId).toBeNull();
          expect(lindenExit?.day).toBe(2);

          expect(nadiaExit?.kind).toBe("fire_making");
          expect(nadiaExit?.tribalCouncilId).not.toBeNull();
        }
      }),
  );

  it.effect(
    "assembles default (Null -> Default), removed (Ejected), coin_flip (via exitKind override), and ballot-backed consensus deadlock (voted_out) at the Season pipeline seam",
    () =>
      Effect.gen(function* () {
        // Real wiki shapes combined in one Season pipeline test:
        // - Ep 1 (Original): Null (0-0) -> Tie (1-1) -> Deadlock (1-1) -> Caleb (consensus 2-0, status Voted Out)
        //     => voted_out at 1 Tribal Council with 4 rounds (S31 Kimmi / S42 Jenny / S48 Justin / S51 Linnea shape).
        // - Ep 2 (Original): Nadia (No vote, status Ejected, Cast Finish "Ejected / Day 6")
        //     => removed, no Tribal Council (S39 Dan shape).
        // - Ep 3 (Merged): Null (0-0-0) -> Owen (tally "Default", status Eliminated, Cast Finish "Eliminated / 1st Jury Member / Day 12")
        //     => default at 1 Tribal Council with round-1 nullified ballots (S34 Cirie shape).
        // - Ep 4 (Merged): Tessa (No vote, status Eliminated, others absent, Cast Finish "Eliminated / 2nd Jury Member / Day 15")
        //     => blocked without override; with exitKind: "coin_flip" => coin_flip, no Tribal Council (S51 Lewis shape).
        const base = makePlainSeasonInput({ season: 39 });

        const cast: ReadonlyArray<CastRow> = [
          CastRow.make({
            ...base.tables.cast[0]!,
            votesAgainst: 4, // 1 in Tie + 1 in Deadlock + 2 in Consensus (round 1 nullified)
          }),
          CastRow.make({
            ...base.tables.cast[1]!,
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.ejected.make({})],
                juryOrdinal: null,
                day: 6,
                raw: "Ejected / Day 6",
              }),
            ],
            votesAgainst: 0,
          }),
          CastRow.make({
            ...base.tables.cast[2]!,
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.eliminated.make({ ordinal: null })],
                juryOrdinal: 1,
                day: 12,
                raw: "Eliminated / 1st Jury Member / Day 12",
              }),
            ],
            votesAgainst: 2, // 1 in Ep 1 Tie + 1 in Ep 1 Deadlock; Ep 3 votes all nullified
          }),
          CastRow.make({
            ...base.tables.cast[3]!,
            finish: [
              FinishBlock.make({
                events: [FinishEvent.cases.eliminated.make({ ordinal: null })],
                juryOrdinal: 2,
                day: 15,
                raw: "Eliminated / 2nd Jury Member / Day 15",
              }),
            ],
            votesAgainst: 1,
          }),
          CastRow.make({
            ...base.tables.cast[4]!,
            tribes: [
              tribeCell("Original", "kestrel", "Kestrel"),
              tribeCell("Merged", "vespera", "Vespera"),
            ],
            votesAgainst: 5,
          }),
          CastRow.make({
            ...base.tables.cast[5]!,
            votesAgainst: 2,
          }),
        ];

        const episodes: ReadonlyArray<EpisodeRow> = [
          EpisodeRow.make({
            ...base.tables.episodes[0]!,
            departures: [
              EpisodeDeparture.make({
                names: ["Caleb"],
                pages: [null],
                rounds: ["0-0", "1-1", "1-1", "2-0"],
                tribeKey: "kestrel",
                finish: [cast[0]!.finish[0]!],
              }),
            ],
          }),
          EpisodeRow.make({
            ...base.tables.episodes[1]!,
            departures: [
              EpisodeDeparture.make({
                names: ["Nadia"],
                pages: [null],
                rounds: ["no vote"],
                tribeKey: "osprey",
                finish: [cast[1]!.finish[0]!],
              }),
            ],
          }),
          EpisodeRow.make({
            ...base.tables.episodes[2]!,
            departures: [
              EpisodeDeparture.make({
                names: ["Owen"],
                pages: [null],
                rounds: ["0-0-0", "Default"],
                tribeKey: "vespera",
                finish: [cast[2]!.finish[0]!],
              }),
            ],
          }),
          EpisodeRow.make({
            ...base.tables.episodes[3]!,
            departures: [
              EpisodeDeparture.make({
                names: ["Tessa"],
                pages: [null],
                rounds: ["no vote"],
                tribeKey: "vespera",
                finish: [cast[3]!.finish[0]!],
              }),
            ],
          }),
        ];

        const voteTable = VoteTable.make({
          columns: [
            // Ep 1: Null -> Tie -> Deadlock -> Caleb (consensus 2-0)
            VoteColumn.make({
              col: 2,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({ text: "Null", page: null, key: "tie", marker: true }),
              tally: "0-0",
              tallyId: "3:2",
              isJury: false,
            }),
            VoteColumn.make({
              col: 3,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({ text: "Tie", page: null, key: "tie", marker: true }),
              tally: "1-1",
              tallyId: "3:3",
              isJury: false,
            }),
            VoteColumn.make({
              col: 4,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({
                text: "Deadlock",
                page: null,
                key: "tie",
                marker: true,
              }),
              tally: "1-1",
              tallyId: "3:4",
              isJury: false,
            }),
            VoteColumn.make({
              col: 5,
              phaseLabel: "Original Tribes",
              episode: 1,
              votedOut: VotedOutCell.make({
                text: "Caleb",
                page: "Caleb Stone",
                key: "kestrel",
                marker: false,
              }),
              tally: "2-0",
              tallyId: "3:5",
              isJury: false,
            }),
            // Ep 2: Nadia Ejected
            VoteColumn.make({
              col: 6,
              phaseLabel: "Original Tribes",
              episode: 2,
              votedOut: VotedOutCell.make({
                text: "Nadia",
                page: "Nadia Reid",
                key: "osprey",
                marker: false,
              }),
              tally: "No vote",
              tallyId: "3:6",
              isJury: false,
            }),
            // Ep 3: Null -> Owen (Default)
            VoteColumn.make({
              col: 7,
              phaseLabel: "Merged Tribe",
              episode: 3,
              votedOut: VotedOutCell.make({ text: "Null", page: null, key: "tie", marker: true }),
              tally: "0-0-0",
              tallyId: "3:7",
              isJury: false,
            }),
            VoteColumn.make({
              col: 8,
              phaseLabel: "Merged Tribe",
              episode: 3,
              votedOut: VotedOutCell.make({
                text: "Owen",
                page: "Owen Brooks",
                key: "vespera",
                marker: false,
              }),
              tally: "Default",
              tallyId: "3:8",
              isJury: false,
            }),
            // Ep 4: Tessa (No vote, coin_flip via override)
            VoteColumn.make({
              col: 9,
              phaseLabel: "Merged Tribe",
              episode: 4,
              votedOut: VotedOutCell.make({
                text: "Tessa",
                page: "Tessa Cole",
                key: "vespera",
                marker: false,
              }),
              tally: "No vote",
              tallyId: "3:9",
              isJury: false,
            }),
            // Jury columns
            VoteColumn.make({
              col: 10,
              phaseLabel: "Merged Tribe",
              episode: 4,
              votedOut: VotedOutCell.make({
                text: "Devon",
                page: "Devon Park",
                key: "vespera",
                marker: false,
              }),
              tally: "2-0",
              tallyId: "3:10",
              isJury: true,
            }),
            VoteColumn.make({
              col: 11,
              phaseLabel: "Merged Tribe",
              episode: 4,
              votedOut: VotedOutCell.make({
                text: "Maya",
                page: "Maya Lin",
                key: "vespera",
                marker: false,
              }),
              tally: "2-0",
              tallyId: "3:10",
              isJury: true,
            }),
          ],
          voters: [
            VoterRow.make({
              name: "Maya",
              page: null,
              rows: [4],
              cells: [
                [vote("Devon", "kestrel", true)],
                [vote("Caleb", "kestrel")],
                [vote("Caleb", "kestrel")],
                [vote("Caleb", "kestrel")],
                [absent()],
                [vote("Tessa", "vespera", true)],
                [noVote()],
                [absent()],
                [juryFinalist()],
                [juryFinalist()],
              ],
            }),
            VoterRow.make({
              name: "Devon",
              page: null,
              rows: [5],
              cells: [
                [vote("Maya", "kestrel", true)],
                [vote("Owen", "kestrel")],
                [vote("Owen", "kestrel")],
                [vote("Caleb", "kestrel")],
                [absent()],
                [vote("Maya", "vespera", true)],
                [noVote()],
                [absent()],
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
                [absent()],
                [absent()],
                [absent()],
                [vote("Devon", "vespera", true)],
                [noVote()],
                [status("Eliminated")],
                [vote("Maya", "vespera")],
                [vote("Maya", "vespera")],
              ],
            }),
            VoterRow.make({
              name: "Owen",
              page: null,
              rows: [7],
              cells: [
                [vote("Devon", "kestrel", true)],
                [noVote()],
                [noVote()],
                [noVote()],
                [absent()],
                [vote("Devon", "vespera", true)],
                [status("Eliminated")],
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
                [absent()],
                [absent()],
                [absent()],
                [status("Ejected")],
                [out()],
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
              cells: [
                [vote("Devon", "kestrel", true)],
                [noVote()],
                [noVote()],
                [status("Voted Out")],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
                [out()],
              ],
            }),
          ],
        });

        // 1. Without an exitKind override for Tessa, the pipeline blocks on ambiguous_exit_kind.
        const blocked = yield* runSeasonPipeline(
          makePlainSeasonInput({ season: 39, cast, episodes, voteTable }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(blocked.status).toBe("blocked");

        if (blocked.status === "blocked") {
          expect(
            blocked.issues.some(
              (issue) =>
                issue.kind === "source" &&
                issue.errorKind === "ambiguous_exit_kind" &&
                issue.cell.includes("Tessa Cole"),
            ),
          ).toBe(true);
        }

        // 2. With exitKind: "coin_flip" for Tessa, all four Exit kinds publish cleanly.
        const published = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 39,
            cast,
            episodes,
            voteTable,
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 104,
                  episode: 4,
                  exitKind: "coin_flip",
                  revision: 990003,
                  reason: "Lost coin flip with no Tribal Council vote.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(published.status).toBe("published");

        if (published.status === "published") {
          const appByName = new Map(published.season.appearances.map((a) => [a.billedName, a.id]));

          const calebExit = published.season.exits.find(
            (e) => e.appearanceId === appByName.get("Caleb"),
          );

          const nadiaExit = published.season.exits.find(
            (e) => e.appearanceId === appByName.get("Nadia"),
          );

          const owenExit = published.season.exits.find(
            (e) => e.appearanceId === appByName.get("Owen"),
          );

          const tessaExit = published.season.exits.find(
            (e) => e.appearanceId === appByName.get("Tessa"),
          );

          expect(calebExit?.kind).toBe("voted_out");
          expect(calebExit?.tribalCouncilId).not.toBeNull();

          const calebTc = published.season.tribalCouncils.find(
            (c) => c.id === calebExit?.tribalCouncilId,
          );

          expect(new Set(calebTc?.votes.map((v) => v.round))).toEqual(new Set([1, 2, 3, 4]));

          expect(nadiaExit?.kind).toBe("removed");
          expect(nadiaExit?.tribalCouncilId).toBeNull();

          expect(owenExit?.kind).toBe("default");
          expect(owenExit?.tribalCouncilId).not.toBeNull();

          const owenTc = published.season.tribalCouncils.find(
            (c) => c.id === owenExit?.tribalCouncilId,
          );

          expect(owenTc?.votes).toHaveLength(4);
          expect(owenTc?.votes.every((v) => v.nullified)).toBe(true);

          expect(tessaExit?.kind).toBe("coin_flip");
          expect(tessaExit?.tribalCouncilId).toBeNull();
        }

        // 3. Redundant exitKind Supplements on Default and Ejected fail with override_redundant.
        const redundant = yield* runSeasonPipeline(
          makePlainSeasonInput({
            season: 39,
            cast,
            episodes,
            voteTable,
            seasonOverrides: SeasonOverrides.make({
              overrides: [
                ExitKindSupplement.make({
                  wikiPageId: 102,
                  episode: 2,
                  exitKind: "removed",
                  revision: 990003,
                  reason: "Vote table already says Ejected.",
                }),
                ExitKindSupplement.make({
                  wikiPageId: 103,
                  episode: 3,
                  exitKind: "default",
                  revision: 990003,
                  reason: "Vote table already says Default.",
                }),
                ExitKindSupplement.make({
                  wikiPageId: 104,
                  episode: 4,
                  exitKind: "coin_flip",
                  revision: 990003,
                  reason: "Lost coin flip with no Tribal Council vote.",
                }),
              ],
              acknowledgements: [],
            }),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(redundant.status).toBe("blocked");

        if (redundant.status === "blocked") {
          const redundantKeys = redundant.issues.flatMap((issue) =>
            issue.kind === "source" &&
            issue.stage === "override" &&
            issue.errorKind === "override_redundant"
              ? [issue.cell]
              : [],
          );

          expect(redundantKeys).toContain("supplement:exitKind:wikiPageId=102:ep=2");
          expect(redundantKeys).toContain("supplement:exitKind:wikiPageId=103:ep=3");
        }
      }),
  );
});

describe("Season pipeline (Seam 2): vote-backs and out-of-game phase columns (#76)", () => {
  const outcastsSupplement = NotAPhaseSupplement.make({
    phaseLabel: "Outcasts Twist",
    revision: 990001,
    reason: "Out-of-game Outcasts time, not a Phase.",
  });

  const voteBackSupplement = VoteBackSupplement.make({
    episode: 3,
    column: "Outcast Vote",
    revision: 990003,
    reason: "Caleb won the Outcast vote and re-entered the game.",
  });

  const vote = (target: string, groupKey: string): VoteCell =>
    VoteCell.cases.vote.make({
      targets: [{ name: target, page: null }],
      nullified: false,
      groupKey,
    });

  const absent = VoteCell.cases.absent.make({});
  const out = VoteCell.cases.out.make({});

  // Caleb is voted out first, wins the Episode 3 Outcast vote back in, votes at the Merge, and is
  // voted out again in Episode 4 after Tessa.
  const makeVoteBackInput = (options: {
    readonly overrides: ReadonlyArray<NotAPhaseSupplement | VoteBackSupplement>;
    readonly outcastVoteCalebCell?: ReadonlyArray<VoteCell> | undefined;
  }): AssembleSeasonInput => {
    const base = makePlainSeasonInput();
    const baseCaleb = base.tables.cast[0]!;

    const calebSecondExit = FinishBlock.make({
      events: [FinishEvent.cases.voted_out.make({ ordinal: 4 })],
      juryOrdinal: null,
      day: 15,
      raw: "4th Voted Out / Day 15",
    });

    const caleb = CastRow.make({
      ...baseCaleb,
      tribes: [
        baseCaleb.tribes[0]!,
        CastTribeCell.make({
          phaseLabel: "Outcasts Twist",
          slug: "outcasts",
          name: "Outcasts",
          status: null,
        }),
        CastTribeCell.make({
          phaseLabel: "Merged",
          slug: "vespera",
          name: "Vespera",
          status: null,
        }),
      ],
      finish: [baseCaleb.finish[0]!, calebSecondExit],
      votesAgainst: 4,
    });

    // Caleb's Merge ballots add a Votes Against to Owen and two to Maya.
    const extraVotesAgainst = new Map([
      ["Owen Brooks", 1],
      ["Maya Lin", 2],
    ]);

    const cast = [
      caleb,
      ...base.tables.cast.slice(1).map((row) =>
        CastRow.make({
          ...row,
          votesAgainst: (row.votesAgainst ?? 0) + (extraVotesAgainst.get(row.page) ?? 0),
        }),
      ),
    ];

    const episodes = base.tables.episodes.map((episode) => {
      if (episode.number === 3) {
        return EpisodeRow.make({
          ...episode,
          departures: [
            EpisodeDeparture.make({
              names: ["Caleb"],
              pages: [null],
              rounds: [],
              tribeKey: null,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.returned.make({})],
                  juryOrdinal: null,
                  day: 7,
                  raw: "Returned / Day 7",
                }),
              ],
            }),
            ...episode.departures,
          ],
        });
      }

      if (episode.number === 4) {
        return EpisodeRow.make({
          ...episode,
          departures: [
            ...episode.departures,
            EpisodeDeparture.make({
              names: ["Caleb"],
              pages: [null],
              rounds: ["2-1"],
              tribeKey: "vespera",
              finish: [calebSecondExit],
            }),
          ],
        });
      }

      return episode;
    });

    const [calebOut, nadiaOut, owenOut, tessaOut, devonJury, mayaJury] =
      base.tables.voteTable.columns;

    const columns = [
      calebOut!,
      nadiaOut!,
      VoteColumn.make({
        col: 4,
        phaseLabel: "Outcasts Twist",
        episode: 3,
        votedOut: VotedOutCell.make({ text: "Outcast Vote", page: null, key: null, marker: true }),
        tally: "",
        tallyId: "3:4",
        isJury: false,
      }),
      VoteColumn.make({ ...owenOut!, col: 5, tally: "4-0", tallyId: "3:5" }),
      VoteColumn.make({ ...tessaOut!, col: 6, tallyId: "3:6" }),
      VoteColumn.make({
        col: 7,
        phaseLabel: "Merged Tribe",
        episode: 4,
        votedOut: VotedOutCell.make({
          text: "Caleb",
          page: "Caleb Stone",
          key: "vespera",
          marker: false,
        }),
        tally: "2-1",
        tallyId: "3:7",
        isJury: false,
      }),
      VoteColumn.make({ ...devonJury!, col: 8, tallyId: "3:8" }),
      VoteColumn.make({ ...mayaJury!, col: 9, tallyId: "3:8" }),
    ];

    const cellsByVoter = new Map<string, ReadonlyArray<ReadonlyArray<VoteCell>>>([
      [
        "Maya",
        [
          [vote("Caleb", "kestrel")],
          [absent],
          [absent],
          [vote("Owen", "vespera")],
          [vote("Tessa", "vespera")],
          [vote("Caleb", "vespera")],
          [VoteCell.cases.jury_finalist.make({})],
          [VoteCell.cases.jury_finalist.make({})],
        ],
      ],
      [
        "Devon",
        [
          [absent],
          [absent],
          [absent],
          [vote("Owen", "vespera")],
          [vote("Tessa", "vespera")],
          [vote("Caleb", "vespera")],
          [VoteCell.cases.jury_finalist.make({})],
          [VoteCell.cases.jury_finalist.make({})],
        ],
      ],
      [
        "Tessa",
        [
          [absent],
          [absent],
          [absent],
          [vote("Owen", "vespera")],
          [VoteCell.cases.no_vote.make({})],
          [out],
          [vote("Maya", "vespera")],
          [vote("Maya", "vespera")],
        ],
      ],
      [
        "Owen",
        [
          [vote("Caleb", "kestrel")],
          [absent],
          [absent],
          [
            VoteCell.cases.vote.make({
              targets: [{ name: "Maya", page: null }],
              nullified: true,
              groupKey: "vespera",
            }),
          ],
          [out],
          [out],
          [vote("Maya", "vespera")],
          [vote("Maya", "vespera")],
        ],
      ],
      [
        "Nadia",
        [
          [absent],
          [VoteCell.cases.status.make({ status: "Evacuated" })],
          [out],
          [out],
          [out],
          [out],
          [out],
          [out],
        ],
      ],
      [
        "Caleb",
        [
          [vote("Owen", "kestrel")],
          [out],
          options.outcastVoteCalebCell ?? [vote("Nadia", "outcasts")],
          [vote("Owen", "vespera")],
          [vote("Maya", "vespera")],
          [vote("Maya", "vespera")],
          [out],
          [out],
        ],
      ],
    ]);

    const voters = base.tables.voteTable.voters.map((voter) =>
      VoterRow.make({ ...voter, cells: cellsByVoter.get(voter.name) ?? voter.cells }),
    );

    return makePlainSeasonInput({
      cast,
      episodes,
      voteTable: VoteTable.make({ columns, voters }),
      seasonOverrides: SeasonOverrides.make({
        overrides: options.overrides,
        acknowledgements: [],
      }),
    });
  };

  const overrideIssueKinds = (
    result: Effect.Success<ReturnType<typeof runSeasonPipeline>>,
  ): ReadonlyArray<readonly [string, string]> =>
    result.status === "blocked"
      ? result.issues.flatMap((issue) =>
          issue.kind === "source" && issue.stage === "override"
            ? [[issue.errorKind, issue.cell] as const]
            : [],
        )
      : [];

  it.effect(
    "assembles a voted_back Return between Exits and folds out-of-game columns into the surrounding Phases",
    () =>
      Effect.gen(function* () {
        const result = yield* runSeasonPipeline(
          makeVoteBackInput({ overrides: [outcastsSupplement, voteBackSupplement] }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(result.status === "blocked" ? result.issues : []).toEqual([]);

        if (result.status !== "published") {
          return;
        }

        const { season, castaways, derivedSeason } = result;

        const calebAppearance = season.appearances.find(
          (appearance) => appearance.castawayId === castaways.find((c) => c.wikiPageId === 101)?.id,
        );

        const appearanceName = new Map(
          season.appearances.map((appearance) => [
            appearance.id,
            castaways.find((c) => c.id === appearance.castawayId)?.name,
          ]),
        );

        const episodeNumber = new Map(season.episodes.map((ep) => [ep.id, ep.number]));

        // The Outcasts column names no Phase and no Tribe of its own.
        expect(
          season.phases.map((phase) => [phase.kind, episodeNumber.get(phase.startEpisodeId)]),
        ).toEqual([
          ["original", 1],
          ["merged", 3],
        ]);
        expect(season.tribes.map((tribe) => tribe.name)).toEqual(["Kestrel", "Osprey", "Vespera"]);

        // Exits and the Return share one order (ADR 0006).
        expect(
          season.exits.map((exit) => [
            exit.order,
            appearanceName.get(exit.appearanceId),
            exit.kind,
          ]),
        ).toEqual([
          [1, "Caleb Stone", "voted_out"],
          [2, "Nadia Reid", "medevac"],
          [4, "Owen Brooks", "voted_out"],
          [5, "Tessa Cole", "voted_out"],
          [6, "Caleb Stone", "voted_out"],
        ]);
        expect(
          season.returns.map((ret) => [
            ret.order,
            ret.appearanceId,
            ret.kind,
            episodeNumber.get(ret.episodeId),
            ret.day,
          ]),
        ).toEqual([[3, calebAppearance?.id, "voted_back", 3, 7]]);

        // The Outcast vote is not a Tribal Council.
        expect(season.tribalCouncils.map((tc) => tc.number)).toEqual([1, 2, 3, 4]);

        const derivedCaleb = derivedSeason.appearances.find((a) => a.id === calebAppearance?.id);

        expect(derivedCaleb?.placement).toBe(3);
      }),
  );

  it.effect("blocks the vote-back Season without its Supplements", () =>
    Effect.gen(function* () {
      const result = yield* runSeasonPipeline(makeVoteBackInput({ overrides: [] })).pipe(
        Effect.provide(SecureRandom.layerWebCrypto),
      );

      expect(result.status).toBe("blocked");

      if (result.status !== "blocked") {
        return;
      }

      const details = result.issues.flatMap((issue) =>
        issue.kind === "source" ? [`${issue.errorKind}: ${issue.detail}`] : [],
      );

      expect(details).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^unsupported_mechanic: Phase column "Outcasts Twist".*notAPhase/),
          expect.stringMatching(/^unsupported_mechanic: Phase header "Outcasts Twist".*notAPhase/),
          expect.stringMatching(
            /^unsupported_mechanic: Unrecognized round marker "Outcast Vote".*voteBack/,
          ),
        ]),
      );
    }),
  );

  it.effect("flags a voteBack Supplement the vote table already states as redundant", () =>
    Effect.gen(function* () {
      const result = yield* runSeasonPipeline(
        makeVoteBackInput({
          overrides: [outcastsSupplement, voteBackSupplement],
          outcastVoteCalebCell: [
            vote("Nadia", "outcasts"),
            VoteCell.cases.status.make({ status: "Returned" }),
          ],
        }),
      ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

      expect(overrideIssueKinds(result)).toContainEqual([
        "override_redundant",
        'supplement:voteBack:ep=3:"Outcast Vote"',
      ]);
    }),
  );

  it.effect("flags a voteBack Supplement whose column nobody returns from as a conflict", () =>
    Effect.gen(function* () {
      const result = yield* runSeasonPipeline(
        makeVoteBackInput({
          overrides: [outcastsSupplement, voteBackSupplement],
          outcastVoteCalebCell: [absent],
        }),
      ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

      expect(overrideIssueKinds(result)).toContainEqual([
        "override_conflict",
        'supplement:voteBack:ep=3:"Outcast Vote"',
      ]);
    }),
  );

  it.effect("flags stale voteBack and notAPhase Supplements against a Season without them", () =>
    Effect.gen(function* () {
      const base = makePlainSeasonInput();

      // A cast column under "Post-Re-Entry" that names no Tribe makes its notAPhase redundant.
      const cast = base.tables.cast.map((row) =>
        CastRow.make({
          ...row,
          tribes: [
            ...row.tribes,
            CastTribeCell.make({
              phaseLabel: "Post-Re-Entry",
              slug: null,
              name: null,
              status: "out",
            }),
          ],
        }),
      );

      const result = yield* runSeasonPipeline(
        makePlainSeasonInput({
          cast,
          seasonOverrides: SeasonOverrides.make({
            overrides: [
              outcastsSupplement,
              NotAPhaseSupplement.make({
                phaseLabel: "Merged Tribe",
                revision: 990003,
                reason: "Mistaken Supplement on a real Phase.",
              }),
              NotAPhaseSupplement.make({
                phaseLabel: "Post-Re-Entry",
                revision: 990001,
                reason: "Post-Re-Entry names no Tribe.",
              }),
              VoteBackSupplement.make({
                episode: 2,
                column: "Outcast Vote",
                revision: 990003,
                reason: "No Outcast Vote column in Episode 2.",
              }),
              VoteBackSupplement.make({
                episode: 9,
                column: "Outcast Vote",
                revision: 990003,
                reason: "No Episode 9 in this Season.",
              }),
            ],
            acknowledgements: [],
          }),
        }),
      ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

      expect(overrideIssueKinds(result)).toEqual(
        expect.arrayContaining([
          ["override_unused", 'supplement:notAPhase:"Outcasts Twist"'],
          ["override_conflict", 'supplement:notAPhase:"Merged Tribe"'],
          ["override_redundant", 'supplement:notAPhase:"Post-Re-Entry"'],
          ["override_unused", 'supplement:voteBack:ep=2:"Outcast Vote"'],
          ["override_unmatched", 'supplement:voteBack:ep=9:"Outcast Vote"'],
        ]),
      );
    }),
  );
});
