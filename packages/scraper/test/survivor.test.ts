import {
  type Castaway,
  type DerivedSeasonDataset,
  Exit as SeasonExit,
  ExitId,
  Return,
  ReturnId,
} from "@outwit/domain";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";
import {
  Acknowledgement,
  normalizeSurvivoRSeason,
  AcknowledgementSubject,
  type AssembleSeasonInput,
  type CheckFinding,
  checkAgainstSurvivoR,
  lookupSurvivoRBootResult,
  makeIdLedger,
  runSeasonPipeline,
  type SeasonIssue,
  SeasonOverrides,
  type SeasonPipelineResult,
  type SurvivoRBallot,
  type SurvivoRBoot,
  type SurvivoRCastaway,
  SurvivoRSeason,
  type SurvivoRTables,
  type SurvivoRTribeSnapshot,
  SurvivorPairingSupplement,
} from "../src/index.ts";
import { FAKE_SURVIVOR_SHA } from "./support/fake-wiki.ts";
import { findingsOf, makeAiringSeasonInput, makePlainSeasonInput } from "./support/plain-season.ts";

// survivoR's rows for the plain Season 99 (see support/plain-season.ts), agreeing with it on every
// compared fact. Row numbers are arbitrary but distinct per table.
const castaway = (
  id: string,
  fullName: string,
  shortName: string,
  birthDate: string | null,
  row: number,
): SurvivoRCastaway => ({ castawayId: id, fullName, shortName, birthDate, row, detailsRow: row });

const boot = (
  castawayId: string,
  order: number,
  episode: number,
  day: number,
  result: string,
  eliminationEvent: string | null = null,
): SurvivoRBoot => ({
  castawayId,
  order,
  episode,
  day,
  result,
  eliminationEvent,
  row: 100 + order,
});

let ballotRow = 200;

const ballot = (
  voterId: string,
  targetId: string,
  order: number,
  episode: number,
  nullified = false,
): SurvivoRBallot => ({
  voterId,
  targetId,
  round: 1,
  nullified,
  order,
  episode,
  row: ballotRow++,
});

let snapshotRow = 300;

const snapshot = (
  castawayId: string,
  episode: number,
  tribe: string,
  status: string,
): SurvivoRTribeSnapshot => ({ castawayId, episode, tribe, status, row: snapshotRow++ });

const CALEB = "US9901";
const NADIA = "US9902";
const OWEN = "US9903";
const TESSA = "US9904";
const DEVON = "US9905";
const MAYA = "US9906";
const ALL_IDS = [CALEB, NADIA, OWEN, TESSA, DEVON, MAYA];

const makeSurvivoR = (update?: Partial<SurvivoRSeason>): SurvivoRSeason =>
  SurvivoRSeason.make({
    season: 99,
    sha: FAKE_SURVIVOR_SHA,
    summary: {
      castSize: 6,
      winnerId: MAYA,
      row: 0,
    },
    episodes: [
      { episode: 1, title: "First Tide", airDate: "2025-05-01", row: 10 },
      { episode: 2, title: "Broken Compass", airDate: "2025-05-08", row: 11 },
      { episode: 3, title: "High Water", airDate: "2025-05-15", row: 12 },
      { episode: 4, title: "Crestfall", airDate: "2025-05-22", row: 13 },
    ],
    castaways: [
      castaway(CALEB, "Caleb Stone", "Caleb", "1983-04-12", 20),
      // Nadia's birth date is held back on our side; survivoR's must never be compared.
      castaway(NADIA, "Nadia Reid", "Nadia", "1996-02-02", 21),
      castaway(OWEN, "Owen Brooks", "Owen", "1990-07-19", 22),
      castaway(TESSA, "Tessa Cole", "Tessa", "1998-01-25", 23),
      castaway(DEVON, "Devon Park", "Devon", "1994-11-03", 24),
      castaway(MAYA, "Maya Lin", "Maya", "1992-08-30", 25),
    ],
    boots: [
      boot(CALEB, 1, 1, 3, "1st voted out"),
      boot(NADIA, 2, 2, 6, "Medically evacuated"),
      boot(OWEN, 3, 3, 12, "2nd voted out"),
      boot(TESSA, 4, 4, 15, "3rd voted out"),
      boot(DEVON, 5, 4, 16, "Runner-up"),
      boot(MAYA, 6, 4, 16, "Sole Survivor"),
    ],
    ballots: [
      ballot(MAYA, CALEB, 1, 1),
      ballot(OWEN, CALEB, 1, 1),
      ballot(CALEB, OWEN, 1, 1),
      ballot(MAYA, OWEN, 3, 3),
      ballot(DEVON, OWEN, 3, 3),
      ballot(TESSA, OWEN, 3, 3),
      ballot(OWEN, MAYA, 3, 3, true),
      ballot(MAYA, TESSA, 4, 4),
      ballot(DEVON, TESSA, 4, 4),
    ],
    juryVotes: [
      { jurorId: OWEN, finalistId: MAYA, row: 400 },
      { jurorId: TESSA, finalistId: MAYA, row: 401 },
    ],
    tribeSnapshots: [
      ...[1, 2].flatMap((episode) => [
        snapshot(CALEB, episode, "Kestrel", "Original"),
        snapshot(OWEN, episode, "Kestrel", "Original"),
        snapshot(MAYA, episode, "Kestrel", "Original"),
        snapshot(NADIA, episode, "Osprey", "Original"),
        snapshot(TESSA, episode, "Osprey", "Original"),
        snapshot(DEVON, episode, "Osprey", "Original"),
      ]),
      snapshot(OWEN, 3, "Vespera", "Merged"),
      snapshot(TESSA, 3, "Vespera", "Merged"),
      snapshot(DEVON, 3, "Vespera", "Merged"),
      snapshot(MAYA, 3, "Vespera", "Merged"),
      snapshot(TESSA, 4, "Vespera", "Merged"),
      snapshot(DEVON, 4, "Vespera", "Merged"),
      snapshot(MAYA, 4, "Vespera", "Merged"),
    ],
    castawaySeasons: ALL_IDS.map((castawayId) => ({ castawayId, seasons: [99] })),
    coveredSeasons: [99],
    ...update,
  });

