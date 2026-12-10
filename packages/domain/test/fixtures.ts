import type { IdPrefix } from "../src/ids.ts";
import type { ExitKind, ReturnKind } from "../src/tribal-council.ts";
import type { RawDatasetFile } from "../src/validate.ts";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function at<T>(items: ReadonlyArray<T>, index: number): T {
  const item = items[index];

  if (item === undefined) {
    throw new Error(`Expected item at index ${index}`);
  }

  return item;
}

export function makeId(prefix: IdPrefix, seed: number): string {
  let value = seed;
  let suffix = "";

  for (let index = 0; index < 8; index++) {
    const digit = CROCKFORD[value % 32] ?? "0";
    suffix = digit + suffix;
    value = Math.floor(value / 32);
  }

  return `${prefix}_01M9BT4N54Y11B9EKF${suffix}`;
}

export interface MutableCastaway {
  id: string;
  name: string;
  birthDate: string | null;
  wikiPageId: number;
}

export interface MutableEpisode {
  id: string;
  number: number;
  kind: "regular" | "recap";
  title: string | null;
  airDate: string | null;
}

export interface MutableTribe {
  id: string;
  name: string;
  color: string | null;
}

export interface MutablePhase {
  id: string;
  ordinal: number;
  kind: "original" | "swap" | "merged";
  startEpisodeId: string;
}

export interface MutableAppearance {
  id: string;
  castawayId: string;
  billedName: string;
  age: number | null;
  hometown: string | null;
  occupation: string | null;
}

export interface MutableTribeMembership {
  id: string;
  appearanceId: string;
  phaseId: string;
  tribeId: string;
  startEpisodeId: string | null;
}

export interface MutableVote {
  id: string;
  round: number;
  voterId: string | null;
  targetIds: Array<string>;
  nullified: boolean;
}

export interface MutableTribalCouncil {
  id: string;
  number: number;
  episodeId: string;
  day: number | null;
  tribeIds: Array<string>;
  votes: Array<MutableVote>;
}

export interface MutableExit {
  id: string;
  appearanceId: string;
  order: number;
  kind: ExitKind;
  episodeId: string;
  day: number | null;
  tribalCouncilId: string | null;
}

export interface MutableReturn {
  id: string;
  appearanceId: string;
  order: number;
  kind: ReturnKind;
  episodeId: string;
  day: number | null;
}

export interface MutableJuryVote {
  id: string;
  jurorId: string;
  finalistId: string;
}

export interface MutableFinalTribalCouncil {
  id: string;
  episodeId: string;
  day: number | null;
  winnerId: string;
  juryVotes: Array<MutableJuryVote>;
}

export interface MutableSeasonFile {
  $schema?: string;
  id: string;
  number: number;
  title: string | null;
  location: string | null;
  filmingStart: string | null;
  filmingEnd: string | null;
  premiereDate: string | null;
  finaleDate: string | null;
  dayCount: number | null;
  episodes: Array<MutableEpisode>;
  tribes: Array<MutableTribe>;
  phases: Array<MutablePhase>;
  appearances: Array<MutableAppearance>;
  tribeMemberships: Array<MutableTribeMembership>;
  tribalCouncils: Array<MutableTribalCouncil>;
  exits: Array<MutableExit>;
  returns: Array<MutableReturn>;
  finalTribalCouncil: MutableFinalTribalCouncil | null;
}

export interface MutableCastawaysFile {
  $schema?: string;
  castaways: Array<MutableCastaway>;
}

export interface BaseDatasetFixture {
  readonly castawaysFile: MutableCastawaysFile;
  readonly season1: MutableSeasonFile;
  readonly season2: MutableSeasonFile;
  readonly toFiles: () => Array<RawDatasetFile>;
}

