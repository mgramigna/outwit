import type {
  Castaway,
  DerivedAppearance,
  DerivedSeasonDataset,
  Exit,
  ExitKind,
  PhaseKind,
} from "@outwit/domain";
import { Schema } from "effect";
import { type CastawayFact, SourceIssue } from "../assemble/schema.ts";
import type { PageSource, SeasonExtractedTables } from "../extract/schema.ts";
import type { IdLedger } from "../ledger.ts";
import {
  AcknowledgementSubject,
  formatSupplementKey,
  type SurvivorPairingSupplement,
} from "../overrides/schema.ts";
import type { SurvivoRBoot, SurvivoRCastaway, SurvivoRSeason } from "../survivor/schema.ts";
import {
  CheckFinding,
  type SurvivoRCheckName,
  SurvivoRFindingSource,
  SurvivoRIssue,
  WikiFindingSource,
} from "./schema.ts";
import { expandVotesPerTarget } from "./votes.ts";

export interface SurvivoRCheckInput {
  // Absent when the run has no survivoR data for the Season: it counts as checked through Episode 0.
  readonly survivor: SurvivoRSeason | undefined;
  readonly derivedSeason: DerivedSeasonDataset;
  readonly pages: SeasonExtractedTables["pages"];
  readonly castawayByAppearanceId: ReadonlyMap<string, Castaway>;
  readonly castawayFactsByPageId: ReadonlyMap<number, CastawayFact>;
  readonly pairings: ReadonlyArray<SurvivorPairingSupplement>;
  // The committed dataset: our side of the cross-Season identity check.
  readonly ledger: IdLedger;
}

export interface SurvivoRCheckResult {
  readonly checkedThroughEpisode: number;
  readonly findings: ReadonlyArray<CheckFinding>;
  readonly survivorIssues: ReadonlyArray<SurvivoRIssue>;
  readonly overrideIssues: ReadonlyArray<SourceIssue>;
}

// survivoR's free-text `boot_order.result` → how the boot left the game. A finalist row is not an
// Exit. "eliminated" is survivoR's catch-all for a departure without a vote; it is narrowed by the
// boot's elimination event when it has one (a rock draw, a countback, …).
type SurvivoRExitKind = ExitKind | "eliminated";

type BootOutcome =
  | { readonly kind: "finalist" }
  | { readonly kind: "exit"; readonly exitKind: SurvivoRExitKind };

const FINALIST_RESULT_RE = /^(?:sole survivor|(?:\d+(?:st|nd|rd|th) )?runner-up)$/i;

// The suffix records what happened after the boot, out of the game ("; Quit EoE"), or that the
// castaway asked to be voted out ("(Quit)"); neither changes how they left the game.
const VOTED_OUT_RESULT_RE = /^\d+(?:st|nd|rd|th) voted out(?: \(Quit\)|; Quit(?: EoE)?)?$/;

const BOOT_RESULT_KINDS: ReadonlyMap<string, SurvivoRExitKind> = new Map([
  ["Medically evacuated", "medevac"],
  ["Quit", "quit"],
  ["Withdrew", "quit"],
  ["Ejected", "removed"],
  ["Switched", "switched"],
  ["Lost coin flip", "coin_flip"],
  ["Lost fire challenge", "fire_making"],
  ["Lost final 4 fire challenge", "fire_making"],
  ["Eliminated", "eliminated"],
]);

// `vote_history.vote_event` on the booted castaway's own row when its outcome is "Eliminated" or
// "Lost". `null` keeps the kind from `result`: a unanimous decision is still a vote-out.
const ELIMINATION_EVENT_KINDS: ReadonlyMap<string, ExitKind | null> = new Map([
  ["Rock draw", "rock_draw"],
  ["Countback", "past_votes"],
  ["Coin flip", "coin_flip"],
  ["Fire challenge", "fire_making"],
  ["Fire challenge (f4)", "fire_making"],
  ["Nature quiz", "tiebreaker_challenge"],
  ["Unanimous decision", null],
]);

// Exit kinds survivoR records as a bare "Eliminated" with no elimination event.
const BARE_ELIMINATION_KINDS: ReadonlySet<ExitKind> = new Set([
  "unpicked",
  "default",
  "tiebreaker_challenge",
  "duel",
  "return_challenge",
]);

export const lookupSurvivoRBootResult = (result: string): BootOutcome | undefined => {
  if (FINALIST_RESULT_RE.test(result)) {
    return { kind: "finalist" };
  }

  if (VOTED_OUT_RESULT_RE.test(result)) {
    return { kind: "exit", exitKind: "voted_out" };
  }

  const exitKind = BOOT_RESULT_KINDS.get(result);

  return exitKind === undefined ? undefined : { kind: "exit", exitKind };
};

// `tribe_mapping.tribe_status` → the Phase it falls in, or `null` for time out of the game (no
// Tribe). Earn the Merge ("Mergatory") is part of the Merge (GLOSSARY: Merge).
const lookupTribeStatus = (
  status: string,
): { readonly key: string; readonly kind: PhaseKind } | null | undefined => {
  if (status === "Original") {
    return { key: "Original", kind: "original" };
  }

  if (/^Swapped(?:_\d+)?$/.test(status)) {
    return { key: status, kind: "swap" };
  }

  if (status === "Merged" || status === "Mergatory") {
    return { key: "Merged", kind: "merged" };
  }

  if (
    status === "Redemption Island" ||
    status === "Edge of Extinction" ||
    status === "Exile Island"
  ) {
    return null;
  }

  return undefined;
};

