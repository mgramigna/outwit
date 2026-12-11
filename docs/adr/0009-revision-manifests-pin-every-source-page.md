# Revision manifests pin every source page; the cached Parsoid HTML is the reproducible input

Every page the scraper reads is pinned by revision ID in a committed manifest under `data/sources/`, so the manifests travel with the CC BY-SA dataset as its attribution (ADR 0005). Each Season's manifest pins its three pages (season page, `Template:S<n>epguide`, `Template:S<n>votetable`). One shared manifest pins the pages no single Season owns: every castaway page, keyed by wiki page ID, and `Template:Tribecolor`. A Returnee's page therefore has one pin, and one birth date. Castaway pages are discovered only from the pinned cast tables' links, resolved through redirects. The shared manifest also records each redirect a link took, so a rebuild resolves every link without the wiki. Pins move only through an explicit `update` command, so every source change reaches review as a manifest diff alongside the data diff it causes. `build` re-parses what's pinned and never moves a pin.

The gitignored local cache, keyed by revision ID, holds each revision's wikitext (checked against the manifest's `sha1`) and its Parsoid HTML. `extract` reads the Parsoid HTML, infobox values included (an older cache's leftover `properties.json` is ignored). MediaWiki renders an old revision with its templates' _current_ versions, so HTML re-fetched by `oldid` is equivalent, not byte-identical. The cached HTML is the reproducible input. Rebuilding a lost cache can change output, and any change shows up as an ordinary data diff to review.

## Considered Options

- **Parse wikitext, the only byte-exact artifact**: cell boundaries and attributes are emitted by templates (`tribebox`, …), so a static parser has to emulate them. Wikitext is still cached, because it comes batched and is the fallback if Parsoid access goes away.
- **Pin everything per Season, duplicates included**: a Returnee's castaway page could be pinned at two revisions and give two values for one Castaway fact.
- **Discover Seasons from a wiki category**: titles are irregular and adding a Season is a rare, reviewable act. The set of Season manifests is the Season list, extended by `add-season <n> "<title>"`.
- **Manifests next to the overrides in `packages/scraper/`**: they would then not ship with the data they attribute.

## Consequences

- Updating a Season can move a shared castaway pin, which changes that Castaway's other Seasons too. The data diff shows it.
- A full-corpus test reproduces committed `data/` from the cache, not from the network.
