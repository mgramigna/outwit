# The source dataset owns entity identity

Every entity (Season, Castaway, Appearance, and those that follow) has an opaque, type-prefixed ULID ID (e.g. `cst_01JEX…`) that is minted once and committed in the source dataset (hand-written fixtures now, scraper output later). The SQL generator and importer copy IDs and never mint them, and they fail on an entity without one. We need IDs that stay the same across re-imports so the idempotent seed SQL and API consumers keep pointing at the same entities. IDs minted by the database or at import time would change on every import. Slugs or hashes of natural keys would change whenever a name is corrected.

## Considered Options

- **Readable slugs** (`rob-mariano`) or **hashes of natural keys**: deterministic, but tied to facts that can change (spelling fixes, name changes), and they invite consumers to parse meaning out of IDs.
- **IDs minted at import time**: simplest, but every re-import breaks every stored reference.

## Consequences

Matching a re-scraped record to an existing entity is the scraper's job. It will key on a stable source reference (the Survivor wiki's numeric page ID, which a nickname redirect resolves to) and mint an ID only for an entity it hasn't seen before. ADR 0007 sets out how this matching works for every entity. Natural keys such as season number remain ordinary facts; whether URLs also accept them is an API design question.
