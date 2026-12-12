import {
  type AssembleSeasonInput,
  CastawayFact,
  CastRow,
  CastTribeCell,
  EpisodeDeparture,
  EpisodeRow,
  FinishBlock,
  FinishEvent,
  type IdLedger,
  PageSource,
  SeasonExtractedTables,
  SeasonInfobox,
  type SeasonOverrides,
  type SidePlace,
  VoteCell,
  VoteColumn,
  VotedOutCell,
  VoterRow,
  VoteTable,
} from "../../src/index.ts";
import { absent, date, juryFinalist, out, vote } from "./plain-season.ts";

// Invented Redemption Island / Edge of Extinction Seasons for the Season pipeline seam. Every
// Season has the same eight castaways: Ava, Cora, Eli and Gus start on Kestrel, Ben, Dev, Fay and
// Hana on Osprey, and the merged Tribe is Vespera.

interface Person {
  readonly short: string;
  readonly page: string;
  readonly pageId: number;
}

const PEOPLE: ReadonlyArray<Person> = [
  { short: "Ava", page: "Ava Hart", pageId: 201 },
  { short: "Ben", page: "Ben Ortiz", pageId: 202 },
  { short: "Cora", page: "Cora Diaz", pageId: 203 },
  { short: "Dev", page: "Dev Shah", pageId: 204 },
  { short: "Eli", page: "Eli Moss", pageId: 205 },
  { short: "Fay", page: "Fay Lund", pageId: 206 },
  { short: "Gus", page: "Gus Bell", pageId: 207 },
  { short: "Hana", page: "Hana Kim", pageId: 208 },
];

const person = (short: string): Person => {
  const found = PEOPLE.find((entry) => entry.short === short);

  if (found === undefined) {
    throw new Error(`Unknown castaway ${short}`);
  }

  return found;
};

const TRIBE_NAMES = new Map([
  ["kestrel", "Kestrel"],
  ["osprey", "Osprey"],
  ["vespera", "Vespera"],
]);

// A Finish block from its printed lines ("1st Voted Out", "Day 3").
const ORDINAL_RE = /^(\d+)(?:st|nd|rd|th) (Voted Out|Eliminated|Returnee|Jury Member)$/;

export const finishBlock = (...lines: ReadonlyArray<string>): FinishBlock => {
  const events: Array<FinishEvent> = [];
  let juryOrdinal: number | null = null;
  let day: number | null = null;

  for (const line of lines) {
    const dayMatch = /^Day (\d+)$/.exec(line);
    const ordinalMatch = ORDINAL_RE.exec(line);
    const switchedMatch = /^Switched(?: with (.+))?$/.exec(line);

    if (dayMatch !== null) {
      day = Number(dayMatch[1]);
    } else if (ordinalMatch !== null) {
      const ordinal = Number(ordinalMatch[1]);

      switch (ordinalMatch[2]) {
        case "Voted Out":
          events.push(FinishEvent.cases.voted_out.make({ ordinal }));
          break;
        case "Eliminated":
          events.push(FinishEvent.cases.eliminated.make({ ordinal }));
          break;
        case "Returnee":
          events.push(FinishEvent.cases.returnee.make({ ordinal }));
          break;
        default:
          juryOrdinal = ordinal;
      }
    } else if (line === "Eliminated") {
      events.push(FinishEvent.cases.eliminated.make({ ordinal: null }));
    } else if (line === "Quit") {
      events.push(FinishEvent.cases.quit.make({}));
    } else if (line === "Sole Survivor") {
      events.push(FinishEvent.cases.sole_survivor.make({}));
    } else if (line === "Runner-Up") {
      events.push(FinishEvent.cases.runner_up.make({ place: 2 }));
    } else if (line === "Second Runner-Up") {
      events.push(FinishEvent.cases.runner_up.make({ place: 3 }));
    } else if (switchedMatch !== null) {
      events.push(FinishEvent.cases.switched.make({ partner: switchedMatch[1] ?? null }));
    } else {
      throw new Error(`Unhandled Finish line ${line}`);
    }
  }

  return FinishBlock.make({ events, juryOrdinal, day, raw: lines.join(" / ") });
};

