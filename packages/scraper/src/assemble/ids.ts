import {
  Appearance,
  type AppearanceId,
  Castaway,
  type CastawayId,
  Episode,
  type EpisodeId,
  Exit,
  type ExitId,
  FinalTribalCouncil,
  JuryVote,
  type JuryVoteId,
  Phase,
  type PhaseId,
  Return,
  type ReturnId,
  SeasonDataset,
  TribalCouncil,
  type TribalCouncilId,
  Tribe,
  type TribeId,
  TribeMembership,
  type TribeMembershipId,
  Vote,
  type VoteId,
} from "@outwit/domain";
import { Effect } from "effect";
import type { PageSource } from "../extract/schema.ts";
import type { IdLedger } from "../ledger.ts";
import { AssembledSeason, SourceIssue } from "./schema.ts";

export interface MatchSeasonIdsInput {
  readonly assembled: AssembledSeason;
  readonly seasonSource: PageSource;
  readonly ledger: IdLedger;
  // Castaways minted by earlier Seasons in the same build run, so Returnees across two
  // newly-built Seasons share one CastawayId without affecting the committed-ledger
  // deleted-and-recreated wikiPageId check.
  readonly runCastawaysByPageId?: ReadonlyMap<number, Castaway> | undefined;
}

const NULL_VOTER_KEY = "__unrevealed_voter__";

export const CASTAWAY_PAGE_ID_CHANGED = "castaway_page_id_changed";

const remapId = <Id extends string>(map: ReadonlyMap<Id, Id>, id: Id): Id => map.get(id) ?? id;

const computeOrderedOrdinals = <T>(
  items: ReadonlyArray<T>,
  getGroupKey: (item: T) => string,
  getOrder: (item: T) => number,
): ReadonlyArray<number> => {
  const groups = new Map<string, Array<{ readonly index: number; readonly order: number }>>();

  for (let index = 0; index < items.length; index++) {
    const item = items[index];

    if (item === undefined) {
      continue;
    }

    const key = getGroupKey(item);
    const entry = { index, order: getOrder(item) };
    const existing = groups.get(key);

    if (existing === undefined) {
      groups.set(key, [entry]);
    } else {
      existing.push(entry);
    }
  }

  const ordinals = Array.from({ length: items.length }, () => 1);

  for (const entries of groups.values()) {
    entries.sort((a, b) => a.order - b.order || a.index - b.index);

    for (let rank = 0; rank < entries.length; rank++) {
      const entry = entries[rank];

      if (entry !== undefined) {
        ordinals[entry.index] = rank + 1;
      }
    }
  }

  return ordinals;
};

const membershipSortOrder = (
  startEpisodeId: EpisodeId | null,
  episodeNumberById: ReadonlyMap<EpisodeId, number>,
): number => {
  if (startEpisodeId === null) {
    return 0;
  }

  return episodeNumberById.get(startEpisodeId) ?? Number.MAX_SAFE_INTEGER;
};