// Builds a valid 2-season dataset:
// - Season 1 (completed, 6 castaways, 4 episodes, 3 phases: original -> swap -> merged,
//   3 exits including a revote and a non-council medevac, Final 3 with Winner + tied runners-up).
// - Season 2 (airing, no FTC, 4 castaways including 1 returnee from Season 1, 2 episodes,
//   1 original phase, 2 exits in Episode 2 via two councils in the same episode).
export function createBaseDatasetFixture(): BaseDatasetFixture {
  const cst1 = makeId("cst", 1);
  const cst2 = makeId("cst", 2);
  const cst3 = makeId("cst", 3);
  const cst4 = makeId("cst", 4);
  const cst5 = makeId("cst", 5);
  const cst6 = makeId("cst", 6);
  const cst7 = makeId("cst", 7);
  const cst8 = makeId("cst", 8);
  const cst9 = makeId("cst", 9);

  const castawaysFile: MutableCastawaysFile = {
    $schema: "./schema/castaways.schema.json",
    castaways: [
      { id: cst6, name: "Zara Lin", birthDate: "1995-07-04", wikiPageId: 10006 },
      { id: cst1, name: "Alice Chen", birthDate: "1990-01-15", wikiPageId: 10001 },
      { id: cst2, name: "Bob Ortiz", birthDate: "1988-05-20", wikiPageId: 10002 },
      { id: cst3, name: "Cara Patel", birthDate: null, wikiPageId: 10003 },
      { id: cst4, name: "Devon Brooks", birthDate: "1992-11-02", wikiPageId: 10004 },
      { id: cst5, name: "Eli Vance", birthDate: "1985-03-30", wikiPageId: 10005 },
      { id: cst7, name: "Nadia Park", birthDate: "1994-02-11", wikiPageId: 10007 },
      { id: cst8, name: "Owen Reed", birthDate: "1991-08-19", wikiPageId: 10008 },
      { id: cst9, name: "Priya Nair", birthDate: null, wikiPageId: 10009 },
    ],
  };

  // Season 1 IDs
  const s1Id = makeId("szn", 1);
  const s1Ep1 = makeId("epi", 101);
  const s1Ep2 = makeId("epi", 102);
  const s1Ep3 = makeId("epi", 103);
  const s1Ep4 = makeId("epi", 104);

  const s1TrbCoral = makeId("trb", 101);
  const s1TrbReef = makeId("trb", 102);
  const s1TrbTide = makeId("trb", 103); // introduced at swap
  const s1TrbAtoll = makeId("trb", 104); // merged tribe

  const s1PhsOrig = makeId("phs", 101);
  const s1PhsSwap = makeId("phs", 102);
  const s1PhsMerge = makeId("phs", 103);

  const s1Apr1 = makeId("apr", 101); // Alice (Winner)
  const s1Apr2 = makeId("apr", 102); // Bob (Finalist)
  const s1Apr3 = makeId("apr", 103); // Cara (Finalist)
  const s1Apr4 = makeId("apr", 104); // Devon (Exit 3, Juror)
  const s1Apr5 = makeId("apr", 105); // Eli (Exit 2, Juror)
  const s1Apr6 = makeId("apr", 106); // Zara (Exit 1, Juror)

  const s1Tc1 = makeId("tc", 101);
  const s1Tc2 = makeId("tc", 102);

  const season1: MutableSeasonFile = {
    $schema: "../schema/season.schema.json",
    id: s1Id,
    number: 1,
    title: "Coral Shoals",
    location: "Isla Corales, Panama",
    filmingStart: "2024-03-04",
    filmingEnd: "2024-04-11",
    premiereDate: "2024-09-18",
    finaleDate: "2024-12-11",
    dayCount: 26,
    episodes: [
      {
        id: s1Ep1,
        number: 1,
        kind: "regular",
        title: "Marooned",
        airDate: "2024-09-18",
      },
      {
        id: s1Ep2,
        number: 2,
        kind: "regular",
        title: "Shifting Tides",
        airDate: "2024-09-25",
      },
      {
        id: s1Ep3,
        number: 3,
        kind: "regular",
        title: "One Beach",
        airDate: "2024-10-02",
      },
      {
        id: s1Ep4,
        number: 4,
        kind: "regular",
        title: "Final Plea",
        airDate: "2024-10-09",
      },
    ],
    tribes: [
      { id: s1TrbCoral, name: "Coral", color: "#FF6B6B" },
      { id: s1TrbReef, name: "Reef", color: "#4ECDC4" },
      { id: s1TrbTide, name: "Tide", color: "#FFE66D" },
      { id: s1TrbAtoll, name: "Atoll", color: "#1A535C" },
    ],
    phases: [
      { id: s1PhsOrig, ordinal: 1, kind: "original", startEpisodeId: s1Ep1 },
      { id: s1PhsSwap, ordinal: 2, kind: "swap", startEpisodeId: s1Ep2 },
      { id: s1PhsMerge, ordinal: 3, kind: "merged", startEpisodeId: s1Ep3 },
    ],
    appearances: [
      {
        id: s1Apr1,
        castawayId: cst1,
        billedName: "Alice Chen",
        age: 34,
        hometown: "Seattle, WA",
        occupation: "Architect",
      },
      {
        id: s1Apr2,
        castawayId: cst2,
        billedName: "Bob Ortiz",
        age: 36,
        hometown: "Austin, TX",
        occupation: "Firefighter",
      },
      {
        id: s1Apr3,
        castawayId: cst3,
        billedName: "Cara Patel",
        age: 29,
        hometown: "Chicago, IL",
        occupation: "Nurse",
      },
      {
        id: s1Apr4,
        castawayId: cst4,
        billedName: "Devon Brooks",
        age: 31,
        hometown: "Denver, CO",
        occupation: "Teacher",
      },
      {
        id: s1Apr5,
        castawayId: cst5,
        billedName: "Eli Vance",
        age: 38,
        hometown: "Boston, MA",
        occupation: "Chef",
      },
      {
        id: s1Apr6,
        castawayId: cst6,
        billedName: "Zara Lin",
        age: 28,
        hometown: "Portland, OR",
        occupation: "Designer",
      },
    ],
    tribeMemberships: [
      // Phase 1 (original, Ep 1): all 6 appearances
      {
        id: makeId("mbr", 101),
        appearanceId: s1Apr1,
        phaseId: s1PhsOrig,
        tribeId: s1TrbCoral,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 102),
        appearanceId: s1Apr2,
        phaseId: s1PhsOrig,
        tribeId: s1TrbCoral,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 103),
        appearanceId: s1Apr6,
        phaseId: s1PhsOrig,
        tribeId: s1TrbCoral,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 104),
        appearanceId: s1Apr3,
        phaseId: s1PhsOrig,
        tribeId: s1TrbReef,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 105),
        appearanceId: s1Apr4,
        phaseId: s1PhsOrig,
        tribeId: s1TrbReef,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 106),
        appearanceId: s1Apr5,
        phaseId: s1PhsOrig,
        tribeId: s1TrbReef,
        startEpisodeId: null,
      },
      // Phase 2 (swap, Ep 2): 5 remaining appearances (Zara exited in Ep 1)
      {
        id: makeId("mbr", 107),
        appearanceId: s1Apr1,
        phaseId: s1PhsSwap,
        tribeId: s1TrbCoral,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 108),
        appearanceId: s1Apr3,
        phaseId: s1PhsSwap,
        tribeId: s1TrbCoral,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 109),
        appearanceId: s1Apr2,
        phaseId: s1PhsSwap,
        tribeId: s1TrbTide,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 110),
        appearanceId: s1Apr4,
        phaseId: s1PhsSwap,
        tribeId: s1TrbTide,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 111),
        appearanceId: s1Apr5,
        phaseId: s1PhsSwap,
        tribeId: s1TrbTide,
        startEpisodeId: null,
      },
      // Within-phase move: Alice mutinies to Tide in Ep 2
      {
        id: makeId("mbr", 112),
        appearanceId: s1Apr1,
        phaseId: s1PhsSwap,
        tribeId: s1TrbTide,
        startEpisodeId: s1Ep2,
      },
      // Phase 3 (merged, Ep 3): 4 remaining appearances (Eli medevac'd in Ep 2)
      {
        id: makeId("mbr", 113),
        appearanceId: s1Apr1,
        phaseId: s1PhsMerge,
        tribeId: s1TrbAtoll,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 114),
        appearanceId: s1Apr2,
        phaseId: s1PhsMerge,
        tribeId: s1TrbAtoll,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 115),
        appearanceId: s1Apr3,
        phaseId: s1PhsMerge,
        tribeId: s1TrbAtoll,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 116),
        appearanceId: s1Apr4,
        phaseId: s1PhsMerge,
        tribeId: s1TrbAtoll,
        startEpisodeId: null,
      },
    ],
    tribalCouncils: [
      {
        id: s1Tc1,
        number: 1,
        episodeId: s1Ep1,
        day: 3,
        tribeIds: [s1TrbCoral],
        votes: [
          {
            id: makeId("vot", 101),
            round: 1,
            voterId: s1Apr1,
            targetIds: [s1Apr6],
            nullified: false,
          },
          {
            id: makeId("vot", 102),
            round: 1,
            voterId: s1Apr2,
            targetIds: [s1Apr6],
            nullified: false,
          },
          {
            id: makeId("vot", 103),
            round: 1,
            voterId: s1Apr6,
            targetIds: [s1Apr2],
            nullified: false,
          },
          {
            id: makeId("vot", 104),
            round: 2,
            voterId: null,
            targetIds: [s1Apr6],
            nullified: false,
          },
        ],
      },
      {
        id: s1Tc2,
        number: 2,
        episodeId: s1Ep3,
        day: 10,
        tribeIds: [s1TrbAtoll],
        votes: [
          {
            id: makeId("vot", 105),
            round: 1,
            voterId: s1Apr1,
            targetIds: [s1Apr4],
            nullified: false,
          },
          {
            id: makeId("vot", 106),
            round: 1,
            voterId: s1Apr2,
            targetIds: [s1Apr4],
            nullified: false,
          },
          {
            id: makeId("vot", 107),
            round: 1,
            voterId: s1Apr3,
            targetIds: [s1Apr4],
            nullified: false,
          },
          {
            id: makeId("vot", 108),
            round: 1,
            voterId: s1Apr4,
            targetIds: [s1Apr1],
            nullified: true,
          },
        ],
      },
    ],
    exits: [
      {
        id: makeId("ext", 101),
        appearanceId: s1Apr6,
        order: 1,
        kind: "voted_out",
        episodeId: s1Ep1,
        day: 3,
        tribalCouncilId: s1Tc1,
      },
      {
        id: makeId("ext", 102),
        appearanceId: s1Apr5,
        order: 2,
        kind: "medevac",
        episodeId: s1Ep2,
        day: 6,
        tribalCouncilId: null,
      },
      {
        id: makeId("ext", 103),
        appearanceId: s1Apr4,
        order: 3,
        kind: "voted_out",
        episodeId: s1Ep3,
        day: 10,
        tribalCouncilId: s1Tc2,
      },
    ],
    returns: [],
    finalTribalCouncil: {
      id: makeId("ftc", 101),
      episodeId: s1Ep4,
      day: 12,
      winnerId: s1Apr1,
      juryVotes: [
        { id: makeId("jvt", 101), jurorId: s1Apr4, finalistId: s1Apr1 },
        { id: makeId("jvt", 102), jurorId: s1Apr5, finalistId: s1Apr1 },
        { id: makeId("jvt", 103), jurorId: s1Apr6, finalistId: s1Apr1 },
      ],
    },
  };

  // Season 2 IDs (airing season: no FTC, returnee cst1 = Alice)
  const s2Id = makeId("szn", 2);
  const s2Ep1 = makeId("epi", 201);
  const s2Ep2 = makeId("epi", 202);
  const s2TrbNorth = makeId("trb", 201);
  const s2TrbSouth = makeId("trb", 202);
  const s2PhsOrig = makeId("phs", 201);

  const s2Apr1 = makeId("apr", 201); // Alice (Returnee, still in game)
  const s2Apr2 = makeId("apr", 202); // Nadia (still in game)
  const s2Apr3 = makeId("apr", 203); // Owen (Exit 1, TC 1 in Ep 2)
  const s2Apr4 = makeId("apr", 204); // Priya (Exit 2, TC 2 in Ep 2)

  const s2Tc1 = makeId("tc", 201);
  const s2Tc2 = makeId("tc", 202);

  const season2: MutableSeasonFile = {
    $schema: "../schema/season.schema.json",
    id: s2Id,
    number: 2,
    title: null,
    location: "Mamanuca Islands, Fiji",
    filmingStart: "2025-05-01",
    filmingEnd: null,
    premiereDate: "2025-09-17",
    finaleDate: null,
    dayCount: null,
    episodes: [
      {
        id: s2Ep1,
        number: 1,
        kind: "regular",
        title: "New Dawn",
        airDate: "2025-09-17",
      },
      {
        id: s2Ep2,
        number: 2,
        kind: "regular",
        title: "Double Trouble",
        airDate: "2025-09-24",
      },
    ],
    tribes: [
      { id: s2TrbNorth, name: "North", color: "#264653" },
      { id: s2TrbSouth, name: "South", color: "#E76F51" },
    ],
    phases: [{ id: s2PhsOrig, ordinal: 1, kind: "original", startEpisodeId: s2Ep1 }],
    appearances: [
      {
        id: s2Apr1,
        castawayId: cst1,
        billedName: "Alice Chen",
        age: 35,
        hometown: "Seattle, WA",
        occupation: "Architect",
      },
      {
        id: s2Apr2,
        castawayId: cst7,
        billedName: "Nadia Park",
        age: 31,
        hometown: "San Diego, CA",
        occupation: "Engineer",
      },
      {
        id: s2Apr3,
        castawayId: cst8,
        billedName: "Owen Reed",
        age: 34,
        hometown: "Miami, FL",
        occupation: "Pilot",
      },
      {
        id: s2Apr4,
        castawayId: cst9,
        billedName: "Priya Nair",
        age: 27,
        hometown: "Atlanta, GA",
        occupation: "Doctor",
      },
    ],
    tribeMemberships: [
      {
        id: makeId("mbr", 201),
        appearanceId: s2Apr1,
        phaseId: s2PhsOrig,
        tribeId: s2TrbNorth,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 202),
        appearanceId: s2Apr3,
        phaseId: s2PhsOrig,
        tribeId: s2TrbNorth,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 203),
        appearanceId: s2Apr2,
        phaseId: s2PhsOrig,
        tribeId: s2TrbSouth,
        startEpisodeId: null,
      },
      {
        id: makeId("mbr", 204),
        appearanceId: s2Apr4,
        phaseId: s2PhsOrig,
        tribeId: s2TrbSouth,
        startEpisodeId: null,
      },
    ],
    tribalCouncils: [
      {
        id: s2Tc1,
        number: 1,
        episodeId: s2Ep2,
        day: 4,
        tribeIds: [s2TrbNorth],
        votes: [
          {
            id: makeId("vot", 201),
            round: 1,
            voterId: s2Apr1,
            targetIds: [s2Apr3],
            nullified: false,
          },
          {
            id: makeId("vot", 202),
            round: 1,
            voterId: s2Apr3,
            targetIds: [s2Apr1],
            nullified: false,
          },
        ],
      },
      {
        id: s2Tc2,
        number: 2,
        episodeId: s2Ep2,
        day: 5,
        tribeIds: [s2TrbSouth],
        votes: [
          {
            id: makeId("vot", 203),
            round: 1,
            voterId: s2Apr2,
            targetIds: [s2Apr4],
            nullified: false,
          },
          {
            id: makeId("vot", 204),
            round: 1,
            voterId: s2Apr4,
            targetIds: [s2Apr2],
            nullified: false,
          },
        ],
      },
    ],
    exits: [
      {
        id: makeId("ext", 201),
        appearanceId: s2Apr3,
        order: 1,
        kind: "voted_out",
        episodeId: s2Ep2,
        day: 4,
        tribalCouncilId: s2Tc1,
      },
      {
        id: makeId("ext", 202),
        appearanceId: s2Apr4,
        order: 2,
        kind: "fire_making",
        episodeId: s2Ep2,
        day: 5,
        tribalCouncilId: s2Tc2,
      },
    ],
    returns: [],
    finalTribalCouncil: null,
  };

  return {
    castawaysFile,
    season1,
    season2,
    toFiles: () => [
      { path: "seasons/2.json", content: season2 },
      { path: "castaways.json", content: castawaysFile },
      { path: "seasons/1.json", content: season1 },
    ],
  };
}