// [phase label, tribe slug or out-of-game status]
type TribeSpec = readonly [string, string];

const OUT_OF_GAME = new Set(["out", "redemption", "extinction"]);

interface CastSpec {
  readonly short: string;
  readonly tribes: ReadonlyArray<TribeSpec>;
  readonly finish: ReadonlyArray<FinishBlock>;
  readonly returnStatus?: ReadonlyArray<FinishBlock> | undefined;
}

// A council column: who voted for whom, who else is still in the game, and any status cells.
interface CouncilSpec {
  readonly phaseLabel: string;
  readonly episode: number;
  readonly votedOut: string;
  readonly tribe: string;
  readonly tally: string;
  readonly ballots: Readonly<Record<string, string>>;
  readonly inGame: ReadonlyArray<string>;
  readonly statuses?: Readonly<Record<string, string>> | undefined;
}

interface JurySpec {
  readonly episode: number;
  readonly phaseLabel: string;
  readonly finalists: ReadonlyArray<string>;
  readonly tally: string;
  readonly ballots: Readonly<Record<string, string>>;
}

interface DepartureSpec {
  readonly names: readonly [string, ...Array<string>];
  readonly tribeKey: string | null;
  readonly finish: FinishBlock;
  readonly rounds?: ReadonlyArray<string> | undefined;
  readonly place?: SidePlace | undefined;
}

interface EpisodeSpec {
  readonly title: string;
  readonly departures: ReadonlyArray<DepartureSpec>;
  readonly sideDepartures?: ReadonlyArray<DepartureSpec> | undefined;
}

interface SideSeasonSpec {
  readonly season: number;
  readonly title: string;
  readonly dayCount: number;
  readonly cast: ReadonlyArray<CastSpec>;
  readonly episodes: ReadonlyArray<EpisodeSpec>;
  readonly councils: ReadonlyArray<CouncilSpec>;
  readonly jury: JurySpec;
}

const AIR_DATES = [
  ["May 1, 2025", "2025-05-01"],
  ["May 8, 2025", "2025-05-08"],
  ["May 15, 2025", "2025-05-15"],
  ["May 22, 2025", "2025-05-22"],
  ["May 29, 2025", "2025-05-29"],
  ["June 5, 2025", "2025-06-05"],
] as const;

const departure = (spec: DepartureSpec): EpisodeDeparture => {
  const fields = {
    names: spec.names,
    pages: [null, ...spec.names.slice(1).map(() => null)] as const,
    rounds: spec.rounds ?? [],
    tribeKey: spec.tribeKey,
    finish: [spec.finish],
  };

  return spec.place === undefined
    ? EpisodeDeparture.make(fields)
    : EpisodeDeparture.make({ ...fields, place: spec.place });
};

