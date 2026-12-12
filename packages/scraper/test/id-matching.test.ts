import {
  AppearanceId,
  CalendarDate,
  Castaway,
  CastawayId,
  Exit,
  ExitId,
  Phase,
  PhaseId,
  Return,
  ReturnId,
  SeasonDataset,
  TribalCouncil,
  TribeMembership,
  TribeMembershipId,
  Vote,
  VoteId,
} from "@outwit/domain";
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit as EffectExit, FileSystem, Layer, Path } from "effect";
import { SecureRandom } from "effect/crypto";
import {
  AssembledSeason,
  type AssembleSeasonInput,
  CastawayFact,
  CastRow,
  CastTribeCell,
  EpisodeDeparture,
  EpisodeRow,
  FinishBlock,
  FinishEvent,
  type IdLedger,
  Ledger,
  LedgerError,
  LedgerLive,
  makeIdLedger,
  matchSeasonIds,
  PageSource,
  runSeasonPipeline,
  ScraperConfigLive,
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
  readonly ledger?: IdLedger | undefined;
  readonly existingCastawaysByPageId?: ReadonlyMap<number, Castaway> | undefined;
}): AssembleSeasonInput => {
  const seasonNumber = overrides?.season ?? 99;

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
    season: seasonNumber,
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
    ledger: overrides?.ledger,
    existingCastawaysByPageId: overrides?.existingCastawaysByPageId,
  };
};

const runPublished = Effect.fn("Test.runPublished")(function* (input: AssembleSeasonInput) {
  const result = yield* runSeasonPipeline(input).pipe(Effect.provide(SecureRandom.layerWebCrypto));

  expect(result.status).toBe("published");

  if (result.status !== "published") {
    return yield* Effect.die(`Expected published Season, got blocked: ${JSON.stringify(result)}`);
  }

  return result;
});

const appearanceFor = (
  castaways: ReadonlyArray<Castaway>,
  season: SeasonDataset,
  wikiPageId: number,
): AppearanceId => {
  const castaway = castaways.find((c) => c.wikiPageId === wikiPageId);
  const appearance = season.appearances.find((a) => a.castawayId === castaway?.id);

  if (appearance === undefined) {
    throw new Error(`Appearance for wikiPageId ${wikiPageId} not found`);
  }

  return appearance.id;
};