// Breaks ties between survivoR Phases first seen in the same Episode.
const PHASE_KIND_RANK: Readonly<Record<PhaseKind, number>> = { original: 0, swap: 1, merged: 2 };

const kindsAgree = (ours: ExitKind, other: SurvivoRExitKind): boolean =>
  ours === other || (other === "eliminated" && BARE_ELIMINATION_KINDS.has(ours));

// Accents, case, punctuation and parenthetical disambiguators don't distinguish names.
export const normalizeSurvivoRName = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// Tribe names and Episode titles are compared by spelling only: survivoR drops accents and writes
// some punctuation, "&" and capitalisation differently from the wiki, and the published data keeps
// the wiki's spelling.
const normalizeSpelling = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const isJsonRecord = Schema.is(Schema.Record(Schema.String, Schema.Json));

const jsonEquals = (left: Schema.Json, right: Schema.Json): boolean => {
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length && left.every((entry, index) => jsonEquals(entry, right[index]!))
    );
  }

  if (isJsonRecord(left) && isJsonRecord(right)) {
    const keys = Object.keys(left);

    return (
      keys.length === Object.keys(right).length &&
      keys.every((key) => key in right && jsonEquals(left[key]!, right[key]!))
    );
  }

  return left === right;
};

const sortedStrings = (values: Iterable<string>): Array<string> =>
  Array.from(values).toSorted((left, right) => left.localeCompare(right));

const uniqueSortedNumbers = (values: Iterable<number>): Array<number> =>
  Array.from(new Set(values)).toSorted((left, right) => left - right);

// An Appearance's Exits from the game through survivoR's last Episode. `stillOut` is false when a
// Return in range follows the last of them.
interface GameExits {
  readonly exits: ReadonlyArray<Exit>;
  readonly stillOut: boolean;
}

interface OurEntry {
  readonly appearance: DerivedAppearance;
  readonly castaway: Castaway;
}