const buildSideSeasonInput = (
  spec: SideSeasonSpec,
  options?: {
    readonly overrides?: SeasonOverrides | undefined;
    readonly ledger?: IdLedger | undefined;
  },
): AssembleSeasonInput => {
  const seasonSource = PageSource.make({ page: `Survivor: ${spec.title}`, revId: 980001 });
  const epguideSource = PageSource.make({ page: `Template:S${spec.season}epguide`, revId: 980002 });

  const votetableSource = PageSource.make({
    page: `Template:S${spec.season}votetable`,
    revId: 980003,
  });

  // The cast table's Votes Against counts the council ballots naming each castaway.
  const votesAgainst = new Map<string, number>();

  for (const council of spec.councils) {
    for (const target of Object.values(council.ballots)) {
      votesAgainst.set(target, (votesAgainst.get(target) ?? 0) + 1);
    }
  }

  const cast = spec.cast.map((entry, index) => {
    const who = person(entry.short);

    return CastRow.make({
      row: index + 2,
      page: who.page,
      name: who.page,
      age: 30 + index,
      hometown: "Portland, Oregon",
      occupation: null,
      isReturnee: false,
      tribes: entry.tribes.map(([phaseLabel, value]) =>
        OUT_OF_GAME.has(value)
          ? CastTribeCell.make({ phaseLabel, slug: null, name: null, status: value })
          : CastTribeCell.make({
              phaseLabel,
              slug: value,
              name: TRIBE_NAMES.get(value) ?? value,
              status: null,
            }),
      ),
      finish: entry.finish,
      returnStatus: entry.returnStatus ?? null,
      votesAgainst: votesAgainst.get(entry.short) ?? 0,
    });
  });

  const episodes = spec.episodes.map((episode, index) =>
    EpisodeRow.make({
      number: index + 1,
      title: episode.title,
      airDate: AIR_DATES[index]![0],
      kind: "regular",
      departures: episode.departures.map(departure),
      sideDepartures: (episode.sideDepartures ?? []).map(departure),
    }),
  );

  const councilColumns = spec.councils.map((council, index) =>
    VoteColumn.make({
      col: index + 2,
      phaseLabel: council.phaseLabel,
      episode: council.episode,
      votedOut: VotedOutCell.make({
        text: council.votedOut,
        page: person(council.votedOut).page,
        key: council.tribe,
        marker: false,
      }),
      tally: council.tally,
      tallyId: `3:${index + 2}`,
      isJury: false,
    }),
  );

  const juryTallyId = `3:${spec.councils.length + 2}`;

  const juryColumns = spec.jury.finalists.map((finalist, index) =>
    VoteColumn.make({
      col: spec.councils.length + 2 + index,
      phaseLabel: spec.jury.phaseLabel,
      episode: spec.jury.episode,
      votedOut: VotedOutCell.make({
        text: finalist,
        page: person(finalist).page,
        key: "vespera",
        marker: false,
      }),
      tally: spec.jury.tally,
      tallyId: juryTallyId,
      isJury: true,
    }),
  );

  const voters = PEOPLE.map((who, index) => {
    const councilCells = spec.councils.map((council): ReadonlyArray<VoteCell> => {
      const status = council.statuses?.[who.short];

      if (status !== undefined) {
        return [VoteCell.cases.status.make({ status })];
      }

      const target = council.ballots[who.short];

      if (target !== undefined) {
        return [vote(target, council.tribe)];
      }

      return [council.inGame.includes(who.short) ? absent() : out()];
    });

    const juryCells = spec.jury.finalists.map((): ReadonlyArray<VoteCell> => {
      if (spec.jury.finalists.includes(who.short)) {
        return [juryFinalist()];
      }

      const target = spec.jury.ballots[who.short];

      return [target === undefined ? out() : vote(target, "vespera")];
    });

    return VoterRow.make({
      name: who.short,
      page: null,
      rows: [index + 4],
      cells: [...councilCells, ...juryCells],
    });
  });

  const castawaysByPageId = new Map(
    PEOPLE.map((who) => [
      who.pageId,
      CastawayFact.make({
        wikiPageId: who.pageId,
        name: who.page,
        birthDate: null,
        revId: who.pageId * 10,
      }),
    ]),
  );

  return {
    tables: SeasonExtractedTables.make({
      season: spec.season,
      pages: { season: seasonSource, epguide: epguideSource, votetable: votetableSource },
      cast,
      episodes,
      postGameBroadcasts: 0,
      unairedEpisodes: [],
      voteTable: VoteTable.make({ columns: [...councilColumns, ...juryColumns], voters }),
    }),
    seasonInfobox: SeasonInfobox.make({
      location: "Coral Atoll, Veridia",
      filmingStart: date("2025-03-01"),
      filmingEnd: date(`2025-03-${String(spec.dayCount).padStart(2, "0")}`),
      premiereDate: date(AIR_DATES[0][1]),
      finaleDate: date(AIR_DATES[spec.episodes.length - 1]![1]),
      dayCount: spec.dayCount,
      survivors: cast.length,
      episodes: episodes.length,
    }),
    pageIdByTitle: new Map(PEOPLE.map((who) => [who.page, who.pageId])),
    castawaysByPageId,
    tribeColors: new Map([
      ["kestrel", "#C04020"],
      ["osprey", "#2060A0"],
      ["vespera", "#503080"],
    ]),
    overrides: options?.overrides,
    ledger: options?.ledger,
  };
};

