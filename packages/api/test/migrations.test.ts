import { describe, expect, it, vi } from "@effect/vitest";
import { Effect } from "effect";
import { Miniflare } from "miniflare";
import { readFile } from "node:fs/promises";
import { executeSqlFile } from "./support/app.ts";

// Each test starts Miniflare and makes dozens of sequential writes, which can pass the 5s default on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const MIGRATIONS_DIR = new URL("../migrations/", import.meta.url);

const PRE_0005_MIGRATIONS = [
  "0001_initial.sql",
  "0002_v1_domain.sql",
  "0003_drop_unsourced_day_fields.sql",
  "0004_add_episode_kind.sql",
] as const;

const PRE_0005_KINDS = [
  "voted_out",
  "rock_draw",
  "fire_making",
  "medevac",
  "quit",
  "removed",
] as const;

const NEW_0005_KINDS = [
  "past_votes",
  "tiebreaker_challenge",
  "coin_flip",
  "default",
  "unpicked",
  "duel",
  "return_challenge",
  "switched",
] as const;

// Pinned to what 0005 allows, not the live ExitKind, because 0005 never changes after it ships.
const KINDS_0005 = [...PRE_0005_KINDS, ...NEW_0005_KINDS];

describe("0005_close_exit_kinds.sql", () => {
  it.effect(
    "rebuilds a populated exit table with indexes and foreign keys intact, rejects 'other', and accepts all 14 ExitKinds",
    () =>
      Effect.gen(function* () {
        const mf = new Miniflare({
          modules: true,
          script: "export default { fetch() { return new Response('ok') } }",
          compatibilityDate: "2026-07-01",
          d1Databases: ["DB"],
        });

        yield* Effect.promise(async () => {
          const db = await mf.getD1Database("DB");

          await db.prepare("PRAGMA foreign_keys = ON").run();

          for (const filename of PRE_0005_MIGRATIONS) {
            await executeSqlFile(db, await readFile(new URL(filename, MIGRATIONS_DIR), "utf8"));
          }

          // Populate parent rows and one pre-0005 exit per legacy valid kind.
          await db
            .prepare("INSERT INTO season (id, number, title) VALUES ('szn_1', 1, 'Migration Test')")
            .run();
          await db
            .prepare(
              "INSERT INTO episode (id, season_id, number, kind, title) VALUES ('epi_1', 'szn_1', 1, 'regular', 'Premiere')",
            )
            .run();
          await db
            .prepare(
              "INSERT INTO tribal_council (id, season_id, episode_id, number, day) VALUES ('tc_1', 'szn_1', 'epi_1', 1, 3)",
            )
            .run();

          const totalCastaways = KINDS_0005.length + 1;

          for (let i = 1; i <= totalCastaways; i++) {
            await db
              .prepare("INSERT INTO castaway (id, name) VALUES (?, ?)")
              .bind(`cst_${i}`, `Castaway ${i}`)
              .run();
            await db
              .prepare(
                "INSERT INTO appearance (id, season_id, castaway_id, billed_name, placement, boot_order, is_finalist, is_winner, is_juror, is_returnee) VALUES (?, 'szn_1', ?, ?, ?, ?, 0, 0, 0, 0)",
              )
              .bind(`apr_${i}`, `cst_${i}`, `Castaway ${i}`, totalCastaways - i + 1, i)
              .run();
          }

          const expectedExistingExits = PRE_0005_KINDS.map((kind, idx) => ({
            id: `ext_${idx + 1}`,
            season_id: "szn_1",
            appearance_id: `apr_${idx + 1}`,
            exit_order: idx + 1,
            kind,
            episode_id: "epi_1",
            day: idx % 2 === 0 ? idx + 2 : null,
            tribal_council_id: idx === 0 ? "tc_1" : null,
          }));

          for (const row of expectedExistingExits) {
            await db
              .prepare(
                "INSERT INTO exit (id, season_id, appearance_id, exit_order, kind, episode_id, day, tribal_council_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
              )
              .bind(
                row.id,
                row.season_id,
                row.appearance_id,
                row.exit_order,
                row.kind,
                row.episode_id,
                row.day,
                row.tribal_council_id,
              )
              .run();
          }

          // Apply migration 0005 on top of the populated database.
          await executeSqlFile(
            db,
            await readFile(new URL("0005_close_exit_kinds.sql", MIGRATIONS_DIR), "utf8"),
          );

          const survived = await db
            .prepare(
              "SELECT id, season_id, appearance_id, exit_order, kind, episode_id, day, tribal_council_id FROM exit ORDER BY exit_order",
            )
            .all();

          expect(survived.results).toEqual(expectedExistingExits);

          const fkCheck = await db.prepare("PRAGMA foreign_key_check").all();

          expect(fkCheck.results).toEqual([]);

          const indexes = await db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'exit' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            )
            .all();

          expect(indexes.results).toEqual([
            { name: "exit_episode" },
            { name: "exit_tribal_council" },
          ]);

          // 'other' must now be rejected by the rebuilt CHECK constraint.
          await expect(
            db
              .prepare(
                "INSERT INTO exit (id, season_id, appearance_id, exit_order, kind, episode_id, day, tribal_council_id) VALUES ('ext_bad', 'szn_1', ?, ?, 'other', 'epi_1', 2, NULL)",
              )
              .bind(`apr_${totalCastaways}`, totalCastaways)
              .run(),
          ).rejects.toThrow(/CHECK constraint failed/);

          // Every newly modelled ExitKind must be accepted.
          for (let i = 0; i < NEW_0005_KINDS.length; i++) {
            const kind = NEW_0005_KINDS[i];
            const ordinal = PRE_0005_KINDS.length + i + 1;

            await db
              .prepare(
                "INSERT INTO exit (id, season_id, appearance_id, exit_order, kind, episode_id, day, tribal_council_id) VALUES (?, 'szn_1', ?, ?, ?, 'epi_1', 2, NULL)",
              )
              .bind(`ext_${ordinal}`, `apr_${ordinal}`, ordinal, kind)
              .run();
          }

          const allKinds = await db
            .prepare("SELECT kind FROM exit ORDER BY exit_order")
            .all<{ kind: string }>();

          expect(allKinds.results.map((row) => row.kind)).toEqual(KINDS_0005);
        }).pipe(Effect.ensuring(Effect.promise(() => mf.dispose())));
      }),
  );
});

