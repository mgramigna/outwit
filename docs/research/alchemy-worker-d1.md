# Research: Alchemy Worker, D1 and custom domain

Answers [#3](https://github.com/mgramigna/outwit-rewrite/issues/3). Researched 2026-12-08.

## Source and version

- **Pin:** `alchemy@2.0.0-beta.88` and `@alchemy.run/cloudflare@2.0.0-beta.88`. This is npm's `latest`
  dist-tag (`next` is the older `2.0.0-beta.72`). There is **no stable (non-beta) v2 release**, so the "latest stable
  v2" is this beta.
- **Workspace status:** the ticket assumed Alchemy was not yet a dependency. In fact the root `package.json` already
  has both packages as root `devDependencies` at exactly `2.0.0-beta.88` (outside the `catalog`), and `bun.lock`
  resolves them. So this is a **matching revision**, but the dependency sits at the root rather than in
  `packages/api`.
- **Upstream:** `https://github.com/alchemy-run/alchemy`, tag `v2.0.0-beta.88` → commit
  [`2de9f77`](https://github.com/alchemy-run/alchemy/tree/2de9f7785a9089e270d93730e3172e7e50094e6c). npm metadata gives
  `packages/alchemy` and `packages/cloudflare` as the package directories (there is no published `gitHead`; the tag is
  the evidence). `packages/cloudflare/package.json` at that commit reads `"version": "2.0.0-beta.88"`.

All file paths below are relative to that commit. Link prefix:
`https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/`.

## Compatibility with the workspace's `effect@4.2.1`

| Package (from `bun.lock`)                                | Peer `effect` | Satisfied by 4.2.1?          |
| -------------------------------------------------------- | ------------- | ---------------------------- |
| `alchemy@2.0.0-beta.88`                                  | `~4.2.0`      | yes                          |
| `@alchemy.run/cloudflare@2.0.0-beta.88`                  | `~4.2.0`      | yes                          |
| `@alchemy.run/{sql,cloudflare-runtime,…}`                | `~4.2.0`      | yes                          |
| `@effect/sql-d1@4.2.1` (direct dependency of cloudflare) | `^4.2.1`      | yes                          |
| `@distilled.cloud/*@1.0.0-rc.23`                         | `~4.1.7`      | **no** (peer range mismatch) |

- Alchemy's own monorepo pins `effect: 4.2.0` via `overrides` (`pnpm-workspace.yaml`), so upstream tests run against
  4.2.0, not 4.2.1. Patch-level drift is low risk.
- `@distilled.cloud/*` (Alchemy's generated Cloudflare API clients) declare `effect ~4.1.7`, which 4.2.1 does not
  satisfy. Alchemy ships them against 4.2.0 itself, so in practice this is a peer warning, not a blocker. Watch for it
  if bun's peer handling ever becomes strict.
- Alchemy's examples import `effect/http/*` and `effect/http-api/*` (for example
  `examples/monorepo-single-stack/backend/src/Service.ts`). In `effect@4.2.1` these are stable top-level exports
  (`"./http"`, `"./http-api"` in `packages/effect/package.json` at `effect@4.2.1`). They are no longer under
  `unstable/`, so the `references.toml` comment saying HttpApi lives in `src/unstable/` is out of date for 4.2.x.
- `@alchemy.run/cloudflare` declares `@cloudflare/workers-types ^5.0.0` as a peer. The root already has
  `5.20261207.1`; Alchemy pins `workerd 1.20261117.1` for local dev.

## 1. The Worker, built from a bun monorepo package

The Effect-native shape is a class that declares the infrastructure **and** serves as the runtime entry module:

```ts
// packages/api/src/Api.ts (shape from examples/cloudflare-effect-sql-d1/src/Api.ts)
export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  { main: import.meta.url /*, routes / domain / workersDev … */ },
  Effect.gen(function* () {
    const d1 = yield* Cloudflare.D1.QueryDatabase(Database);
    const sql = yield* SQL.D1(d1);            // an @effect/sql-d1 D1Client (a SqlClient)
    return { fetch: /* HttpApp effect */ };
  }).pipe(Effect.provide(Cloudflare.D1.QueryDatabaseBinding)),
) {}
```

- `main` is the entry module. Alchemy bundles it with rolldown before upload (`WorkerProps.main`, `bundle`,
  `packages/cloudflare/src/Workers/Worker.ts` ~L790–L1027). No separate build step or wrangler config is needed.
- `fetch` can be an `HttpApiBuilder.layer(...)` turned into an HTTP effect with `HttpRouter.toHttpEffect`
  (`examples/monorepo-single-stack/backend/src/Service.ts`). That fits the Effect `HttpApi` plan directly.
- A stack file (`alchemy.run.ts` by default; `--config/-c` overrides it, see `website/src/content/docs/cli/dev.mdx`) is
  the composition root. It `export default Alchemy.Stack(name, { providers, state }, Effect.gen(...))` and yields the
  Worker class (`examples/cloudflare-effect-sql-d1/alchemy.run.ts`).
- **Monorepo:** `examples/monorepo-single-stack/` keeps one `alchemy.run.ts` at the root that imports the Worker class
  from a workspace package (`./backend/src/Service.ts`). Per-package `deploy`/`dev` scripts call `alchemy deploy` /
  `alchemy dev`. For outwit, the options are a root `alchemy.run.ts` importing `packages/api/src/Api.ts`, or a stack
  file inside `packages/api`. Either works.
- **cwd matters:** migration directories and `importFiles` are resolved against `process.cwd()`
  (`rootDir = process.cwd()` in `packages/cloudflare/src/D1/Database.ts`; `readSqlFile` uses
  `path.resolve(directory, name)` in `packages/sql/src/SqlFile.ts`). Run `alchemy` from the directory the paths are
  written relative to.
- Physical names default to `${app}-${stage}-${id}` (`DatabaseProps.name` doc; Worker `name` is "derived from the
  stack, stage, and logical ID"). Stages isolate state: `alchemy deploy` defaults to `live_$USER` and `alchemy dev` to
  `dev_$USER` (`website/src/content/docs/cli/dev.mdx`). Deploy prod with an explicit `--stage prod`.

## 2. D1 bound to the Worker

- Declare the database with `Cloudflare.D1.Database("Database", { migrations: "./migrations" })`
  (`examples/cloudflare-effect-sql-d1/src/database.ts`).
- Bind it inside the Worker with `yield* Cloudflare.D1.QueryDatabase(Database)` and
  `Effect.provide(Cloudflare.D1.QueryDatabaseBinding)`. Yielding the database inside the Worker's effect is what
  creates the binding; no `env` map or binding name is needed.
- `SQL.D1(d1)` (`packages/cloudflare/src/D1/SQL.ts`) wraps it as a real `@effect/sql-d1` `D1Client`, which implements
  `effect/sql/SqlClient`. The client is built lazily, once per Worker event, and "deploy / plan-time invocations never
  touch D1".
- Useful props (`DatabaseProps`, `Database.ts` L41–L123): `primaryLocationHint` (changing it replaces the database),
  `readReplication` (the only prop that can change in place), `jurisdiction`, `importFiles`, `clone`. There is also
  `Database.lookup({ name | databaseId })` for an unmanaged database.

## 3. D1 migrations and fixture seeding on deploy

**Migrations** (`Database.ts` L80–L102, L586–L604; `examples/cloudflare-effect-sql-d1/migrations/0001_init.sql`):

- `migrations` takes a directory, `{ dir, table? }`, or a `Drizzle.Schema`. `.sql` files are sorted by numeric prefix
  (`packages/sql/src/SqlFile.ts`) and applied **as part of the resource's reconcile on every `alchemy deploy`**. Files
  already applied are skipped.
- Alchemy tracks applied migrations in its own `__alchemy_migrations` table. If the database was previously migrated
  by wrangler or drizzle-kit, Alchemy converts that history into its table once.
- History is forward-only and linear. A file that sorts before an applied one fails with
  `NonLinearMigrationHistoryError`. Editing or deleting an applied file fails with `RewrittenMigrationHistoryError`.

**Seeding with `importFiles`** (`Database.ts` L103–L111, L606–L617; `applySqlImports` in `packages/sql/src/SqlFile.ts`):

- `importFiles: ["./fixtures/seed.sql"]` runs **after** migrations through Cloudflare's D1 import API
  (`ImportDatabase.ts`; see https://developers.cloudflare.com/d1/best-practices/import-export-data/).
- Each file is hashed and re-imported **only when its contents change**. A re-import runs the whole file again on top of
  the existing data; Alchemy does not truncate first. **Seed SQL must therefore be idempotent:** for example
  `DELETE FROM …;` followed by `INSERT`, or `INSERT OR REPLACE`. _(Inference from the code; not stated in the docs.)_
- This fits the map's "one import path" requirement if the fixture pipeline is: fixtures (validated against the domain
  schemas) → generated `.sql` file → `importFiles`. The same file then seeds both local and prod (see section 5). The
  future scraper would produce the same artifact.
- `clone` (copying data from another D1 database) runs only when the database is first created, so it is not a seeding
  mechanism.

## 4. Route at `outwit.dev/api/*` vs a custom domain

Alchemy supports both on the `Worker` itself (`WorkerProps.domain` / `routes`, `Worker.ts` L968–L995). The zone must
already exist in the account. Alchemy looks it up by name (`GET /zones?name=`) unless you pass
`zoneId`/`zoneName`/`zone` (`WorkerDomainConfig`, `WorkerRouteConfig`, L232–L349).

**Zone route (fits the `/api` path):**

```ts
routes: [{ pattern: "outwit.dev/api*", zoneName: "outwit.dev" }];
```

- Alchemy creates and updates routes in the Worker's reconcile (`reconcileRoutes`,
  `packages/cloudflare/src/Workers/WorkerProvider.ts` ~L4500). It does **not** create DNS for them.
- A route only fires on a hostname proxied by Cloudflare. Alchemy's `WorkerRoute` docs say to "pair the route with a
  proxied DNS record (an `AAAA 100::` placeholder is the conventional choice when the Worker is the only origin)"
  (`packages/cloudflare/src/Workers/Route.ts` L76–L118). The map rules out a landing site, so `outwit.dev` has no
  origin. Add the placeholder in the stack:
  `Cloudflare.DNS.Record("Apex", { zoneId: zone.zoneId, name: "outwit.dev", type: "AAAA", content: "100::", proxied: true })`,
  with `const zone = Cloudflare.Zone.Zone.lookup({ name: "outwit.dev" })` (`Zone/Zone.ts` L213–L230). Check first
  whether an apex record already exists.
- **Pattern semantics** (`Workers/RoutePattern.ts`): a trailing `*` is a plain prefix match. `outwit.dev/api/*` does
  **not** match bare `/api`, while `outwit.dev/api*` matches `/api`, `/api/…`, and also `/apifoo`. Use `api*` (or both
  patterns) if `/api` itself should serve the docs page.
- The Worker receives the **full path** (`/api/...`); a route does not strip the prefix. The `HttpApi` must be mounted
  under `/api`. _(Cloudflare routing behaviour, consistent with Alchemy's local route emulator, which forwards the
  original request.)_
- Routes carry no ownership marker. If a route with the same pattern already exists, Alchemy reports it as
  `Unowned` and refuses to take it over without `--adopt` (`Route.ts` L84–L88).
- With only routes, the Worker's `url` output stays its `workers.dev` URL. Set `workersDev: false` to turn that off
  (`WorkersDevConfig`, L208–L230).

**Custom domain (alternative):** `domain: "outwit.dev"` attaches a Cloudflare custom domain and manages its DNS record
and edge certificate automatically. `https://outwit.dev` then becomes the `url` output (L237–L247). Custom domains are
whole hostnames with no path, so this gives the Worker **all of** `outwit.dev`, not just `/api`. It is the simpler
setup (no placeholder record), but it claims the apex, and a future landing site would have to coexist through routes.
A subdomain such as `api.outwit.dev` would also be simpler, but conflicts with the map's tentative `outwit.dev/api`.

**Recommendation:** use a zone route `outwit.dev/api*` plus a proxied `AAAA 100::` apex placeholder, both declared in
the stack, with `workersDev: false` in prod. This keeps the apex free and matches the map's path. Choose `domain` only
if the map changes to a dedicated hostname.

## 5. Local dev (`alchemy dev`, local D1)

- `alchemy dev` re-runs the stack under `bun --watch`. Workers run in **workerd** (the production runtime; Alchemy uses
  it directly rather than through miniflare) and serve at `http://localhost:<port>`
  (`website/src/content/docs/cloudflare/local-development.mdx`).
- D1 has a **local provider** (`ProviderLocal`, `Database.ts` L642–L766). The database is a `dev:`-prefixed id backed by
  workerd's D1 simulator (Durable Object SQLite under `.alchemy/local/d1`). **`migrations` and `importFiles` run
  locally through the same code path** (an ephemeral gateway workerd, `LocalD1Gateway.ts`). If the local data has been
  wiped, the import files are re-applied. So fixtures load the same way locally and in prod.
- Zone routes are emulated locally: each route's `url` becomes a local listener for its hostname
  (`Worker.ts` L990–L993; `Route.ts` L90–L93).
- No Cloudflare credentials are strictly required for local resources. `localAccountId` falls back to
  `CLOUDFLARE_ACCOUNT_ID`, then to the profile, then to an all-zero account id (`LocalAccount.ts`). However,
  `state: Cloudflare.state()` keeps local-dev state in the remote store too, so it needs credentials. A
  `localState()` stack, or a dev-specific state choice, avoids that. _(Inference.)_
- Doc inconsistency: `cli/dev.mdx` says "resources are deployed to the cloud while Workers run in the local dev
  runtime". The provider source and `local-development.mdx` show D1 running fully locally. The source wins.
- Stages: `alchemy dev` uses `dev_$USER` by default, so it never touches the deployed `prod` stage.
- Alchemy's own deploy-then-test harness (`@alchemy.run/test/Bun`, `examples/cloudflare-effect-sql-d1/test/integ.test.ts`)
  targets `bun:test`, not vitest. How tests should work belongs to the D1 + Effect SQL / testing ticket.

## 6. State and credentials

**Credentials** (`website/src/content/docs/cloudflare/setup.mdx`, `packages/cloudflare/src/Credentials.ts`):

- **Locally:** `alchemy profile edit --add Cloudflare`, then OAuth or a pasted API token. The result is saved to
  `~/.alchemy/profiles.json` (the `default` profile; select others with `--profile` or `$ALCHEMY_PROFILE`). No wrangler
  login is needed. For OAuth, enable "Account API Token Provisioning" on the consent page.
- **CI:** set `CLOUDFLARE_ACCOUNT_ID` plus `CLOUDFLARE_API_TOKEN` (or `CLOUDFLARE_API_KEY` + `CLOUDFLARE_EMAIL`).
- **Token permissions:** the CI guide's default list (`website/src/content/docs/environments/ci.mdx` ~L406–L420)
  includes `Workers Scripts Write`, `D1 Write`, `Account Settings Write`, `Secrets Store Write` (needed by
  `Cloudflare.state()`; explained at ~L465), and `Workers Tail Read`. That list is account-scoped only. This stack also
  needs **zone-scoped** permissions on `outwit.dev`: Zone Read (zone lookup), Workers Routes Write, and DNS Write for the
  placeholder record. _(Inferred from the resources used; not listed in Alchemy's docs.)_

**State store** (`website/src/content/docs/state-store/index.mdx`):

- `Alchemy.localState()` (used by the examples) writes to `.alchemy/state/<Stack>/<stage>/…json`; add `.alchemy/` to
  `.gitignore`. It suits a solo setup that only deploys from one machine.
- `Cloudflare.state()` is the recommended shared store. It is a Worker plus a Durable Object (SQLite) in your account.
  State is encrypted at rest, and the token and key live in the account's Secrets Store. The first deploy, plan, or dev
  run bootstraps it automatically, **except under `CI=true`**, where you must run `alchemy state bootstrap` beforehand.
  The client credentials are cached at `~/.alchemy/profiles/<profile>/state-stores/cloudflare.json`. In CI they are
  re-resolved on each run through an edge-preview Worker, which is why `Secrets Store Write` is needed. One store is
  shared across all stacks and stages in the account. Options: `workerName`, `accountId` (pin the account), `domain`.
- **Recommendation:** use `Cloudflare.state()` once deploys run from CI, and bootstrap it once from a local admin
  profile. `localState()` is fine until then.

## Open questions and risks

- **Beta software:** v2 has no stable release yet (beta.88). Expect API churn; this repo should pin exact versions, as
  it already does.
- **`@distilled.cloud` peer range** `~4.1.7` vs `effect@4.2.1`: upstream accepts it, but it is unverified.
- **Seed idempotency** for `importFiles` re-imports needs a convention, which the fixture-import ticket should settle.
- **Apex DNS:** check whether `outwit.dev` already has DNS records before the stack adds an `AAAA 100::` placeholder.
- The zone-scoped token permissions are inferred and should be checked on the first CI deploy.