describe("ADR 0007 ID stability at the Season pipeline seam", () => {
  it.effect("rebuilding an unchanged Season against its own ledger produces zero diff", () =>
    Effect.gen(function* () {
      const first = yield* runPublished(makePlainSeasonInput());

      const ledger = makeIdLedger({
        castaways: first.castaways,
        seasons: [first.season],
      });

      const second = yield* runPublished(makePlainSeasonInput({ ledger }));

      expect(second.castaways).toEqual(first.castaways);
      expect(second.season).toEqual(first.season);
    }),
  );

  it.effect(
    "matches Castaway by wikiPageId (rename keeps ID, Returnee shares ID across Seasons) and Season by number",
    () =>
      Effect.gen(function* () {
        const first = yield* runPublished(makePlainSeasonInput());
        const ledger = makeIdLedger({ castaways: first.castaways, seasons: [first.season] });

        // Rename Devon (wikiPageId 105) and update Season facts on the same Season number (99).
        const base = makePlainSeasonInput();

        const renamedCast = base.tables.cast.map((row) => {
          if (row.page === "Devon Park") {
            return CastRow.make({
              ...row,
              page: "Devon Park-Chen",
              age: 32,
              finish: [
                FinishBlock.make({
                  ...row.finish[0]!,
                  day: 17,
                  raw: "Runner-Up / Day 17",
                }),
              ],
            });
          }

          if (row.page === "Maya Lin") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  ...row.finish[0]!,
                  day: 17,
                  raw: "Sole Survivor / Day 17",
                }),
              ],
            });
          }

          return row;
        });

        const renamedColumns = base.tables.voteTable.columns.map((col) =>
          col.votedOut.page === "Devon Park"
            ? VoteColumn.make({
                ...col,
                votedOut: VotedOutCell.make({ ...col.votedOut, page: "Devon Park-Chen" }),
              })
            : col,
        );

        const renamedFacts = new Map(base.castawaysByPageId);

        renamedFacts.set(
          105,
          CastawayFact.make({
            wikiPageId: 105,
            name: "Devon Park-Chen",
            birthDate: date("1994-11-04"),
            revId: 2050,
          }),
        );

        const renamedPageIds = new Map(base.pageIdByTitle);

        renamedPageIds.delete("Devon Park");
        renamedPageIds.set("Devon Park-Chen", 105);

        const rebuiltSameSeason = yield* runPublished(
          makePlainSeasonInput({
            seasonPageTitle: "Survivor: Crestfall Revised",
            seasonInfobox: SeasonInfobox.make({
              location: "Emerald Atoll, Veridia",
              filmingStart: base.seasonInfobox.filmingStart,
              filmingEnd: base.seasonInfobox.filmingEnd,
              premiereDate: base.seasonInfobox.premiereDate,
              finaleDate: base.seasonInfobox.finaleDate,
              dayCount: 17,
              survivors: base.seasonInfobox.survivors,
              episodes: base.seasonInfobox.episodes,
            }),
            cast: renamedCast,
            voteTable: VoteTable.make({
              columns: renamedColumns,
              voters: base.tables.voteTable.voters,
            }),
            castawaysByPageId: renamedFacts,
            pageIdByTitle: renamedPageIds,
            ledger,
          }),
        );

        // Season matched by number: same SeasonId despite updated title/location/dayCount.
        expect(rebuiltSameSeason.season.id).toBe(first.season.id);
        expect(rebuiltSameSeason.season.title).toBe("Crestfall Revised");

        // Renamed Castaway keeps its CastawayId AND updates its name & birthDate; Appearance keeps ID.
        const oldDevon = first.castaways.find((c) => c.wikiPageId === 105)!;
        const newDevon = rebuiltSameSeason.castaways.find((c) => c.wikiPageId === 105)!;

        expect(newDevon.id).toBe(oldDevon.id);
        expect(newDevon.name).toBe("Devon Park-Chen");
        expect(newDevon.birthDate).toBe("1994-11-04");
        expect(appearanceFor(rebuiltSameSeason.castaways, rebuiltSameSeason.season, 105)).toBe(
          appearanceFor(first.castaways, first.season, 105),
        );

        // New Season number (100) with Returnees from Season 99: shares every CastawayId,
        // mints a fresh SeasonId and fresh Season-scoped AppearanceIds.
        const returneeSeason = yield* runPublished(
          makePlainSeasonInput({
            season: 100,
            seasonPageTitle: "Survivor: Tidebreak",
            ledger,
          }),
        );

        expect(returneeSeason.season.id).not.toBe(first.season.id);

        for (const firstCastaway of first.castaways) {
          const matched = returneeSeason.castaways.find(
            (c) => c.wikiPageId === firstCastaway.wikiPageId,
          );

          expect(matched?.id).toBe(firstCastaway.id);
        }

        const firstAppearanceIds = new Set(first.season.appearances.map((a) => a.id));

        for (const appearance of returneeSeason.season.appearances) {
          expect(firstAppearanceIds.has(appearance.id)).toBe(false);
        }
      }),
  );

  it.effect(
    "matches Castaway, Appearance, Exit, and Tribe Membership when adding a new Castaway and when dropping an existing Castaway",
    () =>
      Effect.gen(function* () {
        const first = yield* runPublished(makePlainSeasonInput());
        const ledger = makeIdLedger({ castaways: first.castaways, seasons: [first.season] });
        const base = makePlainSeasonInput();

        // 1. Add a 7th Castaway (Iris Vale, wikiPageId 107) who quits on Day 2 (No vote) in Ep 1.
        // No known wikiPageId is lost, so adding a new Castaway mints fresh IDs for Iris while
        // preserving all 6 existing Castaways and Appearances.
        const irisRow = CastRow.make({
          row: 1,
          page: "Iris Vale",
          name: "Iris Vale",
          age: 26,
          hometown: "Miami, Florida",
          occupation: "Chef",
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
              events: [FinishEvent.cases.quit.make({})],
              juryOrdinal: null,
              day: 2,
              raw: "Quit / Day 2",
            }),
          ],
          returnStatus: null,
          votesAgainst: 0,
        });

        const irisCol = VoteColumn.make({
          col: 1,
          phaseLabel: "Original Tribes",
          episode: 1,
          votedOut: VotedOutCell.make({
            text: "Iris",
            page: "Iris Vale",
            key: "osprey",
            marker: false,
          }),
          tally: "No vote",
          tallyId: "3:1",
          isJury: false,
        });

        const votersWithIris = [
          ...base.tables.voteTable.voters.map((voter) =>
            VoterRow.make({
              ...voter,
              cells: [[VoteCell.cases.absent.make({})], ...voter.cells],
            }),
          ),
          VoterRow.make({
            name: "Iris",
            page: null,
            rows: [10],
            cells: [
              [VoteCell.cases.status.make({ status: "Quit" })],
              [VoteCell.cases.out.make({})],
              [VoteCell.cases.out.make({})],
              [VoteCell.cases.out.make({})],
              [VoteCell.cases.out.make({})],
              [VoteCell.cases.out.make({})],
              [VoteCell.cases.out.make({})],
            ],
          }),
        ];

        const castawaysWithIris = new Map(base.castawaysByPageId);

        castawaysWithIris.set(
          107,
          CastawayFact.make({
            wikiPageId: 107,
            name: "Iris Vale",
            birthDate: date("1999-05-05"),
            revId: 1070,
          }),
        );

        const pageIdsWithIris = new Map(base.pageIdByTitle);

        pageIdsWithIris.set("Iris Vale", 107);

        const episodesWithIris = base.tables.episodes.map((ep) =>
          ep.number === 1
            ? EpisodeRow.make({
                ...ep,
                departures: [
                  EpisodeDeparture.make({
                    names: ["Iris"],
                    pages: [null],
                    rounds: ["no vote"],
                    tribeKey: "osprey",
                    finish: [irisRow.finish[0]!],
                  }),
                  ...ep.departures,
                ],
              })
            : ep,
        );

        const withIris = yield* runPublished(
          makePlainSeasonInput({
            cast: [irisRow, ...base.tables.cast],
            episodes: episodesWithIris,
            voteTable: VoteTable.make({
              columns: [irisCol, ...base.tables.voteTable.columns],
              voters: votersWithIris,
            }),
            castawaysByPageId: castawaysWithIris,
            pageIdByTitle: pageIdsWithIris,
            ledger,
          }),
        );

        const firstCastawayIds = new Set(first.castaways.map((c) => c.id));
        const firstAppearanceIds = new Set(first.season.appearances.map((a) => a.id));
        const firstExitIds = new Set(first.season.exits.map((e) => e.id));
        const firstMembershipIds = new Set(first.season.tribeMemberships.map((m) => m.id));

        const irisCastaway = withIris.castaways.find((c) => c.wikiPageId === 107)!;
        const irisAppearanceId = appearanceFor(withIris.castaways, withIris.season, 107);

        expect(firstCastawayIds.has(irisCastaway.id)).toBe(false);
        expect(firstAppearanceIds.has(irisAppearanceId)).toBe(false);

        const irisExit = withIris.season.exits.find((e) => e.appearanceId === irisAppearanceId)!;

        expect(firstExitIds.has(irisExit.id)).toBe(false);

        const irisMembership = withIris.season.tribeMemberships.find(
          (m) => m.appearanceId === irisAppearanceId,
        )!;

        expect(firstMembershipIds.has(irisMembership.id)).toBe(false);

        // Every existing Castaway, Appearance, and Exit kept its ID even though Iris shifted Exit order!
        for (const pageId of [101, 102, 103, 104, 105, 106]) {
          expect(appearanceFor(withIris.castaways, withIris.season, pageId)).toBe(
            appearanceFor(first.castaways, first.season, pageId),
          );
        }

        for (const oldExit of first.season.exits) {
          const matchedExit = withIris.season.exits.find(
            (e) => e.appearanceId === oldExit.appearanceId,
          );

          expect(matchedExit?.id).toBe(oldExit.id);
          expect(matchedExit?.order).toBe(oldExit.order + 1);
        }

        // 2. Drop Iris against the 7-castaway ledger: Iris disappears and the 6 remaining keep all IDs.
        const sevenLedger = makeIdLedger({
          castaways: withIris.castaways,
          seasons: [withIris.season],
        });

        const droppedIris = yield* runPublished(makePlainSeasonInput({ ledger: sevenLedger }));

        expect(droppedIris.castaways.some((c) => c.wikiPageId === 107)).toBe(false);
        expect(droppedIris.season.appearances.some((a) => a.id === irisAppearanceId)).toBe(false);
        expect(droppedIris.season.exits.some((e) => e.id === irisExit.id)).toBe(false);
        expect(droppedIris.season.tribeMemberships.some((m) => m.id === irisMembership.id)).toBe(
          false,
        );
        expect(droppedIris.season).toEqual(first.season);
      }),
  );

  it.effect(
    "matches Tribe by (Season, name), Episode by (Season, number), and Phase by (Season, ordinal)",
    () =>
      Effect.gen(function* () {
        const first = yield* runPublished(makePlainSeasonInput());
        const base = makePlainSeasonInput();

        // Replace merged tribe "Vespera" with "Solstice", change Kestrel's color,
        // rename Episode 1, and add Episode 5 (FTC moves to Episode 5).
        const renamedTribeCast = base.tables.cast.map((row) =>
          CastRow.make({
            ...row,
            tribes: row.tribes.map((cell) =>
              cell.name === "Vespera"
                ? CastTribeCell.make({ ...cell, slug: "solstice", name: "Solstice" })
                : cell,
            ),
          }),
        );

        const renamedTribeColumns = base.tables.voteTable.columns.map((col) =>
          VoteColumn.make({
            ...col,
            episode: col.isJury ? 5 : col.episode,
            votedOut: VotedOutCell.make({
              ...col.votedOut,
              key: col.votedOut.key === "vespera" ? "solstice" : col.votedOut.key,
            }),
          }),
        );

        const renamedTribeVoters = base.tables.voteTable.voters.map((voter) =>
          VoterRow.make({
            ...voter,
            cells: voter.cells.map((slot) =>
              slot.map((cell) =>
                cell.kind === "vote" && cell.groupKey === "vespera"
                  ? VoteCell.cases.vote.make({ ...cell, groupKey: "solstice" })
                  : cell,
              ),
            ),
          }),
        );

        const fiveEpisodes = [
          EpisodeRow.make({
            ...base.tables.episodes[0]!,
            title: "First Tide (Director's Cut)",
            airDate: "May 2, 2025",
          }),
          ...base.tables.episodes.slice(1),
          EpisodeRow.make({
            number: 5,
            title: "Final Dawn",
            airDate: "May 29, 2025",
            kind: "regular",
            departures: [],
            sideDepartures: [],
          }),
        ];

        const firstLedger = makeIdLedger({
          castaways: first.castaways,
          seasons: [first.season],
        });

        const updated = yield* runPublished(
          makePlainSeasonInput({
            cast: renamedTribeCast,
            episodes: fiveEpisodes,
            voteTable: VoteTable.make({
              columns: renamedTribeColumns,
              voters: renamedTribeVoters,
            }),
            seasonInfobox: withInfobox(base.seasonInfobox, {
              premiereDate: date("2025-05-02"),
              finaleDate: date("2025-05-29"),
              episodes: fiveEpisodes.length,
            }),
            tribeColors: new Map([
              ["kestrel", "#112233"],
              ["osprey", "#2060A0"],
              ["solstice", "#AA5500"],
            ]),
            ledger: firstLedger,
          }),
        );

        // Tribes: Kestrel (color changed) & Osprey keep IDs; Solstice gets fresh ID; Vespera gone.
        const oldKestrel = first.season.tribes.find((t) => t.name === "Kestrel")!;
        const oldOsprey = first.season.tribes.find((t) => t.name === "Osprey")!;
        const oldVespera = first.season.tribes.find((t) => t.name === "Vespera")!;

        const newKestrel = updated.season.tribes.find((t) => t.name === "Kestrel")!;
        const newOsprey = updated.season.tribes.find((t) => t.name === "Osprey")!;
        const newSolstice = updated.season.tribes.find((t) => t.name === "Solstice")!;

        expect(newKestrel.id).toBe(oldKestrel.id);
        expect(newKestrel.color).toBe("#112233");
        expect(newOsprey.id).toBe(oldOsprey.id);
        expect(newSolstice.id).not.toBe(oldVespera.id);
        expect(updated.season.tribes.some((t) => t.id === oldVespera.id)).toBe(false);

        // Merged Tribe Memberships changed tribeId (Vespera -> Solstice) yet kept their mbr_* IDs
        // because their key is (Appearance, Phase).
        expect(updated.season.tribeMemberships.map((m) => m.id)).toEqual(
          first.season.tribeMemberships.map((m) => m.id),
        );

        // Episodes: 1..4 keep IDs (even Ep 1 with changed title/airDate); Ep 5 gets fresh ID.
        for (const n of [1, 2, 3, 4]) {
          expect(updated.season.episodes.find((e) => e.number === n)?.id).toBe(
            first.season.episodes.find((e) => e.number === n)?.id,
          );
        }

        const ep5 = updated.season.episodes.find((e) => e.number === 5)!;
        const firstEpIds = new Set(first.season.episodes.map((e) => e.id));

        expect(firstEpIds.has(ep5.id)).toBe(false);

        // Drop Episode 5 against the 5-episode ledger: Ep 5 disappears, Ep 1..4 keep IDs.
        const fiveEpLedger = makeIdLedger({
          castaways: updated.castaways,
          seasons: [updated.season],
        });

        const fourAgain = yield* runPublished(makePlainSeasonInput({ ledger: fiveEpLedger }));

        expect(fourAgain.season.episodes.some((e) => e.id === ep5.id)).toBe(false);
        expect(fourAgain.season.episodes.map((e) => e.id)).toEqual(
          first.season.episodes.map((e) => e.id),
        );

        // Phases: matched by (Season, ordinal).
        // 1) Ledger with only Phase 1 -> Phase 1 keeps ID, Phase 2 gets fresh ID.
        const singlePhaseSeason = SeasonDataset.make({
          ...first.season,
          phases: [first.season.phases[0]!],
          tribeMemberships: first.season.tribeMemberships.filter(
            (m) => m.phaseId === first.season.phases[0]!.id,
          ),
        });

        const singlePhaseResult = yield* runPublished(
          makePlainSeasonInput({
            ledger: makeIdLedger({ castaways: first.castaways, seasons: [singlePhaseSeason] }),
          }),
        );

        expect(singlePhaseResult.season.phases[0]!.id).toBe(first.season.phases[0]!.id);
        expect(singlePhaseResult.season.phases[1]!.id).not.toBe(first.season.phases[1]!.id);

        // 2) Ledger with Phases 1, 2, 3 (and Phase 2 starting at a different Episode) ->
        //    Phase 1 & 2 keep IDs, Phase 3 disappears.
        const extraPhaseId = PhaseId.make("phs_01JEX000000000000000000099");

        const threePhaseSeason = SeasonDataset.make({
          ...first.season,
          phases: [
            first.season.phases[0]!,
            Phase.make({
              ...first.season.phases[1]!,
              startEpisodeId: first.season.episodes[3]!.id,
            }),
            Phase.make({
              id: extraPhaseId,
              ordinal: 3,
              kind: "merged",
              startEpisodeId: first.season.episodes[3]!.id,
            }),
          ],
        });

        const twoPhaseResult = yield* runPublished(
          makePlainSeasonInput({
            ledger: makeIdLedger({ castaways: first.castaways, seasons: [threePhaseSeason] }),
          }),
        );

        expect(twoPhaseResult.season.phases.map((p) => p.id)).toEqual(
          first.season.phases.map((p) => p.id),
        );
        expect(twoPhaseResult.season.phases.some((p) => p.id === extraPhaseId)).toBe(false);

        // Tribe Membership on existing Appearances + Return drop at runSeasonPipeline:
        // Ledger has an extra Merged membership for Nadia and a Return for Caleb, while missing
        // Owen's Merged membership -> rebuild drops Nadia's Merged membership & Caleb's Return,
        // mints a fresh ID for Owen's Merged membership, and keeps all other membership IDs.
        const nadiaApr = appearanceFor(first.castaways, first.season, 102);
        const owenApr = appearanceFor(first.castaways, first.season, 103);
        const calebApr = appearanceFor(first.castaways, first.season, 101);
        const mergedPhaseId = first.season.phases[1]!.id;
        const vesperaId = first.season.tribes[2]!.id;
        const extraNadiaMergedId = TribeMembershipId.make("mbr_01JEX000000000000000000081");
        const staleReturnId = ReturnId.make("ret_01JEX000000000000000000082");

        const alteredMembershipLedgerSeason = SeasonDataset.make({
          ...first.season,
          tribeMemberships: [
            ...first.season.tribeMemberships.filter(
              (m) => !(m.appearanceId === owenApr && m.phaseId === mergedPhaseId),
            ),
            TribeMembership.make({
              id: extraNadiaMergedId,
              appearanceId: nadiaApr,
              phaseId: mergedPhaseId,
              tribeId: vesperaId,
              startEpisodeId: null,
            }),
          ],
          returns: [
            Return.make({
              id: staleReturnId,
              appearanceId: calebApr,
              order: 5,
              kind: "duel",
              episodeId: first.season.episodes[2]!.id,
              day: 10,
            }),
          ],
        });

        const alteredMembershipResult = yield* runPublished(
          makePlainSeasonInput({
            ledger: makeIdLedger({
              castaways: first.castaways,
              seasons: [alteredMembershipLedgerSeason],
            }),
          }),
        );

        const owenOldMergedId = first.season.tribeMemberships.find(
          (m) => m.appearanceId === owenApr && m.phaseId === mergedPhaseId,
        )!.id;

        const owenNewMergedId = alteredMembershipResult.season.tribeMemberships.find(
          (m) => m.appearanceId === owenApr && m.phaseId === mergedPhaseId,
        )!.id;

        expect(owenNewMergedId).not.toBe(owenOldMergedId);
        expect(
          alteredMembershipResult.season.tribeMemberships.some((m) => m.id === extraNadiaMergedId),
        ).toBe(false);
        expect(alteredMembershipResult.season.returns).toEqual([]);

        for (const membership of first.season.tribeMemberships) {
          if (membership.appearanceId === owenApr && membership.phaseId === mergedPhaseId) {
            continue;
          }

          expect(
            alteredMembershipResult.season.tribeMemberships.find(
              (m) => m.appearanceId === membership.appearanceId && m.phaseId === membership.phaseId,
            )?.id,
          ).toBe(membership.id);
        }
      }),
  );

  it.effect(
    "matches Tribal Council by (Episode, ordinal within Episode) so inserting or dropping a council only affects that Episode",
    () =>
      Effect.gen(function* () {
        const first = yield* runPublished(makePlainSeasonInput());
        const firstLedger = makeIdLedger({ castaways: first.castaways, seasons: [first.season] });
        const base = makePlainSeasonInput();

        // Turn Nadia's Ep 2 medevac into a 2nd Tribal Council in Ep 1 (Osprey votes out Nadia),
        // leaving Ep 2 with no departure. Ep 3 and Ep 4's councils shift from numbers 2,3 to 3,4
        // yet MUST keep their exact tc_* IDs!
        const castWithNadiaVotedOut = base.tables.cast.map((row) => {
          if (row.page === "Nadia Reid") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.voted_out.make({ ordinal: 2 })],
                  juryOrdinal: null,
                  day: 3,
                  raw: "2nd Voted Out / Day 3",
                }),
              ],
              votesAgainst: 2,
            });
          }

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

          if (row.page === "Tessa Cole") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.voted_out.make({ ordinal: 4 })],
                  juryOrdinal: 2,
                  day: 15,
                  raw: "4th Voted Out / 2nd Jury Member / Day 15",
                }),
              ],
            });
          }

          if (row.page === "Devon Park") {
            return CastRow.make({
              ...row,
              votesAgainst: 1,
            });
          }

          return row;
        });

        const episodesWithTwoEp1Councils = base.tables.episodes.map((ep) => {
          if (ep.number === 1) {
            return EpisodeRow.make({
              ...ep,
              departures: [...ep.departures, ...base.tables.episodes[1]!.departures],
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

        const columnsWithTwoEp1Councils = base.tables.voteTable.columns.map((col, idx) =>
          idx === 1
            ? VoteColumn.make({
                ...col,
                episode: 1,
                tally: "2-1",
              })
            : col,
        );

        const votersWithTwoEp1Councils = base.tables.voteTable.voters.map((voter) => {
          const cells = voter.cells.map((slot, idx) => {
            if (idx !== 1) {
              return slot;
            }

            if (voter.name === "Devon" || voter.name === "Tessa") {
              return [
                VoteCell.cases.vote.make({
                  targets: [{ name: "Nadia", page: null }],
                  nullified: false,
                  groupKey: "osprey",
                }),
              ];
            }

            if (voter.name === "Nadia") {
              return [
                VoteCell.cases.vote.make({
                  targets: [{ name: "Devon", page: null }],
                  nullified: false,
                  groupKey: "osprey",
                }),
              ];
            }

            return slot;
          });

          return VoterRow.make({ ...voter, cells });
        });

        const withTwoEp1Councils = yield* runPublished(
          makePlainSeasonInput({
            cast: castWithNadiaVotedOut,
            episodes: episodesWithTwoEp1Councils,
            voteTable: VoteTable.make({
              columns: columnsWithTwoEp1Councils,
              voters: votersWithTwoEp1Councils,
            }),
            ledger: firstLedger,
          }),
        );

        expect(withTwoEp1Councils.season.tribalCouncils).toHaveLength(4);

        const oldEp1Tc = first.season.tribalCouncils[0]!;
        const oldEp3Tc = first.season.tribalCouncils[1]!;
        const oldEp4Tc = first.season.tribalCouncils[2]!;

        const newEp1Tc1 = withTwoEp1Councils.season.tribalCouncils[0]!;
        const newEp1Tc2 = withTwoEp1Councils.season.tribalCouncils[1]!;
        const newEp3Tc = withTwoEp1Councils.season.tribalCouncils[2]!;
        const newEp4Tc = withTwoEp1Councils.season.tribalCouncils[3]!;

        // (Ep 1, 1) keeps ID; (Ep 1, 2) gets fresh ID; (Ep 3, 1) and (Ep 4, 1) keep IDs despite renumbering!
        expect(newEp1Tc1.id).toBe(oldEp1Tc.id);
        expect([oldEp1Tc.id, oldEp3Tc.id, oldEp4Tc.id]).not.toContain(newEp1Tc2.id);
        expect(newEp3Tc.id).toBe(oldEp3Tc.id);
        expect(newEp3Tc.number).toBe(3);
        expect(newEp4Tc.id).toBe(oldEp4Tc.id);
        expect(newEp4Tc.number).toBe(4);

        // Nadia's Exit changed kind/day/episode/council yet kept its ext_* ID because (Nadia, 1) matched!
        const nadiaAppearanceId = appearanceFor(first.castaways, first.season, 102);

        expect(
          withTwoEp1Councils.season.exits.find((e) => e.appearanceId === nadiaAppearanceId)?.id,
        ).toBe(first.season.exits.find((e) => e.appearanceId === nadiaAppearanceId)?.id);

        // Now drop the 2nd Ep 1 council by rebuilding the original Season against the 4-council ledger:
        // (Ep 1, 2) disappears while (Ep 1, 1), (Ep 3, 1), and (Ep 4, 1) keep their IDs.
        const fourCouncilLedger = makeIdLedger({
          castaways: withTwoEp1Councils.castaways,
          seasons: [withTwoEp1Councils.season],
        });

        const droppedCouncil = yield* runPublished(
          makePlainSeasonInput({ ledger: fourCouncilLedger }),
        );

        expect(droppedCouncil.season.tribalCouncils.some((tc) => tc.id === newEp1Tc2.id)).toBe(
          false,
        );
        expect(droppedCouncil.season.tribalCouncils.map((tc) => tc.id)).toEqual([
          oldEp1Tc.id,
          oldEp3Tc.id,
          oldEp4Tc.id,
        ]);
      }),
  );

  it.effect(
    "matches Vote, Final Tribal Council, and Jury Vote across unchanged, added, and dropped records",
    () =>
      Effect.gen(function* () {
        const first = yield* runPublished(makePlainSeasonInput());
        const firstLedger = makeIdLedger({ castaways: first.castaways, seasons: [first.season] });
        const base = makePlainSeasonInput();

        // Modify ballots and jury:
        // - Ep 3 (col idx 2): Devon now has no_vote (dropped Vote), Owen's vote target changes to Devon & nullified=false (unchanged Vote key -> keeps ID!)
        // - Ep 4 (col idx 3): Tessa now votes Devon (new Vote -> fresh ID!)
        // - FTC: Devon wins (2-0) instead of Maya; Owen & Tessa switch their Jury Votes to Devon (unchanged Juror -> keep IDs!),
        //   AND Nadia becomes a 3rd Juror voting Devon (new Juror -> fresh ID!).
        const castWithDevonWin = base.tables.cast.map((row) => {
          if (row.page === "Owen Brooks") {
            return CastRow.make({
              ...row,
              votesAgainst: 3,
            });
          }

          if (row.page === "Devon Park") {
            return CastRow.make({
              ...row,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.sole_survivor.make({})],
                  juryOrdinal: null,
                  day: 16,
                  raw: "Sole Survivor / Day 16",
                }),
              ],
              votesAgainst: 2,
            });
          }

          if (row.page === "Maya Lin") {
            return CastRow.make({
              ...row,
              votesAgainst: 0,
              finish: [
                FinishBlock.make({
                  events: [FinishEvent.cases.runner_up.make({ place: 2 })],
                  juryOrdinal: null,
                  day: 16,
                  raw: "Runner-Up / Day 16",
                }),
              ],
            });
          }

          return row;
        });

        const modifiedVoters = base.tables.voteTable.voters.map((voter) => {
          const cells = voter.cells.map((slot, idx) => {
            if (idx === 2 && voter.name === "Devon") {
              return [VoteCell.cases.no_vote.make({})];
            }

            if (idx === 2 && voter.name === "Owen") {
              return [
                VoteCell.cases.vote.make({
                  targets: [{ name: "Devon", page: null }],
                  nullified: false,
                  groupKey: "vespera",
                }),
              ];
            }

            if (idx === 3 && voter.name === "Tessa") {
              return [
                VoteCell.cases.vote.make({
                  targets: [{ name: "Devon", page: null }],
                  nullified: false,
                  groupKey: "vespera",
                }),
              ];
            }

            if (
              idx >= 4 &&
              (voter.name === "Owen" || voter.name === "Tessa" || voter.name === "Nadia")
            ) {
              return [
                VoteCell.cases.vote.make({
                  targets: [{ name: "Devon", page: null }],
                  nullified: false,
                  groupKey: "vespera",
                }),
              ];
            }

            return slot;
          });

          return VoterRow.make({ ...voter, cells });
        });

        const modified = yield* runPublished(
          makePlainSeasonInput({
            cast: castWithDevonWin,
            voteTable: VoteTable.make({
              columns: base.tables.voteTable.columns,
              voters: modifiedVoters,
            }),
            ledger: firstLedger,
          }),
        );

        const devonApr = appearanceFor(first.castaways, first.season, 105);
        const owenApr = appearanceFor(first.castaways, first.season, 103);
        const tessaApr = appearanceFor(first.castaways, first.season, 104);
        const nadiaApr = appearanceFor(first.castaways, first.season, 102);
        const mayaApr = appearanceFor(first.castaways, first.season, 106);

        // Ep 3 votes: Devon's dropped; Owen's (changed target & nullified) and Maya/Tessa's kept.
        const oldEp3Votes = first.season.tribalCouncils[1]!.votes;
        const newEp3Votes = modified.season.tribalCouncils[1]!.votes;

        expect(newEp3Votes.find((v) => v.voterId === devonApr)).toBeUndefined();
        expect(newEp3Votes.find((v) => v.voterId === owenApr)?.id).toBe(
          oldEp3Votes.find((v) => v.voterId === owenApr)?.id,
        );
        expect(newEp3Votes.find((v) => v.voterId === mayaApr)?.id).toBe(
          oldEp3Votes.find((v) => v.voterId === mayaApr)?.id,
        );

        // Ep 4 votes: Tessa's new vote gets a fresh ID; Maya & Devon keep theirs.
        const oldEp4Votes = first.season.tribalCouncils[2]!.votes;
        const newEp4Votes = modified.season.tribalCouncils[2]!.votes;

        const allOldVoteIds = new Set(
          first.season.tribalCouncils.flatMap((tc) => tc.votes.map((v) => v.id)),
        );

        const tessaNewVote = newEp4Votes.find((v) => v.voterId === tessaApr)!;

        expect(allOldVoteIds.has(tessaNewVote.id)).toBe(false);
        expect(newEp4Votes.find((v) => v.voterId === mayaApr)?.id).toBe(
          oldEp4Votes.find((v) => v.voterId === mayaApr)?.id,
        );

        // Final Tribal Council keeps its ID despite different winnerId.
        expect(modified.season.finalTribalCouncil?.id).toBe(first.season.finalTribalCouncil?.id);
        expect(modified.season.finalTribalCouncil?.winnerId).toBe(devonApr);

        // Jury Votes: Owen & Tessa keep IDs despite voting Devon; Nadia gets fresh ID.
        const oldJuryVotes = first.season.finalTribalCouncil!.juryVotes;
        const newJuryVotes = modified.season.finalTribalCouncil!.juryVotes;

        expect(newJuryVotes.find((jv) => jv.jurorId === owenApr)?.id).toBe(
          oldJuryVotes.find((jv) => jv.jurorId === owenApr)?.id,
        );
        expect(newJuryVotes.find((jv) => jv.jurorId === tessaApr)?.id).toBe(
          oldJuryVotes.find((jv) => jv.jurorId === tessaApr)?.id,
        );

        const nadiaJuryVote = newJuryVotes.find((jv) => jv.jurorId === nadiaApr)!;

        expect(oldJuryVotes.some((jv) => jv.id === nadiaJuryVote.id)).toBe(false);

        // Rebuild original Season against modified ledger -> Nadia's Jury Vote disappears.
        const droppedJury = yield* runPublished(
          makePlainSeasonInput({
            ledger: makeIdLedger({ castaways: modified.castaways, seasons: [modified.season] }),
          }),
        );

        expect(
          droppedJury.season.finalTribalCouncil!.juryVotes.some((jv) => jv.id === nadiaJuryVote.id),
        ).toBe(false);

        // New Final Tribal Council: ledger Season with finalTribalCouncil: null -> fresh ftc_* ID.
        const airingSeason = SeasonDataset.make({
          ...first.season,
          finalTribalCouncil: null,
        });

        const completedSeason = yield* runPublished(
          makePlainSeasonInput({
            ledger: makeIdLedger({ castaways: first.castaways, seasons: [airingSeason] }),
          }),
        );

        expect(completedSeason.season.finalTribalCouncil?.id).not.toBe(
          first.season.finalTribalCouncil?.id,
        );
      }),
  );

  it.effect(
    "matches multi-Exit, Return, multi-round Revote, multi-ballot Vote, unrevealed voter, mid-phase Tribe Membership, and dropped FTC",
    () =>
      Effect.gen(function* () {
        const first = yield* runPublished(makePlainSeasonInput());
        const calebApr = appearanceFor(first.castaways, first.season, 101);
        const nadiaApr = appearanceFor(first.castaways, first.season, 102);
        const mayaApr = appearanceFor(first.castaways, first.season, 106);
        const owenApr = appearanceFor(first.castaways, first.season, 103);
        const ep1Id = first.season.episodes[0]!.id;
        const ep2Id = first.season.episodes[1]!.id;
        const ep3Id = first.season.episodes[2]!.id;
        const originalPhaseId = first.season.phases[0]!.id;
        const kestrelId = first.season.tribes[0]!.id;
        const ospreyId = first.season.tribes[1]!.id;

        // Build a rich ledger Season with:
        // - 2 TribeMemberships for Caleb in Phase 1 (phase start + mid-phase move)
        // - 2nd ballot for Maya in TC 1 round 1, a round 2 Revote ballot, and 2 unrevealed ballots
        // - 2 Exits and 2 Returns for Caleb, plus 1 Return for Nadia
        const moveMembershipId = TribeMembershipId.make("mbr_01JEX000000000000000000091");
        const mayaExtraVoteId = VoteId.make("vot_01JEX000000000000000000092");
        const mayaRevoteId = VoteId.make("vot_01JEX000000000000000000093");
        const hiddenVote1Id = VoteId.make("vot_01JEX000000000000000000094");
        const hiddenVote2Id = VoteId.make("vot_01JEX000000000000000000095");
        const calebExit2Id = ExitId.make("ext_01JEX000000000000000000096");
        const calebReturn1Id = ReturnId.make("ret_01JEX000000000000000000097");
        const calebReturn2Id = ReturnId.make("ret_01JEX000000000000000000098");
        const nadiaReturnId = ReturnId.make("ret_01JEX000000000000000000099");

        const richLedgerSeason = SeasonDataset.make({
          ...first.season,
          tribeMemberships: [
            ...first.season.tribeMemberships,
            TribeMembership.make({
              id: moveMembershipId,
              appearanceId: calebApr,
              phaseId: originalPhaseId,
              tribeId: ospreyId,
              startEpisodeId: ep2Id,
            }),
          ],
          tribalCouncils: first.season.tribalCouncils.map((tc, idx) =>
            idx === 0
              ? TribalCouncil.make({
                  ...tc,
                  votes: [
                    ...tc.votes,
                    Vote.make({
                      id: mayaExtraVoteId,
                      round: 1,
                      voterId: mayaApr,
                      targetIds: [calebApr],
                      nullified: false,
                    }),
                    Vote.make({
                      id: mayaRevoteId,
                      round: 2,
                      voterId: mayaApr,
                      targetIds: [calebApr],
                      nullified: false,
                    }),
                    Vote.make({
                      id: hiddenVote1Id,
                      round: 1,
                      voterId: null,
                      targetIds: [owenApr],
                      nullified: false,
                    }),
                    Vote.make({
                      id: hiddenVote2Id,
                      round: 1,
                      voterId: null,
                      targetIds: [calebApr],
                      nullified: false,
                    }),
                  ],
                })
              : tc,
          ),
          exits: [
            ...first.season.exits,
            Exit.make({
              id: calebExit2Id,
              appearanceId: calebApr,
              order: 6,
              kind: "duel",
              episodeId: ep3Id,
              day: 11,
              tribalCouncilId: null,
            }),
          ],
          returns: [
            Return.make({
              id: calebReturn1Id,
              appearanceId: calebApr,
              order: 2,
              kind: "duel",
              episodeId: ep2Id,
              day: 5,
            }),
            Return.make({
              id: calebReturn2Id,
              appearanceId: calebApr,
              order: 7,
              kind: "return_challenge",
              episodeId: ep3Id,
              day: 12,
            }),
            Return.make({
              id: nadiaReturnId,
              appearanceId: nadiaApr,
              order: 5,
              kind: "voted_back",
              episodeId: ep3Id,
              day: 10,
            }),
          ],
        });

        const richLedger = makeIdLedger({
          castaways: first.castaways,
          seasons: [richLedgerSeason],
        });

        // Assemble a fresh run (all fresh ULIDs) with:
        // - Same mid-phase move for Caleb
        // - Same extra vote + revote + 1st hidden vote, drop 2nd hidden vote, add Owen revote (new!)
        // - Same 2 Exits for Caleb (with shifted order) + new 3rd Exit for Caleb
        // - Same 1st Return for Caleb (different kind/order), drop Caleb's 2nd Return, drop Nadia's Return, add Owen's Return (new!)
        // - Drop Final Tribal Council (null)
        const freshBase = yield* runPublished(makePlainSeasonInput());
        const freshCalebApr = appearanceFor(freshBase.castaways, freshBase.season, 101);
        const freshMayaApr = appearanceFor(freshBase.castaways, freshBase.season, 106);
        const freshOwenApr = appearanceFor(freshBase.castaways, freshBase.season, 103);
        const freshEp2Id = freshBase.season.episodes[1]!.id;
        const freshEp3Id = freshBase.season.episodes[2]!.id;
        const freshOriginalPhaseId = freshBase.season.phases[0]!.id;
        const freshOspreyId = freshBase.season.tribes[1]!.id;

        const freshMoveId = TribeMembershipId.make("mbr_01JEX111111111111111111101");
        const freshMayaExtraId = VoteId.make("vot_01JEX111111111111111111102");
        const freshMayaRevoteId = VoteId.make("vot_01JEX111111111111111111103");
        const freshOwenRevoteId = VoteId.make("vot_01JEX111111111111111111104");
        const freshHidden1Id = VoteId.make("vot_01JEX111111111111111111105");
        const freshCalebExit2Id = ExitId.make("ext_01JEX111111111111111111106");
        const freshCalebExit3Id = ExitId.make("ext_01JEX111111111111111111107");
        const freshCalebReturn1Id = ReturnId.make("ret_01JEX111111111111111111108");
        const freshOwenReturn1Id = ReturnId.make("ret_01JEX111111111111111111109");

        const assembled = AssembledSeason.make({
          castaways: freshBase.castaways,
          notices: [],
          season: SeasonDataset.make({
            ...freshBase.season,
            tribeMemberships: [
              ...freshBase.season.tribeMemberships,
              TribeMembership.make({
                id: freshMoveId,
                appearanceId: freshCalebApr,
                phaseId: freshOriginalPhaseId,
                tribeId: freshOspreyId,
                startEpisodeId: freshEp2Id,
              }),
            ],
            tribalCouncils: freshBase.season.tribalCouncils.map((tc, idx) =>
              idx === 0
                ? TribalCouncil.make({
                    ...tc,
                    votes: [
                      ...tc.votes,
                      Vote.make({
                        id: freshMayaExtraId,
                        round: 1,
                        voterId: freshMayaApr,
                        targetIds: [freshCalebApr],
                        nullified: false,
                      }),
                      Vote.make({
                        id: freshMayaRevoteId,
                        round: 2,
                        voterId: freshMayaApr,
                        targetIds: [freshCalebApr],
                        nullified: false,
                      }),
                      Vote.make({
                        id: freshOwenRevoteId,
                        round: 2,
                        voterId: freshOwenApr,
                        targetIds: [freshCalebApr],
                        nullified: false,
                      }),
                      Vote.make({
                        id: freshHidden1Id,
                        round: 1,
                        voterId: null,
                        targetIds: [freshOwenApr],
                        nullified: false,
                      }),
                    ],
                  })
                : tc,
            ),
            exits: [
              ...freshBase.season.exits,
              Exit.make({
                id: freshCalebExit2Id,
                appearanceId: freshCalebApr,
                order: 8,
                kind: "return_challenge",
                episodeId: freshEp3Id,
                day: 12,
                tribalCouncilId: null,
              }),
              Exit.make({
                id: freshCalebExit3Id,
                appearanceId: freshCalebApr,
                order: 10,
                kind: "quit",
                episodeId: freshEp3Id,
                day: 13,
                tribalCouncilId: null,
              }),
            ],
            returns: [
              Return.make({
                id: freshCalebReturn1Id,
                appearanceId: freshCalebApr,
                order: 3,
                kind: "switched",
                episodeId: freshEp2Id,
                day: 6,
              }),
              Return.make({
                id: freshOwenReturn1Id,
                appearanceId: freshOwenApr,
                order: 9,
                kind: "duel",
                episodeId: freshEp3Id,
                day: 13,
              }),
            ],
            finalTribalCouncil: null,
          }),
        });

        const matched = yield* matchSeasonIds({
          assembled,
          seasonSource,
          ledger: richLedger,
        });

        // Mid-phase TribeMembership kept both distinct IDs without collision.
        const calebPhase1Memberships = matched.season.tribeMemberships.filter(
          (m) => m.appearanceId === calebApr && m.phaseId === originalPhaseId,
        );

        expect(calebPhase1Memberships).toHaveLength(2);
        expect(calebPhase1Memberships.find((m) => m.tribeId === kestrelId)?.id).toBe(
          first.season.tribeMemberships.find(
            (m) => m.appearanceId === calebApr && m.phaseId === originalPhaseId,
          )?.id,
        );
        expect(calebPhase1Memberships.find((m) => m.tribeId === ospreyId)?.id).toBe(
          moveMembershipId,
        );

        // Votes: Maya's 1st & 2nd round-1 ballots, Maya's round-2 revote, and 1st unrevealed vote kept IDs;
        // Owen's new round-2 revote kept fresh ID; 2nd unrevealed vote disappeared.
        const matchedTc1Votes = matched.season.tribalCouncils[0]!.votes;

        const mayaRound1Votes = matchedTc1Votes.filter(
          (v) => v.round === 1 && v.voterId === mayaApr,
        );

        expect(mayaRound1Votes).toHaveLength(2);
        expect(mayaRound1Votes[0]!.id).toBe(
          first.season.tribalCouncils[0]!.votes.find((v) => v.voterId === mayaApr)?.id,
        );
        expect(mayaRound1Votes[1]!.id).toBe(mayaExtraVoteId);
        expect(matchedTc1Votes.find((v) => v.round === 2 && v.voterId === mayaApr)?.id).toBe(
          mayaRevoteId,
        );
        expect(matchedTc1Votes.find((v) => v.round === 2 && v.voterId === owenApr)?.id).toBe(
          freshOwenRevoteId,
        );

        const matchedHiddenVotes = matchedTc1Votes.filter((v) => v.voterId === null);

        expect(matchedHiddenVotes.map((v) => v.id)).toEqual([hiddenVote1Id]);
        expect(matchedTc1Votes.some((v) => v.id === hiddenVote2Id)).toBe(false);

        // Exits: Caleb's 1st & 2nd Exits kept IDs; 3rd Exit got fresh ID.
        const calebExits = matched.season.exits
          .filter((e) => e.appearanceId === calebApr)
          .toSorted((a, b) => a.order - b.order);

        expect(calebExits.map((e) => e.id)).toEqual([
          first.season.exits.find((e) => e.appearanceId === calebApr)!.id,
          calebExit2Id,
          freshCalebExit3Id,
        ]);

        // Returns: Caleb's 1st Return kept ID; Owen's Return got fresh ID; Caleb's 2nd & Nadia's disappeared.
        expect(matched.season.returns.map((r) => [r.appearanceId, r.id])).toEqual([
          [calebApr, calebReturn1Id],
          [owenApr, freshOwenReturn1Id],
        ]);
        expect(matched.season.returns.some((r) => r.id === calebReturn2Id)).toBe(false);
        expect(matched.season.returns.some((r) => r.id === nadiaReturnId)).toBe(false);

        // Dropped Final Tribal Council disappears cleanly.
        expect(matched.season.finalTribalCouncil).toBeNull();
        expect(ep1Id).toBe(matched.season.episodes[0]!.id);
      }),
  );

  it.effect(
    "blocks a published Season that loses a known wikiPageId and gains an unknown one, and recovers after a reviewed wikiPageId edit",
    () =>
      Effect.gen(function* () {
        const first = yield* runPublished(makePlainSeasonInput());
        const ledger = makeIdLedger({ castaways: first.castaways, seasons: [first.season] });
        const base = makePlainSeasonInput();

        // Simulate Caleb Stone's wiki page being deleted and recreated under wikiPageId 9999.
        const recreatedFacts = new Map(base.castawaysByPageId);

        recreatedFacts.delete(101);
        recreatedFacts.set(
          9999,
          CastawayFact.make({
            wikiPageId: 9999,
            name: "Caleb Stone",
            birthDate: date("1983-04-12"),
            revId: 99990,
          }),
        );

        const recreatedPageIds = new Map(base.pageIdByTitle);

        recreatedPageIds.set("Caleb Stone", 9999);

        // Even if an earlier newly-built Season in the same run already minted 9999, the
        // committed-ledger guard MUST still fail the published Season!
        const earlierRunCastaway = Castaway.make({
          id: CastawayId.make("cst_01JEX000000000000000000999"),
          name: "Caleb Stone",
          birthDate: date("1983-04-12"),
          wikiPageId: 9999,
        });

        const blocked = yield* runSeasonPipeline(
          makePlainSeasonInput({
            castawaysByPageId: recreatedFacts,
            pageIdByTitle: recreatedPageIds,
            ledger,
            existingCastawaysByPageId: new Map([[9999, earlierRunCastaway]]),
          }),
        ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        expect(blocked.status).toBe("blocked");

        if (blocked.status !== "blocked") {
          return;
        }

        const issue = blocked.issues.find(
          (item) => item.kind === "source" && item.errorKind === "castaway_page_id_changed",
        );

        expect(issue).toBeDefined();

        if (issue?.kind === "source") {
          expect(issue.stage).toBe("id_match");
          expect(issue.page).toBe(seasonSource.page);
          expect(issue.revId).toBe(seasonSource.revId);
          expect(issue.detail).toContain("101");
          expect(issue.detail).toContain("9999");
          expect(issue.detail).toContain(first.castaways.find((c) => c.wikiPageId === 101)!.id);
          expect(issue.detail).toMatch(/reviewed edit.*wikiPageId/i);
        }

        // Recovery: maintainer performs a reviewed edit of Caleb's committed wikiPageId (101 -> 9999)
        // in castaways.json, keeping Caleb's CastawayId.
        const editedCastaways = first.castaways.map((c) =>
          c.wikiPageId === 101 ? Castaway.make({ ...c, wikiPageId: 9999 }) : c,
        );

        const editedLedger = makeIdLedger({
          castaways: editedCastaways,
          seasons: [first.season],
        });

        const recovered = yield* runPublished(
          makePlainSeasonInput({
            castawaysByPageId: recreatedFacts,
            pageIdByTitle: recreatedPageIds,
            ledger: editedLedger,
          }),
        );

        // Caleb keeps the exact same CastawayId, AppearanceId, ExitId, VoteIds, and MembershipId!
        expect(recovered.castaways.find((c) => c.wikiPageId === 9999)?.id).toBe(
          first.castaways.find((c) => c.wikiPageId === 101)?.id,
        );
        expect(recovered.season).toEqual(first.season);
      }),
  );

  it.effect(
    "allows replacing a castaway with a different already-known Castaway from the ledger without triggering the deleted-page guard",
    () =>
      Effect.gen(function* () {
        const first = yield* runPublished(makePlainSeasonInput());

        // Another Castaway (wikiPageId 201) is already committed in castaways.json from another Season.
        const knownOtherCastaway = Castaway.make({
          id: CastawayId.make("cst_01JEX000000000000000000201"),
          name: "Caleb Stone",
          birthDate: date("1983-04-12"),
          wikiPageId: 201,
        });

        const ledger = makeIdLedger({
          castaways: [...first.castaways, knownOtherCastaway],
          seasons: [first.season],
        });

        const base = makePlainSeasonInput();
        const swappedFacts = new Map(base.castawaysByPageId);

        swappedFacts.delete(101);
        swappedFacts.set(
          201,
          CastawayFact.make({
            wikiPageId: 201,
            name: "Caleb Stone",
            birthDate: date("1983-04-12"),
            revId: 2010,
          }),
        );

        const swappedPageIds = new Map(base.pageIdByTitle);

        swappedPageIds.set("Caleb Stone", 201);

        const result = yield* runPublished(
          makePlainSeasonInput({
            castawaysByPageId: swappedFacts,
            pageIdByTitle: swappedPageIds,
            ledger,
          }),
        );

        // Reuses knownOtherCastaway's CastawayId, mints a fresh AppearanceId for (Season 99, 201),
        // and drops 101's old Appearance.
        const oldCalebApr = appearanceFor(first.castaways, first.season, 101);
        const newApr = appearanceFor(result.castaways, result.season, 201);

        expect(result.castaways.find((c) => c.wikiPageId === 201)?.id).toBe(knownOtherCastaway.id);
        expect(newApr).not.toBe(oldCalebApr);
        expect(result.season.appearances.some((a) => a.id === oldCalebApr)).toBe(false);
      }),
  );
});