// Builds this Season's findings against survivoR (#46, #69). Pure.
export const checkAgainstSurvivoR = (input: SurvivoRCheckInput): SurvivoRCheckResult => {
  const { survivor, derivedSeason, pages, castawayByAppearanceId } = input;
  const seasonSource = pages.season;
  const findings: Array<CheckFinding> = [];
  const survivorIssues: Array<SurvivoRIssue> = [];
  const overrideIssues: Array<SourceIssue> = [];

  const overrideIssue = (
    errorKind:
      | "override_conflict"
      | "override_unmatched"
      | "override_redundant"
      | "override_unused",
    pairing: SurvivorPairingSupplement,
    detail: string,
  ): SourceIssue =>
    SourceIssue.make({
      stage: "override",
      errorKind,
      page: seasonSource.page,
      revId: seasonSource.revId,
      cell: formatSupplementKey(pairing),
      detail: `${detail} (written against rev ${pairing.revision})`,
    });

  const checkedThroughEpisode =
    survivor === undefined ? 0 : Math.max(0, ...survivor.episodes.map((entry) => entry.episode));

  if (survivor === undefined || checkedThroughEpisode === 0) {
    for (const pairing of input.pairings) {
      overrideIssues.push(
        overrideIssue(
          "override_unused",
          pairing,
          `survivorPairing for wikiPageId ${pairing.wikiPageId} was never consumed: survivoR has no Episode of Season ${derivedSeason.number}`,
        ),
      );
    }

    return { checkedThroughEpisode, findings, survivorIssues, overrideIssues };
  }

  const through = checkedThroughEpisode;
  const { sha } = survivor;

  const survivorSource = (table: string, rows: Iterable<number>): SurvivoRFindingSource =>
    SurvivoRFindingSource.make({ table, sha, rows: uniqueSortedNumbers(rows) });

  const wikiSource = (source: PageSource, cell: string): WikiFindingSource =>
    WikiFindingSource.make({ page: source.page, revId: source.revId, cell });

  const addFinding = (entry: {
    readonly check: SurvivoRCheckName;
    readonly subject: AcknowledgementSubject;
    readonly fact: string;
    readonly ours: Schema.Json;
    readonly other: Schema.Json;
    readonly oursSource: WikiFindingSource;
    readonly otherSource: SurvivoRFindingSource;
  }): void => {
    findings.push(CheckFinding.make(entry));
  };

  const addSurvivorIssue = (
    errorKind: string,
    table: string,
    rows: ReadonlyArray<number>,
    detail: string,
  ): void => {
    survivorIssues.push(SurvivoRIssue.make({ errorKind, table, sha, rows: [...rows], detail }));
  };

  const castawaySubject = (castaway: Castaway): AcknowledgementSubject =>
    AcknowledgementSubject.cases.castaway.make({ wikiPageId: castaway.wikiPageId });

  const seasonSubject = AcknowledgementSubject.cases.season.make({});

  const episodeNumberById = new Map<string, number>(
    derivedSeason.episodes.map((episode) => [episode.id, episode.number] as const),
  );

  const episodeOf = (episodeId: string): number => episodeNumberById.get(episodeId) ?? 0;

  // 1. The cast roster: match by name within the Season, both ways, then apply pairings.
  const ourEntries: Array<OurEntry> = [];

  for (const appearance of derivedSeason.appearances) {
    const castaway = castawayByAppearanceId.get(appearance.id);

    if (castaway !== undefined) {
      ourEntries.push({ appearance, castaway });
    }
  }

  const survivorById = new Map(survivor.castaways.map((entry) => [entry.castawayId, entry]));
  const matchedIdByAppearanceId = new Map<string, string>();
  const matchedAppearanceIdById = new Map<string, string>();

  const matchByKey = (
    ourKey: (entry: OurEntry) => string,
    otherKey: (entry: SurvivoRCastaway) => string | null,
  ): void => {
    const oursByKey = new Map<string, Array<OurEntry>>();
    const othersByKey = new Map<string, Array<SurvivoRCastaway>>();

    for (const entry of ourEntries) {
      if (matchedIdByAppearanceId.has(entry.appearance.id)) {
        continue;
      }

      const key = ourKey(entry);
      const bucket = oursByKey.get(key) ?? [];

      bucket.push(entry);
      oursByKey.set(key, bucket);
    }

    for (const entry of survivor.castaways) {
      const key = otherKey(entry);

      if (key === null || key === "" || matchedAppearanceIdById.has(entry.castawayId)) {
        continue;
      }

      const bucket = othersByKey.get(key) ?? [];

      bucket.push(entry);
      othersByKey.set(key, bucket);
    }

    for (const [key, ours] of oursByKey) {
      const others = othersByKey.get(key);

      if (key !== "" && ours.length === 1 && others?.length === 1) {
        matchedIdByAppearanceId.set(ours[0]!.appearance.id, others[0]!.castawayId);
        matchedAppearanceIdById.set(others[0]!.castawayId, ours[0]!.appearance.id);
      }
    }
  };

  matchByKey(
    (entry) => normalizeSurvivoRName(entry.castaway.name),
    (entry) => (entry.fullName === null ? null : normalizeSurvivoRName(entry.fullName)),
  );

  matchByKey(
    (entry) => normalizeSurvivoRName(entry.appearance.billedName),
    (entry) => (entry.shortName === null ? null : normalizeSurvivoRName(entry.shortName)),
  );

  const pairedPageIds = new Set<number>();
  const pairedSurvivorIds = new Set<string>();

  for (const pairing of input.pairings) {
    if (pairedPageIds.has(pairing.wikiPageId) || pairedSurvivorIds.has(pairing.survivorId)) {
      overrideIssues.push(
        overrideIssue(
          "override_conflict",
          pairing,
          `Duplicate survivorPairing for wikiPageId ${pairing.wikiPageId} or ${pairing.survivorId}`,
        ),
      );

      continue;
    }

    pairedPageIds.add(pairing.wikiPageId);
    pairedSurvivorIds.add(pairing.survivorId);

    const ours = ourEntries.find((entry) => entry.castaway.wikiPageId === pairing.wikiPageId);
    const other = survivorById.get(pairing.survivorId);

    if (ours === undefined || other === undefined) {
      overrideIssues.push(
        overrideIssue(
          "override_unmatched",
          pairing,
          ours === undefined
            ? `survivorPairing names wikiPageId ${pairing.wikiPageId}, which is not in Season ${derivedSeason.number}'s cast`
            : `survivorPairing names ${pairing.survivorId}, which is not in survivoR's Season ${derivedSeason.number} cast`,
        ),
      );

      continue;
    }

    const nameMatchedId = matchedIdByAppearanceId.get(ours.appearance.id);
    const nameMatchedAppearanceId = matchedAppearanceIdById.get(pairing.survivorId);

    if (nameMatchedId === pairing.survivorId) {
      overrideIssues.push(
        overrideIssue(
          "override_redundant",
          pairing,
          `survivorPairing is redundant: ${ours.castaway.name} already matches ${pairing.survivorId} by name`,
        ),
      );
    } else if (nameMatchedId !== undefined || nameMatchedAppearanceId !== undefined) {
      const detail =
        nameMatchedId === undefined
          ? `${pairing.survivorId} already matches ${castawayByAppearanceId.get(nameMatchedAppearanceId ?? "")?.name ?? "another Appearance"} by name`
          : `${ours.castaway.name} already matches ${nameMatchedId} by name`;

      overrideIssues.push(
        overrideIssue("override_conflict", pairing, `survivorPairing conflicts: ${detail}`),
      );
    } else {
      matchedIdByAppearanceId.set(ours.appearance.id, pairing.survivorId);
      matchedAppearanceIdById.set(pairing.survivorId, ours.appearance.id);
    }
  }

  const nameOfSurvivorId = (castawayId: string): string => {
    const appearanceId = matchedAppearanceIdById.get(castawayId);

    const castaway =
      appearanceId === undefined ? undefined : castawayByAppearanceId.get(appearanceId);

    if (castaway !== undefined) {
      return castaway.name;
    }

    const entry = survivorById.get(castawayId);
    const name = entry?.fullName ?? entry?.shortName ?? null;

    return name === null ? `survivoR ${castawayId}` : `survivoR ${castawayId} (${name})`;
  };

  const nameOfAppearance = (appearanceId: string | null): string =>
    appearanceId === null
      ? "(unrevealed)"
      : (castawayByAppearanceId.get(appearanceId)?.name ?? `appearance ${appearanceId}`);

  const unmatchedOurs = ourEntries.filter(
    (entry) => !matchedIdByAppearanceId.has(entry.appearance.id),
  );

  const unmatchedOthers = survivor.castaways.filter(
    (entry) => !matchedAppearanceIdById.has(entry.castawayId),
  );

  if (unmatchedOurs.length > 0 || unmatchedOthers.length > 0) {
    addFinding({
      check: "survivor_roster",
      subject: seasonSubject,
      fact: "Cast members matching no castaway on the other side (pair them with a survivorPairing)",
      ours: sortedStrings(unmatchedOurs.map((entry) => entry.castaway.name)),
      other: sortedStrings(unmatchedOthers.map((entry) => nameOfSurvivorId(entry.castawayId))),
      oursSource: wikiSource(seasonSource, "cast table"),
      otherSource: survivorSource(
        "castaways",
        unmatchedOthers.map((entry) => entry.row),
      ),
    });
  }

  const matchedEntries = ourEntries.flatMap((entry) => {
    const castawayId = matchedIdByAppearanceId.get(entry.appearance.id);
    const other = castawayId === undefined ? undefined : survivorById.get(castawayId);

    return other === undefined ? [] : [{ ...entry, other }];
  });

  // 2. Identity across Seasons: each of our Castaways and its survivoR ID appear in the same
  // Seasons, among the Seasons both datasets have. A mismatch means two of our Castaways share
  // one survivoR ID somewhere, or one of ours carries two.
  const ourSeasons = new Set<number>([derivedSeason.number]);

  for (const seasonNumber of input.ledger.seasonsByNumber.keys()) {
    ourSeasons.add(seasonNumber);
  }

  const commonSeasons = survivor.coveredSeasons.filter((season) => ourSeasons.has(season));

  const survivorSeasonsById = new Map(
    survivor.castawaySeasons.map((entry) => [entry.castawayId, new Set(entry.seasons)] as const),
  );

  for (const { castaway, other } of matchedEntries) {
    const committed = input.ledger.castawaysByPageId.get(castaway.wikiPageId);

    const ours = commonSeasons.filter((season) => {
      if (season === derivedSeason.number) {
        return true;
      }

      const committedSeason = input.ledger.seasonsByNumber.get(season);

      return (
        committed !== undefined &&
        committedSeason !== undefined &&
        committedSeason.appearances.some((appearance) => appearance.castawayId === committed.id)
      );
    });

    const survivorSeasons = survivorSeasonsById.get(other.castawayId) ?? new Set<number>();
    const theirs = commonSeasons.filter((season) => survivorSeasons.has(season));

    if (!jsonEquals(ours, theirs)) {
      addFinding({
        check: "survivor_identity",
        subject: castawaySubject(castaway),
        fact: `Seasons played by ${castaway.name} vs by survivoR ${other.castawayId}`,
        ours,
        other: theirs,
        oursSource: wikiSource(
          seasonSource,
          `Castaway wikiPageId ${castaway.wikiPageId} in the published Seasons`,
        ),
        otherSource: survivorSource("castaways", [other.row]),
      });
    }
  }

  // 3. Exits: each Appearance's Exits from the game pair one-to-one, in order, with its survivoR
  // boot rows, leaving out finalist rows (#48). Later Exits from RI/EoE and Returns aren't compared.
  const eventsByAppearanceId = new Map<
    string,
    Array<{ readonly order: number; readonly exit: Exit | null }>
  >();

  for (const exit of derivedSeason.exits) {
    const bucket = eventsByAppearanceId.get(exit.appearanceId) ?? [];

    bucket.push({ order: exit.order, exit });
    eventsByAppearanceId.set(exit.appearanceId, bucket);
  }

  for (const entry of derivedSeason.returns) {
    const bucket = eventsByAppearanceId.get(entry.appearanceId) ?? [];

    bucket.push({ order: entry.order, exit: null });
    eventsByAppearanceId.set(entry.appearanceId, bucket);
  }

  const gameExitsOf = (appearanceId: string): GameExits => {
    const events = (eventsByAppearanceId.get(appearanceId) ?? []).toSorted(
      (left, right) => left.order - right.order,
    );

    const exits: Array<Exit> = [];
    let inGame = true;

    for (const event of events) {
      if (event.exit === null) {
        inGame = true;
      } else if (inGame) {
        inGame = false;

        if (episodeOf(event.exit.episodeId) <= through) {
          exits.push(event.exit);
        }
      }
    }

    const lastExit = exits[exits.length - 1];

    const returnedAfter =
      lastExit !== undefined &&
      derivedSeason.returns.some(
        (entry) =>
          entry.appearanceId === appearanceId &&
          entry.order > lastExit.order &&
          episodeOf(entry.episodeId) <= through,
      );

    return { exits, stillOut: !returnedAfter };
  };

  const bootsById = new Map<string, Array<SurvivoRBoot>>();

  for (const boot of survivor.boots) {
    const bucket = bootsById.get(boot.castawayId) ?? [];

    bucket.push(boot);
    bootsById.set(boot.castawayId, bucket);
  }

  const resolveBootKind = (boot: SurvivoRBoot): BootOutcome | undefined => {
    const outcome = lookupSurvivoRBootResult(boot.result);

    if (outcome === undefined) {
      addSurvivorIssue(
        "unknown_result",
        "boot_order",
        [boot.row],
        `Unknown boot_order result "${boot.result}" for ${nameOfSurvivorId(boot.castawayId)}; extend the result lookup`,
      );

      return undefined;
    }

    if (outcome.kind === "finalist" || boot.eliminationEvent === null) {
      return outcome;
    }

    const refined = ELIMINATION_EVENT_KINDS.get(boot.eliminationEvent);

    if (refined === undefined) {
      addSurvivorIssue(
        "unknown_event",
        "boot_order",
        [boot.row],
        `Unknown elimination vote_event "${boot.eliminationEvent}" in vote_history for this boot (${nameOfSurvivorId(boot.castawayId)}, order ${boot.order}); extend the event lookup`,
      );

      return undefined;
    }

    return refined === null ? outcome : { kind: "exit", exitKind: refined };
  };

  const exitByBootKey = new Map<string, Exit>();
  const finalDepartureOurs: Array<{ readonly name: string; readonly exit: Exit }> = [];
  const finalDepartureOthers: Array<{ readonly name: string; readonly boot: SurvivoRBoot }> = [];

  for (const { appearance, castaway, other } of matchedEntries) {
    const gameExits = gameExitsOf(appearance.id);
    const boots: Array<{ readonly boot: SurvivoRBoot; readonly exitKind: SurvivoRExitKind }> = [];
    let unreadable = false;

    for (const boot of bootsById.get(other.castawayId) ?? []) {
      if (boot.episode > through) {
        continue;
      }

      const outcome = resolveBootKind(boot);

      if (outcome === undefined) {
        unreadable = true;
      } else if (outcome.kind === "exit") {
        boots.push({ boot, exitKind: outcome.exitKind });
      }
    }

    for (let index = 0; index < Math.min(gameExits.exits.length, boots.length); index++) {
      const { boot } = boots[index]!;

      exitByBootKey.set(`${boot.castawayId}:${boot.order}`, gameExits.exits[index]!);
    }

    const lastExit = gameExits.exits[gameExits.exits.length - 1];
    const lastBoot = boots[boots.length - 1];

    if (lastExit !== undefined && gameExits.stillOut && lastBoot !== undefined) {
      finalDepartureOurs.push({ name: castaway.name, exit: lastExit });
      finalDepartureOthers.push({ name: castaway.name, boot: lastBoot.boot });
    }

    if (unreadable) {
      continue;
    }

    const ours = gameExits.exits.map((exit) => ({
      kind: exit.kind,
      episode: episodeOf(exit.episodeId),
      day: exit.day,
    }));

    const theirs = boots.map(({ boot, exitKind }) => ({
      kind: exitKind,
      episode: boot.episode,
      day: boot.day,
    }));

    const agree =
      ours.length === theirs.length &&
      ours.every((exit, index) => {
        const theirExit = theirs[index]!;

        return (
          kindsAgree(exit.kind, theirExit.kind) &&
          exit.episode === theirExit.episode &&
          exit.day === theirExit.day
        );
      });

    if (!agree) {
      addFinding({
        check: "survivor_exits",
        subject: castawaySubject(castaway),
        fact: `Exits from the game (kind, Episode, Day) for ${castaway.name}`,
        ours,
        other: theirs,
        oursSource: wikiSource(pages.votetable, `Exits of ${castaway.name}`),
        otherSource: survivorSource(
          "boot_order",
          boots.map(({ boot }) => boot.row),
        ),
      });
    }
  }

  // 4. Relative order of final departures. Departures on the same Episode and Day form one group,
  // since neither source orders a shared event reliably.
  const groupDepartures = <A>(
    entries: ReadonlyArray<{ readonly name: string } & A>,
    key: (entry: A) => string,
    order: (entry: A) => number,
  ): Array<Array<string>> => {
    const groups = new Map<string, { first: number; names: Array<string> }>();

    for (const entry of entries) {
      const groupKey = key(entry);
      const group = groups.get(groupKey) ?? { first: order(entry), names: [] };

      group.first = Math.min(group.first, order(entry));
      group.names.push(entry.name);
      groups.set(groupKey, group);
    }

    return Array.from(groups.values())
      .toSorted((left, right) => left.first - right.first)
      .map((group) => sortedStrings(group.names));
  };

  const oursOrder = groupDepartures(
    finalDepartureOurs,
    (entry) => `${episodeOf(entry.exit.episodeId)}:${entry.exit.day ?? ""}`,
    (entry) => entry.exit.order,
  );

  const othersOrder = groupDepartures(
    finalDepartureOthers,
    (entry) => `${entry.boot.episode}:${entry.boot.day ?? ""}`,
    (entry) => entry.boot.order,
  );

  if (!jsonEquals(oursOrder, othersOrder)) {
    addFinding({
      check: "survivor_departure_order",
      subject: seasonSubject,
      fact: "Relative order of final departures (same Episode and Day grouped)",
      ours: oursOrder,
      other: othersOrder,
      oursSource: wikiSource(pages.votetable, "Exit order"),
      otherSource: survivorSource(
        "boot_order",
        finalDepartureOthers.map((entry) => entry.boot.row),
      ),
    });
  }

  // 5. Each Tribal Council's multiset of (voter, target, round, nullified). survivoR has no council
  // number: a ballot belongs to the council of the Exit its boot `order` pairs with, or, when it pairs
  // with none, to the Episode's only council. An Exit without a council (a quit) leaves its ballots
  // unplaced, so they aren't blamed on another Tribe's council that Episode.
  const councilsInRange = derivedSeason.tribalCouncils.filter(
    (council) => episodeOf(council.episodeId) <= through,
  );

  const councilsByEpisode = new Map<number, Array<(typeof councilsInRange)[number]>>();

  for (const council of councilsInRange) {
    const episode = episodeOf(council.episodeId);
    const bucket = councilsByEpisode.get(episode) ?? [];

    bucket.push(council);
    councilsByEpisode.set(episode, bucket);
  }

  const bootByOrder = new Map(survivor.boots.map((boot) => [boot.order, boot] as const));

  const formatBallot = (voter: string, target: string, round: number, nullified: boolean): string =>
    `${voter} -> ${target} (round ${round})${nullified ? " [nullified]" : ""}`;

  const otherBallotsByCouncilId = new Map<
    string,
    { entries: Array<string>; rows: Array<number> }
  >();

  const unplacedByEpisode = new Map<number, { entries: Array<string>; rows: Array<number> }>();

  for (const ballot of survivor.ballots) {
    if (ballot.episode < 1 || ballot.episode > through) {
      continue;
    }

    const boot = bootByOrder.get(ballot.order);

    const exit =
      boot === undefined ? undefined : exitByBootKey.get(`${boot.castawayId}:${boot.order}`);

    const episodeCouncils = councilsByEpisode.get(ballot.episode) ?? [];

    const onlyCouncilId = episodeCouncils.length === 1 ? episodeCouncils[0]!.id : null;
    const councilId = exit === undefined ? onlyCouncilId : exit.tribalCouncilId;

    const entry = formatBallot(
      nameOfSurvivorId(ballot.voterId),
      nameOfSurvivorId(ballot.targetId),
      ballot.round,
      ballot.nullified,
    );

    const bucket =
      councilId === null
        ? (unplacedByEpisode.get(ballot.episode) ?? { entries: [], rows: [] })
        : (otherBallotsByCouncilId.get(councilId) ?? { entries: [], rows: [] });

    bucket.entries.push(entry);
    bucket.rows.push(ballot.row);

    if (councilId === null) {
      unplacedByEpisode.set(ballot.episode, bucket);
    } else {
      otherBallotsByCouncilId.set(councilId, bucket);
    }
  }

  for (const [episode, councils] of councilsByEpisode) {
    const ordered = councils.toSorted((left, right) => left.number - right.number);

    for (let index = 0; index < ordered.length; index++) {
      const council = ordered[index]!;

      const ours = sortedStrings(
        expandVotesPerTarget(council.votes).map((vote) =>
          formatBallot(
            nameOfAppearance(vote.voterId),
            nameOfAppearance(vote.targetId),
            vote.round,
            vote.nullified,
          ),
        ),
      );

      const other = otherBallotsByCouncilId.get(council.id);
      const theirs = sortedStrings(other?.entries ?? []);

      if (!jsonEquals(ours, theirs)) {
        addFinding({
          check: "survivor_council_ballots",
          subject: AcknowledgementSubject.cases.tribalCouncil.make({
            episode,
            ordinal: index + 1,
          }),
          fact: `Ballots at Tribal Council ${index + 1} of Episode ${episode}`,
          ours,
          other: theirs,
          oursSource: wikiSource(pages.votetable, `Tribal Council ${index + 1} (ep ${episode})`),
          otherSource: survivorSource("vote_history", other?.rows ?? []),
        });
      }
    }
  }

  for (const [episode, unplaced] of unplacedByEpisode) {
    addFinding({
      check: "survivor_council_ballots",
      subject: AcknowledgementSubject.cases.episode.make({ episode }),
      fact: `survivoR ballots in Episode ${episode} that match none of our Tribal Councils`,
      ours: [],
      other: sortedStrings(unplaced.entries),
      oursSource: wikiSource(pages.votetable, `Tribal Councils (ep ${episode})`),
      otherSource: survivorSource("vote_history", unplaced.rows),
    });
  }

  // 6. Season facts, Winner, finale date and Jury Votes once survivoR covers our last Episode.
  const lastEpisode = Math.max(0, ...derivedSeason.episodes.map((episode) => episode.number));
  const complete = lastEpisode > 0 && through >= lastEpisode;
  const { summary } = survivor;
  const finalTribalCouncil = derivedSeason.finalTribalCouncil;

  if (summary !== null) {
    if (summary.castSize !== null && summary.castSize !== derivedSeason.appearances.length) {
      addFinding({
        check: "survivor_cast_size",
        subject: seasonSubject,
        fact: "Cast size",
        ours: derivedSeason.appearances.length,
        other: summary.castSize,
        oursSource: wikiSource(seasonSource, "cast table rows"),
        otherSource: survivorSource("season_summary", [summary.row]),
      });
    }

    if (complete) {
      const ours =
        finalTribalCouncil === null ? null : nameOfAppearance(finalTribalCouncil.winnerId);

      const other = summary.winnerId === null ? null : nameOfSurvivorId(summary.winnerId);

      if (ours !== other) {
        addFinding({
          check: "survivor_winner",
          subject: seasonSubject,
          fact: "Winner",
          ours,
          other,
          oursSource: wikiSource(seasonSource, "cast table Finish (Sole Survivor)"),
          otherSource: survivorSource("season_summary", [summary.row]),
        });
      }
    }
  }

  // Premiere and finale dates come from survivoR's episodes table, its first and last non-Reunion
  // Episode, not from `season_summary`: at 4e571ca its `ended` holds the next Season's finale for
  // every US Season 1-41.
  const survivorEpisodesInOrder = survivor.episodes
    .filter((entry) => entry.episode >= 1)
    .toSorted((left, right) => left.episode - right.episode);

  const firstSurvivorEpisode = survivorEpisodesInOrder[0];
  const lastSurvivorEpisode = survivorEpisodesInOrder[survivorEpisodesInOrder.length - 1];

  if (
    firstSurvivorEpisode !== undefined &&
    (derivedSeason.premiereDate ?? null) !== firstSurvivorEpisode.airDate
  ) {
    addFinding({
      check: "survivor_premiere_date",
      subject: seasonSubject,
      fact: "Season premiere date",
      ours: derivedSeason.premiereDate,
      other: firstSurvivorEpisode.airDate,
      oursSource: wikiSource(seasonSource, "infobox seasonrun (premiere)"),
      otherSource: survivorSource("episodes", [firstSurvivorEpisode.row]),
    });
  }

  // Only a finished Season has a finale: while ours is airing, survivoR's last Episode is just the
  // latest to air, even once survivoR has caught up with ours. A survivoR Winner still flags.
  if (
    complete &&
    finalTribalCouncil !== null &&
    lastSurvivorEpisode !== undefined &&
    derivedSeason.finaleDate !== lastSurvivorEpisode.airDate
  ) {
    addFinding({
      check: "survivor_finale_date",
      subject: seasonSubject,
      fact: "Season finale date",
      ours: derivedSeason.finaleDate,
      other: lastSurvivorEpisode.airDate,
      oursSource: wikiSource(seasonSource, "infobox seasonrun (finale)"),
      otherSource: survivorSource("episodes", [lastSurvivorEpisode.row]),
    });
  }

  if (complete && (finalTribalCouncil !== null || survivor.juryVotes.length > 0)) {
    const ours = sortedStrings(
      (finalTribalCouncil?.juryVotes ?? []).map(
        (vote) => `${nameOfAppearance(vote.jurorId)} -> ${nameOfAppearance(vote.finalistId)}`,
      ),
    );

    const theirs = sortedStrings(
      survivor.juryVotes.map(
        (vote) => `${nameOfSurvivorId(vote.jurorId)} -> ${nameOfSurvivorId(vote.finalistId)}`,
      ),
    );

    if (!jsonEquals(ours, theirs)) {
      addFinding({
        check: "survivor_jury_votes",
        subject: seasonSubject,
        fact: "Jury Votes",
        ours,
        other: theirs,
        oursSource: wikiSource(pages.votetable, "Jury Vote"),
        otherSource: survivorSource(
          "jury_votes",
          survivor.juryVotes.map((vote) => vote.row),
        ),
      });
    }
  }

  // 7. Tribe Membership per Phase. survivoR's per-council snapshots collapse onto Phases by
  // `tribe_status`; out-of-game statuses (RI, EoE, Exile) have no Tribe.
  const otherPhases = new Map<string, { kind: PhaseKind; first: number; rank: number }>();
  const snapshotPhaseKeys: Array<{ readonly key: string; readonly index: number }> = [];

  survivor.tribeSnapshots.forEach((snapshot, index) => {
    if (snapshot.episode > through) {
      return;
    }

    const phase = lookupTribeStatus(snapshot.status);

    if (phase === undefined) {
      addSurvivorIssue(
        "unknown_tribe_status",
        "tribe_mapping",
        [snapshot.row],
        `Unknown tribe_status "${snapshot.status}"; extend the status lookup`,
      );

      return;
    }

    if (phase === null) {
      return;
    }

    const existing = otherPhases.get(phase.key);

    otherPhases.set(phase.key, {
      kind: phase.kind,
      first: Math.min(existing?.first ?? snapshot.episode, snapshot.episode),
      rank: PHASE_KIND_RANK[phase.kind],
    });
    snapshotPhaseKeys.push({ key: phase.key, index });
  });

  const otherPhaseOrder = Array.from(otherPhases.entries())
    .toSorted(
      ([leftKey, left], [rightKey, right]) =>
        left.first - right.first || left.rank - right.rank || leftKey.localeCompare(rightKey),
    )
    .map(([key, phase]) => ({ key, kind: phase.kind }));

  const ourPhases = derivedSeason.phases
    .filter((phase) => episodeOf(phase.startEpisodeId) <= through)
    .toSorted((left, right) => left.ordinal - right.ordinal);

  const ourPhaseKinds = ourPhases.map((phase) => phase.kind);
  const otherPhaseKinds = otherPhaseOrder.map((phase) => phase.kind);

  if (!jsonEquals(ourPhaseKinds, otherPhaseKinds)) {
    addFinding({
      check: "survivor_phases",
      subject: seasonSubject,
      fact: "Phases, in order (Tribe Memberships aren't compared until these agree)",
      ours: ourPhaseKinds,
      other: otherPhaseKinds,
      oursSource: wikiSource(seasonSource, "cast table Tribe columns"),
      otherSource: survivorSource(
        "tribe_mapping",
        snapshotPhaseKeys.map(({ index }) => survivor.tribeSnapshots[index]!.row),
      ),
    });
  } else {
    const phaseIndexByOtherKey = new Map(
      otherPhaseOrder.map((phase, index) => [phase.key, index] as const),
    );

    const phaseIndexById = new Map(ourPhases.map((phase, index) => [phase.id, index] as const));
    const tribeNameById = new Map(derivedSeason.tribes.map((tribe) => [tribe.id, tribe.name]));
    const phaseStartById = new Map(ourPhases.map((phase) => [phase.id, phase.startEpisodeId]));

    const otherTribesById = new Map<string, Map<number, Set<string>>>();
    const otherRowsById = new Map<string, Array<number>>();

    for (const { key, index } of snapshotPhaseKeys) {
      const snapshot = survivor.tribeSnapshots[index]!;

      // Before the merged Tribe has a name, survivoR can print "Mergatory" or, in Season 41,
      // "Merged". The Phase has started, but only a named Tribe gives a membership.
      if (key === "Merged" && (snapshot.tribe === "Mergatory" || snapshot.tribe === "Merged")) {
        continue;
      }

      // survivoR's word for a castaway on no Tribe yet (Season 10's unpicked castaways).
      if (snapshot.tribe === "None") {
        continue;
      }

      const phaseIndex = phaseIndexByOtherKey.get(key) ?? 0;
      const byPhase = otherTribesById.get(snapshot.castawayId) ?? new Map<number, Set<string>>();
      const tribes = byPhase.get(phaseIndex) ?? new Set<string>();

      tribes.add(snapshot.tribe);
      byPhase.set(phaseIndex, tribes);
      otherTribesById.set(snapshot.castawayId, byPhase);
      otherRowsById.set(snapshot.castawayId, [
        ...(otherRowsById.get(snapshot.castawayId) ?? []),
        snapshot.row,
      ]);
    }

    const toList = (byPhase: ReadonlyMap<number, ReadonlySet<string>>) =>
      Array.from(byPhase.entries())
        .toSorted(([left], [right]) => left - right)
        .map(([phaseIndex, tribes]) => ({ phase: phaseIndex + 1, tribes: sortedStrings(tribes) }));

    const normalizedList = (list: ReturnType<typeof toList>) =>
      list.map((entry) => ({
        phase: entry.phase,
        // Spacing doesn't distinguish Tribes either (Season 41's "Viakana" and "Via Kana").
        tribes: sortedStrings(
          entry.tribes.map((tribe) => normalizeSpelling(tribe).replaceAll(" ", "")),
        ),
      }));

    for (const { appearance, castaway, other } of matchedEntries) {
      const ourByPhase = new Map<number, Set<string>>();

      for (const membership of derivedSeason.tribeMemberships) {
        const phaseIndex = phaseIndexById.get(membership.phaseId);

        if (membership.appearanceId !== appearance.id || phaseIndex === undefined) {
          continue;
        }

        const startEpisodeId = membership.startEpisodeId ?? phaseStartById.get(membership.phaseId);

        if (startEpisodeId === undefined || episodeOf(startEpisodeId) > through) {
          continue;
        }

        const tribes = ourByPhase.get(phaseIndex) ?? new Set<string>();

        tribes.add(tribeNameById.get(membership.tribeId) ?? membership.tribeId);
        ourByPhase.set(phaseIndex, tribes);
      }

      const ours = toList(ourByPhase);
      const theirs = toList(otherTribesById.get(other.castawayId) ?? new Map());

      if (!jsonEquals(normalizedList(ours), normalizedList(theirs))) {
        addFinding({
          check: "survivor_tribe_memberships",
          subject: castawaySubject(castaway),
          fact: `Tribe per Phase for ${castaway.name}`,
          ours,
          other: theirs,
          oursSource: wikiSource(seasonSource, `cast row (${castaway.name}) Tribe columns`),
          otherSource: survivorSource("tribe_mapping", otherRowsById.get(other.castawayId) ?? []),
        });
      }
    }
  }

  // 8. Episodes through survivoR's last: number, title and air date.
  const ourEpisodeByNumber = new Map(
    derivedSeason.episodes.map((episode) => [episode.number, episode] as const),
  );

  const otherEpisodeByNumber = new Map(survivor.episodes.map((entry) => [entry.episode, entry]));

  const episodeNumbers = uniqueSortedNumbers([
    ...derivedSeason.episodes
      .map((episode) => episode.number)
      .filter((number) => number <= through),
    ...survivor.episodes.map((entry) => entry.episode).filter((number) => number >= 1),
  ]);

  for (const number of episodeNumbers) {
    const ourEpisode = ourEpisodeByNumber.get(number);
    const otherEpisode = otherEpisodeByNumber.get(number);

    const ours =
      ourEpisode === undefined ? null : { title: ourEpisode.title, airDate: ourEpisode.airDate };

    const theirs =
      otherEpisode === undefined
        ? null
        : { title: otherEpisode.title, airDate: otherEpisode.airDate };

    const agree =
      ours !== null &&
      theirs !== null &&
      ours.airDate === theirs.airDate &&
      (ours.title === null ? null : normalizeSpelling(ours.title)) ===
        (theirs.title === null ? null : normalizeSpelling(theirs.title));

    if (!agree) {
      addFinding({
        check: "survivor_episodes",
        subject: AcknowledgementSubject.cases.episode.make({ episode: number }),
        fact: `Episode ${number} title and air date`,
        ours,
        other: theirs,
        oursSource: wikiSource(pages.epguide, `episode ${number}`),
        otherSource: survivorSource(
          "episodes",
          otherEpisode === undefined ? [] : [otherEpisode.row],
        ),
      });
    }
  }

  // 9. Birth dates, only where both sides state one: a date we hold back (a nullField takedown)
  // must never reach a finding or the report.
  for (const { castaway, other } of matchedEntries) {
    if (castaway.birthDate === null || other.birthDate === null) {
      continue;
    }

    if (castaway.birthDate !== other.birthDate) {
      const fact = input.castawayFactsByPageId.get(castaway.wikiPageId);

      addFinding({
        check: "survivor_birth_date",
        subject: castawaySubject(castaway),
        fact: `Birth date of ${castaway.name}`,
        ours: castaway.birthDate,
        other: other.birthDate,
        oursSource:
          fact === undefined
            ? wikiSource(seasonSource, `castaway ${castaway.name} birth date`)
            : wikiSource({ page: fact.name, revId: fact.revId }, "infobox birthdate"),
        otherSource: survivorSource(
          "castaway_details",
          other.detailsRow === null ? [] : [other.detailsRow],
        ),
      });
    }
  }

  return { checkedThroughEpisode, findings, survivorIssues, overrideIssues };
};
