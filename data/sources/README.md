# Revision manifests

Each wiki-derived Season has a manifest here that pins every Survivor Wiki page it was built from to an exact
revision (see [ADR 0009](../../docs/adr/0009-revision-manifests-pin-every-source-page.md)). Those revisions are the
attribution for that Season's data; the full notice is in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).

No Season has been scraped yet, so there are no manifests. Once added via `bun run scraper add-season <n> "<title>"`,
each Season's manifest will live at `seasons/<n>.json`. A Season with no manifest here is synthetic test data and
contains nothing from the wiki.
