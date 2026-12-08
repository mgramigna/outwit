import { Season } from "@outwit/domain";
import { Context, Effect, Layer, type Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { persistenceError, type PersistenceError } from "../persistence.ts";

export interface SeasonRepositoryInterface {
  readonly findById: (id: string) => Effect.Effect<Option.Option<Season>, PersistenceError>;
}

export class SeasonRepository extends Context.Service<
  SeasonRepository,
  SeasonRepositoryInterface
>()("@outwit/api/SeasonRepository") {}

const SEASON_COLUMNS = `
  id,
  number,
  title,
  location,
  filming_start AS filmingStart,
  filming_end AS filmingEnd,
  premiere_date AS premiereDate,
  finale_date AS finaleDate,
  day_count AS dayCount
`;

export const SeasonRepositoryLive = Layer.effect(
  SeasonRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const findSeasonById = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Season,
      execute: (id) => sql`SELECT ${sql.literal(SEASON_COLUMNS)} FROM season WHERE id = ${id}`,
    });

    const findById = Effect.fn("SeasonRepository.findById")(function* (id: string) {
      return yield* findSeasonById(id).pipe(persistenceError("SeasonRepository.findById"));
    });

    return SeasonRepository.of({ findById });
  }),
);
