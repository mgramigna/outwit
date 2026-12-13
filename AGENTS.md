# Outwit

Outwit is a Survivor (the TV show) HTTP API, written in TypeScript + Effect. This repo is a **greenfield** rewrite of
[mgramigna/outwit-legacy](https://github.com/mgramigna/outwit-legacy) (see `references.toml` → `examples.outwit`).

**Greenfield, not a port.** The repo and the API are public, but there are no known users yet, so there is no
compatibility to keep: routes, response shapes, IDs, domain models, and naming are all open, and breaking changes are
free. Everything committed or written in issues and PRs is public too. Design from the decisions
recorded in this repo (`GLOSSARY.md`, `docs/adr/`, the wayfinder map), never by porting the original. Read the original
only to answer a specific question (e.g. "what Survivor edge cases did it hit?"); never copy its code, schemas, or route
layout as a default, and never justify a design with "the original did it this way".

Direction so far:

- Scope is the **HTTP API**, served from the dataset in `data/`, which the scraper builds from the Survivor Wiki.
- Deployed as a **Cloudflare Worker** via **Alchemy**, on the `outwit.dev` domain (already owned).

## Workspace

Bun monorepo (`packages/*`, versions pinned via the root `catalog`), Effect 4, TypeScript 7 project references,
type-checked with Effect-patched [tsrs](https://github.com/oxc-project/tsrs) (never `tsc`).

- `packages/api` — the HTTP API (Worker entry point)
- `packages/domain` — the dataset's schemas and validation rules
- `packages/scraper` — builds `data/` and the API's seed from the Survivor Wiki

Commands:

- `bun run check` — format check, lint, typecheck, tests (run before finishing any change)
- `bun run fmt` / `bun run lint:fix` — oxfmt / oxlint with fixes
- `bun run typecheck` — `tsrs -b` across `tsconfig.packages.json` and `tsconfig.tools.json`
- `bun run test` — vitest projects; tests live in `packages/*/test/**/*.test.ts` and use `@effect/vitest`

D1 migrations in `packages/api/migrations/` are append-only: never edit, rename or delete an existing file; add the
next numbered `.sql` file instead. Verify fails otherwise (`bun run check:migrations <base>`), and `alchemy dev`
rejects a local database whose applied migrations were rewritten.

Lint is oxlint with the `@effect/tsgo` recommended preset, every `effecttsgo/*` diagnostic, and the vendored
anti-slop rules (`tools/oxlint/anti-slop`, see its `UPSTREAM.md`). Fix violations rather than disabling rules;
type assertions need a `SAFETY:` comment. `bun install` runs `effect-tsgo patch --tsrs --oxlint`, so `tsrs`, `oxlint`,
and `oxlint-tsgolint` must stay on versions the pinned `@effect/tsgo` supports (see its README's supported-versions
table; tsgo rejects unsupported versions). `typescript` stays installed only because `@effect/tsgo` requires it.

Comments carry what the code can't say: why a choice was made, a non-obvious constraint or gotcha, or what a value
means (what `null` signals, which index backs a query's order). Code that reads clearly on its own gets no comment.

## Effect

Use the `effect` skill (`.agents/skills/effect/SKILL.md`) when writing Effect code: services, layers, schemas,
config, HTTP, and tests.

## Reference source

For third-party API, implementation, or usage questions (Effect, Alchemy, the original Outwit, …), use the
`reference-repos` skill before searching `node_modules`. Match the source to the importing workspace's dependency
version and fetch missing references on demand. See `references.toml` for pinned upstreams and example repos. The
original Outwit is a prior-art reference only (see "Greenfield, not a port" above).

## Agent skills

### Issue tracker

Use GitHub Issues for `mgramigna/outwit` (not the original, now `mgramigna/outwit-legacy`). See `docs/agents/issue-tracker.md` when filing, reading, or updating tickets.

### Triage labels

Use the default five triage labels. See `docs/agents/triage-labels.md` when triaging issues.

### Domain docs

This repo is single-context. See `docs/agents/domain.md` before exploring domain terminology or design decisions.