const PRE_0006_MIGRATIONS = [...PRE_0005_MIGRATIONS, "0005_close_exit_kinds.sql"] as const;

describe("0006_double_duo_vote_targets.sql", () => {
  it.effect(
    "adds nullable second_target_id on a populated vote table with FK, CHECK, and indexes intact",
    () =>
      Effect.gen(function* () {
        const mf = new Miniflare({
          modules: true,
          script: "export default { fetch() { return new Response('ok') } }",
          compatibilityDate: "2026-07-01",
          d1Databases: ["DB"],
        });

        yield* Effect.promise(async () => {
          const db = await mf.getD1Database("DB");

          await db.prepare("PRAGMA foreign_keys = ON").run();

          for (const filename of PRE_0006_MIGRATIONS) {
            await executeSqlFile(db, await readFile(new URL(filename, MIGRATIONS_DIR), "utf8"));
          }

          await db
            .prepare("INSERT INTO season (id, number, title) VALUES ('szn_1', 1, 'Migration Test')")
            .run();
          await db
            .prepare(
              "INSERT INTO episode (id, season_id, number, kind, title) VALUES ('epi_1', 'szn_1', 1, 'regular', 'Premiere')",
            )
            .run();
          await db
            .prepare(
              "INSERT INTO tribal_council (id, season_id, episode_id, number, day) VALUES ('tc_1', 'szn_1', 'epi_1', 1, 3)",
            )
            .run();

          for (let i = 1; i <= 3; i++) {
            await db
              .prepare("INSERT INTO castaway (id, name) VALUES (?, ?)")
              .bind(`cst_${i}`, `Castaway ${i}`)
              .run();
            await db
              .prepare(
                "INSERT INTO appearance (id, season_id, castaway_id, billed_name, placement, boot_order, is_finalist, is_winner, is_juror, is_returnee) VALUES (?, 'szn_1', ?, ?, ?, ?, 0, 0, 0, 0)",
              )
              .bind(`apr_${i}`, `cst_${i}`, `Castaway ${i}`, 4 - i, i)
              .run();
          }

          const preMigrationVotes = [
            {
              id: "vot_1",
              season_id: "szn_1",
              tribal_council_id: "tc_1",
              round: 1,
              voter_id: "apr_1",
              target_id: "apr_2",
              nullified: 1,
            },
            {
              id: "vot_2",
              season_id: "szn_1",
              tribal_council_id: "tc_1",
              round: 2,
              voter_id: null,
              target_id: "apr_3",
              nullified: 0,
            },
          ];

          for (const vote of preMigrationVotes) {
            await db
              .prepare(
                "INSERT INTO vote (id, season_id, tribal_council_id, round, voter_id, target_id, nullified) VALUES (?, ?, ?, ?, ?, ?, ?)",
              )
              .bind(
                vote.id,
                vote.season_id,
                vote.tribal_council_id,
                vote.round,
                vote.voter_id,
                vote.target_id,
                vote.nullified,
              )
              .run();
          }

          // Apply migration 0006 on top of the populated database.
          await executeSqlFile(
            db,
            await readFile(new URL("0006_double_duo_vote_targets.sql", MIGRATIONS_DIR), "utf8"),
          );

          const survived = await db
            .prepare(
              "SELECT id, season_id, tribal_council_id, round, voter_id, target_id, second_target_id, nullified FROM vote ORDER BY round, id",
            )
            .all();

          expect(survived.results).toEqual(
            preMigrationVotes.map((vote) => ({ ...vote, second_target_id: null })),
          );

          const fkCheck = await db.prepare("PRAGMA foreign_key_check").all();

          expect(fkCheck.results).toEqual([]);

          const indexes = await db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'vote' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            )
            .all();

          expect(indexes.results).toEqual([
            { name: "vote_season" },
            { name: "vote_tribal_council" },
          ]);

          // A Double Duo pair ballot with two distinct targets is accepted on one row.
          await db
            .prepare(
              "INSERT INTO vote (id, season_id, tribal_council_id, round, voter_id, target_id, second_target_id, nullified) VALUES ('vot_3', 'szn_1', 'tc_1', 1, 'apr_1', 'apr_2', 'apr_3', 0)",
            )
            .run();

          const pairRow = await db
            .prepare("SELECT id, target_id, second_target_id FROM vote WHERE id = 'vot_3'")
            .first();

          expect(pairRow).toEqual({ id: "vot_3", target_id: "apr_2", second_target_id: "apr_3" });

          // Duplicate target in second_target_id is rejected on INSERT and UPDATE.
          await expect(
            db
              .prepare(
                "INSERT INTO vote (id, season_id, tribal_council_id, round, voter_id, target_id, second_target_id, nullified) VALUES ('vot_dup', 'szn_1', 'tc_1', 1, 'apr_1', 'apr_2', 'apr_2', 0)",
              )
              .run(),
          ).rejects.toThrow(/CHECK constraint failed/);

          await expect(
            db.prepare("UPDATE vote SET second_target_id = target_id WHERE id = 'vot_1'").run(),
          ).rejects.toThrow(/CHECK constraint failed/);

          // Nonexistent second_target_id is rejected by the foreign key.
          await expect(
            db
              .prepare(
                "INSERT INTO vote (id, season_id, tribal_council_id, round, voter_id, target_id, second_target_id, nullified) VALUES ('vot_fk', 'szn_1', 'tc_1', 1, 'apr_1', 'apr_2', 'apr_missing', 0)",
              )
              .run(),
          ).rejects.toThrow(/FOREIGN KEY constraint failed/);
        }).pipe(Effect.ensuring(Effect.promise(() => mf.dispose())));
      }),
  );
});

