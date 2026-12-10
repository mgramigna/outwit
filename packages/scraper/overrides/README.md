# Per-Season overrides

Committed per-Season override files live here as `<n>.json` (see
[ADR 0008](../../../docs/adr/0008-overrides-are-pinned-to-source-content.md)). Each file is decoded strictly by an
Effect Schema that rejects unknown properties, and holds:

- `overrides` — **Corrections** (patching one typed field of one extracted row before `assemble`) and **Supplements**
  (stating a fact the tables do not, from a closed set of kinds: `alias`, `exitKind`, `nullField`).
- `acknowledgements` — cross-check acknowledgements keyed by `(check, subject)` recording both values literally.

Every entry requires `reason` (free text with evidence) and `revision` (the wiki revision ID it was written against,
for context only — a revision bump alone never invalidates an entry). Keys are always source keys (Season and Episode
numbers, `wikiPageId`, printed Phase and Tribe labels, and a Tribal Council as `(episode, ordinal)`), never row
positions or Outwit entity IDs.

## Staleness

Any stale, redundant, conflicting, unused, unmatched, or undecodable override fails only its Season and is listed in
the build report with page, revision, and key:

- **Correction:** fails when the source no longer shows `expected`, when the source already shows `value`, or when its
  source keys match nothing.
- **Supplement:** fails when the tables now supply its fact (agreeing or conflicting) or when it is never consumed.
- **Acknowledgement:** silences a finding only while both literal values (`ours` and `other`) still match; fails as
  stale when either value changes or the mismatch is gone, and as unmatched when its subject no longer exists.

## Personal data removal (`nullField`)

Personal-data takedown requests (such as removing a Castaway's `birthDate`, `age`, `hometown`, or `occupation`) use a
`nullField` Supplement rather than a Correction so the removed value is never committed in git. By convention, a
`nullField` override's `reason` states only that the field was removed at the Castaway's request (for example,
`"Removed at the Castaway's request"`) and **never restates the removed value**.

## Shared Castaway facts across Returnee Seasons

A Returnee's `Castaway` record in `data/castaways.json` is shared across all of their Seasons (ADR 0009), so per-Season
overrides targeting a shared Castaway fact (`birthDate` via `nullField` or `castaway` Correction) are reconciled across
all published Seasons independently of Season build order:

- A `nullField` takedown on `birthDate` in any published Season holds in `castaways.json` (`birthDate: null`). If
  another Season supplies a non-null `castaway:birthDate` Correction for the same `wikiPageId`, that Season is blocked
  with `override_conflict` while the takedown holds.
- Otherwise, if one or more published Seasons supply a `castaway:birthDate` Correction and all agree on the same value,
  that value holds in `castaways.json`. If two Seasons supply different values, all conflicting Seasons are blocked with
  `override_conflict` so no override is silently overwritten.