// survivoR as it stands while Season 99 is airing: Episodes 1 and 2 only (or up to `through`), and
// no Winner unless `winnerId` names one.
const makeAiringSurvivoR = (
  episodeTitles?: Readonly<Record<number, string>>,
  through = 2,
  winnerId: string | null = null,
): SurvivoRSeason => {
  const full = makeSurvivoR();

  return makeSurvivoR({
    summary: { castSize: 6, winnerId, row: 0 },
    episodes: full.episodes
      .filter((entry) => entry.episode <= through)
      .map((entry) => ({
        episode: entry.episode,
        title: episodeTitles?.[entry.episode] ?? entry.title,
        airDate: entry.airDate,
        row: entry.row,
      })),
    boots: full.boots.filter((entry) => entry.episode <= through),
    ballots: full.ballots.filter((entry) => entry.episode <= through),
    juryVotes: [],
    tribeSnapshots: full.tribeSnapshots.filter((entry) => entry.episode <= through),
  });
};

const pairing = (wikiPageId: number, survivorId: string): SurvivorPairingSupplement =>
  SurvivorPairingSupplement.make({
    kind: "survivorPairing",
    wikiPageId,
    survivorId,
    revision: 990001,
    reason: "survivoR spells this name differently.",
  });

const withSurvivoR = (
  survivor: SurvivoRSeason | undefined,
  options?: {
    readonly overrides?: SeasonOverrides["overrides"];
    readonly acknowledgements?: SeasonOverrides["acknowledgements"];
  },
): AssembleSeasonInput => ({
  ...makePlainSeasonInput({
    seasonOverrides: SeasonOverrides.make({
      overrides: options?.overrides ?? [],
      acknowledgements: options?.acknowledgements ?? [],
    }),
  }),
  survivor,
});

const runPipeline = (input: AssembleSeasonInput) =>
  runSeasonPipeline(input).pipe(Effect.provide(SecureRandom.layerWebCrypto));

const survivorFindings = (result: SeasonPipelineResult): ReadonlyArray<CheckFinding> =>
  findingsOf(result).filter((finding) => finding.check.startsWith("survivor_"));

const issueKindOf = (issue: SeasonIssue): string => {
  switch (issue.kind) {
    case "finding":
      return `finding:${issue.check}`;
    case "validation":
      return `validation:${issue.path}`;
    default:
      return `${issue.kind}:${issue.errorKind}`;
  }
};

const issueKindsOf = (result: SeasonPipelineResult): ReadonlyArray<string> =>
  result.status === "blocked" ? result.issues.map(issueKindOf) : [];