// Reconciles an assembled Season's freshly minted IDs against the committed ID ledger (ADR 0007):
// reuses every matched entity's ID, keeps freshly minted IDs for new entities, and fails if a
// published Season loses a known wikiPageId while gaining an unknown one.
export const matchSeasonIds = Effect.fn("Assemble.matchSeasonIds")(function* (
  input: MatchSeasonIdsInput,
): Effect.fn.Return<AssembledSeason, ReadonlyArray<SourceIssue>> {
  const { assembled, seasonSource, ledger, runCastawaysByPageId } = input;
  const { castaways, season, notices } = assembled;
  const existingSeason = ledger.seasonsByNumber.get(season.number);

  // Page IDs survive moves but not delete-and-recreate (ADR 0007). Catch a swapped pageId on a
  // published Season so it is fixed with a reviewed edit of the Castaway's committed wikiPageId
  // rather than silently minting a new Castaway ID.
  if (existingSeason !== undefined) {
    const ledgerCastawayById = new Map<CastawayId, Castaway>();

    for (const castaway of ledger.castawaysByPageId.values()) {
      ledgerCastawayById.set(castaway.id, castaway);
    }

    const newPageIds = new Set(castaways.map((castaway) => castaway.wikiPageId));
    const lostKnown: Array<Castaway> = [];

    for (const appearance of existingSeason.appearances) {
      const existingCastaway = ledgerCastawayById.get(appearance.castawayId);

      if (existingCastaway !== undefined && !newPageIds.has(existingCastaway.wikiPageId)) {
        lostKnown.push(existingCastaway);
      }
    }

    const gainedUnknown = castaways.filter(
      (castaway) => !ledger.castawaysByPageId.has(castaway.wikiPageId),
    );

    if (lostKnown.length > 0 && gainedUnknown.length > 0) {
      const lostSummary = lostKnown
        .toSorted((a, b) => a.wikiPageId - b.wikiPageId)
        .map((c) => `${c.wikiPageId} ("${c.name}", ${c.id})`)
        .join(", ");

      const gainedSummary = gainedUnknown
        .toSorted((a, b) => a.wikiPageId - b.wikiPageId)
        .map((c) => `${c.wikiPageId} ("${c.name}")`)
        .join(", ");

      return yield* Effect.fail([
        SourceIssue.make({
          stage: "id_match",
          errorKind: CASTAWAY_PAGE_ID_CHANGED,
          page: seasonSource.page,
          revId: seasonSource.revId,
          cell: "cast table",
          detail: `Published Season ${season.number} cast lost known wikiPageId(s) [${lostSummary}] and gained unknown wikiPageId(s) [${gainedSummary}]. If a wiki page was deleted and recreated, fix this with a reviewed edit of the Castaway's committed wikiPageId in data/castaways.json so the Castaway keeps its ID.`,
        }),
      ]);
    }
  }

  // 1. Castaway — matched by wikiPageId (keeps newly scraped name/birthDate).
  const castawayIdMap = new Map<CastawayId, CastawayId>();
  const matchedCastaways: Array<Castaway> = [];

  for (const castaway of castaways) {
    const existing =
      ledger.castawaysByPageId.get(castaway.wikiPageId) ??
      runCastawaysByPageId?.get(castaway.wikiPageId);

    const matchedId = existing !== undefined ? existing.id : castaway.id;

    castawayIdMap.set(castaway.id, matchedId);
    matchedCastaways.push(
      Castaway.make({
        id: matchedId,
        name: castaway.name,
        birthDate: castaway.birthDate,
        wikiPageId: castaway.wikiPageId,
      }),
    );
  }

  // 2. Season — matched by number.
  const matchedSeasonId = existingSeason !== undefined ? existingSeason.id : season.id;

  // 3. Episode — matched by (Season, number).
  const existingEpisodeIdByNumber = new Map<number, EpisodeId>();
  const existingEpisodeNumberById = new Map<EpisodeId, number>();

  for (const episode of existingSeason?.episodes ?? []) {
    existingEpisodeIdByNumber.set(episode.number, episode.id);
    existingEpisodeNumberById.set(episode.id, episode.number);
  }

  const episodeIdMap = new Map<EpisodeId, EpisodeId>();
  const matchedEpisodeNumberById = new Map<EpisodeId, number>();
  const matchedEpisodes: Array<Episode> = [];

  for (const episode of season.episodes) {
    const matchedId = existingEpisodeIdByNumber.get(episode.number) ?? episode.id;

    episodeIdMap.set(episode.id, matchedId);
    matchedEpisodeNumberById.set(matchedId, episode.number);
    matchedEpisodes.push(
      Episode.make({
        id: matchedId,
        number: episode.number,
        kind: episode.kind,
        title: episode.title,
        airDate: episode.airDate,
      }),
    );
  }

  // 4. Tribe — matched by (Season, name).
  const existingTribeIdByName = new Map<string, TribeId>();

  for (const tribe of existingSeason?.tribes ?? []) {
    existingTribeIdByName.set(tribe.name, tribe.id);
  }

  const tribeIdMap = new Map<TribeId, TribeId>();
  const matchedTribes: Array<Tribe> = [];

  for (const tribe of season.tribes) {
    const matchedId = existingTribeIdByName.get(tribe.name) ?? tribe.id;

    tribeIdMap.set(tribe.id, matchedId);
    matchedTribes.push(
      Tribe.make({
        id: matchedId,
        name: tribe.name,
        color: tribe.color,
      }),
    );
  }

  // 5. Phase — matched by (Season, ordinal).
  const existingPhaseIdByOrdinal = new Map<number, PhaseId>();

  for (const phase of existingSeason?.phases ?? []) {
    existingPhaseIdByOrdinal.set(phase.ordinal, phase.id);
  }

  const phaseIdMap = new Map<PhaseId, PhaseId>();
  const matchedPhases: Array<Phase> = [];

  for (const phase of season.phases) {
    const matchedId = existingPhaseIdByOrdinal.get(phase.ordinal) ?? phase.id;

    phaseIdMap.set(phase.id, matchedId);
    matchedPhases.push(
      Phase.make({
        id: matchedId,
        ordinal: phase.ordinal,
        kind: phase.kind,
        startEpisodeId: remapId(episodeIdMap, phase.startEpisodeId),
      }),
    );
  }

  // 6. Appearance — matched by (Season, Castaway).
  const existingAppearanceIdByCastawayId = new Map<CastawayId, AppearanceId>();

  for (const appearance of existingSeason?.appearances ?? []) {
    existingAppearanceIdByCastawayId.set(appearance.castawayId, appearance.id);
  }

  const appearanceIdMap = new Map<AppearanceId, AppearanceId>();
  const matchedAppearances: Array<Appearance> = [];

  for (const appearance of season.appearances) {
    const matchedCastawayId = remapId(castawayIdMap, appearance.castawayId);
    const matchedId = existingAppearanceIdByCastawayId.get(matchedCastawayId) ?? appearance.id;

    appearanceIdMap.set(appearance.id, matchedId);
    matchedAppearances.push(
      Appearance.make({
        id: matchedId,
        castawayId: matchedCastawayId,
        billedName: appearance.billedName,
        age: appearance.age,
        hometown: appearance.hometown,
        occupation: appearance.occupation,
      }),
    );
  }

  // 7. Tribe Membership — matched by (Appearance, Phase), using per-pair ordinal ordering so
  // mid-phase moves within the same (Appearance, Phase) never collide on one ID.
  const existingMemberships = existingSeason?.tribeMemberships ?? [];

  const existingMembershipOrdinals = computeOrderedOrdinals(
    existingMemberships,
    (m) => `${m.appearanceId}\0${m.phaseId}`,
    (m) => membershipSortOrder(m.startEpisodeId, existingEpisodeNumberById),
  );

  const existingMembershipIdByKey = new Map<string, TribeMembershipId>();

  for (let i = 0; i < existingMemberships.length; i++) {
    const membership = existingMemberships[i];

    if (membership !== undefined) {
      const ordinal = existingMembershipOrdinals[i] ?? 1;

      existingMembershipIdByKey.set(
        `${membership.appearanceId}\0${membership.phaseId}\0${ordinal}`,
        membership.id,
      );
    }
  }

  const remappedMembershipRefs = season.tribeMemberships.map((membership) => ({
    membership,
    appearanceId: remapId(appearanceIdMap, membership.appearanceId),
    phaseId: remapId(phaseIdMap, membership.phaseId),
    tribeId: remapId(tribeIdMap, membership.tribeId),
    startEpisodeId:
      membership.startEpisodeId === null ? null : remapId(episodeIdMap, membership.startEpisodeId),
  }));

  const newMembershipOrdinals = computeOrderedOrdinals(
    remappedMembershipRefs,
    (m) => `${m.appearanceId}\0${m.phaseId}`,
    (m) => membershipSortOrder(m.startEpisodeId, matchedEpisodeNumberById),
  );

  const matchedTribeMemberships: Array<TribeMembership> = [];

  for (let i = 0; i < remappedMembershipRefs.length; i++) {
    const entry = remappedMembershipRefs[i];

    if (entry === undefined) {
      continue;
    }

    const ordinal = newMembershipOrdinals[i] ?? 1;

    const matchedId =
      existingMembershipIdByKey.get(`${entry.appearanceId}\0${entry.phaseId}\0${ordinal}`) ??
      entry.membership.id;

    matchedTribeMemberships.push(
      TribeMembership.make({
        id: matchedId,
        appearanceId: entry.appearanceId,
        phaseId: entry.phaseId,
        tribeId: entry.tribeId,
        startEpisodeId: entry.startEpisodeId,
      }),
    );
  }

  // 8. Tribal Council — matched by (Episode, ordinal within that Episode).
  // 9. Vote — matched by (Tribal Council, round, voter, ordinal of voter's ballot in that round).
  const existingCouncils = existingSeason?.tribalCouncils ?? [];

  const existingCouncilOrdinals = computeOrderedOrdinals(
    existingCouncils,
    (council) => council.episodeId,
    (council) => council.number,
  );

  const existingCouncilByKey = new Map<string, TribalCouncil>();

  for (let i = 0; i < existingCouncils.length; i++) {
    const council = existingCouncils[i];

    if (council !== undefined) {
      const ordinal = existingCouncilOrdinals[i] ?? 1;

      existingCouncilByKey.set(`${council.episodeId}\0${ordinal}`, council);
    }
  }

  const remappedCouncilRefs = season.tribalCouncils.map((council) => ({
    council,
    episodeId: remapId(episodeIdMap, council.episodeId),
  }));

  const newCouncilOrdinals = computeOrderedOrdinals(
    remappedCouncilRefs,
    (entry) => entry.episodeId,
    (entry) => entry.council.number,
  );

  const councilIdMap = new Map<TribalCouncilId, TribalCouncilId>();
  const matchedTribalCouncils: Array<TribalCouncil> = [];

  for (let i = 0; i < remappedCouncilRefs.length; i++) {
    const entry = remappedCouncilRefs[i];

    if (entry === undefined) {
      continue;
    }

    const ordinal = newCouncilOrdinals[i] ?? 1;
    const existingCouncil = existingCouncilByKey.get(`${entry.episodeId}\0${ordinal}`);
    const matchedCouncilId = existingCouncil !== undefined ? existingCouncil.id : entry.council.id;

    councilIdMap.set(entry.council.id, matchedCouncilId);

    const existingVoteIdByKey = new Map<string, VoteId>();
    const existingVoteCounts = new Map<string, number>();

    for (const vote of existingCouncil?.votes ?? []) {
      const voterKey = vote.voterId ?? NULL_VOTER_KEY;
      const bucketKey = `${vote.round}\0${voterKey}`;
      const ballotOrdinal = (existingVoteCounts.get(bucketKey) ?? 0) + 1;

      existingVoteCounts.set(bucketKey, ballotOrdinal);
      existingVoteIdByKey.set(`${bucketKey}\0${ballotOrdinal}`, vote.id);
    }

    const newVoteCounts = new Map<string, number>();
    const matchedVotes: Array<Vote> = [];

    for (const vote of entry.council.votes) {
      const matchedVoterId = vote.voterId === null ? null : remapId(appearanceIdMap, vote.voterId);

      const voterKey = matchedVoterId ?? NULL_VOTER_KEY;
      const bucketKey = `${vote.round}\0${voterKey}`;
      const ballotOrdinal = (newVoteCounts.get(bucketKey) ?? 0) + 1;

      newVoteCounts.set(bucketKey, ballotOrdinal);

      const matchedVoteId = existingVoteIdByKey.get(`${bucketKey}\0${ballotOrdinal}`) ?? vote.id;

      matchedVotes.push(
        Vote.make({
          id: matchedVoteId,
          round: vote.round,
          voterId: matchedVoterId,
          targetIds: vote.targetIds.map((targetId) => remapId(appearanceIdMap, targetId)),
          nullified: vote.nullified,
        }),
      );
    }

    matchedTribalCouncils.push(
      TribalCouncil.make({
        id: matchedCouncilId,
        number: entry.council.number,
        episodeId: entry.episodeId,
        day: entry.council.day,
        tribeIds: entry.council.tribeIds.map((tribeId) => remapId(tribeIdMap, tribeId)),
        votes: matchedVotes,
      }),
    );
  }

  // 10. Exit — matched by (Appearance, ordinal among that Appearance's Exits).
  const existingExits = existingSeason?.exits ?? [];

  const existingExitOrdinals = computeOrderedOrdinals(
    existingExits,
    (exit) => exit.appearanceId,
    (exit) => exit.order,
  );

  const existingExitIdByKey = new Map<string, ExitId>();

  for (let i = 0; i < existingExits.length; i++) {
    const exit = existingExits[i];

    if (exit !== undefined) {
      const ordinal = existingExitOrdinals[i] ?? 1;

      existingExitIdByKey.set(`${exit.appearanceId}\0${ordinal}`, exit.id);
    }
  }

  const remappedExitRefs = season.exits.map((exit) => ({
    exit,
    appearanceId: remapId(appearanceIdMap, exit.appearanceId),
  }));

  const newExitOrdinals = computeOrderedOrdinals(
    remappedExitRefs,
    (entry) => entry.appearanceId,
    (entry) => entry.exit.order,
  );

  const matchedExits: Array<Exit> = [];

  for (let i = 0; i < remappedExitRefs.length; i++) {
    const entry = remappedExitRefs[i];

    if (entry === undefined) {
      continue;
    }

    const ordinal = newExitOrdinals[i] ?? 1;
    const matchedId = existingExitIdByKey.get(`${entry.appearanceId}\0${ordinal}`) ?? entry.exit.id;

    matchedExits.push(
      Exit.make({
        id: matchedId,
        appearanceId: entry.appearanceId,
        order: entry.exit.order,
        kind: entry.exit.kind,
        episodeId: remapId(episodeIdMap, entry.exit.episodeId),
        day: entry.exit.day,
        tribalCouncilId:
          entry.exit.tribalCouncilId === null
            ? null
            : remapId(councilIdMap, entry.exit.tribalCouncilId),
      }),
    );
  }

  // 11. Return — matched by (Appearance, ordinal among that Appearance's Returns).
  const existingReturns = existingSeason?.returns ?? [];

  const existingReturnOrdinals = computeOrderedOrdinals(
    existingReturns,
    (entry) => entry.appearanceId,
    (entry) => entry.order,
  );

  const existingReturnIdByKey = new Map<string, ReturnId>();

  for (let i = 0; i < existingReturns.length; i++) {
    const entry = existingReturns[i];

    if (entry !== undefined) {
      const ordinal = existingReturnOrdinals[i] ?? 1;

      existingReturnIdByKey.set(`${entry.appearanceId}\0${ordinal}`, entry.id);
    }
  }

  const remappedReturnRefs = season.returns.map((entry) => ({
    entry,
    appearanceId: remapId(appearanceIdMap, entry.appearanceId),
  }));

  const newReturnOrdinals = computeOrderedOrdinals(
    remappedReturnRefs,
    (item) => item.appearanceId,
    (item) => item.entry.order,
  );

  const matchedReturns: Array<Return> = [];

  for (let i = 0; i < remappedReturnRefs.length; i++) {
    const item = remappedReturnRefs[i];

    if (item === undefined) {
      continue;
    }

    const ordinal = newReturnOrdinals[i] ?? 1;

    const matchedId =
      existingReturnIdByKey.get(`${item.appearanceId}\0${ordinal}`) ?? item.entry.id;

    matchedReturns.push(
      Return.make({
        id: matchedId,
        appearanceId: item.appearanceId,
        order: item.entry.order,
        kind: item.entry.kind,
        episodeId: remapId(episodeIdMap, item.entry.episodeId),
        day: item.entry.day,
      }),
    );
  }

  // 12. Final Tribal Council — matched by (Season).
  // 13. Jury Vote — matched by (Juror).
  let matchedFinalTribalCouncil: FinalTribalCouncil | null = null;

  if (season.finalTribalCouncil !== null) {
    const ftc = season.finalTribalCouncil;
    const existingFtc = existingSeason?.finalTribalCouncil ?? null;
    const matchedFtcId = existingFtc !== null ? existingFtc.id : ftc.id;

    const existingJuryVoteIdByJuror = new Map<AppearanceId, JuryVoteId>();

    for (const juryVote of existingFtc?.juryVotes ?? []) {
      existingJuryVoteIdByJuror.set(juryVote.jurorId, juryVote.id);
    }

    const matchedJuryVotes = ftc.juryVotes.map((juryVote) => {
      const matchedJurorId = remapId(appearanceIdMap, juryVote.jurorId);
      const matchedFinalistId = remapId(appearanceIdMap, juryVote.finalistId);
      const matchedId = existingJuryVoteIdByJuror.get(matchedJurorId) ?? juryVote.id;

      return JuryVote.make({
        id: matchedId,
        jurorId: matchedJurorId,
        finalistId: matchedFinalistId,
      });
    });

    matchedFinalTribalCouncil = FinalTribalCouncil.make({
      id: matchedFtcId,
      episodeId: remapId(episodeIdMap, ftc.episodeId),
      day: ftc.day,
      winnerId: remapId(appearanceIdMap, ftc.winnerId),
      juryVotes: matchedJuryVotes,
    });
  }

  const matchedSeason = SeasonDataset.make({
    id: matchedSeasonId,
    number: season.number,
    title: season.title,
    location: season.location,
    filmingStart: season.filmingStart,
    filmingEnd: season.filmingEnd,
    premiereDate: season.premiereDate,
    finaleDate: season.finaleDate,
    dayCount: season.dayCount,
    episodes: matchedEpisodes,
    tribes: matchedTribes,
    phases: matchedPhases,
    appearances: matchedAppearances,
    tribeMemberships: matchedTribeMemberships,
    tribalCouncils: matchedTribalCouncils,
    exits: matchedExits,
    returns: matchedReturns,
    finalTribalCouncil: matchedFinalTribalCouncil,
  });

  return AssembledSeason.make({
    castaways: matchedCastaways,
    season: matchedSeason,
    notices,
  });
});