const PRE_0007_MIGRATIONS = [...PRE_0006_MIGRATIONS, "0006_double_duo_vote_targets.sql"] as const;

const RETURN_KINDS_0007 = ["duel", "return_challenge", "voted_back", "switched"] as const;

describe("0007_multiple_exits_and_returns.sql", () => {
  it.effect(
    "lifts exit.appearance_id uniqueness on a populated exit table and adds the return table with CHECK, UNIQUE, FK, and indexes",
    () =>
      Effect.gen(function* () {
        const mf = new Miniflare({
          modules: true,
          script: "export default { fetch() { return new Response('ok') } }",
          compatibilityDate: "2026-07-01",
          d1Databases: ["DB"],
        });

        yield* Effect.promise(async () => {
          const db = await mf.getD1Database("DB");

          await db.prepare("PRAGMA foreign_keys = ON").run();

          for (const filename of PRE_0007_MIGRATIONS) {
            await executeSqlFile(db, await readFile(new URL(filename, MIGRATIONS_DIR), "utf8"));
          }

          await db
            .prepare("INSERT INTO season (id, number, title) VALUES ('szn_1', 1, 'Migration Test')")
            .run();
          await db
            .prepare(
              "INSERT INTO episode (id, season_id, number, kind, title) VALUES ('epi_1', 'szn_1', 1, 'regular', 'Premiere')",
            )
            .run();
          await db
            .prepare(
              "INSERT INTO tribal_council (id, season_id, episode_id, number, day) VALUES ('tc_1', 'szn_1', 'epi_1', 1, 3)",
            )
            .run();
          await db.prepare("INSERT INTO castaway (id, name) VALUES ('cst_1', 'Castaway 1')").run();
          await db
            .prepare(
              "INSERT INTO appearance (id, season_id, castaway_id, billed_name, placement, boot_order, is_finalist, is_winner, is_juror, is_returnee) VALUES ('apr_1', 'szn_1', 'cst_1', 'Castaway 1', 1, 1, 0, 0, 0, 0)",
            )
            .run();
          await db
            .prepare(
              "INSERT INTO exit (id, season_id, appearance_id, exit_order, kind, episode_id, day, tribal_council_id) VALUES ('ext_1', 'szn_1', 'apr_1', 1, 'voted_out', 'epi_1', 3, 'tc_1')",
            )
            .run();

          // Apply migration 0007 on top of the populated database.
          await executeSqlFile(
            db,
            await readFile(new URL("0007_multiple_exits_and_returns.sql", MIGRATIONS_DIR), "utf8"),
          );

          const survived = await db
            .prepare(
              "SELECT id, season_id, appearance_id, exit_order, kind, episode_id, day, tribal_council_id FROM exit",
            )
            .all();

          expect(survived.results).toEqual([
            {
              id: "ext_1",
              season_id: "szn_1",
              appearance_id: "apr_1",
              exit_order: 1,
              kind: "voted_out",
              episode_id: "epi_1",
              day: 3,
              tribal_council_id: "tc_1",
            },
          ]);

          const fkCheck = await db.prepare("PRAGMA foreign_key_check").all();

          expect(fkCheck.results).toEqual([]);

          const exitIndexes = await db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'exit' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            )
            .all();

          expect(exitIndexes.results).toEqual([
            { name: "exit_appearance" },
            { name: "exit_episode" },
            { name: "exit_tribal_council" },
          ]);

          const returnIndexes = await db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'return' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            )
            .all();

          expect(returnIndexes.results).toEqual([
            { name: "return_appearance" },
            { name: "return_episode" },
          ]);

          // A second Exit for the same Appearance is now accepted.
          await db
            .prepare(
              "INSERT INTO exit (id, season_id, appearance_id, exit_order, kind, episode_id, day, tribal_council_id) VALUES ('ext_2', 'szn_1', 'apr_1', 3, 'duel', 'epi_1', 6, NULL)",
            )
            .run();

          const exitsForApr1 = await db
            .prepare(
              "SELECT id, exit_order, kind FROM exit WHERE appearance_id = 'apr_1' ORDER BY exit_order",
            )
            .all();

          expect(exitsForApr1.results).toEqual([
            { id: "ext_1", exit_order: 1, kind: "voted_out" },
            { id: "ext_2", exit_order: 3, kind: "duel" },
          ]);

          // Every ReturnKind is accepted in `return`.
          for (let i = 0; i < RETURN_KINDS_0007.length; i++) {
            const kind = RETURN_KINDS_0007[i];

            await db
              .prepare(
                "INSERT INTO return (id, season_id, appearance_id, return_order, kind, episode_id, day) VALUES (?, 'szn_1', 'apr_1', ?, ?, 'epi_1', ?)",
              )
              .bind(`ret_${i + 1}`, i + 10, kind, i === 0 ? null : i + 10)
              .run();
          }

          const allReturns = await db
            .prepare("SELECT kind FROM return ORDER BY return_order")
            .all<{ kind: string }>();

          expect(allReturns.results.map((row) => row.kind)).toEqual([...RETURN_KINDS_0007]);

          // Unknown ReturnKind is rejected by CHECK constraint.
          await expect(
            db
              .prepare(
                "INSERT INTO return (id, season_id, appearance_id, return_order, kind, episode_id, day) VALUES ('ret_bad', 'szn_1', 'apr_1', 99, 'other', 'epi_1', 1)",
              )
              .run(),
          ).rejects.toThrow(/CHECK constraint failed/);

          // Duplicate (season_id, return_order) is rejected by UNIQUE constraint.
          await expect(
            db
              .prepare(
                "INSERT INTO return (id, season_id, appearance_id, return_order, kind, episode_id, day) VALUES ('ret_dup', 'szn_1', 'apr_1', 10, 'duel', 'epi_1', 1)",
              )
              .run(),
          ).rejects.toThrow(/UNIQUE constraint failed/);

          // Missing foreign key is rejected.
          await expect(
            db
              .prepare(
                "INSERT INTO return (id, season_id, appearance_id, return_order, kind, episode_id, day) VALUES ('ret_fk', 'szn_1', 'apr_missing', 98, 'duel', 'epi_1', 1)",
              )
              .run(),
          ).rejects.toThrow(/FOREIGN KEY constraint failed/);
        }).pipe(Effect.ensuring(Effect.promise(() => mf.dispose())));
      }),
  );
});

