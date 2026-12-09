# Overrides are pinned to source content and fail when stale

The scraper's committed overrides are inputs to `assemble`, not patches on its output. A **Correction** replaces one typed field of one extracted row, keyed by labels the source prints (table, row, column) and by source keys (Season and Episode numbers, a Castaway's wiki page ID, Phase and Tribe labels; see ADR 0007), never by row position or by our IDs. A **Supplement** states a fact the tables don't, from a closed set of kinds that each hook into `assemble`. Season 7's `Post-Re-Entry` Phase start can't be added after assembly, because the Phase can't be built without it, and our IDs don't exist yet at that point. Each Correction records the value it expects the source to show. An override, or an Acknowledgement of a cross-check mismatch, that no longer fits the source fails its Season. That covers a source that changed, a source that now says the same thing on its own, and a key that matches nothing. Unchecked overrides would silently rewrite values a wiki editor has since fixed or changed, and silent loss is what the scraper exists to avoid.

## Considered Options

- **Patches on the assembled dataset by entity ID**: simple, but too late for facts assembly needs, and keyed by something a reviewer can't check against the page.
- **Patches by table coordinates**: break whenever a revision adds or reorders a row.
- **Pinning to a revision ID**: every edit to the page invalidates every override, even edits that don't touch the overridden cell. Overrides record the revision they were written against, but only for context.

## Consequences

- A wiki fix "breaks" the run on purpose: the PR deletes the now-redundant override.
- Every Supplement kind must detect when the tables supply its fact themselves, so a redundant or conflicting Supplement can fail.
- Corrections never add or remove rows or columns. A structural gap is a parser fix (a general pattern) or a Supplement (a one-off).
