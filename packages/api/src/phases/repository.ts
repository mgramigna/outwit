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
import { Array as Arr, Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema, type Statement } from "effect/sql";
import type { ListWindow } from "../http/pagination.ts";
import { keyset, persistenceError, type PersistenceError, SortOrder } from "../persistence.ts";
import { AppearanceSummary, EpisodeSummary, TribeSummary } from "../summaries.ts";
import { PhaseDetail, PhaseTribeMembership, type PhasesCursorKey } from "./api.ts";

export interface PhaseListQuery extends ListWindow<PhasesCursorKey> {
  readonly seasonId: SeasonId;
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
  order: SortOrder,
  after: Schema.optional(Schema.Tuple([PositiveInt, Schema.NonEmptyString])),
});

const PhaseRow = Schema.Struct({
  id: PhaseId,
  sequence: PositiveInt,
  kind: PhaseKind,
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
  });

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
      execute: ({ after, limit, order, seasonId }) => {
        const page = keyset(sql, ["p.ordinal", "p.id"], order);
        const filters: Array<Statement.Fragment> = [sql`p.season_id = ${seasonId}`];

        if (after !== undefined) {
          filters.push(page.after(after));
        }

        return sql`
          SELECT
            p.id,
            p.ordinal AS sequence,
            p.kind,
            e.id AS startEpisodeId,
            e.number AS startEpisodeNumber,
            e.title AS startEpisodeTitle
          FROM phase p
          JOIN episode e ON e.id = p.start_episode_id
          WHERE ${sql.and(filters)}
          ORDER BY ${page.orderBy}
          LIMIT ${limit}
        `;
      },
    });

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
            se.title AS startEpisodeTitle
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
        const membershipsByPhase = Arr.groupBy(memberships, (row) => row.phaseId);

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
            tribeMemberships: (membershipsByPhase[phase.id] ?? []).map(toPhaseTribeMembership),
          }),
        );
      });
    });

    return PhaseRepository.of({ listBySeason });
  }),
);