describe("survivoR cross-check at the Season pipeline seam (Seam 2, #69)", () => {
  it.effect("publishes, checked through survivoR's last Episode, when survivoR agrees", () =>
    Effect.gen(function* () {
      const result = yield* runPipeline(withSurvivoR(makeSurvivoR()));

      expect(issueKindsOf(result)).toEqual([]);
      expect(result.status).toBe("published");

      if (result.status === "published") {
        expect(result.survivorCheckedThroughEpisode).toBe(4);
      }
    }),
  );

  it.effect("counts a Season survivoR doesn't have as checked through Episode 0", () =>
    Effect.gen(function* () {
      const result = yield* runPipeline(withSurvivoR(undefined));

      expect(result.status).toBe("published");

      if (result.status === "published") {
        expect(result.survivorCheckedThroughEpisode).toBe(0);
      }

      const empty = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            summary: null,
            episodes: [],
            castaways: [],
            boots: [],
            ballots: [],
            juryVotes: [],
            tribeSnapshots: [],
            castawaySeasons: [],
          }),
        ),
      );

      expect(empty.status).toBe("published");

      if (empty.status === "published") {
        expect(empty.survivorCheckedThroughEpisode).toBe(0);
      }
    }),
  );

  it.effect("compares an airing Season only through survivoR's last Episode", () =>
    Effect.gen(function* () {
      const result = yield* runPipeline(withSurvivoR(makeAiringSurvivoR()));

      expect(issueKindsOf(result)).toEqual([]);

      if (result.status === "published") {
        expect(result.survivorCheckedThroughEpisode).toBe(2);
      }

      // Within range, a mismatch still blocks.
      const mismatched = yield* runPipeline(
        withSurvivoR(makeAiringSurvivoR({ 2: "Lost Compass" })),
      );

      expect(survivorFindings(mismatched)).toMatchObject([
        {
          check: "survivor_episodes",
          subject: { kind: "episode", episode: 2 },
          ours: { title: "Broken Compass", airDate: "2025-05-08" },
          other: { title: "Lost Compass", airDate: "2025-05-08" },
          oursSource: { kind: "wiki", page: "Template:S99epguide" },
          otherSource: { kind: "survivor", table: "episodes", sha: FAKE_SURVIVOR_SHA, rows: [11] },
        },
      ]);
    }),
  );

  describe("roster and pairings", () => {
    const renamedOwen = (): SurvivoRSeason => {
      const full = makeSurvivoR();

      return makeSurvivoR({
        castaways: full.castaways.map((entry) =>
          entry.castawayId === OWEN
            ? { ...entry, fullName: "Owen Brookes", shortName: "Ozzie" }
            : entry,
        ),
      });
    };

    it.effect("matches the roster by name both ways and reports both sides' leftovers", () =>
      Effect.gen(function* () {
        const result = yield* runPipeline(withSurvivoR(renamedOwen()));

        expect(result.status).toBe("blocked");

        expect(
          survivorFindings(result).find((finding) => finding.check === "survivor_roster"),
        ).toMatchObject({
          subject: { kind: "season" },
          ours: ["Owen Brooks"],
          other: ["survivoR US9903 (Owen Brookes)"],
          otherSource: { table: "castaways", rows: [22] },
        });
      }),
    );

    it.effect("pairs an unmatched name through a survivorPairing Supplement", () =>
      Effect.gen(function* () {
        const result = yield* runPipeline(
          withSurvivoR(renamedOwen(), { overrides: [pairing(103, OWEN)] }),
        );

        expect(issueKindsOf(result)).toEqual([]);
        expect(result.status).toBe("published");
      }),
    );

    it.effect("flags redundant, conflicting and unmatched pairings", () =>
      Effect.gen(function* () {
        const redundant = yield* runPipeline(
          withSurvivoR(makeSurvivoR(), { overrides: [pairing(101, CALEB)] }),
        );

        expect(issueKindsOf(redundant)).toEqual(["source:override_redundant"]);

        if (redundant.status === "blocked") {
          expect(redundant.issues[0]).toMatchObject({
            stage: "override",
            cell: "supplement:survivorPairing:wikiPageId=101->US9901",
          });
        }

        const conflicting = yield* runPipeline(
          withSurvivoR(makeSurvivoR(), { overrides: [pairing(101, NADIA)] }),
        );

        expect(issueKindsOf(conflicting)).toEqual(["source:override_conflict"]);

        const duplicate = yield* runPipeline(
          withSurvivoR(renamedOwen(), { overrides: [pairing(103, OWEN), pairing(103, OWEN)] }),
        );

        expect(issueKindsOf(duplicate)).toEqual(["source:override_conflict"]);

        const unmatched = yield* runPipeline(
          withSurvivoR(renamedOwen(), {
            overrides: [pairing(103, OWEN), pairing(999, "US9999"), pairing(102, "US9998")],
          }),
        );

        expect(issueKindsOf(unmatched)).toEqual([
          "source:override_unmatched",
          "source:override_unmatched",
        ]);
      }),
    );

    it.effect("flags a pairing as unused when survivoR has no Episode of the Season", () =>
      Effect.gen(function* () {
        const result = yield* runPipeline(
          withSurvivoR(undefined, { overrides: [pairing(103, OWEN)] }),
        );

        expect(issueKindsOf(result)).toEqual(["source:override_unused"]);
      }),
    );
  });

  it.effect("blocks when a Castaway's Seasons differ from its survivoR ID's (identity)", () =>
    Effect.gen(function* () {
      // Season 98, already committed, has the same six Castaways.
      const committed = yield* runPipeline({
        ...makePlainSeasonInput({ season: 98 }),
        survivor: undefined,
      });

      if (committed.status !== "published") {
        return expect.unreachable("Season 98 should publish");
      }

      const ledger = makeIdLedger({
        castaways: committed.castaways,
        seasons: [committed.season],
      });

      // survivoR has Season 98 too, but its US9901 never played it: two people, one Castaway.
      const survivor = makeSurvivoR({
        coveredSeasons: [98, 99],
        castawaySeasons: ALL_IDS.map((castawayId) => ({
          castawayId,
          seasons: castawayId === CALEB ? [99] : [98, 99],
        })),
      });

      const result = yield* runPipeline({ ...withSurvivoR(survivor), ledger });

      expect(survivorFindings(result)).toMatchObject([
        {
          check: "survivor_identity",
          subject: { kind: "castaway", wikiPageId: 101 },
          ours: [98, 99],
          other: [99],
        },
      ]);

      const agreeing = yield* runPipeline({
        ...withSurvivoR(
          makeSurvivoR({
            coveredSeasons: [98, 99],
            castawaySeasons: ALL_IDS.map((castawayId) => ({ castawayId, seasons: [98, 99] })),
          }),
        ),
        ledger,
      });

      expect(issueKindsOf(agreeing)).toEqual([]);
    }),
  );

  describe("Exits", () => {
    interface BootPatch {
      readonly order?: number;
      readonly day?: number;
      readonly result?: string;
      readonly eliminationEvent?: string;
    }

    // The plain Season's boot rows with some castaways' rows changed, keyed by survivoR ID.
    const withBoots = (patches: Readonly<Record<string, BootPatch>>): SurvivoRSeason =>
      makeSurvivoR({
        boots: makeSurvivoR().boots.map((entry) => {
          const patch = patches[entry.castawayId] ?? {};

          return boot(
            entry.castawayId,
            patch.order ?? entry.order,
            entry.episode,
            patch.day ?? entry.day ?? 0,
            patch.result ?? entry.result,
            patch.eliminationEvent ?? entry.eliminationEvent,
          );
        }),
      });

    it.effect("compares each Exit's kind, Episode and Day", () =>
      Effect.gen(function* () {
        const result = yield* runPipeline(
          withSurvivoR(withBoots({ [OWEN]: { day: 11 }, [NADIA]: { result: "Quit" } })),
        );

        expect(
          survivorFindings(result).filter((finding) => finding.check === "survivor_exits"),
        ).toMatchObject([
          {
            subject: { kind: "castaway", wikiPageId: 102 },
            ours: [{ kind: "medevac", episode: 2, day: 6 }],
            other: [{ kind: "quit", episode: 2, day: 6 }],
            otherSource: { table: "boot_order", rows: [102] },
          },
          {
            subject: { kind: "castaway", wikiPageId: 103 },
            ours: [{ kind: "voted_out", episode: 3, day: 12 }],
            other: [{ kind: "voted_out", episode: 3, day: 11 }],
          },
        ]);
      }),
    );

    it.effect("narrows a vote-out by the booted castaway's elimination event", () =>
      Effect.gen(function* () {
        const result = yield* runPipeline(
          withSurvivoR(withBoots({ [TESSA]: { eliminationEvent: "Rock draw" } })),
        );

        expect(survivorFindings(result)).toMatchObject([
          {
            check: "survivor_exits",
            ours: [{ kind: "voted_out", episode: 4, day: 15 }],
            other: [{ kind: "rock_draw", episode: 4, day: 15 }],
          },
        ]);

        const unanimous = yield* runPipeline(
          withSurvivoR(withBoots({ [TESSA]: { eliminationEvent: "Unanimous decision" } })),
        );

        expect(issueKindsOf(unanimous)).toEqual([]);
      }),
    );

    it.effect("blocks on boot result or event text the lookup doesn't know", () =>
      Effect.gen(function* () {
        const result = yield* runPipeline(
          withSurvivoR(
            withBoots({
              [NADIA]: { result: "Swept away" },
              [OWEN]: { eliminationEvent: "Arm wrestle" },
            }),
          ),
        );

        expect(issueKindsOf(result)).toEqual(["survivor:unknown_result", "survivor:unknown_event"]);

        if (result.status === "blocked") {
          expect(result.issues[0]).toMatchObject({
            table: "boot_order",
            sha: FAKE_SURVIVOR_SHA,
            rows: [102],
            detail: expect.stringContaining('"Swept away"'),
          });
        }
      }),
    );

    it.effect("compares the relative order of final departures", () =>
      Effect.gen(function* () {
        const result = yield* runPipeline(
          withSurvivoR(withBoots({ [CALEB]: { order: 2 }, [NADIA]: { order: 1 } })),
        );

        expect(
          survivorFindings(result).filter(
            (finding) => finding.check === "survivor_departure_order",
          ),
        ).toMatchObject([
          {
            subject: { kind: "season" },
            ours: [["Caleb Stone"], ["Nadia Reid"], ["Owen Brooks"], ["Tessa Cole"]],
            other: [["Nadia Reid"], ["Caleb Stone"], ["Owen Brooks"], ["Tessa Cole"]],
          },
        ]);
      }),
    );
  });

  it.effect("compares each Tribal Council's ballots", () =>
    Effect.gen(function* () {
      const full = makeSurvivoR();

      const result = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            ballots: full.ballots.map((entry) =>
              entry.voterId === OWEN && entry.episode === 3
                ? { ...entry, nullified: false }
                : entry,
            ),
          }),
        ),
      );

      expect(survivorFindings(result)).toMatchObject([
        {
          check: "survivor_council_ballots",
          subject: { kind: "tribalCouncil", episode: 3, ordinal: 1 },
          ours: expect.arrayContaining(["Owen Brooks -> Maya Lin (round 1) [nullified]"]),
          other: expect.arrayContaining(["Owen Brooks -> Maya Lin (round 1)"]),
          otherSource: { table: "vote_history" },
        },
      ]);

      // A ballot in an Episode we have no Tribal Council in can't be placed.
      const stray = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            ballots: [...full.ballots, { ...full.ballots[0]!, order: 2, episode: 2, row: 299 }],
          }),
        ),
      );

      expect(survivorFindings(stray)).toMatchObject([
        {
          check: "survivor_council_ballots",
          subject: { kind: "episode", episode: 2 },
          ours: [],
          other: ["Maya Lin -> Caleb Stone (round 1)"],
          otherSource: { rows: [299] },
        },
      ]);

      // Nor can one for an Exit that happened at no Tribal Council, such as Osten Taylor's quit in
      // Season 7, even when another council met that Episode.
      const quit = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            ballots: [
              ...full.ballots,
              { ...full.ballots[0]!, targetId: NADIA, order: 2, episode: 3, row: 299 },
            ],
          }),
        ),
      );

      expect(survivorFindings(quit)).toMatchObject([
        {
          check: "survivor_council_ballots",
          subject: { kind: "episode", episode: 3 },
          ours: [],
          other: ["Maya Lin -> Nadia Reid (round 1)"],
          otherSource: { rows: [299] },
        },
      ]);
    }),
  );

  it.effect("compares Jury Votes, Winner, cast size and premiere and finale dates", () =>
    Effect.gen(function* () {
      const full = makeSurvivoR();

      // survivoR's first and last Episode air dates are its premiere and finale dates.
      const shiftedAirDates = new Map([
        [1, "2025-04-30"],
        [4, "2025-05-29"],
      ]);

      const shiftedEpisodes = full.episodes.map((entry) => ({
        ...entry,
        airDate: shiftedAirDates.get(entry.episode) ?? entry.airDate,
      }));

      const result = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            summary: { castSize: 7, winnerId: DEVON, row: 0 },
            episodes: shiftedEpisodes,
            juryVotes: [
              { jurorId: OWEN, finalistId: DEVON, row: 400 },
              { jurorId: TESSA, finalistId: MAYA, row: 401 },
            ],
          }),
        ),
      );

      expect(
        survivorFindings(result).map((finding) => [finding.check, finding.ours, finding.other]),
      ).toEqual([
        ["survivor_cast_size", 6, 7],
        ["survivor_winner", "Maya Lin", "Devon Park"],
        ["survivor_premiere_date", "2025-05-01", "2025-04-30"],
        ["survivor_finale_date", "2025-05-22", "2025-05-29"],
        [
          "survivor_jury_votes",
          ["Owen Brooks -> Maya Lin", "Tessa Cole -> Maya Lin"],
          ["Owen Brooks -> Devon Park", "Tessa Cole -> Maya Lin"],
        ],
        [
          "survivor_episodes",
          { title: "First Tide", airDate: "2025-05-01" },
          { title: "First Tide", airDate: "2025-04-30" },
        ],
        [
          "survivor_episodes",
          { title: "Crestfall", airDate: "2025-05-22" },
          { title: "Crestfall", airDate: "2025-05-29" },
        ],
      ]);

      const premiere = survivorFindings(result).find(
        (finding) => finding.check === "survivor_premiere_date",
      );

      const finale = survivorFindings(result).find(
        (finding) => finding.check === "survivor_finale_date",
      );

      expect(premiere?.otherSource).toMatchObject({ table: "episodes", rows: [10] });
      expect(finale?.otherSource).toMatchObject({ table: "episodes", rows: [13] });
    }),
  );

  it.effect("compares Phases, then each castaway's Tribe per Phase", () =>
    Effect.gen(function* () {
      const full = makeSurvivoR();

      const memberships = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            tribeSnapshots: full.tribeSnapshots.map((entry) =>
              entry.castawayId === CALEB ? { ...entry, tribe: "Osprey" } : entry,
            ),
          }),
        ),
      );

      expect(survivorFindings(memberships)).toMatchObject([
        {
          check: "survivor_tribe_memberships",
          subject: { kind: "castaway", wikiPageId: 101 },
          ours: [{ phase: 1, tribes: ["Kestrel"] }],
          other: [{ phase: 1, tribes: ["Osprey"] }],
        },
      ]);

      // "None" is survivoR's word for no Tribe, not a Tribe's name.
      const noTribe = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            tribeSnapshots: [...full.tribeSnapshots, snapshot(CALEB, 1, "None", "Original")],
          }),
        ),
      );

      expect(survivorFindings(noTribe)).toEqual([]);

      // A swap survivoR has and we don't stops the per-castaway comparison.
      const phases = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            tribeSnapshots: full.tribeSnapshots.map((entry) =>
              entry.episode === 2 ? { ...entry, status: "Swapped" } : entry,
            ),
          }),
        ),
      );

      expect(survivorFindings(phases)).toMatchObject([
        {
          check: "survivor_phases",
          ours: ["original", "merged"],
          other: ["original", "swap", "merged"],
        },
      ]);

      // Earn the Merge is part of the Merge; time on Exile is no Tribe at all.
      const mergatory = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            tribeSnapshots: [
              ...full.tribeSnapshots.map((entry) =>
                entry.status === "Merged" && entry.episode === 3
                  ? { ...entry, status: "Mergatory" }
                  : entry,
              ),
              snapshot(CALEB, 2, "Exile", "Exile Island"),
              // One leaves before receiving a buff, the other subsequently joins Vespera.
              snapshot(NADIA, 3, "Mergatory", "Mergatory"),
              snapshot(MAYA, 3, "Mergatory", "Mergatory"),
              // Season 41 says "Merged" until the Tribe is named.
              snapshot(MAYA, 3, "Merged", "Merged"),
            ],
          }),
        ),
      );

      expect(issueKindsOf(mergatory)).toEqual([]);

      // "Mergatory" alone says the merged Tribe wasn't joined, so ours having joined it is a finding.
      const neverJoined = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            tribeSnapshots: full.tribeSnapshots.map((entry) =>
              entry.castawayId === MAYA && entry.status === "Merged"
                ? { ...entry, tribe: "Mergatory", status: "Mergatory" }
                : entry,
            ),
          }),
        ),
      );

      expect(survivorFindings(neverJoined)).toMatchObject([
        {
          check: "survivor_tribe_memberships",
          ours: [{ phase: 1 }, { phase: 2, tribes: ["Vespera"] }],
          other: [{ phase: 1 }],
        },
      ]);

      // Season 41's merged Tribe is "Viakana" on the wiki and "Via Kana" in survivoR.
      const spacing = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            tribeSnapshots: full.tribeSnapshots.map((entry) =>
              entry.tribe === "Vespera" ? { ...entry, tribe: "Ves Pera" } : entry,
            ),
          }),
        ),
      );

      expect(issueKindsOf(spacing)).toEqual([]);

      const unknown = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            tribeSnapshots: [...full.tribeSnapshots, snapshot(MAYA, 4, "Vespera", "Hidden")],
          }),
        ),
      );

      expect(issueKindsOf(unknown)).toEqual(["survivor:unknown_tribe_status"]);
    }),
  );

  it.effect("ignores spelling-only differences in Tribe names and Episode titles (#106)", () =>
    Effect.gen(function* () {
      const full = makeSurvivoR();

      // Each pair is one real wiki-vs-survivoR spelling from the #79 run, reduced to its variant.
      const titles: ReadonlyArray<readonly [ours: string, theirs: string]> = [
        ["Pick a Castaway... Any Castaway", "Pick a Castaway...Any Castaway"],
        ["Q & A", "Q and A"],
        ["What the...? (Part 1)", "What the...?, Part 1"],
        ["They Came at Us with Spears!", "They Came at Us With Spears"],
      ];

      const wikiEpisodes = makePlainSeasonInput().tables.episodes.map((row, index) => ({
        ...row,
        title: titles[index]?.[0] ?? row.title,
      }));

      const result = yield* runPipeline({
        ...makePlainSeasonInput({ episodes: wikiEpisodes }),
        survivor: makeSurvivoR({
          episodes: full.episodes.map((entry, index) => ({
            ...entry,
            title: titles[index]?.[1] ?? entry.title,
          })),
          // survivoR strips the accents the wiki prints ("Jacaré" vs "Jacare").
          tribeSnapshots: full.tribeSnapshots.map((entry) =>
            entry.tribe === "Kestrel" ? { ...entry, tribe: "Késtrel" } : entry,
          ),
        }),
      });

      expect(issueKindsOf(result)).toEqual([]);

      // A different word is still a finding.
      const reworded = yield* runPipeline(
        withSurvivoR(makeAiringSurvivoR({ 2: "Broken Compasses" })),
      );

      expect(survivorFindings(reworded).map((finding) => finding.check)).toEqual([
        "survivor_episodes",
      ]);
    }),
  );

  it.effect("compares birth dates only where both sides state one", () =>
    Effect.gen(function* () {
      const full = makeSurvivoR();

      const result = yield* runPipeline(
        withSurvivoR(
          makeSurvivoR({
            castaways: full.castaways.map((entry) =>
              entry.castawayId === MAYA ? { ...entry, birthDate: "1992-08-31" } : entry,
            ),
          }),
        ),
      );

      expect(survivorFindings(result)).toMatchObject([
        {
          check: "survivor_birth_date",
          subject: { kind: "castaway", wikiPageId: 106 },
          ours: "1992-08-30",
          other: "1992-08-31",
          oursSource: { kind: "wiki", page: "Maya Lin", revId: 1060 },
          otherSource: { table: "castaway_details", rows: [25] },
        },
      ]);

      // Nadia's held-back birth date (null on our side) is never compared or reported.
      expect(JSON.stringify(result)).not.toContain("1996-02-02");
    }),
  );

  it.effect("lets an Acknowledgement silence a survivoR finding, and flags it once stale", () =>
    Effect.gen(function* () {
      const full = makeSurvivoR();

      const survivor = makeSurvivoR({
        episodes: full.episodes.map((entry) =>
          entry.episode === 4 ? { ...entry, title: "Crest Fall" } : entry,
        ),
      });

      const acknowledgement = Acknowledgement.make({
        check: "survivor_episodes",
        subject: AcknowledgementSubject.cases.episode.make({ episode: 4 }),
        ours: { title: "Crestfall", airDate: "2025-05-22" },
        other: { title: "Crest Fall", airDate: "2025-05-22" },
        revision: 990002,
        reason: "The on-screen title card reads Crestfall.",
      });

      const silenced = yield* runPipeline(
        withSurvivoR(survivor, { acknowledgements: [acknowledgement] }),
      );

      expect(issueKindsOf(silenced)).toEqual([]);

      const stale = yield* runPipeline(
        withSurvivoR(makeSurvivoR(), { acknowledgements: [acknowledgement] }),
      );

      expect(issueKindsOf(stale)).toEqual(["source:override_stale"]);
    }),
  );
});

