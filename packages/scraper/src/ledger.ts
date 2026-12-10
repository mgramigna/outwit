import {
  AuthoredCastawaysFile,
  AuthoredSeasonFile,
  type Castaway,
  type CastawayId,
  SeasonDataset,
} from "@outwit/domain";
import { Context, Effect, FileSystem, Layer, Path, Schema } from "effect";
import { ScraperConfig } from "./config.ts";
import { LedgerError } from "./errors.ts";

// Committed dataset snapshot used as the ID ledger for re-scrapes (ADR 0007).
export interface IdLedger {
  readonly castawaysByPageId: ReadonlyMap<number, Castaway>;
  readonly seasonsByNumber: ReadonlyMap<number, SeasonDataset>;
}

export const emptyIdLedger: IdLedger = {
  castawaysByPageId: new Map(),
  seasonsByNumber: new Map(),
};

export const makeIdLedger = (dataset: {
  readonly castaways: ReadonlyArray<Castaway>;
  readonly seasons: ReadonlyArray<SeasonDataset>;
}): IdLedger => ({
  castawaysByPageId: new Map(dataset.castaways.map((castaway) => [castaway.wikiPageId, castaway])),
  seasonsByNumber: new Map(dataset.seasons.map((season) => [season.number, season])),
});

export interface LedgerInterface {
  readonly read: () => Effect.Effect<IdLedger, LedgerError>;
}

export class Ledger extends Context.Service<Ledger, LedgerInterface>()("@outwit/scraper/Ledger") {}

const AuthoredCastawaysFromJson = Schema.fromJsonString(AuthoredCastawaysFile);
const AuthoredSeasonFromJson = Schema.fromJsonString(AuthoredSeasonFile);

export const LedgerLive = Layer.effect(
  Ledger,
  Effect.gen(function* () {
    const config = yield* ScraperConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const castawaysPath = path.join(config.dataDir, "castaways.json");
    const seasonsDir = path.join(config.dataDir, "seasons");

    const read = Effect.fn("Ledger.read")(function* (): Effect.fn.Return<IdLedger, LedgerError> {
      const castawaysByPageId = new Map<number, Castaway>();
      const castawaysById = new Map<CastawayId, Castaway>();

      const castawaysExist = yield* fs.exists(castawaysPath).pipe(
        Effect.mapError(
          (cause) =>
            new LedgerError({
              path: castawaysPath,
              operation: "exists",
              detail: cause.message,
              cause,
            }),
        ),
      );

      if (castawaysExist) {
        const content = yield* fs.readFileString(castawaysPath).pipe(
          Effect.mapError(
            (cause) =>
              new LedgerError({
                path: castawaysPath,
                operation: "read",
                detail: cause.message,
                cause,
              }),
          ),
        );

        const decoded = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(content).pipe(
          Effect.mapError(
            (cause) =>
              new LedgerError({
                path: castawaysPath,
                operation: "decode",
                detail: cause.message,
                cause,
              }),
          ),
        );

        for (const castaway of decoded.castaways) {
          if (castawaysByPageId.has(castaway.wikiPageId)) {
            return yield* new LedgerError({
              path: castawaysPath,
              operation: "validate",
              detail: `Duplicate wikiPageId ${castaway.wikiPageId} in committed castaways ledger`,
            });
          }

          if (castawaysById.has(castaway.id)) {
            return yield* new LedgerError({
              path: castawaysPath,
              operation: "validate",
              detail: `Duplicate Castaway ID "${castaway.id}" in committed castaways ledger`,
            });
          }

          castawaysByPageId.set(castaway.wikiPageId, castaway);
          castawaysById.set(castaway.id, castaway);
        }
      }

      const seasonsByNumber = new Map<number, SeasonDataset>();

      const seasonsDirExists = yield* fs.exists(seasonsDir).pipe(
        Effect.mapError(
          (cause) =>
            new LedgerError({
              path: seasonsDir,
              operation: "exists",
              detail: cause.message,
              cause,
            }),
        ),
      );

      if (seasonsDirExists) {
        const entries = yield* fs.readDirectory(seasonsDir).pipe(
          Effect.mapError(
            (cause) =>
              new LedgerError({
                path: seasonsDir,
                operation: "list",
                detail: cause.message,
                cause,
              }),
          ),
        );

        const jsonFiles = entries.filter((entry) => entry.endsWith(".json")).toSorted();

        for (const fileName of jsonFiles) {
          const filePath = path.join(seasonsDir, fileName);

          const content = yield* fs.readFileString(filePath).pipe(
            Effect.mapError(
              (cause) =>
                new LedgerError({
                  path: filePath,
                  operation: "read",
                  detail: cause.message,
                  cause,
                }),
            ),
          );

          const decoded = yield* Schema.decodeEffect(AuthoredSeasonFromJson)(content).pipe(
            Effect.mapError(
              (cause) =>
                new LedgerError({
                  path: filePath,
                  operation: "decode",
                  detail: cause.message,
                  cause,
                }),
            ),
          );

          const expectedName = `${decoded.number}.json`;

          if (fileName !== expectedName) {
            return yield* new LedgerError({
              path: filePath,
              operation: "validate",
              detail: `Filename "${fileName}" does not match committed Season ${decoded.number}`,
            });
          }

          if (seasonsByNumber.has(decoded.number)) {
            return yield* new LedgerError({
              path: filePath,
              operation: "validate",
              detail: `Duplicate committed Season ${decoded.number}`,
            });
          }

          for (const appearance of decoded.appearances) {
            if (!castawaysById.has(appearance.castawayId)) {
              return yield* new LedgerError({
                path: filePath,
                operation: "validate",
                detail: `Committed Season ${decoded.number} Appearance "${appearance.id}" references unknown Castaway "${appearance.castawayId}" missing from castaways.json`,
              });
            }
          }

          const { $schema: _schema, ...seasonFields } = decoded;
          seasonsByNumber.set(decoded.number, SeasonDataset.make(seasonFields));
        }
      }

      return {
        castawaysByPageId,
        seasonsByNumber,
      };
    });

    return Ledger.of({ read });
  }),
);

export const makeLedgerTestLayer = (ledger: IdLedger = emptyIdLedger): Layer.Layer<Ledger> =>
  Layer.succeed(Ledger, Ledger.of({ read: () => Effect.succeed(ledger) }));
