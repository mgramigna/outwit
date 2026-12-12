# Per-Season overrides

Committed per-Season override files live here as `<n>.json` (see
[ADR 0008](../../../docs/adr/0008-overrides-are-pinned-to-source-content.md)). Each file is decoded strictly by an
Effect Schema that rejects unknown properties, and holds:

- `overrides` — **Corrections** (patching one typed field of one extracted row before `assemble`) and **Supplements**
  (stating a fact the tables do not, from a closed set of kinds: `alias`, `exitKind`, `nullField`, `voteBack`,
  `notAPhase`, `midPhaseMove`, `survivorPairing`).
- `acknowledgements` — cross-check acknowledgements keyed by `(check, subject)` recording both values literally. They
  cover both the internal cross-checks between wiki tables and the survivoR cross-check (`survivor_*` checks).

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
- **`survivorPairing`:** fails as redundant when the two names already match, as conflicting when either side already
  matches someone else by name (or a second pairing names the same Castaway or survivoR ID), as unmatched when its
  `wikiPageId` isn't in the Season's cast or its `survivorId` isn't in survivoR's, and as unused when survivoR has no
  Episode of the Season.
- **Acknowledgement:** silences a finding only while both literal values (`ours` and `other`) still match; fails as
  stale when either value changes or the mismatch is gone, and as unmatched when its subject no longer exists.

## Mid-Phase moves (`midPhaseMove`)

A cast-table tribe column and vote-table phase header that record a move within a Phase, not a new Phase, are named by
their printed label (a trailing "Tribe" or "Tribes" aside). Each Appearance whose Tribe there differs from the preceding
column gets a Tribe Membership in the preceding Phase, starting in the Episode of the header's first column. Season
27's "Post-Swap" columns are Laura B. joining Galang on Day 1 after Rupert took her place on Redemption Island (#47):

```json
{
  "kind": "midPhaseMove",
  "phaseLabel": "Post-Swap",
  "revision": 865671,
  "reason": "Only Laura B. changes Tribe there; no tribes are reshuffled."
}
```

It fails as redundant on a label that already reads as a move within its Phase (a Mutiny), as conflicting on a label
the tables name as the original tribes or the merge or when no Appearance changes Tribe under it, and as unused when
neither table prints the label.

## "Exiled" at a Phase's first council

`assemble` reads an "Exiled" cell at a Phase's first Tribal Council as a castaway who sat out the tribe division, and
starts their Tribe Membership at the next council. Someone exiled _after_ joining the Tribe (Season 13's Candice, Season
36's Chris, both sent away by the winners of the Immunity Challenge) only missed the council: a `votetable` `cell`
Correction from `Exiled` to `absent` keeps their Tribe Membership at the Phase's start. The survivoR check compares the
Tribe per Phase, not its start Episode, so it doesn't catch this.

## survivoR pairings (`survivorPairing`)

The survivoR cross-check matches each Appearance to survivoR's cast by name within the Season on every run: our
Castaway's name against survivoR's `full_name`, then the billed name against its `castaway`, taking only matches unique
on both sides. A name that still matches nothing (a nickname or a spelling survivoR doesn't share) blocks the Season
with a `survivor_roster` finding until a `survivorPairing` Supplement pairs it:

```json
{
  "kind": "survivorPairing",
  "wikiPageId": 12345,
  "survivorId": "US0042",
  "revision": 987654,
  "reason": "survivoR lists this Castaway under a former name."
}
```

A pairing only ever links names that don't already match; it is not a crosswalk of every Castaway (ADR 0007).

## survivoR Acknowledgements

A `survivor_*` finding can be acknowledged like any cross-check mismatch, against its `check`, `subject`, and the
literal `ours` and `other` values the build report prints. The subjects are `season` (roster, departure order, cast
size, Winner, premiere and finale dates, Jury Votes, Phases), `castaway` by `wikiPageId` (identity, Exits, Tribe per
Phase, birth date), `episode` (Episode title and air date, and survivoR ballots that match none of our Tribal
Councils), and `tribalCouncil` by `(episode, ordinal)` (a council's ballots). survivoR rows whose `result`, elimination
`vote_event`, or `tribe_status` text the check doesn't know are not findings: they block the Season until the lookup in
`src/check/survivor.ts` is extended, and no Acknowledgement silences them.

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