describe("survivoR Exits pair with re-entries in order (#48)", () => {
  // Season 99 with a re-entry: Caleb is voted out on Day 3, voted back in on Day 5 and loses a
  // duel on Day 7. survivoR gives Caleb two non-finalist boot rows.
  const makeReentry = Effect.gen(function* () {
    const published = yield* runPipeline({ ...makePlainSeasonInput(), survivor: undefined });

    if (published.status !== "published") {
      return yield* Effect.die("the plain Season should publish");
    }

    const derived = published.derivedSeason;

    const episodeId = (number: number) => derived.episodes.find((e) => e.number === number)!.id;

    const appearanceId = (name: string) =>
      derived.appearances.find((entry) => entry.billedName === name)!.id;

    const castawayByAppearanceId = new Map<string, Castaway>(
      derived.appearances.map((appearance) => [
        appearance.id,
        published.castaways.find((entry) => entry.id === appearance.castawayId)!,
      ]),
    );

    const calebId = appearanceId("Caleb");

    // Every Exit after Nadia's moves two places along, behind Caleb's Return and duel.
    const renumbered = derived.exits.map((exit) =>
      SeasonExit.make({ ...exit, order: exit.order <= 2 ? exit.order : exit.order + 2 }),
    );

    const derivedSeason: DerivedSeasonDataset = {
      ...derived,
      exits: [
        ...renumbered,
        SeasonExit.make({
          id: ExitId.make("ext_01JX0000000000000000000001"),
          appearanceId: calebId,
          order: 4,
          kind: "duel",
          episodeId: episodeId(2),
          day: 7,
          tribalCouncilId: null,
        }),
      ],
      returns: [
        Return.make({
          id: ReturnId.make("ret_01JX0000000000000000000001"),
          appearanceId: calebId,
          order: 3,
          kind: "voted_back",
          episodeId: episodeId(2),
          day: 5,
        }),
      ],
    };

    return { derivedSeason, castawayByAppearanceId, pages: makePlainSeasonInput().tables.pages };
  });

  const reentryBoots = [
    boot(CALEB, 1, 1, 3, "1st voted out"),
    boot(NADIA, 2, 2, 6, "Medically evacuated"),
    boot(CALEB, 3, 2, 7, "Eliminated"),
    boot(OWEN, 4, 3, 12, "2nd voted out"),
    boot(TESSA, 5, 4, 15, "3rd voted out"),
    boot(DEVON, 6, 4, 16, "Runner-up"),
    boot(MAYA, 7, 4, 16, "Sole Survivor"),
  ];

  const reentryBallots = makeSurvivoR().ballots.map((entry) =>
    entry.order >= 3 ? { ...entry, order: entry.order + 1 } : entry,
  );

  it.effect(
    "pairs each boot row with the matching Exit from the game, skipping finalist rows",
    () =>
      Effect.gen(function* () {
        const context = yield* makeReentry;

        const check = (boots: ReadonlyArray<SurvivoRBoot>) =>
          checkAgainstSurvivoR({
            ...context,
            survivor: makeSurvivoR({ boots, ballots: reentryBallots }),
            castawayFactsByPageId: new Map(),
            pairings: [],
            ledger: makeIdLedger({ castaways: [], seasons: [] }),
          });

        const agreeing = check(reentryBoots);

        expect(agreeing.findings.map((finding) => finding.check)).toEqual([]);
        expect(agreeing.survivorIssues).toEqual([]);

        const missingDuel = check(reentryBoots.filter((entry) => entry.order !== 3));

        expect(
          missingDuel.findings.filter((finding) => finding.check === "survivor_exits"),
        ).toMatchObject([
          {
            subject: { kind: "castaway", wikiPageId: 101 },
            ours: [
              { kind: "voted_out", episode: 1, day: 3 },
              { kind: "duel", episode: 2, day: 7 },
            ],
            other: [{ kind: "voted_out", episode: 1, day: 3 }],
          },
        ]);
      }),
  );
});

