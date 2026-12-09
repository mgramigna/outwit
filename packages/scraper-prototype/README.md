# PROTOTYPE: extract → assemble on the hardest Seasons (#44)

**Throwaway.** It answers [#44](https://github.com/mgramigna/outwit/issues/44) and lives only on the
`prototype/extract-assemble-hardest-seasons` branch. It has no tests, `any` everywhere, and it doesn't pass lint. Don't merge it.

```sh
bun packages/scraper-prototype/src/fetch.ts   # 12 api.php requests, ~1.1 s apart → .cache/wiki/<revid>.html (gitignored)
bun packages/scraper-prototype/src/run.ts     # extract → assemble (+ overrides) → validateDataset, for 7, 27, 40 and 50
bun packages/scraper-prototype/src/dump.ts <revid>   # debug: print a table's expanded grid
```

`manifest.json` pins the 12 pages it read (titles, page IDs and revision IDs only). The assembled JSON and the full report are
written to `.cache/prototype-out/`. No wiki content is committed.

| File            | Stage                                                                                                    |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| `grid.ts`       | shared pre-processing: Parsoid table → grid (spans clamped, `nomobile` dropped, `<sup>` removed, `data-mw`) |
| `extract.ts`    | three header-label extractors → `CastRow`, `EpisodeRow`, `VoteTable` (`VoteColumn` + `VoterRow`)          |
| `assemble.ts`   | rows → `castaways` + `seasons/<n>.json` shape                                                            |
| `overrides.ts`  | per-Season facts the tables can't give (only Season 7 needed any)                                        |
| `run.ts`        | the pipeline plus `validateDataset` from `@outwit/domain`                                                |

## Result

| Season                      | Extract issues | Assemble result                                                                                   | Validator                                     |
| --------------------------- | -------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| **50** (control)            | 0              | 24 Appearances, 18 councils, 144 Votes, 21 Exits, 11 Jury Votes                                   | **VALID**                                     |
| **27** Blood vs. Water      | 0              | 34 Exits for 20 Appearances, a 2-round council and a rock-draw council, 8 Jury Votes              | 61 violations, all comeback (#47)             |
| **40** Winners at War       | 0              | 33 Exits (13 leaving at once on Day 35), 16 Jury Votes                                            | 50 violations, all comeback (#47)             |
| **7** Pearl Islands         | 0              | 16 Exits, Outcast vote as a council with no Exit (override)                                       | 64 violations, all Outcasts/comeback (#48)    |

These counts are after the parser fixes below. No remaining validator violation is caused by the parser.

## Findings

### 1. Row types: one per table kind covers every variant

- **Cast → `CastRow`.** `tribes[]` is keyed by the phase label under `Tribe Affiliation`. Optional columns (`Relationship`,
  `Redemption Island Status`, `Edge of Extinction Status`) are found by label. A multi-exit Finish is `FinishBlock[]`, split on
  `<hr>`. The Finish/Status vocabulary (`FinishBlock`) is shared with the episode guide.
- **Episode guide → `EpisodeRow`.** It has `departures[]` (the `Voted Out`/`Eliminated (vote)` column) and `sideDepartures[]`
  (the `Redemption Island › Eliminated` or `Edge of Extinction › Left Game` column). The Redemption Island and Edge of
  Extinction layouts **are not separate extractors**: they are two more optional labelled columns.
- **Vote table → `VoteColumn[]` + `VoterRow[]`.** A two-row voter is one `VoterRow` with two ballot slots in that column.
  The jury block is a flag on columns. Councils and rounds are *not* a row type: grouping columns into councils (columns
  sharing one Vote-row cell = one round; `Tie`/`Deadlock`/`Null` continue the council) is `assemble`'s job.

`extract` stays structural, and all game meaning lives in `assemble`: name resolution, councils, rounds, Exits, Exit kind,
ordering and Tribes. That boundary held on all four Seasons. One correction to the map's picture: `assemble` must see **all three
tables of a Season at once**. Councils come from the vote table, Exit kinds and Days from the episode guide, and side
departures only from the episode guide. Phases need both the cast table (labels) and the vote table (start Episode).

### 2. Parser vs override

**Parser fixes (general patterns, all small):**

1. **Parsoid only annotates a template's first emitted element.** `{{tribeboxcolspan|galang|…|Laura M.}}` (S27 E1) emits two
   `<td>`s, and the second has no `data-mw`, only the same `about` id. Cells must inherit the template from their `about` group.
   #37/#39 didn't catch this.
2. **`<hr>` is a separator**, both between the departures in a multi-exit Finish cell (`1st Voted Out / Day 1 <hr> 9th Voted
   Out / Day 18`) and between names in one cell (S40's 13 Day-35 losers share one `Left Game` cell).
3. **`colspan="100%"`** (S50's phase header) must clamp to the table width.
4. **Double-boot grammar:** `11th & 12th Voted Out`, `2nd & 3rd Jury Members` (S50).
5. **`Jury Vote` filler** in the episode guide's final rows.
6. **A trailing `Reunion` row is in the numbered Episode list** of S7, S27 and S50 at these revisions. #39 recorded it only for
   S21, so this is probably recent wiki churn. The Glossary says a reunion is not an Episode, and **the validator doesn't
   catch it** (S50 validated with a "Reunion" Episode 14 before this fix). The parser drops it.
7. **Side departures come from the episode guide, not the vote table's status cells.** In S27, Katie's rock draw and her
   Redemption Island loss are two adjacent identical `Eliminated` cells, so the vote table can't separate them.

**Overrides (S7 only):** the `Post-Re-Entry` phase has no vote-table columns, so its start Episode (8) must be supplied, and
`Outcast Vote` must be declared a council of its own rather than an unknown round marker. **Both are needed *during* assembly.**
An override applied after `assemble` (the map's `assemble → overrides` order) couldn't build the Phase at all. Overrides must be
an **input to `assemble`**, keyed to extracted rows or labels, not only patches on the output dataset. This feeds #45.

**Acknowledgement material (S27):** the cast table's `Switched` means "switched out" for Rupert but "switched back in" for
Laura B. Assembly is right, but the "departures implied by Finish = Exits assembled" cross-check flags her. #45/#46 should
let such a check be acknowledged.

### 3. What failed, and why

- **Parser gaps:** the seven above, all fixed. Voter-name resolution through the Voted Out row's image links resolved **every**
  voter, target and juror in all four Seasons, with no redirect mismatches. #39 lists those mismatches only for 1, 2, 8, 10
  and 30.
- **Source inconsistencies:** S7's missing `Post-Re-Entry` vote-table phase, S27's two meanings of `Switched`, the Reunion rows,
  and the jury block sitting in Episode 13 while the guide lists a 14th (S50).
- **Domain gaps, blocking (every remaining violation):**
  - Duplicate Exits: 63.
  - Voter or target already exited: 89.
  - Tribe Membership after Exit: 14.
  - Finalist with an Exit: 5 (S7 Lillian, S40 Natalie).
  - Phase start collisions: S27 E1 (Day 1 switch) and S7 E8 (re-entry + merge).
  - S7's vote-back council has no Exit, and its Outcasts tribe has no members in the council's Phase.

  All of these are #47/#48, as #40 predicted. No new blocking mechanic surfaced.
- **Domain gaps, losing detail:**
  - Double Duo ballots (S50 E8, one Vote per pair member).
  - `Switched` and duel/return-challenge losses map to `other`.
  - **No source order for simultaneous Exits** (13 on S40 Day 35, 2 on S27 Day 36). `Exit.order` is documented as "copied from
    the source, never inferred", but nothing in the tables orders them. Even ordinary Exits get their order from the vote
    table's column order, because Finish ordinals count per kind ("3rd Voted Out", "1st Eliminated"). → #47.
- **Guesses `assemble` had to make** (none is in the tables):
  - Fire-making = `Eliminated (no vote)` in the jury Episode.
  - A Redemption Island duel comes before that Episode's councils.
  - Episode Day ranges and Billed names are `null` and the page title (#52).
  - IDs are deterministic hashes standing in for #43.

## Verdict

**The `extract` → `assemble` boundary holds.** Three header-label extractors over one grid expansion covered the hardest
Seasons with one row type per table. All seven fixes were general patterns, not Season branches. After them, every
validator failure was a known domain gap, and S50 validated end to end. Two changes to the plan:

1. `assemble` works on a whole Season's tables together.
2. Overrides feed `assemble`; they don't only patch its output.
