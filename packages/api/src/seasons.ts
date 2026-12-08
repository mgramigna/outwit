import { Season } from "@outwit/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

export const SeasonDetail = Season.pipe(
  Schema.fieldsAssign({
    winner: Schema.Null,
  }),
).annotate({ identifier: "SeasonDetail" });

export interface SeasonDetail extends Schema.Schema.Type<typeof SeasonDetail> {}

const SeasonRows = Schema.Array(Season);

export class SeasonReadError extends Schema.TaggedError<
  SeasonReadError,
  { readonly brand: unique symbol }
>()("SeasonReadError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

export interface SeasonsService {
  readonly findById: (id: string) => Effect.Effect<Option.Option<SeasonDetail>, SeasonReadError>;
}

export class Seasons extends Context.Service<Seasons, SeasonsService>()("@outwit/api/Seasons") {}

export const SeasonsLive = Layer.effect(
  Seasons,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const findById = Effect.fn("Seasons.findById")(
      function* (id: string) {
        const rows = yield* sql`
          SELECT
            id,
            number,
            title,
            location,
            filming_start AS filmingStart,
            filming_end AS filmingEnd,
            premiere_date AS premiereDate,
            finale_date AS finaleDate,
            day_count AS dayCount
          FROM season
          WHERE id = ${id}
        `;

        const decoded = yield* Schema.decodeUnknownEffect(SeasonRows)(rows);

        return Option.fromNullishOr(decoded[0]).pipe(
          Option.map((season) => SeasonDetail.make({ ...season, winner: null })),
        );
      },
      Effect.mapError((cause) => new SeasonReadError({ operation: "Seasons.findById", cause })),
    );

    return Seasons.of({ findById });
  }),
);