describe("Ledger service (reading committed data/)", () => {
  const makeLedgerLayerForDir = (repoRoot: string) =>
    LedgerLive.pipe(
      Layer.provide(ScraperConfigLive),
      Layer.provide(NodeServices.layer),
      Layer.provide(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ OUTWIT_REPO_ROOT: repoRoot })),
      ),
    );

  it.effect("returns an empty ledger when data/ files do not exist yet", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "outwit-ledger-empty-" });

        const ledger = yield* Effect.gen(function* () {
          const service = yield* Ledger;

          return yield* service.read();
        }).pipe(Effect.provide(makeLedgerLayerForDir(tempDir)));

        expect(ledger.castawaysByPageId.size).toBe(0);
        expect(ledger.seasonsByNumber.size).toBe(0);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect(
    "fails loudly with LedgerError on duplicate wikiPageId, mismatched season filename, or unknown castawayId",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const published = yield* runPublished(makePlainSeasonInput());

          // 1. Duplicate wikiPageId in castaways.json.
          const dupDir = yield* fs.makeTempDirectoryScoped({ prefix: "outwit-ledger-dup-" });

          yield* fs.makeDirectory(path.join(dupDir, "data"), { recursive: true });
          yield* fs.writeFileString(
            path.join(dupDir, "data", "castaways.json"),
            JSON.stringify({
              castaways: [
                published.castaways[0]!,
                Castaway.make({
                  ...published.castaways[1]!,
                  wikiPageId: published.castaways[0]!.wikiPageId,
                }),
              ],
            }),
          );

          const dupExit = yield* Effect.exit(
            Effect.gen(function* () {
              const service = yield* Ledger;

              return yield* service.read();
            }).pipe(Effect.provide(makeLedgerLayerForDir(dupDir))),
          );

          expect(EffectExit.isFailure(dupExit)).toBe(true);

          if (EffectExit.isFailure(dupExit)) {
            const reason = dupExit.cause.reasons[0];

            expect(reason?._tag === "Fail" && reason.error instanceof LedgerError).toBe(true);
          }

          // 2. Season filename mismatch (2.json contains Season 99).
          const mismatchDir = yield* fs.makeTempDirectoryScoped({
            prefix: "outwit-ledger-mismatch-",
          });

          yield* fs.makeDirectory(path.join(mismatchDir, "data", "seasons"), { recursive: true });
          yield* fs.writeFileString(
            path.join(mismatchDir, "data", "castaways.json"),
            JSON.stringify({ castaways: published.castaways }),
          );
          yield* fs.writeFileString(
            path.join(mismatchDir, "data", "seasons", "2.json"),
            JSON.stringify(published.season),
          );

          const mismatchExit = yield* Effect.exit(
            Effect.gen(function* () {
              const service = yield* Ledger;

              return yield* service.read();
            }).pipe(Effect.provide(makeLedgerLayerForDir(mismatchDir))),
          );

          expect(EffectExit.isFailure(mismatchExit)).toBe(true);

          // 3. Committed Season references a Castaway missing from castaways.json.
          const orphanDir = yield* fs.makeTempDirectoryScoped({ prefix: "outwit-ledger-orphan-" });

          yield* fs.makeDirectory(path.join(orphanDir, "data", "seasons"), { recursive: true });
          yield* fs.writeFileString(
            path.join(orphanDir, "data", "castaways.json"),
            JSON.stringify({ castaways: published.castaways.slice(1) }),
          );
          yield* fs.writeFileString(
            path.join(orphanDir, "data", "seasons", "99.json"),
            JSON.stringify(published.season),
          );

          const orphanExit = yield* Effect.exit(
            Effect.gen(function* () {
              const service = yield* Ledger;

              return yield* service.read();
            }).pipe(Effect.provide(makeLedgerLayerForDir(orphanDir))),
          );

          expect(EffectExit.isFailure(orphanExit)).toBe(true);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );
});

