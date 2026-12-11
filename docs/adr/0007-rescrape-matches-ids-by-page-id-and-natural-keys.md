# A re-scrape matches IDs by page ID and Season-scoped natural keys

Refines the Consequences of ADR 0001. The committed dataset is the ID ledger. Before writing, the scraper reads `data/` and matches each new record to an existing entity. It reuses that entity's ID and mints one only when nothing matches. Only Castaway carries a source reference, `wikiPageId` (the Survivor wiki's numeric page ID). Castaway is the one entity identified across Seasons and the one whose name changes (Amber Brkich/Mariano). A Season matches by its number. Every other entity matches by a natural key within its parent:

| Entity               | Match key                                                                   |
| -------------------- | --------------------------------------------------------------------------- |
| Castaway             | `wikiPageId`                                                                |
| Season               | number                                                                      |
| Appearance           | (Season, Castaway)                                                          |
| Tribe                | (Season, name)                                                              |
| Phase                | (Season, ordinal)                                                           |
| Tribe Membership     | (Appearance, Phase, ordinal by start Episode within that pair)              |
| Episode              | (Season, number)                                                            |
| Tribal Council       | (Episode, ordinal within that Episode)                                      |
| Vote                 | (Tribal Council, round, voter, ordinal of the voter's ballot in that round) |
| Exit / Return        | (Appearance, ordinal among that Appearance's Exits / Returns)               |
| Final Tribal Council | (Season)                                                                    |
| Jury Vote            | (Juror)                                                                     |

A Tribal Council matches within its Episode rather than by its Season-wide number. Inserting a missed council then disturbs only that Episode's councils. A Tribe Membership needs an ordinal because a move within a Phase (ADR 0002, the Season 13 mutiny) gives one Appearance a second membership in the same Phase. The Phase-start membership is first, then moves by start Episode.

## Considered Options

- **A separate committed map from source keys to IDs**: a second artifact that can drift out of sync with the dataset it describes.
- **Deterministic IDs derived from source keys**: no ledger needed, but they reintroduce the meaning-bearing IDs ADR 0001 rejected.
- **Fuzzy content matching** (e.g. matching a Phase by its start Episode so it keeps its ID when an earlier swap is inserted): keeps IDs attached to the same real-world fact through renumbering, but guesses silently.
- **Source references on Season, Episode and Tribe** (each has a wiki page): more stable under renumbering, but Season-scoped keys are enough, and a page ID is one more thing to keep resolving.

## Consequences

- **IDs follow the key, not the fact.** If a correction renumbers Phases or an Episode's councils, an existing ID can move to a different real event, and a dropped entity's ID is simply gone (no tombstones). The PR's data diff is where a human catches this. Nothing is public, so no consumer can be broken yet.
- **Page IDs survive moves but not delete-and-recreate.** If a published Season's cast loses a known `wikiPageId` and gains an unknown one, that Season fails. The fix is a reviewed edit of the Castaway's committed `wikiPageId` in the same PR, so the Castaway keeps its ID. This corrects our record of the source, not a fact, so it is not an override.
- **Names resolve without guessing.** In order: a cell's link target, with redirects followed, gives a page ID. A short plain-text name (voter, target, juror's pick) resolves through a Season-local alias map built from that Season's own linked names. Otherwise, a short name resolves to an Appearance whose cast-table name gives a first name, or first name plus last initial ("Laura B."), that is unique in that Season's cast. (The billed name can't be used, because it _is_ the resolved short name.) This covers the airing Season's players who are still in. Failing that, a committed alias override applies. Zero matches or more than one fails the Season, pointing at the page, revision and cell.
- `wikiPageId` is dataset-only. Whether the API exposes a source link is an attribution question.
- survivoR is re-matched by name per Season on every run, and there is no committed crosswalk to its `castaway_id`. Only a name that matches nothing gets a committed `survivorPairing` Supplement, which fails as stale once the names match on their own (ADR 0008).