describe("survivoR boot result lookup", () => {
  it("reads vote-outs, departures and finalist rows, and rejects unknown text", () => {
    expect(lookupSurvivoRBootResult("12th voted out")).toEqual({
      kind: "exit",
      exitKind: "voted_out",
    });
    expect(lookupSurvivoRBootResult("3rd voted out (Quit)")).toEqual({
      kind: "exit",
      exitKind: "voted_out",
    });
    expect(lookupSurvivoRBootResult("8th voted out; Quit EoE")).toEqual({
      kind: "exit",
      exitKind: "voted_out",
    });
    expect(lookupSurvivoRBootResult("Lost final 4 fire challenge")).toEqual({
      kind: "exit",
      exitKind: "fire_making",
    });
    expect(lookupSurvivoRBootResult("Withdrew")).toEqual({ kind: "exit", exitKind: "quit" });
    expect(lookupSurvivoRBootResult("Sole Survivor")).toEqual({ kind: "finalist" });
    expect(lookupSurvivoRBootResult("2nd runner-up")).toEqual({ kind: "finalist" });
    expect(lookupSurvivoRBootResult("Runner-up")).toEqual({ kind: "finalist" });
    expect(lookupSurvivoRBootResult("Abducted")).toBeUndefined();
  });
});

describe("the airing Season against survivoR at the Season pipeline seam (#77)", () => {
  it.effect(
    "publishes with players still in the game, an unaired finale, and survivoR behind our last Episode",
    () =>
      Effect.gen(function* () {
        const result = yield* runPipeline({
          ...makeAiringSeasonInput(),
          survivor: makeAiringSurvivoR(),
        });

        expect(issueKindsOf(result)).toEqual([]);
        expect(result.status).toBe("published");

        if (result.status !== "published") {
          return;
        }

        // survivoR reaches Episode 2; Episode 3 is published on the validator and internal checks.
        expect(result.survivorCheckedThroughEpisode).toBe(2);

        const { season, derivedSeason } = result;

        expect(season.episodes.map((episode) => episode.number)).toEqual([1, 2, 3]);
        expect(season.finalTribalCouncil).toBeNull();
        expect(season.finaleDate).toBeNull();
        expect(season.premiereDate).toBe("2025-05-01");
        expect(season.dayCount).toBe(16);
        expect(season.exits).toHaveLength(3);

        const castawayName = new Map(result.castaways.map((entry) => [entry.id, entry.name]));

        const exitedIds = new Set(season.exits.map((exit) => exit.appearanceId));

        const stillInGame = derivedSeason.appearances
          .filter((appearance) => !exitedIds.has(appearance.id))
          .map((appearance) => [
            castawayName.get(appearance.castawayId),
            appearance.billedName,
            appearance.placement,
            appearance.isFinalist,
          ]);

        // Unlinked voters still in the game resolved by unique first name to their Billed name.
        expect(stillInGame).toEqual([
          ["Tessa Cole", "Tessa", null, false],
          ["Devon Park", "Devon", null, false],
          ["Maya Lin", "Maya", null, false],
        ]);

        expect(result.notices.map((notice) => notice.kind)).toEqual(["airing_season"]);
        expect(result.notices[0]?.detail).toContain("unaired Episodes dropped: Episode 4");
      }),
  );

  it.effect(
    "compares no finale once survivoR catches up with an airing Season, but still flags a survivoR Winner",
    () =>
      Effect.gen(function* () {
        const caughtUp = yield* runPipeline({
          ...makeAiringSeasonInput(),
          survivor: makeAiringSurvivoR(undefined, 3),
        });

        expect(issueKindsOf(caughtUp)).toEqual([]);

        if (caughtUp.status === "published") {
          expect(caughtUp.survivorCheckedThroughEpisode).toBe(3);
        }

        const withWinner = yield* runPipeline({
          ...makeAiringSeasonInput(),
          survivor: makeAiringSurvivoR(undefined, 3, MAYA),
        });

        expect(survivorFindings(withWinner)).toMatchObject([
          { check: "survivor_winner", ours: null, other: "Maya Lin" },
        ]);
      }),
  );
});

