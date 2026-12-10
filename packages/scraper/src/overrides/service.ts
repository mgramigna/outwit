import { Context, Effect, FileSystem, Layer, Option, Path, Result } from "effect";
import { ScraperConfig } from "../config.ts";
import { OverrideDecodeError, OverrideIoError } from "../errors.ts";
import { decodeSeasonOverridesJson, type SeasonOverrides } from "./schema.ts";

export interface OverridesInterface {
  readonly seasonPath: (season: number) => string;
  readonly readSeason: (
    season: number,
  ) => Effect.Effect<Option.Option<SeasonOverrides>, OverrideDecodeError | OverrideIoError>;
}

export class Overrides extends Context.Service<Overrides, OverridesInterface>()(
  "@outwit/scraper/Overrides",
) {}

export const OverridesLive = Layer.effect(
  Overrides,
  Effect.gen(function* () {
    const config = yield* ScraperConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const seasonPath = (season: number): string => path.join(config.overridesDir, `${season}.json`);

    const readSeason = Effect.fn("Overrides.readSeason")(function* (
      season: number,
    ): Effect.fn.Return<Option.Option<SeasonOverrides>, OverrideDecodeError | OverrideIoError> {
      const target = seasonPath(season);
      const key = `overrides/${season}.json`;

      const exists = yield* fs.exists(target).pipe(
        Effect.mapError(
          (cause) =>
            new OverrideIoError({
              season,
              path: target,
              operation: "exists",
              detail: cause.message,
              cause,
            }),
        ),
      );

      if (!exists) {
        return Option.none();
      }

      const content = yield* fs.readFileString(target).pipe(
        Effect.mapError(
          (cause) =>
            new OverrideIoError({
              season,
              path: target,
              operation: "read",
              detail: cause.message,
              cause,
            }),
        ),
      );

      const decoded = decodeSeasonOverridesJson(content);

      if (Result.isFailure(decoded)) {
        return yield* new OverrideDecodeError({
          season,
          path: target,
          key,
          detail: decoded.failure.message,
          cause: decoded.failure,
        });
      }

      return Option.some(decoded.success);
    });

    return Overrides.of({
      seasonPath,
      readSeason,
    });
  }),
);

export const makeOverridesTestLayer = (
  bySeason: ReadonlyMap<number, SeasonOverrides> = new Map(),
): Layer.Layer<Overrides> =>
  Layer.succeed(
    Overrides,
    Overrides.of({
      seasonPath: (season) => `overrides/${season}.json`,
      readSeason: (season) => Effect.succeed(Option.fromUndefinedOr(bySeason.get(season))),
    }),
  );
