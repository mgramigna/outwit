# @outwit/scraper

The Survivor Wiki scraper that builds `data/` and `packages/api/seed/seed.sql`. The commands (`add-season`, `fetch`,
`update`, `build`, `inspect`) and the manifests they pin are described in
[data/sources/README.md](../../data/sources/README.md). Run them with `bun run scraper <command>`.

## Full-corpus regression test

```sh
bun run test:corpus
```

It rebuilds every Season manifested in `data/sources/` from its pinned wiki revisions and survivoR commit, using only
the local cache, and fails unless the rebuild reproduces the committed files byte for byte (#46). Nothing else checks
a re-scrape against the published dataset.

- **Inputs:** the committed manifests, overrides and dataset (its IDs are the ledger the rebuild reuses), plus the
  cache in `packages/scraper/.cache/wiki/` and `packages/scraper/.cache/survivor/`.
- **Compared:** every file under `data/` (Season files, `castaways.json`, the manifests, which the build rewrites when
  a Season's survivoR coverage moves) and `packages/api/seed/seed.sql`. A difference names the file, the Season it
  belongs to (or every Season, for the seed), and the first line that differs. A Season the rebuild _keeps_ instead
  of republishing also fails, since keeping leaves its committed bytes in place without reproducing them.
- **Writes nothing to the checkout:** the build runs on a temporary copy of `data/`, writing its own seed and report.
- **Never uses the network:** the rebuild gets wiki and survivoR clients that die on any call. A pinned revision or
  survivoR table missing from the cache fails the test, naming it and its Season. Fill the gaps with
  `bun run scraper fetch`.
- **Skipped** when either cache directory is missing, with a message naming it and saying to run
  `bun run scraper fetch` (which needs the network).
- **Empty corpus:** with no Season manifests the test still runs and passes. It checks that an empty build reproduces
  `castaways.json` and the seed.

`bun run check` does not run it, because a full rebuild is slow and needs the cache. It does run the tests of the
mechanism itself on an invented corpus (`test/corpus-regression.test.ts`). The real test lives in
`test/corpus/full-corpus.test.ts` and runs through `vitest.corpus.config.ts`.

Its paths come from the scraper's configuration, so `OUTWIT_DATA_DIR`, `OUTWIT_SOURCES_DIR`, `OUTWIT_SEED_SQL_PATH`,
`OUTWIT_OVERRIDES_DIR`, `OUTWIT_CACHE_DIR` and `OUTWIT_SURVIVOR_CACHE_DIR` can point it at another corpus or cache.
