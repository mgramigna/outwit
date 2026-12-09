import {
  AppearanceId,
  CastawayId,
  EpisodeId,
  PhaseId,
  PhaseKind,
  PositiveInt,
  SeasonId,
  TribeId,
  TribeMembershipId,
} from "@outwit/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { persistenceError, type PersistenceError } from "../persistence.ts";
import { AppearanceSummary, EpisodeSummary, TribeSummary } from "../summaries.ts";
import { PhaseDetail, PhaseTribeMembership, type PhasesCursorKey } from "./api.ts";

export interface PhaseListQuery {
  readonly seasonId: SeasonId;
  readonly limit: number;
  readonly after?: PhasesCursorKey | undefined;
}

export interface PhaseRepositoryInterface {
  readonly listBySeason: (
    query: PhaseListQuery,
  ) => Effect.Effect<Option.Option<ReadonlyArray<PhaseDetail>>, PersistenceError>;
}

export class PhaseRepository extends Context.Service<PhaseRepository, PhaseRepositoryInterface>()(
  "@outwit/api/PhaseRepository",
) {}

const SeasonIdRow = Schema.Struct({
  id: SeasonId,
});

const PhaseListRequest = Schema.Struct({
  seasonId: SeasonId,
  limit: PositiveInt,
  after: Schema.optional(Schema.Tuple([PositiveInt, Schema.NonEmptyString])),
});

const PhaseRow = Schema.Struct({
  id: PhaseId,
  sequence: PositiveInt,
  kind: PhaseKind,
  startDay: Schema.NullOr(PositiveInt),
  startEpisodeId: EpisodeId,
  startEpisodeNumber: PositiveInt,
  startEpisodeTitle: Schema.NullOr(Schema.String),
});

const MembershipRow = Schema.Struct({
  id: TribeMembershipId,
  phaseId: PhaseId,
  appearanceId: AppearanceId,
  appearanceCastawayId: CastawayId,
  appearanceBilledName: Schema.String,
  tribeId: TribeId,
  tribeName: Schema.String,
  startEpisodeId: Schema.NullOr(EpisodeId),
  startEpisodeNumber: Schema.NullOr(PositiveInt),
  startEpisodeTitle: Schema.NullOr(Schema.String),
  startDay: Schema.NullOr(PositiveInt),
});

interface MembershipRow extends Schema.Schema.Type<typeof MembershipRow> {}

const toPhaseTribeMembership = (row: MembershipRow): PhaseTribeMembership =>
  PhaseTribeMembership.make({
    id: row.id,
    appearance: AppearanceSummary.make({
      id: row.appearanceId,
      castawayId: row.appearanceCastawayId,
      billedName: row.appearanceBilledName,
    }),
    tribe: TribeSummary.make({
      id: row.tribeId,
      name: row.tribeName,
    }),
    startEpisode:
      row.startEpisodeId !== null && row.startEpisodeNumber !== null
        ? EpisodeSummary.make({
            id: row.startEpisodeId,
            number: row.startEpisodeNumber,
            title: row.startEpisodeTitle,
          })
        : null,
    startDay: row.startDay,
  });

const groupMembershipsByPhase = (
  rows: ReadonlyArray<MembershipRow>,
): ReadonlyMap<PhaseId, ReadonlyArray<PhaseTribeMembership>> => {
  const byPhase = new Map<PhaseId, Array<PhaseTribeMembership>>();

  for (const row of rows) {
    const existing = byPhase.get(row.phaseId);
    const membership = toPhaseTribeMembership(row);

    if (existing !== undefined) {
      existing.push(membership);
    } else {
      byPhase.set(row.phaseId, [membership]);
    }
  }

  return byPhase;
};

export const PhaseRepositoryLive = Layer.effect(
  PhaseRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const findSeasonExists = SqlSchema.findOneOption({
      Request: SeasonId,
      Result: SeasonIdRow,
      execute: (id) => sql`SELECT id FROM season WHERE id = ${id}`,
    });

    // Ordered by (ordinal, id), backed by phase(season_id, ordinal) UNIQUE.
    const listPhases = SqlSchema.findAll({
      Request: PhaseListRequest,
      Result: PhaseRow,
      execute: ({ after, limit, seasonId }) => {
        const filters = [sql`p.season_id = ${seasonId}`];

        if (after !== undefined) {
          const [afterSequence, afterId] = after;

          filters.push(sql`(p.ordinal, p.id) > (${afterSequence}, ${afterId})`);
        }

        return sql`
          SELECT
            p.id,
            p.ordinal AS sequence,
            p.kind,
            p.start_day AS startDay,
            e.id AS startEpisodeId,
            e.number AS startEpisodeNumber,
            e.title AS startEpisodeTitle
          FROM phase p
          JOIN episode e ON e.id = p.start_episode_id
          WHERE ${sql.and(filters)}
          ORDER BY p.ordinal, p.id
          LIMIT ${limit}
        `;
      },
    });

    // One season_id-filtered child query, ordered by (tribe name, billedName, id), grouped in TS.
    const listMemberships = SqlSchema.findAll({
      Request: SeasonId,
      Result: MembershipRow,
      execute: (seasonId) =>
        sql`
          SELECT
            tm.id,
            tm.phase_id AS phaseId,
            a.id AS appearanceId,
            a.castaway_id AS appearanceCastawayId,
            a.billed_name AS appearanceBilledName,
            t.id AS tribeId,
            t.name AS tribeName,
            se.id AS startEpisodeId,
            se.number AS startEpisodeNumber,
            se.title AS startEpisodeTitle,
            tm.start_day AS startDay
          FROM tribe_membership tm
          JOIN appearance a ON a.id = tm.appearance_id
          JOIN tribe t ON t.id = tm.tribe_id
          LEFT JOIN episode se ON se.id = tm.start_episode_id
          WHERE tm.season_id = ${seasonId}
          ORDER BY t.name, a.billed_name, tm.id
        `,
    });

    const listBySeason = Effect.fn("PhaseRepository.listBySeason")(function* (
      query: PhaseListQuery,
    ) {
      const [season, phases, memberships] = yield* Effect.all(
        [findSeasonExists(query.seasonId), listPhases(query), listMemberships(query.seasonId)],
        { concurrency: "unbounded" },
      ).pipe(persistenceError("PhaseRepository.listBySeason"));

      return Option.map(season, () => {
        const membershipsByPhase = groupMembershipsByPhase(memberships);

        return phases.map((phase) =>
          PhaseDetail.make({
            id: phase.id,
            sequence: phase.sequence,
            kind: phase.kind,
            startEpisode: EpisodeSummary.make({
              id: phase.startEpisodeId,
              number: phase.startEpisodeNumber,
              title: phase.startEpisodeTitle,
            }),
            startDay: phase.startDay,
            tribeMemberships: membershipsByPhase.get(phase.id) ?? [],
          }),
        );
      });
    });

    return PhaseRepository.of({ listBySeason });
  }),
);