const ALL = ["Ava", "Ben", "Cora", "Dev", "Eli", "Fay", "Gus", "Hana"] as const;
const without = (...gone: ReadonlyArray<string>) => ALL.filter((name) => !gone.includes(name));

const council = (
  phaseLabel: string,
  episode: number,
  tribe: string,
  votedOut: string,
  ballots: Readonly<Record<string, string>>,
  inGame: ReadonlyArray<string>,
): CouncilSpec => {
  const counts = [...new Set(Object.values(ballots))]
    .map((target) => Object.values(ballots).filter((entry) => entry === target).length)
    .toSorted((left, right) => right - left);

  return { phaseLabel, episode, tribe, votedOut, ballots, inGame, tally: counts.join("-") };
};

const voteOut = (
  finish: FinishBlock,
  short: string,
  tribeKey: string,
  tally: string,
): DepartureSpec => ({
  names: [short],
  tribeKey,
  finish,
  rounds: [tally],
});

// Season 98 "Driftwood", a Redemption Island Season (Days 1-16):
// - Ava is voted out (Day 3), wins the Day 9 duel that eliminates both Ben and Cora, rejoins at the
//   Episode 4 merge, and is voted out again (Day 11).
// - The Day 14 duel between Ava and Dev sends the winner (Dev by default) back to the game and the
//   loser to the jury; the winner reaches the Final Tribal Council, which Fay wins.
export const makeRedemptionSeasonInput = (options?: {
  readonly day14Winner?: "Dev" | "Ava" | undefined;
  readonly overrides?: SeasonOverrides | undefined;
  readonly ledger?: IdLedger | undefined;
}): AssembleSeasonInput => {
  const winner = options?.day14Winner ?? "Dev";
  const loser = winner === "Dev" ? "Ava" : "Dev";
  const finalLoss = finishBlock("3rd Eliminated", "1st Jury Member", "Day 14");
  const secondReturn = finishBlock("2nd Returnee", "Day 14");
  const runnerUp = finishBlock("Runner-Up", "Day 16");
  const thirdPlace = finishBlock("Second Runner-Up", "Day 16");
  const avaOut = [finishBlock("1st Voted Out", "Day 3"), finishBlock("4th Voted Out", "Day 11")];
  const devOut = finishBlock("5th Voted Out", "Day 13");
  const eliOut = finishBlock("6th Voted Out", "2nd Jury Member", "Day 15");
  const hanaOut = finishBlock("7th Voted Out", "3rd Jury Member", "Day 16");
  const benOut = finishBlock("2nd Voted Out", "Day 6");
  const coraOut = finishBlock("3rd Voted Out", "Day 8");
  const day9 = [finishBlock("1st Eliminated", "Day 9"), finishBlock("2nd Eliminated", "Day 9")];
  const avaReturn = finishBlock("1st Returnee", "Day 9");
  const late = [winner, "Eli", "Fay", "Gus", "Hana"];

  const councils: ReadonlyArray<CouncilSpec> = [
    council(
      "Original Tribes",
      1,
      "kestrel",
      "Ava",
      { Ava: "Cora", Cora: "Ava", Eli: "Ava", Gus: "Ava" },
      ALL,
    ),
    council(
      "Original Tribes",
      2,
      "osprey",
      "Ben",
      { Ben: "Dev", Dev: "Ben", Fay: "Ben", Hana: "Ben" },
      without("Ava"),
    ),
    council(
      "Original Tribes",
      3,
      "kestrel",
      "Cora",
      { Cora: "Eli", Eli: "Cora", Gus: "Cora" },
      without("Ava", "Ben"),
    ),
    council(
      "Merged Tribe",
      4,
      "vespera",
      "Ava",
      { Ava: "Gus", Dev: "Ava", Eli: "Ava", Fay: "Ava", Gus: "Ava", Hana: "Ava" },
      without("Ben", "Cora"),
    ),
    council(
      "Merged Tribe",
      5,
      "vespera",
      "Dev",
      { Dev: "Eli", Eli: "Dev", Fay: "Dev", Gus: "Dev", Hana: "Dev" },
      without("Ava", "Ben", "Cora"),
    ),
    council(
      "Merged Tribe",
      6,
      "vespera",
      "Eli",
      { [winner]: "Eli", Eli: "Hana", Fay: "Eli", Gus: "Eli", Hana: "Eli" },
      late,
    ),
    council(
      "Merged Tribe",
      6,
      "vespera",
      "Hana",
      { [winner]: "Hana", Fay: "Hana", Gus: "Hana", Hana: "Gus" },
      without("Ben", "Cora", "Eli", loser),
    ),
  ];

  return buildSideSeasonInput(
    {
      season: 98,
      title: "Driftwood",
      dayCount: 16,
      cast: [
        {
          short: "Ava",
          tribes: [
            ["Original Tribe", "kestrel"],
            ["Merged Tribe", "vespera"],
          ],
          finish: winner === "Ava" ? [...avaOut, runnerUp] : avaOut,
          returnStatus: [avaReturn, winner === "Ava" ? secondReturn : finalLoss],
        },
        {
          short: "Ben",
          tribes: [
            ["Original Tribe", "osprey"],
            ["Merged Tribe", "redemption"],
          ],
          finish: [benOut],
          returnStatus: [day9[0]!],
        },
        {
          short: "Cora",
          tribes: [
            ["Original Tribe", "kestrel"],
            ["Merged Tribe", "redemption"],
          ],
          finish: [coraOut],
          returnStatus: [day9[1]!],
        },
        {
          short: "Dev",
          tribes: [
            ["Original Tribe", "osprey"],
            ["Merged Tribe", "vespera"],
          ],
          finish: winner === "Dev" ? [devOut, runnerUp] : [devOut],
          returnStatus: [winner === "Dev" ? secondReturn : finalLoss],
        },
        {
          short: "Eli",
          tribes: [
            ["Original Tribe", "kestrel"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [eliOut],
        },
        {
          short: "Fay",
          tribes: [
            ["Original Tribe", "osprey"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [finishBlock("Sole Survivor", "Day 16")],
        },
        {
          short: "Gus",
          tribes: [
            ["Original Tribe", "kestrel"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [thirdPlace],
        },
        {
          short: "Hana",
          tribes: [
            ["Original Tribe", "osprey"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [hanaOut],
        },
      ],
      episodes: [
        { title: "Low Tide", departures: [voteOut(avaOut[0]!, "Ava", "kestrel", "3-1")] },
        { title: "Salt Marsh", departures: [voteOut(benOut, "Ben", "osprey", "3-1")] },
        { title: "Breakwater", departures: [voteOut(coraOut, "Cora", "kestrel", "2-1")] },
        {
          title: "The Duel",
          departures: [voteOut(avaOut[1]!, "Ava", "vespera", "5-1")],
          sideDepartures: [
            {
              names: ["Ben"],
              tribeKey: "redemption",
              finish: day9[0]!,
              place: "redemption_island",
            },
            {
              names: ["Cora"],
              tribeKey: "redemption",
              finish: day9[1]!,
              place: "redemption_island",
            },
            { names: ["Ava"], tribeKey: "vespera", finish: avaReturn, place: "redemption_island" },
          ],
        },
        { title: "Undertow", departures: [voteOut(devOut, "Dev", "vespera", "4-1")] },
        {
          title: "Last Light",
          departures: [
            voteOut(eliOut, "Eli", "vespera", "4-1"),
            voteOut(hanaOut, "Hana", "vespera", "3-1"),
          ],
          sideDepartures: [
            {
              names: [loser],
              tribeKey: "redemption",
              finish: finalLoss,
              place: "redemption_island",
            },
            {
              names: [winner],
              tribeKey: "vespera",
              finish: secondReturn,
              place: "redemption_island",
            },
          ],
        },
      ],
      councils,
      jury: {
        episode: 6,
        phaseLabel: "Merged Tribe",
        finalists: [winner, "Fay", "Gus"],
        tally: "2-1-0",
        ballots: { [loser]: winner, Eli: "Fay", Hana: "Fay" },
      },
    },
    options,
  );
};

// Season 97 "Ashfall", an Edge of Extinction Season (Days 1-13): Ben quits the Edge on Day 7, and
// on Day 11 Ava wins the return challenge while Cora and Dev lose it together (one shared
// "Eliminated" Finish cell); Ava goes on to win the Final Tribal Council.
export const makeExtinctionSeasonInput = (options?: {
  readonly overrides?: SeasonOverrides | undefined;
}): AssembleSeasonInput => {
  const avaFinish = [finishBlock("1st Voted Out", "Day 3"), finishBlock("Sole Survivor", "Day 13")];
  const benOut = finishBlock("2nd Voted Out", "Day 6");
  const benQuit = finishBlock("Quit", "Day 7");
  const coraOut = finishBlock("3rd Voted Out", "1st Jury Member", "Day 8");
  const devOut = finishBlock("4th Voted Out", "2nd Jury Member", "Day 10");
  const lost = finishBlock("Eliminated", "Day 11");
  const avaReturn = finishBlock("1st Returnee", "Day 11");
  const eliOut = finishBlock("5th Voted Out", "3rd Jury Member", "Day 12");
  const hanaOut = finishBlock("6th Voted Out", "4th Jury Member", "Day 13");
  const runnerUp = finishBlock("Runner-Up", "Day 13");
  const thirdPlace = finishBlock("Second Runner-Up", "Day 13");

  return buildSideSeasonInput(
    {
      season: 97,
      title: "Ashfall",
      dayCount: 13,
      cast: [
        {
          short: "Ava",
          tribes: [
            ["Original Tribe", "kestrel"],
            ["Merged Tribe", "vespera"],
          ],
          finish: avaFinish,
          returnStatus: [avaReturn],
        },
        {
          short: "Ben",
          tribes: [
            ["Original Tribe", "osprey"],
            ["Merged Tribe", "extinction"],
          ],
          finish: [benOut],
          returnStatus: [benQuit],
        },
        {
          short: "Cora",
          tribes: [
            ["Original Tribe", "kestrel"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [coraOut],
          returnStatus: [lost],
        },
        {
          short: "Dev",
          tribes: [
            ["Original Tribe", "osprey"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [devOut],
          returnStatus: [lost],
        },
        {
          short: "Eli",
          tribes: [
            ["Original Tribe", "kestrel"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [eliOut],
        },
        {
          short: "Fay",
          tribes: [
            ["Original Tribe", "osprey"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [runnerUp],
        },
        {
          short: "Gus",
          tribes: [
            ["Original Tribe", "kestrel"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [thirdPlace],
        },
        {
          short: "Hana",
          tribes: [
            ["Original Tribe", "osprey"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [hanaOut],
        },
      ],
      episodes: [
        { title: "Ember", departures: [voteOut(avaFinish[0]!, "Ava", "kestrel", "3-1")] },
        { title: "Cinders", departures: [voteOut(benOut, "Ben", "osprey", "3-1")] },
        {
          title: "Smoke Signal",
          departures: [voteOut(coraOut, "Cora", "vespera", "5-1")],
          sideDepartures: [
            {
              names: ["Ben"],
              tribeKey: "extinction",
              finish: benQuit,
              place: "edge_of_extinction",
            },
          ],
        },
        { title: "Ash Cloud", departures: [voteOut(devOut, "Dev", "vespera", "4-1")] },
        {
          title: "Phoenix",
          departures: [
            voteOut(eliOut, "Eli", "vespera", "3-2"),
            voteOut(hanaOut, "Hana", "vespera", "2-1-1"),
          ],
          sideDepartures: [
            { names: ["Cora", "Dev"], tribeKey: null, finish: lost, place: "edge_of_extinction" },
            { names: ["Ava"], tribeKey: "vespera", finish: avaReturn, place: "edge_of_extinction" },
          ],
        },
      ],
      councils: [
        council(
          "Original Tribes",
          1,
          "kestrel",
          "Ava",
          { Ava: "Cora", Cora: "Ava", Eli: "Ava", Gus: "Ava" },
          ALL,
        ),
        council(
          "Original Tribes",
          2,
          "osprey",
          "Ben",
          { Ben: "Dev", Dev: "Ben", Fay: "Ben", Hana: "Ben" },
          without("Ava"),
        ),
        council(
          "Merged Tribe",
          3,
          "vespera",
          "Cora",
          { Cora: "Gus", Dev: "Cora", Eli: "Cora", Fay: "Cora", Gus: "Cora", Hana: "Cora" },
          without("Ava", "Ben"),
        ),
        council(
          "Merged Tribe",
          4,
          "vespera",
          "Dev",
          { Dev: "Eli", Eli: "Dev", Fay: "Dev", Gus: "Dev", Hana: "Dev" },
          without("Ava", "Ben", "Cora"),
        ),
        council(
          "Merged Tribe",
          5,
          "vespera",
          "Eli",
          { Ava: "Eli", Eli: "Ava", Fay: "Eli", Gus: "Eli", Hana: "Ava" },
          ["Ava", "Eli", "Fay", "Gus", "Hana"],
        ),
        council(
          "Merged Tribe",
          5,
          "vespera",
          "Hana",
          { Ava: "Hana", Fay: "Hana", Gus: "Ava", Hana: "Gus" },
          ["Ava", "Fay", "Gus", "Hana"],
        ),
      ],
      jury: {
        episode: 5,
        phaseLabel: "Merged Tribe",
        finalists: ["Ava", "Fay", "Gus"],
        tally: "3-1-0",
        ballots: { Cora: "Ava", Dev: "Fay", Eli: "Ava", Hana: "Ava" },
      },
    },
    options,
  );
};

// Season 96 "Riptide", a Redemption Island Season with a Day 1 switch (Days 1-10): Kestrel votes
// Ava out on Day 1 and Ben takes her place on Redemption Island, so Ava joins Osprey; the wiki's
// "Post-Swap" columns record that move. Ben loses the Day 4 duel to Cora, who wins the Day 7 duel
// against Dev and reaches the Final Tribal Council with Ava and Fay.
export const makeSwitchSeasonInput = (options?: {
  readonly overrides?: SeasonOverrides | undefined;
  readonly moveLabel?: string | undefined;
  readonly avaPostSwapTribe?: string | undefined;
}): AssembleSeasonInput => {
  const move = options?.moveLabel ?? "Post-Swap";
  const avaOut = finishBlock("1st Voted Out", "Day 1");
  const runnerUp = finishBlock("Runner-Up", "Day 10");
  const coraOut = finishBlock("2nd Voted Out", "Day 3");
  const devOut = finishBlock("3rd Voted Out", "Day 6");
  const eliOut = finishBlock("4th Voted Out", "1st Jury Member", "Day 8");
  const hanaOut = finishBlock("5th Voted Out", "2nd Jury Member", "Day 9");
  const gusOut = finishBlock("6th Voted Out", "3rd Jury Member", "Day 10");
  const benLoss = finishBlock("1st Eliminated", "Day 4");
  const devLoss = finishBlock("2nd Eliminated", "Day 7");
  const coraReturn = finishBlock("1st Returnee", "Day 7");
  const merged = ["Ava", "Cora", "Eli", "Fay", "Gus", "Hana"];

  return buildSideSeasonInput(
    {
      season: 96,
      title: "Riptide",
      dayCount: 10,
      cast: [
        {
          short: "Ava",
          tribes: [
            ["Original Tribe", "kestrel"],
            [`${move} Tribe`, options?.avaPostSwapTribe ?? "osprey"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [avaOut, runnerUp],
          returnStatus: [finishBlock("Switched", "Day 1")],
        },
        {
          short: "Ben",
          tribes: [
            ["Original Tribe", "osprey"],
            [`${move} Tribe`, "redemption"],
            ["Merged Tribe", "out"],
          ],
          finish: [finishBlock("Switched", "Day 1")],
          returnStatus: [benLoss],
        },
        {
          short: "Cora",
          tribes: [
            ["Original Tribe", "kestrel"],
            [`${move} Tribe`, "kestrel"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [coraOut, finishBlock("Second Runner-Up", "Day 10")],
          returnStatus: [coraReturn],
        },
        {
          short: "Dev",
          tribes: [
            ["Original Tribe", "osprey"],
            [`${move} Tribe`, "osprey"],
            ["Merged Tribe", "out"],
          ],
          finish: [devOut],
          returnStatus: [devLoss],
        },
        {
          short: "Eli",
          tribes: [
            ["Original Tribe", "kestrel"],
            [`${move} Tribe`, "kestrel"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [eliOut],
        },
        {
          short: "Fay",
          tribes: [
            ["Original Tribe", "osprey"],
            [`${move} Tribe`, "osprey"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [finishBlock("Sole Survivor", "Day 10")],
        },
        {
          short: "Gus",
          tribes: [
            ["Original Tribe", "kestrel"],
            [`${move} Tribe`, "kestrel"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [gusOut],
        },
        {
          short: "Hana",
          tribes: [
            ["Original Tribe", "osprey"],
            [`${move} Tribe`, "osprey"],
            ["Merged Tribe", "vespera"],
          ],
          finish: [hanaOut],
        },
      ],
      episodes: [
        {
          title: "Blood Tide",
          departures: [
            voteOut(avaOut, "Ava", "kestrel", "3-1"),
            {
              names: ["Ben"],
              tribeKey: "osprey",
              finish: finishBlock("Switched with Ava", "Day 1"),
              rounds: ["no vote"],
            },
            voteOut(coraOut, "Cora", "kestrel", "2-1"),
          ],
        },
        {
          title: "Crosscurrent",
          departures: [voteOut(devOut, "Dev", "osprey", "3-1")],
          sideDepartures: [
            { names: ["Ben"], tribeKey: "redemption", finish: benLoss, place: "redemption_island" },
          ],
        },
        {
          title: "Rejoined",
          departures: [voteOut(eliOut, "Eli", "vespera", "5-1")],
          sideDepartures: [
            { names: ["Dev"], tribeKey: "redemption", finish: devLoss, place: "redemption_island" },
            {
              names: ["Cora"],
              tribeKey: "vespera",
              finish: coraReturn,
              place: "redemption_island",
            },
          ],
        },
        {
          title: "Slack Water",
          departures: [
            voteOut(hanaOut, "Hana", "vespera", "4-1"),
            voteOut(gusOut, "Gus", "vespera", "3-1"),
          ],
        },
      ],
      councils: [
        council(
          "Original Tribes",
          1,
          "kestrel",
          "Ava",
          { Ava: "Cora", Cora: "Ava", Eli: "Ava", Gus: "Ava" },
          ALL,
        ),
        {
          phaseLabel: "Original Tribes",
          episode: 1,
          tribe: "osprey",
          votedOut: "Ben",
          tally: "No vote",
          ballots: {},
          inGame: without("Ben"),
          statuses: { Ava: "Switched", Ben: "Switched" },
        },
        council(
          `${move} Tribes`,
          1,
          "kestrel",
          "Cora",
          { Cora: "Eli", Eli: "Cora", Gus: "Cora" },
          without("Ben"),
        ),
        council(
          `${move} Tribes`,
          2,
          "osprey",
          "Dev",
          { Ava: "Dev", Dev: "Ava", Fay: "Dev", Hana: "Dev" },
          without("Ben", "Cora"),
        ),
        council(
          "Merged Tribe",
          3,
          "vespera",
          "Eli",
          { Ava: "Eli", Cora: "Eli", Eli: "Cora", Fay: "Eli", Gus: "Eli", Hana: "Eli" },
          merged,
        ),
        council(
          "Merged Tribe",
          4,
          "vespera",
          "Hana",
          { Ava: "Hana", Cora: "Hana", Fay: "Hana", Gus: "Hana", Hana: "Gus" },
          without("Ben", "Dev", "Eli"),
        ),
        council(
          "Merged Tribe",
          4,
          "vespera",
          "Gus",
          { Ava: "Gus", Cora: "Gus", Fay: "Gus", Gus: "Ava" },
          ["Ava", "Cora", "Fay", "Gus"],
        ),
      ],
      jury: {
        episode: 4,
        phaseLabel: "Merged Tribe",
        finalists: ["Ava", "Cora", "Fay"],
        tally: "2-1-0",
        ballots: { Eli: "Fay", Gus: "Ava", Hana: "Fay" },
      },
    },
    options,
  );
};
