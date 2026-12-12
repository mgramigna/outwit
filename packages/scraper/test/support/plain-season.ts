import { CalendarDate } from "@outwit/domain";
import {
  type AssembleSeasonInput,
  CastawayFact,
  CastRow,
  CastTribeCell,
  type CheckFinding,
  EpisodeDeparture,
  EpisodeRow,
  FinishBlock,
  FinishEvent,
  PageSource,
  SeasonExtractedTables,
  SeasonInfobox,
  type SeasonOverrides,
  type SeasonPipelineResult,
  VoteCell,
  VoteColumn,
  VotedOutCell,
  VoterRow,
  VoteTable,
} from "../../src/index.ts";

// Season 99 "Crestfall": six castaways (pages 101–106), four Episodes, one Merge, and a
// Final Tribal Council between Devon and Maya that Maya wins. Every wiki table agrees, so it publishes.
export const seasonSource = PageSource.make({ page: "Survivor: Crestfall", revId: 990001 });
export const epguideSource = PageSource.make({ page: "Template:S99epguide", revId: 990002 });
export const votetableSource = PageSource.make({ page: "Template:S99votetable", revId: 990003 });

export const withInfobox = (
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

export const date = (iso: string): CalendarDate => CalendarDate.make(iso);

export const vote = (target: string, groupKey: string, nullified = false): VoteCell =>
  VoteCell.cases.vote.make({
    targets: [{ name: target, page: null }],
    nullified,
    groupKey,
  });

export const pairVote = (
  first: string,
  second: string,
  groupKey: string,
  nullified = false,
): VoteCell =>
  VoteCell.cases.vote.make({
    targets: [
      { name: first, page: null },
      { name: second, page: null },
    ],
    nullified,
    groupKey,
  });

export const absent = (): VoteCell => VoteCell.cases.absent.make({});
export const out = (): VoteCell => VoteCell.cases.out.make({});
export const noVote = (): VoteCell => VoteCell.cases.no_vote.make({});
export const juryFinalist = (): VoteCell => VoteCell.cases.jury_finalist.make({});

export const makePlainSeasonInput = (overrides?: {
  readonly season?: number | undefined;
  readonly seasonRevId?: number | undefined;
  readonly cast?: ReadonlyArray<CastRow> | undefined;
  readonly episodes?: ReadonlyArray<EpisodeRow> | undefined;
  readonly postGameBroadcasts?: number | undefined;
  readonly unairedEpisodes?: ReadonlyArray<number> | undefined;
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
    postGameBroadcasts: overrides?.postGameBroadcasts ?? 0,
    unairedEpisodes: overrides?.unairedEpisodes ?? [],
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

export const findingsOf = (result: SeasonPipelineResult): ReadonlyArray<CheckFinding> =>
  result.status === "blocked"
    ? result.issues.filter((issue): issue is CheckFinding => issue.kind === "finding")
    : [];

// Season 99 while it is still airing (#77): Episodes 1–3 have aired, so Caleb, Nadia and Owen are
// out and Tessa, Devon and Maya are still in the game with a blank Finish (Tessa's Votes Against
// blank too). The episode guide's unaired Episode 4 was dropped at extract, and the vote table has
// no Jury Vote block. The infobox already prints the scheduled finale date and a planned Episode
// count. Voters still in the game appear in no Voted Out cell, so they resolve by unique first name.
export const makeAiringSeasonInput = (overrides?: {
  readonly cast?: (cast: SeasonExtractedTables["cast"]) => SeasonExtractedTables["cast"];
  readonly seasonInfobox?: (infobox: SeasonInfobox) => SeasonInfobox;
  readonly voteTable?: (voteTable: VoteTable) => VoteTable;
  readonly unairedEpisodes?: ReadonlyArray<number> | undefined;
  readonly seasonOverrides?: SeasonOverrides | undefined;
}): AssembleSeasonInput => {
  const complete = makePlainSeasonInput();
  const stillInGame = new Set(["Tessa Cole", "Devon Park", "Maya Lin"]);

  const cast = complete.tables.cast.map((row) =>
    stillInGame.has(row.page)
      ? CastRow.make({
          ...row,
          finish: [],
          votesAgainst: row.page === "Tessa Cole" ? null : row.votesAgainst,
        })
      : row,
  );

  const airedColumns = complete.tables.voteTable.columns.filter(
    (column) => !column.isJury && column.episode <= 3,
  );

  const voteTable = VoteTable.make({
    columns: airedColumns,
    voters: complete.tables.voteTable.voters.map((voter) =>
      VoterRow.make({ ...voter, cells: voter.cells.slice(0, airedColumns.length) }),
    ),
  });

  const seasonInfobox = withInfobox(complete.seasonInfobox, { episodes: 5 });

  return makePlainSeasonInput({
    cast: overrides?.cast?.(cast) ?? cast,
    episodes: complete.tables.episodes.filter((episode) => episode.number <= 3),
    postGameBroadcasts: 1,
    unairedEpisodes: overrides?.unairedEpisodes ?? [4],
    voteTable: overrides?.voteTable?.(voteTable) ?? voteTable,
    seasonInfobox: overrides?.seasonInfobox?.(seasonInfobox) ?? seasonInfobox,
    seasonOverrides: overrides?.seasonOverrides,
  });
};