const PRE_0009_MIGRATIONS = [
  ...PRE_0007_MIGRATIONS,
  "0007_multiple_exits_and_returns.sql",
  "0008_list_filters.sql",
] as const;

describe("0009_episode_game_state.sql", () => {
  it.effect(
    "adds episode_game_state to a populated database with its season index, nullable tribe, primary key and foreign keys",
    () =>
      Effect.gen(function* () {
        const mf = new Miniflare({
          modules: true,
          script: "export default { fetch() { return new Response('ok') } }",
          compatibilityDate: "2026-07-01",
          d1Databases: ["DB"],
        });

        yield* Effect.promise(async () => {
          const db = await mf.getD1Database("DB");

          await db.prepare("PRAGMA foreign_keys = ON").run();

          for (const filename of PRE_0009_MIGRATIONS) {
            await executeSqlFile(db, await readFile(new URL(filename, MIGRATIONS_DIR), "utf8"));
          }

          await executeSqlFile(
            db,
            `
              INSERT INTO season (id, number, title) VALUES ('szn_1', 1, 'Migration Test');
              INSERT INTO episode (id, season_id, number, kind, title) VALUES ('epi_1', 'szn_1', 1, 'regular', 'Premiere');
              INSERT INTO episode (id, season_id, number, kind, title) VALUES ('epi_2', 'szn_1', 2, 'regular', 'Second');
              INSERT INTO phase (id, season_id, ordinal, kind, start_episode_id) VALUES ('phs_1', 'szn_1', 1, 'original', 'epi_1');
              INSERT INTO tribe (id, season_id, name, first_phase_ordinal) VALUES ('trb_1', 'szn_1', 'Tribe', 1);
              INSERT INTO castaway (id, name) VALUES ('cst_1', 'Castaway 1');
              INSERT INTO castaway (id, name) VALUES ('cst_2', 'Castaway 2');
              INSERT INTO appearance (id, season_id, castaway_id, billed_name, placement, boot_order, is_finalist, is_winner, is_juror, is_returnee) VALUES ('apr_1', 'szn_1', 'cst_1', 'Castaway 1', NULL, 1, 0, 0, 0, 0);
              INSERT INTO appearance (id, season_id, castaway_id, billed_name, placement, boot_order, is_finalist, is_winner, is_juror, is_returnee) VALUES ('apr_2', 'szn_1', 'cst_2', 'Castaway 2', NULL, 2, 0, 0, 0, 0);
            `,
          );

          // Apply migration 0009 on top of the populated database.
          await executeSqlFile(
            db,
            await readFile(new URL("0009_episode_game_state.sql", MIGRATIONS_DIR), "utf8"),
          );

          const indexes = await db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'episode_game_state' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            )
            .all();

          expect(indexes.results).toEqual([{ name: "episode_game_state_season" }]);

          const foreignKeys = await db
            .prepare(
              'SELECT "from", "table", "to" FROM pragma_foreign_key_list(\'episode_game_state\') ORDER BY "from"',
            )
            .all();

          expect(foreignKeys.results).toEqual([
            { from: "appearance_id", table: "appearance", to: "id" },
            { from: "episode_id", table: "episode", to: "id" },
            { from: "phase_id", table: "phase", to: "id" },
            { from: "season_id", table: "season", to: "id" },
            { from: "tribe_id", table: "tribe", to: "id" },
          ]);

          // An in-game Appearance with no Tribe Membership in effect has a NULL tribe.
          await executeSqlFile(
            db,
            `
              INSERT INTO episode_game_state (season_id, episode_id, phase_id, appearance_id, tribe_id) VALUES ('szn_1', 'epi_1', 'phs_1', 'apr_1', 'trb_1');
              INSERT INTO episode_game_state (season_id, episode_id, phase_id, appearance_id, tribe_id) VALUES ('szn_1', 'epi_1', 'phs_1', 'apr_2', NULL);
            `,
          );

          const rows = await db
            .prepare(
              "SELECT season_id, episode_id, phase_id, appearance_id, tribe_id FROM episode_game_state ORDER BY appearance_id",
            )
            .all();

          expect(rows.results).toEqual([
            {
              season_id: "szn_1",
              episode_id: "epi_1",
              phase_id: "phs_1",
              appearance_id: "apr_1",
              tribe_id: "trb_1",
            },
            {
              season_id: "szn_1",
              episode_id: "epi_1",
              phase_id: "phs_1",
              appearance_id: "apr_2",
              tribe_id: null,
            },
          ]);

          const fkCheck = await db.prepare("PRAGMA foreign_key_check").all();

          expect(fkCheck.results).toEqual([]);

          // One row per Episode and Appearance.
          await expect(
            db
              .prepare(
                "INSERT INTO episode_game_state (season_id, episode_id, phase_id, appearance_id, tribe_id) VALUES ('szn_1', 'epi_1', 'phs_1', 'apr_1', NULL)",
              )
              .run(),
          ).rejects.toThrow(/UNIQUE constraint failed/);

          for (const [episodeId, phaseId, appearanceId, tribeId] of [
            ["epi_missing", "phs_1", "apr_1", null],
            ["epi_2", "phs_missing", "apr_1", null],
            ["epi_2", "phs_1", "apr_missing", null],
            ["epi_2", "phs_1", "apr_1", "trb_missing"],
          ] as const) {
            await expect(
              db
                .prepare(
                  "INSERT INTO episode_game_state (season_id, episode_id, phase_id, appearance_id, tribe_id) VALUES ('szn_1', ?, ?, ?, ?)",
                )
                .bind(episodeId, phaseId, appearanceId, tribeId)
                .run(),
            ).rejects.toThrow(/FOREIGN KEY constraint failed/);
          }

          await expect(
            db
              .prepare(
                "INSERT INTO episode_game_state (season_id, episode_id, phase_id, appearance_id, tribe_id) VALUES ('szn_missing', 'epi_2', 'phs_1', 'apr_2', NULL)",
              )
              .run(),
          ).rejects.toThrow(/FOREIGN KEY constraint failed/);
        }).pipe(Effect.ensuring(Effect.promise(() => mf.dispose())));
      }),
  );
});
