# Research: D1 with Effect 4 SQL

Answers [#2](https://github.com/mgramigna/outwit-rewrite/issues/2). Researched 2026-12-08.

## Sources and versions

| Source                                                 | Version                        | Revision                                                                                                                 | Match?                                                                               |
| ------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `effect`, `@effect/sql-d1` (Effect-TS/effect monorepo) | 4.2.1                          | tag `effect@4.2.1` = [`97bb35b`](https://github.com/Effect-TS/effect/tree/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b)      | Exact: root catalog pins `effect: 4.2.1`, `bun.lock` resolves `@effect/sql-d1@4.2.1` |
| `alchemy`, `@alchemy.run/cloudflare`                   | 2.0.0-beta.88                  | tag `v2.0.0-beta.88` = [`2de9f77`](https://github.com/alchemy-run/alchemy/tree/2de9f7785a9089e270d93730e3172e7e50094e6c) | Exact: root `devDependencies`                                                        |
| Cloudflare D1 docs                                     | live pages, fetched 2026-12-08 | n/a                                                                                                                      | n/a                                                                                  |
| npm registry metadata (`npm view`)                     | fetched 2026-12-08             | n/a                                                                                                                      | n/a                                                                                  |

Effect paths below are relative to the Effect repo at `97bb35b`, and Alchemy paths are relative to the Alchemy repo at `2de9f77`.

## TL;DR

- **Client:** use `@effect/sql-d1` (`D1Client`). It is the only D1 driver in Effect 4.2.1. It is a separate package, not part of
  `effect/unstable/sql`; in 4.2.1 the core SQL modules live at `effect/sql/*` (`SqlClient`, `Statement`, `Migrator`, …).
  It is already in `bun.lock` as a dependency of `@alchemy.run/cloudflare`, but `packages/api` must still declare it.
- **Binding:** with Alchemy, call `Cloudflare.D1.QueryDatabase(db)` and pass the result to `SQL.D1(...)` / `SQL.D1Layer(...)` from
  `@alchemy.run/cloudflare/D1/SQL`. This gives you `D1Client` plus the generic `SqlClient`, built lazily once per request. Without
  Alchemy, call `D1Client.layer({ db: env.DB })` yourself.
- **No transactions.** `sql.withTransaction` **defects** (`Effect.die`), and streaming is not implemented. For atomic multi-statement
  work, use `sql.batch([...])`, which wraps D1's native `batch()`.
- **Migrations:** the Effect `Migrator` **does not work on D1**: it always wraps the run in `withTransaction` for any dialect except ClickHouse,
  and there is no `D1Migrator`. Use Alchemy's `Cloudflare.D1.Database(..., { migrations: "./migrations" })`, which applies
  plain `.sql` files on deploy, or `wrangler d1 migrations`. Alchemy can adopt a wrangler- or drizzle-migrated database later.
- **Limits that affect our design:** 100 bound parameters per query, 100 KB per SQL statement, 2 MB per row, 50 queries per invocation on
  free / 1,000 on paid (a batch counts as 1), 30 s per query or batch, and 50 MB per result.
- **Local tests:** the best fit for the Effect test pattern is a Node-side local `D1Database` passed to `D1Client.layer`. Effect's own
  tests do this with Miniflare's `getD1Database`. `@cloudflare/vitest-pool-workers` only supports Vitest 4, so it can't run with our pinned
  Vitest 5.0.5. Its successor, `@cloudflare/vitest-plugin`, does support Vitest 5.
- **Query builders:** Drizzle has a first-party Effect + D1 driver (`drizzle-orm/effect-d1` on `@effect/sql-d1`, drizzle 1.0 RC), and
  Alchemy wraps it as `Drizzle.D1`. Kysely has no Effect 4 integration: `@effect/sql-kysely` is Effect 3 only.

## 1. Effect SQL client for D1

`@effect/sql-d1@4.2.1` ships as `packages/sql/d1`, with one module, `D1Client`
([`packages/sql/d1/src/D1Client.ts`](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/sql/d1/src/D1Client.ts)).
`packages/sql/` also has `sqlite-do` for Durable Object SQLite, but that targets DO storage, not D1. Core SQL lives under
`packages/effect/src/sql/` (imports such as `effect/sql/SqlClient`). There is no `unstable/sql` directory in 4.2.1.

What the module provides (from the source):

- `D1ClientConfig = { db: D1Database; prepareCacheSize?; prepareCacheTTL?; spanAttributes?; transformResultNames?; transformQueryNames? }`.
  The prepared-statement cache defaults to 200 entries with a 10-minute TTL.
- `D1Client.make(config)`, which needs `Scope | Reactivity`. `D1Client.layer(config)` and `D1Client.layerConfig(Config.Wrap<…>)` both
  provide **`D1Client | SqlClient`**, and both provide `Reactivity.layer` for you.
- It compiles with `Statement.makeCompilerSqlite`, so it uses the same SQL dialect as the other SQLite drivers. The driver name is `"d1"`.
- `client.batch(statements)` sends the statements to `db.batch(prepared)` and returns per-statement rows in order. An empty array returns
  `[]` without calling D1. The source comment says batches "intentionally cannot participate in SqlClient transactions".
- `transactionAcquirer = Effect.die("transactions are not supported in D1")`, so `sql.withTransaction` defects. This is a defect, not
  a typed error. The test `"should defect on transactions"` in
  [`packages/sql/d1/test/Client.test.ts`](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/sql/d1/test/Client.test.ts)
  checks this.
- `executeStream` is `Stream.die(...)`, and `updateValues` is typed `never`.
- Errors are `SqlError` with an `UnknownError` reason, because D1 does not expose stable SQLite error codes. That means
  constraint-violation classification isn't available.
- The package depends on `@cloudflare/workers-types ^5.20261128.1`, and the root already pins `5.20261207.1`.

### Getting the binding inside a Worker

**Via Alchemy (recommended, since we deploy with Alchemy).**
[`packages/cloudflare/src/D1/SQL.ts`](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/D1/SQL.ts)
exports:

- `SQL.D1(database, config?)`, which returns a `D1Client & SqlClient`. Statements compile without the binding. The underlying
  `D1Client.make({ db })` is built **at most once per execution** (fetch/queue/scheduled event, DO call, or Workflow run) and
  released when that execution settles. Deploy and plan-time runs never touch D1.
- `SQL.D1Layer(database, config?)`, a layer that provides both `D1Client` and `SqlClient` from one per-execution client.

The documented usage
([`website/src/content/docs/sql/effect-sql/d1.mdx`](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/website/src/content/docs/sql/effect-sql/d1.mdx)):

```ts
export const Database = Cloudflare.D1.Database("Database");

export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  { main: import.meta.url },
  Effect.gen(function* () {
    const d1 = yield* Cloudflare.D1.QueryDatabase(Database);
    const sql = yield* SQL.D1(d1); // or: Effect.provide(SQL.D1Layer(d1)) for SqlClient-only services
    return {
      fetch: Effect.gen(function* () {
        /* yield* sql`...` */
      }),
    };
  }).pipe(Effect.provide(Cloudflare.D1.QueryDatabaseBinding)),
) {}
```

`examples/cloudflare-effect-sql-d1/` in the Alchemy repo is a complete example: a Worker, `migrations/`, and an integration test.
That test deploys to real Cloudflare, so it can't run locally or in CI without an account.

**Without Alchemy:** build `D1Client.layer({ db: env.DB })` from the Worker `env` and provide it. Services should depend on
`SqlClient.SqlClient`, and only on `D1Client` when they need `batch`.

## 2. Migrations

**The Effect `Migrator` can't run on D1.** In
[`packages/effect/src/sql/Migrator.ts`](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/sql/Migrator.ts),
`transactional` is `false` only for ClickHouse (`sql.onDialectOrElse({ clickhouse: () => false, orElse: () => true })`). The run is
`transactional ? sql.withTransaction(run) : run`, and on D1 `withTransaction` defects. There is no option to turn this off. Every
other SQL package has its own `*Migrator.ts`, and `packages/sql/d1/src` has only `D1Client.ts` and `index.ts`. D1 itself also rejects
explicit transaction-control statements (see §3), so a hand-rolled `BEGIN` wouldn't work either.

Options that do work:

1. **Alchemy-managed (fits our deploy path).** Use `Cloudflare.D1.Database("app-db", { migrations: "./migrations" })` or
   `{ dir, table }`
   ([`packages/cloudflare/src/D1/Database.ts`](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/D1/Database.ts),
   [`website/src/content/docs/sql/effect-sql/migrations.mdx`](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/website/src/content/docs/sql/effect-sql/migrations.mdx)).
   - It scans recursively for `.sql` files, orders them by numeric prefix and then by name, and applies them on deploy as part of the resource `update`.
   - It records applied files in `__alchemy_migrations` with a sha256 hash per file. History is forward-only and linear: editing an
     applied file fails with `RewrittenMigrationHistoryError`, and adding an out-of-order file fails with `NonLinearMigrationHistoryError`.
   - It adopts a database already migrated by `wrangler d1 migrations apply` or `drizzle-kit migrate`, as a one-way conversion.
   - It also accepts a `Drizzle.Schema` resource. `importFiles` can load seed `.sql` files through D1's import API, re-importing only when a file's hash changes.
2. **Wrangler.** `wrangler d1 migrations create|list|apply` reads `.sql` files from `migrations/` and records them in `d1_migrations`.
   You can configure `migrations_dir`, `migrations_table`, and `migrations_pattern`. For changes that would violate foreign keys, use
   `PRAGMA defer_foreign_keys = true`. The docs don't say whether each file runs in a transaction
   ([D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)).

Either way, migrations are plain SQL files rather than Effect code. Tests can apply the same files to a local D1.

## 3. D1 limits and semantics

From [D1 limits](https://developers.cloudflare.com/d1/platform/limits/):

| Limit                                  | Free                                                | Paid  |
| -------------------------------------- | --------------------------------------------------- | ----- |
| Max database size                      | 500 MB                                              | 10 GB |
| Queries per Worker invocation          | 50                                                  | 1,000 |
| Bound parameters per query             | 100                                                 | 100   |
| Max SQL statement length               | 100 KB (100,000 bytes)                              | same  |
| Max string / BLOB / row size           | 2 MB                                                | same  |
| Columns per table / per result         | 100                                                 | same  |
| `SELECT` terms in a compound statement | 5                                                   | same  |
| Arguments per SQL function             | 127                                                 | same  |
| `LIKE`/`GLOB` pattern length           | 50 bytes                                            | same  |
| Query duration                         | 30 s (also caps a whole batch call)                 | same  |
| Query result size                      | 50 MB (queries returning more fail from 2026-11-04) | same  |

**Batches:** each statement in a batch is subject to the per-query limits, but the whole batch counts as **one** query
toward the queries-per-invocation limit.

Consequences for the API:

- `sql.in(ids)` and multi-row `sql.insert([...])` bind one parameter per value, so lists over 100 values fail. Chunk them, or use
  `json_each(?)` with a single JSON-array parameter.
- Seeding synthetic data from a Worker must chunk inserts to stay under 100 parameters and 100 KB per statement. Seeding by importing a
  `.sql` file avoids this limit: D1 imports allow up to 5 GB.
- A request handler that runs N+1 queries can hit the free-tier cap of 50 queries. Prefer joins or JSON aggregation, or `batch`.

[Batch and transaction semantics](https://developers.cloudflare.com/d1/worker-api/d1-database/):

- `batch()` runs its statements in order "in one SQLite transaction and commits them together". If any statement fails, none of
  the batch takes effect. An `UPDATE` that matches zero rows still counts as success. Don't put transaction-control SQL in a batch.
- Explicit transaction control (BEGIN/COMMIT) is rejected in `prepare()`, `batch()`, and `exec()`.
- `withSession()` (Sessions API) gives sequential consistency and is required to use read replicas. `@effect/sql-d1` takes a
  plain `D1Database`. A `D1DatabaseSession` might work in its place, but that is unverified; neither source covers it.

[JSON functions](https://developers.cloudflare.com/d1/sql-api/query-json/): D1 supports the standard SQLite JSON1 set:
`json`, `json_valid`, `json_array`, `json_object`, `json_quote`, `json_extract`, `->`, `->>`, `json_array_length`, `json_type`,
`json_insert`, `json_replace`, `json_set`, `json_remove`, `json_patch`, `json_each`, `json_tree`, and `json_group_array`. JSON is stored as `TEXT`,
and generated columns over extracted values can be indexed. The page doesn't mention JSONB, so treat it as unsupported until verified.
`json_group_object` isn't listed either.

## 4. Integration tests against a local D1 (vitest 5 + @effect/vitest)

Workspace facts: `vitest@5.0.5`, `@effect/vitest@4.2.1`, tests run with `bun --bun vitest run`. Neither `miniflare` nor any
Cloudflare Vitest package is in `bun.lock` today. `workerd@1.20261117.1` and `@alchemy.run/cloudflare-runtime` are already there,
through Alchemy.

Options, best fit first:

1. **Miniflare in the test process, then pass `getD1Database` to `D1Client.layer`.** This is exactly what Effect's own D1 tests do
   ([`packages/sql/d1/test/utils.ts`](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/sql/d1/test/utils.ts)):
   a scoped `Layer` that `acquireRelease`s `new Miniflare({ workers: [{ …, env: { DB: { type: "d1", id } } }] })`, then
   `Layer.unwrap` of `D1Client.layer({ db: yield* miniflare.getD1Database("DB") })`. It works with plain `it.effect` and `layer(...)` from
   `@effect/vitest`, and the tests use the real D1 implementation (workerd's D1 simulator). Effect pins
   `miniflare@5.20260925.0-alpha`, while the npm `latest` is `4.20260730.0`. Effect runs these tests sequentially
   (`concurrent: false`, 30 s timeout) because each test starts its own Miniflare. A shared per-file layer would be faster.
   - Not verified: Miniflare under `bun --bun`. Miniflare spawns `workerd`, which should work under Bun, but it needs a spike.
2. **Alchemy's `getPlatformProxy` plus `D1.local`.** `@alchemy.run/cloudflare-runtime/core/platform-proxy` exports
   `getPlatformProxy({ bindings: [D1.local({ binding: "DB", id: "db" })] })`, which returns `{ env, dispose }` with a Node-side `env.DB`
   ([`packages/cloudflare-runtime/src/core/platform-proxy/getPlatformProxy.ts`](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare-runtime/src/core/platform-proxy/getPlatformProxy.ts),
   [`.../core/bindings/d1/D1.ts`](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare-runtime/src/core/bindings/d1/D1.ts)).
   It's the same shape as option 1 and needs no new dependency, since the package is already in the lockfile. However, it is a
   lower-level, beta Alchemy API, and its docs show KV rather than D1. The Node-side proxy's `D1Database` should be checked for
   `prepare`/`bind`/`all`/`raw`/`batch` support before relying on it.
3. **Running tests inside workerd: `@cloudflare/vitest-plugin`.** `@cloudflare/vitest-pool-workers` (0.23.0) is **deprecated**:
   "renamed to `@cloudflare/vitest-plugin`". Its peer dependency is `vitest ^4.1.0`, so it can't be used with our Vitest 5. The successor
   `@cloudflare/vitest-plugin@1.10.4` has peer `vitest ^4.1.0 || ^5.0.0` and bundles `miniflare 5.20261203.0-beta`. Alchemy uses it as
   `cloudflareTest({ wrangler: { configPath } })` in a vitest project
   ([`packages/cloudflare-runtime/vitest.config.ts`](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare-runtime/vitest.config.ts)),
   but pins those projects to `vitest ^4.1.8` with the comment "Cloudflare's worker test plugin does not yet support Vitest 5", which
   may be stale given the current peer range. This option needs a wrangler config, which we don't have because Alchemy generates
   config. Running `@effect/vitest` inside workerd is also unverified. Use it only if we need end-to-end Worker tests.
4. **Plain SQLite (`@effect/sql-sqlite-bun` or `-node`).** It uses the same SQLite compiler, so queries mostly carry over. But it has
   **different semantics**: transactions succeed instead of defecting, there is no `batch`, and D1 limits aren't enforced. Code that
   passes here can still defect on D1. It's acceptable for pure query-shape tests but not as the main integration path.

Suggested pattern, to confirm in a spike: a `D1Test` layer (option 1 or 2) that creates the database, applies `migrations/*.sql` in order,
and provides `D1Client.layer({ db })`. Use it from `@effect/vitest`'s `layer(D1Test)("…", (it) => …)` so all tests in a file share
one instance.

## 5. Query builders (input for the storage-schema decision)

- **Drizzle: has a working Effect + D1 story, but only on pre-release versions.** `drizzle-orm@1.0.0-rc.5` (also rc.6, the current `rc` tag;
  `latest` is still `0.45.4`) ships `drizzle-orm/effect-d1`. Its session takes an `@effect/sql-d1` `D1Client`
  (`effect-d1/session.d.ts` imports `D1Client` from `@effect/sql-d1/D1Client`), and its peer dependencies include `effect >=4.0.0` and
  `@effect/sql-d1 >=4.0.0`. The session also exposes a `transaction(...)` method. Given the driver's `transactionAcquirer`, calling it
  presumably defects on D1 (unverified). Alchemy wraps Drizzle as `Drizzle.D1(d1, { relations })`
  ([`packages/drizzle/src/D1.ts`](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/drizzle/src/D1.ts),
  [`website/src/content/docs/sql/drizzle/d1.mdx`](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/website/src/content/docs/sql/drizzle/d1.mdx)),
  pinned to `drizzle-orm`/`drizzle-kit` `1.0.0-rc.5` in Alchemy's catalog. `drizzle-kit generate` output can feed
  `Cloudflare.D1.Database({ migrations })` directly. Drizzle also ships `drizzle-orm/effect-schema`.
- **Kysely: no Effect 4 story.** `@effect/sql-kysely` latest is `0.48.1`, with peers `effect ^3.22.3` and `@effect/sql ^0.52.1`, so it is
  Effect 3 only, and there is no Kysely package in the Effect 4.2.1 monorepo. The community `kysely-d1@0.4.0` dialect works with D1 but
  runs outside Effect SQL, so you'd lose `SqlClient` tracing and typed errors and would need to wrap promises yourself.
- **Raw `@effect/sql` (tagged templates + `SqlSchema`/`SqlModel`):** this is the zero-extra-dependency baseline. It fully supports
  D1 through `D1Client` and pairs naturally with plain `.sql` migrations.

## Open questions / spikes

- Does Miniflare (option 1) or Alchemy's `getPlatformProxy` (option 2) run under `bun --bun vitest`?
- Is the Alchemy platform-proxy `D1Database` complete enough for `D1Client` (`prepare().bind().all()/raw()`, `batch`)?
- Does `@effect/sql-d1` work with a `withSession()` session object (read replication)? Probably not needed for v1.