describe("survivoR normalisation", () => {
  it('reads a unanimous-decision round\'s "No vote" rows as ballots against its eliminated castaway', () => {
    const row = (
      castawayId: string,
      outcome: string,
      index: number,
    ): SurvivoRTables["voteHistory"][number] => ({
      row: index,
      value: {
        season: 99,
        episode: 3,
        castaway_id: castawayId,
        vote_order: 3,
        nullified: false,
        order: 3,
        vote_event: "Unanimous decision",
        vote_event_outcome: outcome,
      },
    });

    const season = normalizeSurvivoRSeason(
      {
        sha: FAKE_SURVIVOR_SHA,
        seasonSummary: [],
        episodes: [],
        castaways: [],
        castawayDetails: [],
        bootOrder: [],
        voteHistory: [
          row(MAYA, "No vote", 0),
          row(DEVON, "No vote", 1),
          row(TESSA, "Saved", 2),
          row(OWEN, "Eliminated", 3),
        ],
        juryVotes: [],
        tribeMapping: [],
      },
      99,
    );

    expect(season.ballots.map((entry) => [entry.voterId, entry.targetId, entry.round])).toEqual([
      [MAYA, OWEN, 3],
      [DEVON, OWEN, 3],
    ]);
  });

  it("files vote_history rows under the boot they name when boot_order numbers it differently", () => {
    const ballotRow = (
      voterId: string,
      targetId: string,
      votedOutId: string,
      episode: number,
      order: number,
    ): SurvivoRTables["voteHistory"][number] => ({
      row: 0,
      value: {
        season: 99,
        episode,
        castaway_id: voterId,
        vote_id: targetId,
        voted_out_id: votedOutId,
        vote_order: 1,
        nullified: false,
        order,
      },
    });

    const bootRow = (
      castawayId: string,
      episode: number,
      order: number,
      result: string,
    ): SurvivoRTables["bootOrder"][number] => ({
      row: order,
      value: { season: 99, castaway_id: castawayId, episode, order, result },
    });

    const season = normalizeSurvivoRSeason(
      {
        sha: FAKE_SURVIVOR_SHA,
        seasonSummary: [],
        episodes: [],
        castaways: [],
        castawayDetails: [],
        // Skips order 2, as Season 49 skips 10, and Caleb is booted twice.
        bootOrder: [
          bootRow(CALEB, 1, 1, "1st voted out"),
          bootRow(OWEN, 2, 3, "2nd voted out"),
          bootRow(CALEB, 3, 4, "3rd voted out"),
          bootRow(TESSA, 4, 5, "Eliminated"),
        ],
        voteHistory: [
          ballotRow(MAYA, CALEB, CALEB, 1, 1),
          ballotRow(MAYA, OWEN, OWEN, 2, 2),
          ballotRow(MAYA, CALEB, CALEB, 3, 3),
          // `boot_order` has no Devon, so the row's own order is all there is.
          ballotRow(MAYA, DEVON, DEVON, 3, 3),
          {
            row: 0,
            value: {
              season: 99,
              episode: 4,
              castaway_id: TESSA,
              voted_out_id: TESSA,
              vote_order: 1,
              nullified: false,
              order: 4,
              vote_event: "Fire challenge (f4)",
              vote_event_outcome: "Lost",
            },
          },
        ],
        juryVotes: [],
        tribeMapping: [],
      },
      99,
    );

    expect(season.ballots.map((entry) => [entry.targetId, entry.order])).toEqual([
      [CALEB, 1],
      [OWEN, 3],
      [CALEB, 4],
      [DEVON, 3],
    ]);
    expect(season.boots.map((entry) => [entry.castawayId, entry.eliminationEvent])).toEqual([
      [CALEB, null],
      [OWEN, null],
      [CALEB, null],
      [TESSA, "Fire challenge (f4)"],
    ]);
  });
});
