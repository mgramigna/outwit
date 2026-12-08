# Derived facts are computed at import and stored as columns

D1 holds one normalized table per entity. Facts derived from the source dataset (an Appearance's Placement, its `is*` flags, and the sort keys behind derived list orders such as boot order) are computed at import time by pure functions in `packages/domain` and written as ordinary columns. The Worker only reads columns. The source dataset never contains these facts: an author or the scraper writes Exits, Jury Votes and the Winner, and the import derives the rest. Data changes only when an import runs, so stored derivations can't go stale, and the rules (shared Placements for tied Finalists, Jurors as whoever cast a Jury Vote) live once in tested TypeScript instead of in SQL.

## Considered Options

- **Derive in SQL at read time** (views, window functions): no stored copies, but the Placement rules become hard-to-test SQL, and keyset pagination over a computed order is fiddly.
- **Prebuilt JSON documents per resource**: the simplest reads, but every embed and summary is duplicated, and filters and pagination still need tables.

## Consequences

- "Placement is never stored" (from the Season and Appearance design) means it is never _authored_. A generated column doesn't break that.
- Derived list orders get their own stored sort keys (`appearance.boot_order`, `tribe.first_phase_ordinal`), so each list is a plain indexed keyset.
- The database enforces only single-table constraints, uniqueness and simple foreign keys. Rules spanning rows are validated by the domain during import, not by triggers or composite foreign keys.
- Whatever imports data (the fixture generator now, the scraper later) must call the same domain functions. Nothing may write these columns any other way.