describe("ADR 0007 ID stability for Revotes and multi-Exit councils at the Season pipeline seam", () => {
  it.effect(
    "preserves Vote IDs across Revote rounds and multi-ballot voters through runSeasonPipeline: unchanged keeps ID, new mints fresh ID, dropped disappears",
    () =>
      Effect.gen(function* () {
        const vote = (target: string, groupKey: string): VoteCell =>
          VoteCell.cases.vote.make({
            targets: [{ name: target, page: null }],
            nullified: false,
            groupKey,
          });

        const absent = (): VoteCell => VoteCell.cases.absent.make({});
        const out = (): VoteCell => VoteCell.cases.out.make({});
        const noVote = (): VoteCell => VoteCell.cases.no_vote.make({});
        const juryFinalist = (): VoteCell => VoteCell.cases.jury_finalist.make({});

        const makeRevoteInput = (opts: {
          readonly ledger?: IdLedger | undefined;
          readonly mayaR1BallotCount: 1 | 2;
          readonly includeOwenRevoteBallot: boolean;
        }): AssembleSeasonInput => {
          const base = makePlainSeasonInput();

          const mayaR1Cells =
            opts.mayaR1BallotCount === 2
              ? [vote("Caleb", "kestrel"), vote("Caleb", "kestrel")]
              : [vote("Caleb", "kestrel")];

          const voteTable = VoteTable.make({
            columns: [
              // Ep 1: Tie -> Revote (Caleb)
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
              // Ep 2: Nadia evacuated
              ...base.tables.voteTable.columns.slice(1).map((col, idx) =>
                VoteColumn.make({
                  ...col,
                  col: 4 + idx,
                  tallyId: col.isJury ? "3:7" : `3:${4 + idx}`,
                }),
              ),
            ],
            voters: [
              VoterRow.make({
                name: "Maya",
                page: null,
                rows: opts.mayaR1BallotCount === 2 ? [4, 5] : [4],
                cells: [
                  mayaR1Cells,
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
                rows: [6],
                cells: [
                  [absent()],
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
                rows: [7],
                cells: [
                  [absent()],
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
                rows: [8],
                cells: [
                  [vote("Maya", "kestrel")],
                  opts.includeOwenRevoteBallot ? [vote("Caleb", "kestrel")] : [noVote()],
                  [absent()],
                  [vote("Maya", "vespera")],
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
                cells: [
                  [vote("Maya", "kestrel")],
                  [noVote()],
                  [out()],
                  [out()],
                  [out()],
                  [out()],
                  [out()],
                ],
              }),
            ],
          });

          const revoteCast = base.tables.cast.map((row) => {
            if (row.page === "Caleb Stone") {
              return CastRow.make({
                ...row,
                votesAgainst: opts.mayaR1BallotCount + 1 + (opts.includeOwenRevoteBallot ? 1 : 0),
              });
            }

            if (row.page === "Owen Brooks") {
              return CastRow.make({ ...row, votesAgainst: 3 });
            }

            if (row.page === "Maya Lin") {
              return CastRow.make({ ...row, votesAgainst: 3 });
            }

            return row;
          });

          return makePlainSeasonInput({ cast: revoteCast, voteTable, ledger: opts.ledger });
        };

        // 1. Initial publish: Maya has 1 ballot in R1; Maya and Owen both vote in R2.
        const initial = yield* runPublished(
          makeRevoteInput({ mayaR1BallotCount: 1, includeOwenRevoteBallot: true }),
        );

        const ledger = makeIdLedger({ castaways: initial.castaways, seasons: [initial.season] });
        const appByName = new Map(initial.season.appearances.map((a) => [a.billedName, a.id]));
        const mayaId = appByName.get("Maya")!;
        const owenId = appByName.get("Owen")!;
        const calebId = appByName.get("Caleb")!;

        const initialTc1 = initial.season.tribalCouncils[0]!;
        const initialMayaR1 = initialTc1.votes.find((v) => v.round === 1 && v.voterId === mayaId)!;
        const initialOwenR1 = initialTc1.votes.find((v) => v.round === 1 && v.voterId === owenId)!;

        const initialCalebR1 = initialTc1.votes.find(
          (v) => v.round === 1 && v.voterId === calebId,
        )!;

        const initialMayaR2 = initialTc1.votes.find((v) => v.round === 2 && v.voterId === mayaId)!;
        const initialOwenR2 = initialTc1.votes.find((v) => v.round === 2 && v.voterId === owenId)!;

        // 2. Unchanged re-scrape keeps every council and Vote ID across both rounds.
        const unchanged = yield* runPublished(
          makeRevoteInput({ ledger, mayaR1BallotCount: 1, includeOwenRevoteBallot: true }),
        );

        expect(unchanged.season.tribalCouncils[0]?.id).toBe(initialTc1.id);
        expect(unchanged.season.tribalCouncils[0]?.votes.map((v) => v.id)).toEqual(
          initialTc1.votes.map((v) => v.id),
        );

        // 3. Add a second ballot for Maya in Round 1 (ballot ordinal 2) and drop Owen's Round 2 ballot:
        //    - unchanged Votes keep their IDs,
        //    - Maya's new 2nd ballot gets a fresh ID,
        //    - Owen's dropped Round 2 Vote ID disappears.
        const mutated = yield* runPublished(
          makeRevoteInput({ ledger, mayaR1BallotCount: 2, includeOwenRevoteBallot: false }),
        );

        const mutatedTc1 = mutated.season.tribalCouncils[0]!;
        const mutatedMayaR1 = mutatedTc1.votes.filter((v) => v.round === 1 && v.voterId === mayaId);

        expect(mutatedTc1.id).toBe(initialTc1.id);
        expect(mutatedMayaR1).toHaveLength(2);
        expect(mutatedMayaR1[0]?.id).toBe(initialMayaR1.id);
        expect(mutatedMayaR1[1]?.id).not.toBe(initialMayaR1.id);
        expect(initialTc1.votes.map((v) => v.id)).not.toContain(mutatedMayaR1[1]!.id);

        expect(mutatedTc1.votes.find((v) => v.round === 1 && v.voterId === owenId)?.id).toBe(
          initialOwenR1.id,
        );
        expect(mutatedTc1.votes.find((v) => v.round === 1 && v.voterId === calebId)?.id).toBe(
          initialCalebR1.id,
        );
        expect(mutatedTc1.votes.find((v) => v.round === 2 && v.voterId === mayaId)?.id).toBe(
          initialMayaR2.id,
        );
        // Dropped Vote disappears.
        expect(mutatedTc1.votes.some((v) => v.id === initialOwenR2.id)).toBe(false);
        expect(mutatedTc1.votes.some((v) => v.round === 2 && v.voterId === owenId)).toBe(false);
      }),
  );

  it.effect(
    "preserves Exit and Tribal Council IDs for councils with several Exits through runSeasonPipeline: unchanged keeps ID, new mints fresh ID, dropped disappears",
    () =>
      Effect.gen(function* () {
        const vote = (target: string, groupKey: string): VoteCell =>
          VoteCell.cases.vote.make({
            targets: [{ name: target, page: null }],
            nullified: false,
            groupKey,
          });

        const absent = (): VoteCell => VoteCell.cases.absent.make({});
        const out = (): VoteCell => VoteCell.cases.out.make({});
        const juryFinalist = (): VoteCell => VoteCell.cases.jury_finalist.make({});

        const makeMultiExitInput = (opts: {
          readonly ledger?: IdLedger | undefined;
          readonly mode: "single" | "double";
        }): AssembleSeasonInput => {
          const base = makePlainSeasonInput();

          // In "single" mode: Ep 3 has 1 Exit (Owen), Tessa is a 3rd finalist (Runner-Up).
          // In "double" mode: Ep 3 is a 1-council double boot with 2 Exits (Owen & Tessa sharing tallyId).
          const cast: ReadonlyArray<CastRow> = [
            base.tables.cast[0]!,
            base.tables.cast[1]!,
            CastRow.make({
              ...base.tables.cast[2]!,
              finish: [
                FinishBlock.make({
                  events:
                    opts.mode === "double"
                      ? [
                          FinishEvent.cases.voted_out.make({ ordinal: 2 }),
                          FinishEvent.cases.voted_out.make({ ordinal: 3 }),
                        ]
                      : [FinishEvent.cases.voted_out.make({ ordinal: 2 })],
                  juryOrdinal: 1,
                  day: 12,
                  raw:
                    opts.mode === "double"
                      ? "2nd & 3rd Voted Out / 1st & 2nd Jury Members / Day 12"
                      : "2nd Voted Out / 1st Jury Member / Day 12",
                }),
              ],
              votesAgainst: opts.mode === "double" ? 3 : 4,
            }),
            CastRow.make({
              ...base.tables.cast[3]!,
              finish: [
                FinishBlock.make({
                  events:
                    opts.mode === "double"
                      ? [
                          FinishEvent.cases.voted_out.make({ ordinal: 2 }),
                          FinishEvent.cases.voted_out.make({ ordinal: 3 }),
                        ]
                      : [FinishEvent.cases.runner_up.make({ place: 2 })],
                  juryOrdinal: opts.mode === "double" ? 1 : null,
                  day: opts.mode === "double" ? 12 : 16,
                  raw:
                    opts.mode === "double"
                      ? "2nd & 3rd Voted Out / 1st & 2nd Jury Members / Day 12"
                      : "Co-Runners-Up / Day 16",
                }),
              ],
              votesAgainst: opts.mode === "double" ? 1 : 0,
            }),
            base.tables.cast[4]!,
            CastRow.make({
              ...base.tables.cast[5]!,
              votesAgainst: 1,
            }),
          ];

          const episodes = base.tables.episodes.slice(0, 3).map((ep) =>
            ep.number === 3 && opts.mode === "double"
              ? EpisodeRow.make({
                  ...ep,
                  departures: [
                    EpisodeDeparture.make({
                      names: ["Owen", "Tessa"],
                      pages: [null, null],
                      rounds: ["2-1-1"],
                      tribeKey: "vespera",
                      finish: [cast[2]!.finish[0]!],
                    }),
                  ],
                })
              : ep,
          );

          const ep3Cols: ReadonlyArray<VoteColumn> =
            opts.mode === "double"
              ? [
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
                    tally: "2-1-1",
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
                    tally: "2-1-1",
                    tallyId: "3:4",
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
                ]
              : [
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
                    tally: "3-1",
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
                    tally: "1-0-0",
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
                    tally: "1-0-0",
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
                    tally: "1-0-0",
                    tallyId: "3:5",
                    isJury: true,
                  }),
                ];

          const voteTable = VoteTable.make({
            columns: [...base.tables.voteTable.columns.slice(0, 2), ...ep3Cols],
            voters: [
              VoterRow.make({
                name: "Maya",
                page: null,
                rows: [4],
                cells:
                  opts.mode === "double"
                    ? [
                        [vote("Caleb", "kestrel")],
                        [absent()],
                        [vote("Owen", "vespera")],
                        [],
                        [juryFinalist()],
                        [juryFinalist()],
                      ]
                    : [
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
                cells:
                  opts.mode === "double"
                    ? [
                        [absent()],
                        [absent()],
                        [vote("Owen", "vespera")],
                        [],
                        [juryFinalist()],
                        [juryFinalist()],
                      ]
                    : [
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
                cells:
                  opts.mode === "double"
                    ? [
                        [absent()],
                        [absent()],
                        [vote("Tessa", "vespera")],
                        [],
                        [vote("Maya", "vespera")],
                        [vote("Maya", "vespera")],
                      ]
                    : [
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
                cells:
                  opts.mode === "double"
                    ? [
                        [vote("Caleb", "kestrel")],
                        [absent()],
                        [vote("Maya", "vespera")],
                        [],
                        [vote("Maya", "vespera")],
                        [vote("Maya", "vespera")],
                      ]
                    : [
                        [vote("Caleb", "kestrel")],
                        [absent()],
                        [vote("Maya", "vespera")],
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
            seasonInfobox: withInfobox(base.seasonInfobox, {
              finaleDate: date("2025-05-15"),
              episodes: episodes.length,
            }),
            ledger: opts.ledger,
          });
        };

        // 1. Initial publish with a double-boot council (2 Exits: Owen & Tessa on TC 2).
        const initialDouble = yield* runPublished(makeMultiExitInput({ mode: "double" }));

        const doubleLedger = makeIdLedger({
          castaways: initialDouble.castaways,
          seasons: [initialDouble.season],
        });

        const appByName = new Map(
          initialDouble.season.appearances.map((a) => [a.billedName, a.id]),
        );

        const owenId = appByName.get("Owen")!;
        const tessaId = appByName.get("Tessa")!;

        const initialTc2 = initialDouble.season.tribalCouncils[1]!;
        const initialOwenExit = initialDouble.season.exits.find((e) => e.appearanceId === owenId)!;

        const initialTessaExit = initialDouble.season.exits.find(
          (e) => e.appearanceId === tessaId,
        )!;

        expect(initialOwenExit.tribalCouncilId).toBe(initialTc2.id);
        expect(initialTessaExit.tribalCouncilId).toBe(initialTc2.id);

        // 2. Unchanged re-scrape keeps the council ID and BOTH Exit IDs.
        const unchangedDouble = yield* runPublished(
          makeMultiExitInput({ ledger: doubleLedger, mode: "double" }),
        );

        expect(unchangedDouble.season.tribalCouncils[1]?.id).toBe(initialTc2.id);
        expect(unchangedDouble.season.exits.find((e) => e.appearanceId === owenId)?.id).toBe(
          initialOwenExit.id,
        );
        expect(unchangedDouble.season.exits.find((e) => e.appearanceId === tessaId)?.id).toBe(
          initialTessaExit.id,
        );

        // 3. Dropped Exit (double -> single): Owen's Exit and council keep their IDs, Tessa's Exit disappears.
        const afterDrop = yield* runPublished(
          makeMultiExitInput({ ledger: doubleLedger, mode: "single" }),
        );

        expect(afterDrop.season.tribalCouncils[1]?.id).toBe(initialTc2.id);
        expect(afterDrop.season.exits.find((e) => e.appearanceId === owenId)?.id).toBe(
          initialOwenExit.id,
        );
        expect(afterDrop.season.exits.some((e) => e.id === initialTessaExit.id)).toBe(false);
        expect(afterDrop.season.exits.some((e) => e.appearanceId === tessaId)).toBe(false);

        // 4. Added Exit (single -> double): Owen's Exit and council keep their IDs, Tessa's newly added Exit gets a fresh ID.
        const singleLedger = makeIdLedger({
          castaways: afterDrop.castaways,
          seasons: [afterDrop.season],
        });

        const afterAdd = yield* runPublished(
          makeMultiExitInput({ ledger: singleLedger, mode: "double" }),
        );

        const readdedTessaExit = afterAdd.season.exits.find((e) => e.appearanceId === tessaId)!;

        expect(afterAdd.season.tribalCouncils[1]?.id).toBe(initialTc2.id);
        expect(afterAdd.season.exits.find((e) => e.appearanceId === owenId)?.id).toBe(
          initialOwenExit.id,
        );
        expect(readdedTessaExit.tribalCouncilId).toBe(initialTc2.id);
        expect(readdedTessaExit.id).not.toBe(initialTessaExit.id);
        expect(afterDrop.season.exits.map((e) => e.id)).not.toContain(readdedTessaExit.id);
      }),
  );

  it.effect(
    "matches recap and surrounding Episode IDs by (Season, number) across re-scrapes (ADR 0007)",
    () =>
      Effect.gen(function* () {
        const makeRecapSeasonInput = (opts: {
          readonly ledger?: IdLedger | undefined;
          readonly recapTitle: string;
        }): AssembleSeasonInput => {
          const base = makePlainSeasonInput();
          const [ep1, ep2, ep3, ep4] = base.tables.episodes;

          const episodes: ReadonlyArray<EpisodeRow> = [
            ep1!,
            ep2!,
            EpisodeRow.make({
              number: 3,
              title: opts.recapTitle,
              airDate: "May 15, 2025",
              kind: "recap",
              departures: [],
              sideDepartures: [],
            }),
            EpisodeRow.make({ ...ep3!, number: 4, airDate: "May 22, 2025" }),
            EpisodeRow.make({ ...ep4!, number: 5, airDate: "May 29, 2025" }),
          ];

          const shiftedColumns = base.tables.voteTable.columns.map((col) =>
            VoteColumn.make({
              ...col,
              episode: col.episode >= 3 ? col.episode + 1 : col.episode,
            }),
          );

          return makePlainSeasonInput({
            episodes,
            voteTable: VoteTable.make({
              columns: shiftedColumns,
              voters: base.tables.voteTable.voters,
            }),
            seasonInfobox: withInfobox(base.seasonInfobox, {
              finaleDate: date("2025-05-29"),
              episodes: episodes.length,
            }),
            ledger: opts.ledger,
          });
        };

        const initial = yield* runPublished(makeRecapSeasonInput({ recapTitle: "Closer Look" }));

        const ledger = makeIdLedger({
          castaways: initial.castaways,
          seasons: [initial.season],
        });

        const rescraped = yield* runPublished(
          makeRecapSeasonInput({ ledger, recapTitle: "The First 12 Days" }),
        );

        // Every Episode — including recap Episode 3 — keeps its committed ID by (Season, number).
        expect(rescraped.season.episodes.map((ep) => [ep.number, ep.id, ep.kind])).toEqual(
          initial.season.episodes.map((ep) => [ep.number, ep.id, ep.kind]),
        );
        expect(rescraped.season.episodes[2]?.title).toBe("The First 12 Days");
        expect(rescraped.season.episodes[2]?.kind).toBe("recap");

        // Phases, Tribal Councils, Exits, and FTC keep their committed IDs too.
        expect(rescraped.season.phases.map((p) => p.id)).toEqual(
          initial.season.phases.map((p) => p.id),
        );
        expect(rescraped.season.tribalCouncils.map((tc) => tc.id)).toEqual(
          initial.season.tribalCouncils.map((tc) => tc.id),
        );
        expect(rescraped.season.exits.map((e) => e.id)).toEqual(
          initial.season.exits.map((e) => e.id),
        );
        expect(rescraped.season.finalTribalCouncil?.id).toBe(initial.season.finalTribalCouncil?.id);
      }),
  );
});
