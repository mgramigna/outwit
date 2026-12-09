# Research: survivoR as a cross-check

Answers [#41](https://github.com/mgramigna/outwit/issues/41) (child of map [#36](https://github.com/mgramigna/outwit/issues/36)).
Researched 2026-12-09. survivoR is a **cross-check only, never a source** (map #36, Notes).

## Sources and versions

| Source                                                                 | Version                                                                                | Revision                                                                                                   |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [doehm/survivoR](https://github.com/doehm/survivoR)                    | `DESCRIPTION` Version 2.4.0 (`master`)                                                 | [`4e571ca`](https://github.com/doehm/survivoR/tree/4e571ca302e0d97f3d9028d6f38febc544600757) (2026-11-27)  |
| survivoR latest tagged release                                         | [v2.3.12](https://github.com/doehm/survivoR/releases/tag/v2.3.12) (2026-05-27, = CRAN) | tag only, no release assets                                                                                |
| survivoR commit history (`gh api repos/doehm/survivoR/commits?path=…`) | fetched 2026-12-09                                                                     | n/a                                                                                                        |
| survivoR JSON exports, `dev/json/*.json`                               | at `4e571ca`                                                                           | downloaded to a scratch directory outside the repo and profiled with a throwaway script; **not committed** |

Unless stated otherwise, file paths below are relative to the survivoR repo at `4e571ca`. Column meanings are from
its roxygen docs in `man/<table>.Rd`. Counts, coverage and examples are from profiling the JSON exports.

## TL;DR

- **Form:** the repo ships every table as **record-oriented JSON** in [`dev/json/`](https://github.com/doehm/survivoR/tree/4e571ca302e0d97f3d9028d6f38febc544600757/dev/json)
  (the README says it's there "to feed directly into applications"). Each file is one array of flat objects. A
  TypeScript script reads it with `fetch` + `JSON.parse` + an Effect Schema, with no R. Pin a commit SHA:
  `https://raw.githubusercontent.com/doehm/survivoR/<sha>/dev/json/<table>.json`. R's `NA` is encoded as an
  **absent key**, never `null`. Releases carry no assets, and `dev/xlsx/survivoR.xlsx` lags behind (last touched 2026-10-02), so use neither.
- **Coverage:** **US Seasons 1–51, no gaps.** It also has AU, SA, NZ and UK, so filter `version == "US"`.
  **The airing Season 51 is included** but partial: 10 Episodes (through 2026-11-25), 14 boots, 7 castaways still in the
  game with no `result`, and jurors listed with no `finalist`/`vote` yet.
- **Mapping:** castaways ↔ Appearances (one row per Season × person), boot order ↔ Exits, vote history ↔ Votes
  (one row per ballot, with `vote_order` = round, a `nullified` flag and voter/target IDs), jury votes ↔ Jury
  Votes (a juror × finalist cross product with a 0/1 `vote`), and tribe mapping ↔ Tribe Memberships (a full
  snapshot per Tribal Council, which we'd collapse into Phases). The granularity is enough to cross-check every
  concept we author. See the table in §2.
- **Identity:** stable person IDs (`castaway_id`, e.g. `US0477`), consistent across Seasons and name changes, but
  **no Survivor wiki page IDs or URLs anywhere**. We'd match by Season + name, and the survivoR ID then gives a
  second, independent view of returnee identity.
- **Cadence:** updated **weekly during an airing Season**, typically **1–3 days after the US air date**
  (median ≈ 2). A skipped week gets folded into the next update, which puts that Episode 8–10 days behind. Right now Episode 11
  (2026-12-02) is not in yet (7+ days). Tagged/CRAN releases only happen after a Season ends.
- **Verdict:** cheap. Three fetches' worth of logic per table, no auth, MIT licensed, ~12 MB total for the 7–8
  tables we'd use. The real work is a small **normalisation layer** where survivoR's model differs from ours
  (boot order counts re-entries, councils have no number, jury votes are a cross product, Phases must be
  derived). Plus name matching, which must report what doesn't match rather than drop it.

## 1. Form, version and coverage

### How to read it without R

- The `data/*.rda` files are the R package's lazy data, R-specific and not worth parsing.
- [`dev/json/`](https://github.com/doehm/survivoR/tree/4e571ca302e0d97f3d9028d6f38febc544600757/dev/json) holds the
  same tables as JSON. The README says: "You can also access the data in [JSON format](https://github.com/doehm/survivoR/tree/master/dev/json)
  to feed directly into applications" (README.md, intro).
- The JSON files are kept in lockstep with the `.rda` files: the path history of `dev/json/vote_history.json`
  and `data/vote_history.rda` is the same list of commits for all of Season 51 (`d4a75af` "ADD US51" … `04d4a55`
  "US51E10", `4e571ca` "Fix issue #43").
- `dev/xlsx/survivoR.xlsx` was last changed in `c720d36` (2026-10-02, "ADD US51E02"), so it's stale mid-season.
- GitHub releases (`v2.3.12`, `v2.3.9`, …) have **0 assets**. They are tags marking CRAN submissions.
- The README says to "install from CRAN (**v2.3.12**) or Git (**v2.4.0**)" and that "the github version is likely
  to be slightly improved". `master` is the one to read.

Shape (observed):

- Each file is a single JSON array of flat objects, one object per row, with snake_case keys.
- Booleans are JSON booleans, dates are `YYYY-MM-DD` strings, and numbers are numbers.
- **`NA` → key omitted.** No file contains a `null`. A Schema must make every nullable column an optional key.
- Every row carries `version` (`US`/`AU`/`SA`/`NZ`/`UK`), `version_season` (`US51`) and `season` (number).

Sizes of the tables we'd use (`dev/json/`, all versions included):

| Table                      | Bytes | All rows |                                       US rows |
| -------------------------- | ----: | -------: | --------------------------------------------: |
| `castaways`                |  564K |    1,462 |                                           938 |
| `castaway_details`         |  502K |    1,221 | n/a (no `version`; `castaway_id` prefix `US`) |
| `boot_order`               |  226K |    1,487 |                                           944 |
| `vote_history`             |  3.2M |    9,868 |                                         5,908 |
| `jury_votes`               |  242K |    1,655 |                                         1,161 |
| `tribe_mapping`            |  2.5M |   15,622 |                                         8,929 |
| `episodes`                 |  1.8M |    1,243 |                                           737 |
| `season_summary`           |   66K |       77 |                                            51 |
| `boot_mapping` (optional)  |  3.6M |   16,074 |                                         9,609 |
| `tribe_colours` (optional) |   35K |          |                                               |

### Coverage today

- Every table above has US Seasons **1 through 51 with no gaps**.
- **Season 51 is airing and included, but incomplete:**
  - `episodes`: Episodes 1–10, the last aired 2026-11-25. Unaired Episodes are not listed ahead of time.
  - `season_summary`: `winner_id`, `final_vote` absent; `ended` is already filled with `2026-12-14`.
  - `castaways`: 21 rows. 7 (Cristian, Devin, Eric, Jelly, Mike, Sharonda, Thien An) have no `order`/`result`/`place`/`jury`.
  - `boot_order`: 14 rows (orders 1–14, through Episode 10).
  - `vote_history`: orders 1–2 and 4–14. Order 3 is Rob's quit, which has no vote rows.
  - `jury_votes`: jurors-so-far are rows with only `castaway`/`castaway_id`, without `finalist`/`vote`.
  - `tribe_mapping`: has snapshots for Episodes 1–11. The Episode 11 snapshot (Day 21) exists before Episode 11's boot is recorded.
- So a cross-check must treat an **in-progress Season** specially: compare only what survivoR has, and treat
  "survivoR is behind" as expected, not a mismatch.

## 2. Tables mapped to our concepts

Our concepts are from `GLOSSARY.md` and `packages/domain/src`. "Key" is the natural key of a survivoR row
(US-filtered).

| survivoR table → columns                                                                                                                              | Key / granularity                                                                      | Our concept → field                                                                                                          | Notes for the cross-check                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `season_summary` → `season`, `season_name`, `location`, `filming_started`, `filming_ended`, `premiered`, `ended`, `n_cast`, `winner_id`, `final_vote` | one row per Season                                                                     | **Season** → `number`, `title`, `location`, `filmingStart`, `filmingEnd`, `premiereDate`, `finaleDate`; cast size; Winner    | `season_name` is "Survivor: Borneo" (prefix to strip). `ended` may be filled before the finale airs.                                                                                                                                                                                                                                                                                                                                                      |
| `episodes` → `episode`, `episode_title`, `episode_date`, `episode_label`                                                                              | one row per (Season, Episode)                                                          | **Episode** → `number`, `title`, `airDate`                                                                                   | `episode_label` is "Ep 1" … "Finale" (US50 Ep 9 is mislabelled "Ep 8": a label, not the number). No Days per Episode.                                                                                                                                                                                                                                                                                                                                     |
| `castaways` → `castaway_id`, `full_name`, `castaway`, `age`, `city`, `state`, `original_tribe`                                                        | one row per (Season, `castaway_id`) = **one per Appearance** (no duplicates across US) | **Appearance** → `billedName`, `age`, `hometown` (`city, state`); Castaway identity via `castaway_id`                        | `castaway` is the short name as known on the show ("Laura B.", "Thien An"). `full_name` can differ between a returnee's Appearances ("Amber Brkich"/"Amber Mariano").                                                                                                                                                                                                                                                                                     |
| `castaways` → `order`, `result`, `place`, `episode`, `day`, `jury`, `finalist`, `winner`, `jury_status`                                               | per Appearance, **final outcome only**                                                 | derived **Placement**, **Finalist**, **Juror**, **Winner**; final **Exit**                                                   | For a castaway who left and came back, `day` is the final one (docs: missing `day` means "they later returned").                                                                                                                                                                                                                                                                                                                                          |
| `castaway_details` → `castaway_id`, `full_name`, `date_of_birth`, `occupation`                                                                        | one row per person (all versions)                                                      | **Castaway** → `name`, `birthDate`                                                                                           | `occupation` is per person, not Billed per Appearance, so it's a weak check of `Appearance.occupation`. 919/1,221 have `date_of_birth`.                                                                                                                                                                                                                                                                                                                   |
| `boot_order` → `order`, `castaway_id`, `episode`, `day`, `result`                                                                                     | one row per **boot event**, with finalists at the end                                  | **Exit** → `order`, `kind`, `episode`, `day`; **Boot Order**                                                                 | Counts **every** boot, so a castaway who re-entered the game appears twice and the orders run past the cast size (§3). `result` is free text ("5th voted out", "Medically evacuated", "Quit", "Lost final 4 fire challenge", "Lost coin flip", "Ejected", "8th voted out; Quit", …) → map to `ExitKind`.                                                                                                                                                  |
| `vote_history` → `castaway_id` (voter), `vote_id` (target), `vote_order`, `nullified`, `tribe`, `episode`, `day`, `order`, `voted_out_id`, `sog_id`   | **one row per ballot**                                                                 | **Vote** → `voterId`, `targetId`, `round` (= `vote_order`), `nullified`; **Tribal Council** → `episodeId`, `day`, `tribeIds` | Extra/stolen votes add a second row for the same voter (`vote_event` "Extra vote"/"Steal a vote"). Rows with no `vote` are attendees who didn't vote (`vote_event` "Deadlock", "Rock draw", "Fire challenge", "Shot in the dark", "Lost vote on journey", …); drop them when comparing Votes. A **Rock Draw** shows as `vote_event == "Rock draw"`. The voter is always known, so nothing corresponds to our `voterId: null`. No rows for quits/medevacs. |
| `jury_votes` → `castaway_id` (juror), `finalist_id`, `vote` (0/1)                                                                                     | one row per (juror, finalist): a **cross product**                                     | **Jury Vote** = rows with `vote == 1`; **Juror** = distinct `castaway_id`                                                    | Each juror has one row per finalist. For an airing Season, rows exist with no `finalist`/`vote`.                                                                                                                                                                                                                                                                                                                                                          |
| `tribe_mapping` → `episode`, `day`, `castaway_id`, `tribe`, `tribe_status`                                                                            | full snapshot of everyone still in the game, **per Tribal Council day**                | **Phase** (from `tribe_status` changes), **Tribe**, **Tribe Membership**                                                     | `tribe_status`: `Original`, `Swapped`, `Swapped_2`, `Merged`, `Mergatory`, `Redemption Island`, `Edge of Extinction`, `Exile Island`. Collapse consecutive snapshots into Phases and Memberships before comparing.                                                                                                                                                                                                                                        |
| `boot_mapping` → `sog_id`, `order`, `castaway_id`, `tribe`, `tribe_status`, `game_status`                                                             | who's in the game at each stage                                                        | supports Exits/Phases for re-entry mechanics                                                                                 | `game_status`: `In the game`, `Edge of Extinction`, `Redemption Island`, `Returned`, `Exile Island`, `Never started`. Only needed for Redemption Island / Edge of Extinction / Outcasts Seasons.                                                                                                                                                                                                                                                          |
| `tribe_colours` → `tribe`, `tribe_colour` (`#rrggbb`), `tribe_status`                                                                                 | per (Season, tribe)                                                                    | **Tribe** → `color`                                                                                                          | Optional. Hand-entered by the maintainer (README: "tribe colours… manually recorded").                                                                                                                                                                                                                                                                                                                                                                    |

Out of scope for us (exist, ignore): `advantage_*`, `challenge_*`, `confessionals`, `castaway_scores`,
`survivor_auction`, `auction_details`, `journeys`, `viewers`.

### Granularity check against the known hard cases

- **Revotes:** `vote_order` 1, 2, 3… within one `order` (49 US councils have more than one). For example, US51 order 7
  (Episode 5, Day 10, Dina): round 1 tie, round 2 tie, then round 3 with `vote_event` "Unanimous decision" and no
  ballots. Matches our `Vote.round` directly.
- **Nullified votes:** `nullified: true` per ballot (274 US rows). Our `Vote.nullified` maps 1:1.
- **Jury votes:** every US Season 1–50 is present. For example, US50 sums to 11 jury votes (`final_vote` "8-3-0").
- **Multi-tribe councils** (US34, 38, 44, 45): one `order` has rows from several `tribe`s. That maps to one
  Tribal Council with several `tribeIds`.
- **Two boots from one council** (US51 Episode 8, Day 15): orders 10 and 11 share `sog_id` 10 and have the same
  12 attendees. survivoR keys vote rows by boot `order`, so a council that produces two boots appears as two
  orders. Group by (`season`, `episode`, `day`, tribe set) or `sog_id`, not by `order`, to recover our Tribal Councils.
- Known data bugs do happen and get fixed quickly. For example, [doehm/survivoR#43](https://github.com/doehm/survivoR/issues/43) (duplicate
  ballots at US31 E11) was opened and fixed on 2026-11-27 (`4e571ca`). A mismatch can be survivoR's fault, which
  is what the "acknowledgement" escape hatch in #36 is for.

## 3. Where survivoR's model differs (the normalisation the cross-check needs)

1. **Boot order counts re-entries.** In Seasons where someone returned to the game, `boot_order` has more rows than
   the cast: US7 18/16, US22 20/18, US23 20/18, US27 23/20, US38 20/18, US40 22/20. For example, US38 Chris is
   order 3 ("3rd voted out") and order 20 ("Sole Survivor"). US23 Ozzy is orders 7, 9 and 17. Our Exit is at most
   one per Appearance with `order` across the Season. Compare on the **relative order of final departures** (or on
   each Appearance's last `boot_order` row), not on the raw number.
2. **No Tribal Council number.** survivoR's council identity is implicit. Derive it by grouping `vote_history` by
   (episode, day, tribe set) or `sog_id`, then order by `day`/`order`.
3. **Jury votes are a cross product.** Filter `vote == 1`.
4. **No Phases.** Derive them from `tribe_mapping.tribe_status` changes. `Swapped_2` is a second Swap, and `Mergatory`
   (US44/45) and the re-entry statuses need explicit rules that match whatever our domain decides for them.
5. **Exit kinds are free text.** Use a small lookup from `result`/`vote_event` to `ExitKind`. It must fail loudly on
   an unknown string, because new mechanics appear (e.g. US51 "Lost coin flip").
6. **Names carry no wiki identity** (§4).

## 4. Matching survivoR castaways to ours

- survivoR's `castaway_id` (`US0001` … `US0772`) is documented as "Consistent across seasons and name changes e.g.
  Amber Brkich / Amber Mariano. The first two letters reference the country of the version played" (`man/castaways.Rd`).
  772 distinct US IDs, 121 of them with more than one US Appearance. 7 people appear in more than one version.
- **No wiki page IDs or URLs.** There is no URL/ID column in any table. The wiki is cited only at the dataset level
  (`@source` in `R/datasets.R`: survivor.fandom.com Main_Page plus Wikipedia).
- So matching is by **Season + name**, done per Season:
  1. Within one Season, match each of our Appearances to a survivoR `castaways` row by normalised `full_name`
     against our Castaway `name` (the wiki page title), falling back to `castaway` (short name) against our
     `billedName`. Within one Season, names are unique in practice. No US `full_name` maps to two `castaway_id`s.
  2. Anything left unmatched on either side is a **reported mismatch**, never a silent drop (map #36, "Fail loudly").
  3. Once Appearances are matched, `castaway_id` becomes a **second view of identity**. If two of our Castaways map
     to one survivoR ID, or one of ours maps to two, flag it. This checks our cross-Season identity, which ADR 0001
     keys on wiki page ID.
- Name-change cases to expect: US0009 "Jenna Lewis"/"Jenna Lewis-Dougherty", US0027 "Amber Brkich"/"Amber Mariano",
  US0144, US0195, US0371. survivoR's `full_name` is per Appearance, so match within a Season, not globally.
- Whether to commit a survivoR-ID ↔ our-ID crosswalk (fast, stable) or re-match by name each run is open (see the
  questions below).

## 5. Update cadence and lag

Commit dates (UTC) of the `vote_history` path history against US air dates (from survivoR's own `episodes`). Lag =
commit date − air date:

| Season             | Episode lags in days (E1 → finale)                       | Notes                                                                                            |
| ------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| US49 (fall 2025)   | 5, 3, 2, **9**, 2, 1, 5, **10**, 3, 6, 5, 3, 2           | E4 and E8 had no update of their own and arrived with E5/E9 (inferred from path history)         |
| US50 (spring 2026) | 3, 1, 2, 2, 1, 2, 2, 4, 1, 2, 2, 2, 2                    | every week; "ADD complete US50" 2 days after the finale                                          |
| US51 (airing)      | 3, 2, 1, 1, 2, 1, 3, 2, **8**, 1, (E11 ≥ 7 and counting) | E9 arrived with E10 (`04d4a55`, 2026-11-26). E11 aired 2026-12-02 and is not in as of 2026-12-09 |

- **Typical lag: 1–3 days after airing (median ≈ 2).** Worst case: about 10 days, when a week is skipped and folded into
  the next one.
- Commits are small and named by Episode ("US51E10", "ADD US50E12"). Between Seasons there are maintenance commits
  (corrections, new columns, AU/SA/NZ/UK Seasons).
- **Tagged releases / CRAN** come only at the end of a Season (v2.3.9 on 2026-01-08 after US49, v2.3.12 on 2026-05-27
  after US50). Never cross-check against a release, only against a pinned `master` SHA.
- #36 records the wiki as the most frequently updated source (wiki lag was not measured here). So during an airing
  Season, survivoR typically runs **one Episode behind the wiki for about 2 days a week, and sometimes 1–2 Episodes behind
  for a week or more**.

## 6. Verdict: how cheap is it?

**Cheap.** A cross-check stage in `packages/scraper` needs:

- **Fetch:** 7–8 HTTP GETs of `dev/json/<table>.json` at a pinned SHA, about 12 MB total, unauthenticated. Cache the
  files beside the wiki cache. Commit the SHA, like the revision manifest. Don't commit the data.
- **Decode:** one Effect Schema per table, with optional keys for `NA` and `version == "US"` filtering.
- **Normalise** (§3): group councils, filter jury votes, collapse Phases, map `result` text to `ExitKind`, and handle
  re-entry boot rows. This is the only real logic, roughly a few hundred lines, and it is pure and testable with
  hand-written rows.
- **Match** (§4) and **diff**: compare per Season and emit mismatches for the human-review flow in #36 (fix,
  override, or acknowledgement).
- **In-progress Seasons:** compare only up to survivoR's last Episode, and report "survivoR behind" separately from
  mismatches.

License: MIT (`LICENSE.md`, "Copyright (c) 2021 Daniel Oehm"). Not that it matters for a check whose data we
don't commit.

## Open questions surfaced

- **Crosswalk or re-match?** Commit a survivoR `castaway_id` ↔ `CastawayId` crosswalk (stable, makes the identity
  check exact), or re-derive it by name every run?
- **In-progress tolerance:** for the airing Season, what does a "blocked" Season mean when survivoR is just behind?
  Probably: only compare Episodes survivoR has.
- **Domain cases the data exposes:** US51 "Lost coin flip" (Episode 9) has no `ExitKind`. In US51 Episode 1, Lewis started on Exile
  Island with **no tribe** (`tribe_mapping`/`boot_mapping`: `tribe: "No Tribe"`, `tribe_status: "Exile Island"`), so that
  Appearance has no Tribe Membership at the start. Two boots
  came from one council (US51 Episode 8). "Mergatory" Phases (US44/45). Each may stop a Season from validating, which
  belongs to the mechanics survey.
