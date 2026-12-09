# Research: Table shapes across every Season page

Answers [#39](https://github.com/mgramigna/outwit/issues/39) (map: [#36](https://github.com/mgramigna/outwit/issues/36)).
Researched 2026-12-09.

No wiki content is reproduced here. Column labels are quoted because they are the structure being catalogued; markup
snippets use `<name>`/`<tribe>`/`<n>` placeholders.

## Sources

| Source                                                                                                                                      | What was read                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `https://survivor.fandom.com/api.php?action=parse&prop=wikitext\|text\|revid\|sections`                                                     | All 51 US Season pages, Season 1 through the airing Season 51. Revision IDs are in the [matrix](#per-season-matrix)        |
| Same endpoint, `parsoid=1`, on `Template:S7votetable` @ 863184, `Template:S45votetable` @ 861100, `Template:S50votetable` @ 861125          | Checks that the shapes carry over to the Parsoid HTML that [#37](https://github.com/mgramigna/outwit/issues/37) recommends |
| Same endpoint on 7 castaway pages, 2 tribe pages, `Template:Tribebox`, `Template:Tribebox2`, `Template:S45epguide`, `Template:S45votetable` | Castaway/tribe infobox fields and the template mechanics                                                                   |

`Survivor 52` returns `missingtitle`: there is no page yet. Season 51 is airing: 12 episodes so far, no winner, no jury
vote.

**Method.** About 70 requests, serial, ~1.1 s apart, with a descriptive non-browser User-Agent. Throwaway Bun scripts
(cheerio) expanded every top-level table into a grid with one generic rowspan/colspan expansion, then tallied header rows,
widths, spans, cell vocabulary (`<sup>` stripped through the DOM), background colours, `<s>`/`<i>` usage and footnote anchors.
Every count below comes from those scripts. I read the outliers cell by cell. The survey used legacy parser HTML
(`prop=text`). For three vote tables, Parsoid HTML of the template page gave **identical** row counts, per-row grid widths and
span counts (99/99, 28/28 and 89/89 spanning cells), so the shapes here hold for Parsoid too.

## TL;DR

- **Every Season page is laid out the same way.** All 51 pages have the h2 sections `Castaways`, `Season Summary` and
  `Voting History`, each holding **exactly one** top-level table. There is **no separate jury-vote table**: the jury vote is
  the last columns of the vote table. The episode guide and the vote table are transcluded from **`Template:S<n>epguide`**
  and **`Template:S<n>votetable`**, which have their own revisions. The cast table is written on the Season page itself.
- **One shape family per table kind, not many shapes.** What changes by era is which tribe-phase columns exist, a handful
  of optional mechanic columns, and the cell vocabulary. Every table has a header that maps columns **by label**
  (two header rows for cast and episode guide, four label rows for the vote table). Fixed column positions break on 30+
  Seasons.
- **The vote table is the hard part.** It is transposed: councils run across as columns and voters run down as rows.
  Revote rounds sit in separate columns, told apart only by italic keywords (`Tie`, `Deadlock`, `Null`) in the Voted Out
  row. A voter with two ballots gets two rows. Rows are ragged. Meaning lives in italics, strikethrough and background colour
  (in Parsoid, the `tribebox` key). Footnote numbers are glued onto tallies.
- **Hardest Seasons for a prototype: 27 (Blood vs. Water), 40 (Winners at War), 7 (Pearl Islands).** Season 50 is the
  hardest one that needs no new domain mechanics.

## How to locate each table

| Table kind                  | Where                                                                        | Reliable locator                                                                                                                                                                                                | Failures across 51 Seasons                                                                                                                  |
| --------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Cast table                  | Season page, h2 `#Castaways`, class `wikitable sortable`                     | First top-level table after the `Castaways` h2 and before any h3                                                                                                                                                | None. **Trap:** Season 39 has a second `wikitable sortable` under h3 `Cameos` in the same section. Take the first table, and stop at the h3 |
| Episode guide               | `{{S<n>epguide}}` at the end of h2 `#Season_Summary`, class `wikitable`      | Parse `Template:S<n>epguide` directly (the template call is the section's only table-producing template). The first letter's case varies (`s12epguide` vs `S12epguide`), and MediaWiki treats both as one title | None                                                                                                                                        |
| Vote table (with jury vote) | `{{S<n>votetable}}` under h2 `#Voting_History`, class `wikitable vote-hover` | Parse `Template:S<n>votetable` directly, or the only `vote-hover` table on the page                                                                                                                             | None                                                                                                                                        |
| Jury vote                   | Inside the vote table: the last Episode's columns                            | Body cells that are `th` and read `Jury Vote` mark the Finalist rows, and their columns are the jury columns                                                                                                    | Season 51 (airing): no block yet                                                                                                            |
| Season facts                | Season page portable infobox                                                 | `aside.portable-infobox [data-source=…]`                                                                                                                                                                        | `episodes`, `winner`, `runnerup` are missing on Season 51, `viewership` on Seasons 50 and 51, `previous` on Season 1                        |
| Castaway facts              | Castaway page portable infobox                                               | `[data-source=birthdate]` etc.                                                                                                                                                                                  | Sampled only (7 pages); see [§4](#4-castaway-and-tribe-pages)                                                                               |

No table has an `id` or a `<caption>`, so the section headline (or the template title) is the only locator. Other tables on
Season pages are not data: a collapsed `References` navbox on all 51, `cquote` boxes (Seasons 29, 30, 51), and h3 tables on
Seasons 31 (Second Chance Vote) and 50 (fan-vote tables).

## Shared pre-processing every extractor needs

Each of these steps was needed on real pages:

1. **Grid expansion with rowspans clamped to the table end.** The cast tables of Seasons 22, 23, 38 and 40 have a
   Merged-tribe cell whose `rowspan` runs two rows past the last row. Naive expansion invents two phantom rows. HTML's own
   table model clamps them.
2. **Drop `td.nomobile` spacer cells.** From Season 41 on, every episode-guide row ends with a zero-height
   `<td class="nomobile">` holding a placeholder letter, so data rows are one cell wider than the header.
3. **Split off the trailing Notes row.** Most tables end with one full-width `<td colspan=N>` holding the footnote list. It
   is a narrow single cell in the Season 21, 45, 50 and 51 episode guides, and it is absent from the Season 5 episode guide
   and the Season 15, 49, 50 and 51 vote tables. Keep it as the footnote map. It is not a data row.
4. **Remove `<sup>` from the DOM before reading text, and keep its target as a footnote ref.** In text, a tally `1-0` with
   note 10 reads `1-010`, and `0-0` with note 6 reads `0-06`. Only the MediaWiki-ref Seasons (1–23 and 51) render brackets (`[1]`). No regex can undo
   this.
5. **Pad ragged rows.** Rows shorter than the widest row occur in the vote tables of Seasons 2, 7, 8, 21, 30, 32, 37, 49, 50
   and 51 (see the matrix). Trailing cells are simply missing.

## 1. Cast table (`Castaways`)

**Shape (all 51 Seasons):** two header rows, one body row per Appearance (938 rows across Seasons 1–51), sorted by final
placement.

```
! colspan=2 rowspan=2 | Contestant  [! rowspan=2 | Relationship]  ! colspan=<k> | Tribe Affiliation
! rowspan=2 | Finish  [! rowspan=2 | Redemption Island Status | Edge of Extinction Status]  ! rowspan=2 | Votes Against
[! rowspan=2 | (Dis)advantages On Hand]
|-
! <phase label 1> ! … ! <phase label k>
```

**Tribe-phase columns** (second header row, under `Tribe Affiliation`) are the only variation that matters for Phases:

| Phase columns                                 | Seasons                                                                                                                                                                                                                                                                             |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Original › Merged                             | 1, 2, 5, 18, 19, 20, 22, 23, 41, 42, 43, 46, 47                                                                                                                                                                                                                                     |
| Original › Swapped/Switched/Shuffled › Merged | 3, 4, 6, 9, 11, 14, 15, 16, 21, 24, 26, 28, 29, 30, 32, 35, 39, 44, 45, 48, 50                                                                                                                                                                                                      |
| Original › Absorbed (no merge column)         | 10                                                                                                                                                                                                                                                                                  |
| Original › Absorbed › Merged                  | 25                                                                                                                                                                                                                                                                                  |
| Original › Disbanded › Merged                 | 12                                                                                                                                                                                                                                                                                  |
| Original › Expanded › Merged                  | 33, 37 (label carries a glued footnote digit), 38, 40                                                                                                                                                                                                                               |
| Four phases                                   | 7 (Outcasts Twist, Post-Re-Entry), 8 (Disbanded, Swapped), 13 (Disbanded, Post-Mutiny), 17 (First/Second Swapped), 27 (Post-Swap, Switched), 31 (Expanded, Switched), 34 (Expanded, Absorbed), 36 (Switched, Expanded), 49 (Dissolved, Expanded), 51 (Post-Mutiny, Expanded Tribes) |

**Optional columns:** `Relationship` (Seasons 27, 29), `Redemption Island Status` (22, 23, 27),
`Edge of Extinction Status` (38, 40), `(Dis)advantages On Hand` (51). The Finish column index ranges from 4 to 7.

**Cells.**

- Column 0 is a `tribebox2` colour cell plus a thumbnail.
- Column 1 is `<b><a title="<page>"><page></a></b><br><small><age>, <hometown><br><occupation></small>`. In all 938 rows the
  bold text equals the link title, so this is the **wiki page title, not a Billed name**. Age and hometown always parse as
  `^\d+, .+$`. **Returnees have no occupation line** (166 rows in Seasons 8, 11, 16, 20, 22, 23, 25, 26, 27, 31, 34, 38, 40,
  45 and 50). Logos of their earlier Seasons follow instead.
- Tribe cells are `tribebox` colour cells with the tribe name. One cell rowspans the tribe's members. Grey `#a6a6a6` /
  `rgb(166,166,166)` means the castaway never reached that phase. In Season 38 the expanded-tribe column holds an italic
  `Edge of Extinction` for one castaway, so a tribe column cell can be a status.
- Votes Against is a bare integer, blank on Season 51.

**Finish vocabulary** (digits normalized): `<n>th Voted Out / Day <n>`, `… / <n>th Jury Member / Day <n>`,
`Eliminated …` (Seasons 3, 4, 10, 12, 13, 17, 27, 30, 32–51; covers rock draws, lost fire-making, the Season 10 schoolyard
pick and Redemption/Extinction duels), `Evacuated …` (15 Seasons), `Quit …` (14 Seasons), `Ejected` (39), `Switched` (27),
`Withdrew from Jury` with a footnote (51), `Sole Survivor`, `Runner-Up` / `Runners-Up` (14, 25, 26, 30, 31, 33),
`Second Runner-Up` (written as one word or two), and `Second Runner-Up / <n>th Jury Member` (36: a Finalist who also cast a
Jury Vote). Seasons 28–31 put a space before the jury-member line, which other Seasons don't.

**Multiple exits in one cell** (a castaway who left and came back): Seasons 7, 22, 23, 27, 38 and 40. Examples are
`3rd Voted Out / Day n / Runner-Up` and `1st Voted Out / Day n / Runner-Up`. Season 23 has one cell with three exits.

**Trailing rows:** a full-width Notes row follows the last castaway in Seasons 12, 14, 17, 32, 34, 37 and 51. Seasons 22, 23,
38 and 40 have the phantom rows described above.

## 2. Episode guide (`Season Summary` → `Template:S<n>epguide`)

**Shape:** two header rows, then one **rowspan block per Episode**. The Episode number, title, air date, Eliminated and
Finish cells rowspan the block. Each sub-row is one challenge pairing, Exile/Journey entry or Redemption duel.

```
! colspan=2 rowspan=2 | Episode  ! rowspan=2 | Air Date  ! colspan=2 | Challenges  [optional columns]
! rowspan=2 | Eliminated (vote)  ! rowspan=2 | Finish  ! rowspan=2 | Viewers (in millions)  ! rowspan=2 | Rating/Share (18-49)
|-
! Reward ! Immunity
```

| Variant                                                                                                                           | Seasons                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Standard (the viewership labels vary: Viewers/Viewership, Rating/Ratings)                                                         | 1–11, 20, 24–26, 28, 30–35, 37                                                |
| + `Exiled`                                                                                                                        | 12, 13, 14, 16, 17, 18, 29, 36, 39                                            |
| + `Kidnapped`                                                                                                                     | 15                                                                            |
| + `Observer`                                                                                                                      | 19                                                                            |
| + `Medallion of Power` (two sub-columns: Holder, Decision)                                                                        | 21                                                                            |
| + `Journey`                                                                                                                       | 41–49                                                                         |
| + `Exiled` + `Journey`                                                                                                            | 50, 51                                                                        |
| **Redemption Island:** `Redemption Island` group (Inhabitant, Challenger, Eliminated, Finish), then `Voted Out (vote)` / `Status` | 22, 27 (with `Immunity` instead of a Challenges group), 23 (keeps Challenges) |
| **Edge of Extinction:** `Edge of Extinction` group (Left Game, Finish), then `Voted Out (vote)` / `Status`                        | 38, 40 (+ `Bequeathed Fire Token Recipient`)                                  |

**Cells.**

- Episode numbers are integers `1..N` in column 0.
- Titles are quoted.
- Air dates all parse as `Month D, YYYY`.
- **No Day range per Episode appears anywhere in this table.** Days appear only inside Finish cells (`Day <n>`).
- Season 21 alone has a `Reunion` row with Episode number 16 and empty challenge cells.

**Eliminated (vote) grammar** (after stripping `<sup>`):

- `<name>(<a>-<b>[-<c>…])` for a single round.
- `;` separates revote rounds: `(4-4;3-2)`.
- The last round can be a word: `Tiebreaker` (10 Seasons, which covers rock draws, past-votes tiebreaks and fire), `Default`
  (34), or `TBD`.
- `(no vote)` marks a medevac, quit or similar.
- `<name> & <name>(…)` is two people out on one vote (50, 51). Season 7 writes `<name>, <name>(…)`.
- Season 38 puts the footnote on the name, not the tally.

**Wiki errors seen:** Season 16 Finish cells contain a stray literal `}}`. Seasons 41 and 42 have a stale bare `TBD`.
Season 25 has one empty Eliminated cell. Season 51 shows `Day TBD`.

## 3. Vote table (`Voting History` → `Template:S<n>votetable`), jury vote included

**Shape (all 51 Seasons):** columns are council rounds, rows are castaways.

```
row 0  ! colspan=2 |              ! colspan=<a> | Original Tribes  ! colspan=<b> | Swapped Tribes … ! colspan=<z> | Merged Tribe
row 1  ! colspan=2 | Episode      ! 1  ! 2  ! colspan=2 | 3 …                                  ← one column per council round
row 2  ! colspan=2 | Voted Out    | {{tribebox|<tribe>|[[File:…|link=<page>]]<short name>}} | {{tribebox|tie|''Tie''}} …
row 3  ! colspan=2 | Vote         | <a>-<b>[<sup>]  | No vote | Tiebreaker …
row 4+ | ►►<links to each tribe page> | <short name> | <short name voted for> | — | <s><name></s> | ''None'' …
last   | colspan=<W> | Notes: …
```

Season 19 alone labels the rows `Voted out:` and `Vote:`. The Voted Out row always links the target's page through its
image, in all 51 Seasons. Column 0 of a voter row holds one `►` per tribe the castaway was on, each linked to the tribe page
and coloured. Its background is the last tribe's colour.

**Councils vs rounds.** The Episode row gives each episode's columns. Within one episode, the Voted Out row distinguishes:

| Voted Out sequence within an Episode                                          | Meaning                                                                                              | Seasons                                                                           |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| name › name (› name …)                                                        | separate councils (double episode, split council), plus the final Episodes' fire and jury columns    | most                                                                              |
| `Tie` › name                                                                  | revote                                                                                               | 10, 16, 19, 22, 23, 26–30, 32, 35, 36, 39, 41, 42, 46, 47 (+ others mid-sequence) |
| `Tie` › `Deadlock` › name                                                     | deadlocked revote → rock draw / tiebreak (the Vote row says `Tiebreaker`, `Lottery` or `Past votes`) | 2, 3, 10, 27, 33, 42, 48, 51                                                      |
| `Null` › name, `Null` › `Deadlock` › name, `Null` › `Tie` › `Deadlock` › name | every vote nullified, then a revote                                                                  | 31, 34, 40, 45, 48                                                                |
| one `colspan=2` tally under two Voted Out names                               | **one council, two people out**                                                                      | 50                                                                                |
| italic `OutcastVote` (colspan) › name                                         | the Outcasts vote                                                                                    | 7                                                                                 |

The Vote row's own vocabulary is tallies (up to seven parts), `No vote` (35 Seasons), `Tiebreaker` (3, 10, 12, 13, 17, 30,
32), `Lottery` (4, 27, 33), `Past votes` (2, 3), `Default` (34) and `TBD` (51).

**Voter cells and what they signal.** Colours are from legacy HTML. The Parsoid key is the `tribebox` first argument
(checked on Seasons 7 and 45).

| Cell                                                                                                                         | Background                     | Parsoid `tribebox` key | Means                                                                                                              | Seasons               |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------- |
| short name                                                                                                                   | the voting tribe's colour      | tribe slug             | a Vote for that person                                                                                             | all                   |
| `<s>`short name`</s>`                                                                                                        | tribe colour                   | tribe slug or `none`   | **nullified** Vote (idol, nullifier, …)                                                                            | 30 Seasons, 14 onward |
| short name                                                                                                                   | `#999999`                      | `none`                 | a Vote at a council of a group that isn't a Tribe (seen as the second group of a split merge council in Season 45) | 41–48                 |
| `''None''`                                                                                                                   | `#999999`                      | `none`                 | attended but cast no Vote (lost vote, Shot in the Dark, ineligible …). **Why** is only in the footnote             | 44 Seasons            |
| `—`                                                                                                                          | none                           | –                      | not at this council                                                                                                | all                   |
| empty                                                                                                                        | `#a6a6a6` / `rgb(166,166,166)` | –                      | out of the game                                                                                                    | all                   |
| `''Eliminated''`, `''Evacuated''`, `''Quit''`, `''Exiled''`, `''Kidnapped''`, `''Voted Out''`, `''Switched''`, `''Ejected''` | `#808080`                      | `status`               | the castaway's status at that council (left the game here, or was away)                                            | various               |
| `''On Redemption''`, `''On Extinction''`, and `Eliminated`/`Quit` there                                                      | `#36454f`                      | –                      | on Redemption Island / the Edge of Extinction                                                                      | 22, 23, 27, 38, 40    |
| `''Tie''`, `''Null''` (Voted Out row)                                                                                        | `#dcdcdc`                      | `tie`                  | a round that didn't end the council                                                                                | see above             |

**Two-row voters.** A castaway who cast two ballots at one council (extra vote, stolen vote) gets **two rows**. The name
cell and every other column rowspan 2, except that council's column, which holds one ballot per row. This happens in Seasons
30–32, 34, 36–38, 40–44 and 46–51. Season 7 does the same for every Outcast (5 voters), because each Outcast voted twice.

**Jury vote block.** The block is uniform in Seasons 1–50:

- The last Episode has one column per Finalist.
- The Voted Out row lists the Finalists (with image links), and the Vote row carries the jury tally, colspanned across those
  columns.
- In Finalist rows the jury columns are one `th` reading `Jury Vote`.
- Each juror row has exactly one non-empty cell, under the Finalist they voted for, holding that Finalist's short name.

The scripts recovered 7–16 jurors per Season, matching each Season's jury tally. Exceptions:

- Season 32: one juror's cell is `''None''` spanning all Finalist columns (the non-voting juror, out of scope per #36).
- Season 36: a Finalist's row also carries a vote cell, because the tie was broken by a Finalist.

**Voter identity.** Voter-row names are **plain short text with no link** (e.g. `<First>`, `<First> <Initial>.`). Targets
in vote cells are plain text too. The Voted Out row's image links are the key:

- In 42 of 51 Seasons, mapping each Voted Out short name to its linked page resolves every voter, and the linked pages equal
  the cast table's pages one to one.
- In Seasons 1, 2, 8, 10 and 30 the vote table links a castaway's **current** page title while the cast table links an
  older redirect title, so resolution must follow redirects or page IDs. This matches #37.
- Seasons 32, 34 and 37 mismatch only because their cast-table Notes row adds a link.
- In Season 51 (airing), the 6 castaways still in the game have no Voted Out cell yet.

**Footnotes.** Seasons 1–22 and 51 use MediaWiki refs (`#cite_note-…`, some named like `cite_ref-tie-classic`). Seasons
23–50 use hand-rolled `#endnote_<name>` anchors. The names hint at meaning (`idol`, `tie`, `extravote`, `votesteal`, `null`,
`shot`, `ineligible`, `firemaking`, `deadlock`, `quit`, castaway first names) but are freeform: numbered inconsistently,
reused, and misspelled (`ido3l`). They are hints, not a contract.

## 4. Castaway and tribe pages

- **Castaway infobox** (`{{Contestant}}`): `data-source` keys `birthdate` (rendered with an ISO date in parentheses),
  `hometown`, `occupation` (current values, sometimes `;`-separated lists, **not** Billed), and per-Appearance keys
  `tribes`, `place`, `days`, `votesagainst`, `challenges`, `alliances`. Later Appearances are suffixed `2`…`5` in Season
  order, and a `<tabber>` holds each Season's image. Castaway pages also carry, per Appearance, an
  `Episode / Tribe Affiliation / Challenge` table and a `<Name>'s Votes / Voted Against <Name>` table, which are an
  independent cross-check of the vote table.
- **Tribe colour:** `Template:Tribebox` is `class="efn-inherit" style="{{Tribecolor|<slug>}}" | …`. The colour is
  `Template:Tribecolor` keyed by the tribe slug. Tribe pages (`{{Tribe | color = <slug> …}}`) add `season`, `tribetype`,
  `dayformed` and `status`. The slug in the cells (Parsoid `data-mw`) is the reliable tribe key. Colour alone is ambiguous
  (#37).
- **Season infobox** keys: `location`, `filmingdates` (`<start> - <end>[ref]`), `seasonrun` (`<premiere> - <finale>[ref]`),
  `episodes`, `days`, `survivors`, `winner`, `runnerup`, `tribes`. Gaps are listed in the locator table above.

## 5. The smallest set of shapes `extract` must handle

Three header-driven extractors behind one shared pre-processing step, plus three structural variants:

| Extractor     | Shape                                                                                                    | Variants needed                                                                                                                             | Seasons                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Cast          | 2-row header, map columns by label; phase columns come from row 2 under `Tribe Affiliation`              | Multi-exit Finish cells                                                                                                                     | 7, 22, 23, 27, 38, 40                                                                               |
| Episode guide | 2-row header with optional columns by label; rowspan block per Episode                                   | (a) standard ± optional columns; (b) Redemption Island; (c) Edge of Extinction                                                              | (a) all others; (b) 22, 23, 27; (c) 38, 40                                                          |
| Vote table    | 4 label rows; columns = council rounds grouped by Episode; rows = voters; jury block in the last Episode | Round chains (`Tie`/`Deadlock`/`Null`); two-row voters; one-council double boot; non-tribe group colour; Redemption/Extinction status cells | chains in 31 Seasons; two-row voters in 20; double boot 50; groups 41–48; RI/EoE 22, 23, 27, 38, 40 |
| (one-off)     | Outcasts columns: `OutcastVote` colspan, every Outcast on two rows, ragged rows, an orphan trailing row  | Treat as an **override**, not a parser branch                                                                                               | 7                                                                                                   |

The one-offs (Season 16's `}}`, stale `TBD`s, Season 25's empty cell, label typos) are override or acknowledgement material
under #45, not parser branches.

## 6. Hardest Seasons for a prototype

1. **Season 27, Blood vs. Water.** It has the widest vote table (28 columns), the most episode-guide spans (160), and two
   optional cast columns (`Relationship`, `Redemption Island Status`). It runs four tribe phases (Post-Swap, Switched) and
   uses the Redemption Island episode-guide layout. It includes a `Switched` exit (a loved-one swap, which no `ExitKind`
   covers), a `Tie › Deadlock` chain ending in `Lottery`, and multi-exit Finish cells.
2. **Season 40, Winners at War.** It uses the Edge of Extinction layout, where castaways exit, return and exit again. One
   Finalist's Finish begins with `1st Voted Out`. It adds the `Bequeathed Fire Token Recipient` column, a `Null`-first round
   chain, `Removed from Jury` statuses, a two-row voter, and the largest jury (16).
3. **Season 7, Pearl Islands.** It has the Outcasts phase, the `OutcastVote` column, all five Outcasts on two rows, 8 ragged
   rows, an orphan trailing row, `Kidnapped` statuses and a Finalist with an earlier exit. It is also gated on the Outcasts
   grilling (#48).

**Runner-up: Season 50.** It is the newest layout, with one council voting out two people under a `colspan=2` tally. Its
phase header row doesn't span the merged columns, and it has 11 ragged rows, two two-row voters, a 24-person cast, and both
`Exiled` and `Journey`. If the prototype (#44) should avoid the Redemption Island / Edge of Extinction / Outcasts domain
gaps (#47, #48), **Seasons 50 and 31** (`Null › Deadlock`) are the hardest Seasons that the current domain can represent.

## Open risks

- **Tables live in templates.** Two of the three tables come from `Template:S<n>epguide` / `Template:S<n>votetable`, each
  with its own revision. The revision manifest (#42) must pin those revisions, not just the Season page's (consistent with
  #37).
- **Semantics are conventions, not a contract.** Italic keywords, `<s>`, background colours and `tribebox` keys carry the
  meaning. Parsoid's `none` key covers both "cast no vote" and "a non-tribe group's vote". The footnote anchor names are
  freeform.
- **Exit kind is under-determined.** `Eliminated` / `Tiebreaker` don't say whether it was a rock draw, lost fire-making, a
  schoolyard pick or a duel. The reason is only in footnote prose, so the Exit kind needs a footnote rule or an override.
- **Billed facts are thin in tables.** The cast table shows the page title (not a Billed name) and omits returnees'
  occupations. The castaway infobox holds current values, not Billed ones.
- **No Episode Day ranges** in any surveyed table (`Episode.firstDay`/`lastDay`). Days appear only on exits.
- **The airing Season (51)** has `TBD` cells, no jury block, missing infobox keys, and still-in-game voters who can't be
  resolved through the Voted Out row.
- **Coverage:** the shapes come from legacy HTML of all 51 pages. Parsoid equivalence was checked on 3 vote tables only.
  Castaway and tribe pages were sampled (9 pages), not surveyed.

## Newly surfaced questions

- One council, two Exits (Season 50's double boot, Season 51): does the domain allow a Tribal Council with two Exits?
- Split merge councils (Seasons 41–48): the second group isn't a Tribe. What is `TribalCouncil.tribeIds` for it?
- Exit kinds the vocabulary doesn't cover: `Switched` (27), `Ejected` (39, likely `removed`), and jury-membership changes
  (`Removed from Jury` in 32, 38 and 40; `Withdrew from Jury` in 51).
- The source for Episode Day ranges and for a Billed name.

## Per-Season matrix

"Two-row voters" counts voter rows with `rowspan=2` in the vote table. "Ragged rows" counts vote-table rows shorter than
the widest row. "Round chains" lists the italic Voted Out keywords. "Footnotes" gives the anchor style across the episode
guide and vote table. `revid` is the Season page's revision. The template revisions differ.

| #   | Season                                | revid  | Cast: tribe columns                                | Cast: extra columns                   | Ep guide: extra columns                           | Vote table: cols | Two-row voters | Ragged rows | Round chains        | Footnotes |
| --- | ------------------------------------- | ------ | -------------------------------------------------- | ------------------------------------- | ------------------------------------------------- | ---------------- | -------------- | ----------- | ------------------- | --------- |
| 1   | Borneo                                | 861754 | Original › Merged                                  | –                                     | –                                                 | 19               | –              | –           | Tie                 | cite [n]  |
| 2   | The Australian Outback                | 861753 | Original › Merged                                  | –                                     | –                                                 | 23               | –              | 15          | Tie, Deadlock       | cite [n]  |
| 3   | Africa                                | 863313 | Original › Swapped › Merged                        | –                                     | –                                                 | 22               | –              | –           | Tie, Deadlock       | cite [n]  |
| 4   | Marquesas                             | 863319 | Original › Swapped › Merged                        | –                                     | –                                                 | 19               | –              | –           | Tie                 | cite [n]  |
| 5   | Thailand                              | 861800 | Original › Merged                                  | –                                     | –                                                 | 18               | –              | –           | –                   | cite [n]  |
| 6   | The Amazon                            | 863323 | Original › Swapped › Merged                        | –                                     | –                                                 | 18               | –              | –           | –                   | cite [n]  |
| 7   | Pearl Islands                         | 863350 | Original › Outcasts Twist › Post-Re-Entry › Merged | –                                     | –                                                 | 22               | 5              | 8           | OutcastVote         | cite [n]  |
| 8   | All-Stars                             | 863347 | Original › Disbanded › Swapped › Merged            | –                                     | –                                                 | 21               | –              | 18          | –                   | cite [n]  |
| 9   | Vanuatu                               | 863202 | Original › Switched › Merged                       | –                                     | –                                                 | 20               | –              | –           | –                   | cite [n]  |
| 10  | Palau                                 | 863217 | Original › Absorbed                                | –                                     | –                                                 | 26               | –              | –           | Tie, Deadlock       | cite [n]  |
| 11  | Guatemala                             | 863281 | Original › Switched › Merged                       | –                                     | –                                                 | 20               | –              | –           | –                   | cite [n]  |
| 12  | Panama                                | 864571 | Original › Disbanded › Merged                      | –                                     | Exiled                                            | 19               | –              | –           | Tie                 | cite [n]  |
| 13  | Cook Islands                          | 864573 | Original › Disbanded › Post-Mutiny › Merged        | –                                     | Exiled                                            | 23               | –              | –           | Tie                 | cite [n]  |
| 14  | Fiji                                  | 864574 | Original › Swapped › Merged                        | –                                     | Exiled                                            | 21               | –              | –           | –                   | cite [n]  |
| 15  | China                                 | 864576 | Original › Swapped › Merged                        | –                                     | Kidnapped                                         | 18               | –              | –           | –                   | cite [n]  |
| 16  | Micronesia                            | 864577 | Original › Swapped › Merged                        | –                                     | Exiled                                            | 23               | –              | –           | Tie                 | cite [n]  |
| 17  | Gabon                                 | 864578 | Original › FirstSwapped › SecondSwapped › Merged   | –                                     | Exiled                                            | 21               | –              | –           | Tie                 | cite [n]  |
| 18  | Tocantins                             | 864620 | Original › Merged                                  | –                                     | Exiled                                            | 18               | –              | –           | –                   | cite [n]  |
| 19  | Samoa                                 | 864660 | Original › Merged                                  | –                                     | Observer                                          | 23               | –              | –           | Tie                 | cite [n]  |
| 20  | Heroes vs. Villains                   | 864676 | Original › Merged                                  | –                                     | –                                                 | 22               | –              | –           | –                   | cite [n]  |
| 21  | Nicaragua                             | 864732 | Original › Swapped › Merged                        | –                                     | Medallion of Power                                | 23               | –              | 8           | Tie                 | cite [n]  |
| 22  | Redemption Island                     | 865482 | Original › Merged                                  | RedemptionIsland Status               | Redemption Island, Immunity                       | 23               | –              | –           | Tie                 | cite [n]  |
| 23  | South Pacific                         | 864808 | Original › Merged                                  | RedemptionIsland Status               | Redemption Island                                 | 23               | –              | –           | Tie                 | mixed     |
| 24  | One World                             | 846001 | Original › Switched › Merged                       | –                                     | –                                                 | 20               | –              | –           | –                   | mixed     |
| 25  | Philippines                           | 864876 | Original › Absorbed › Merged                       | –                                     | –                                                 | 20               | –              | –           | –                   | mixed     |
| 26  | Caramoan                              | 852257 | Original › Switched › Merged                       | –                                     | –                                                 | 25               | –              | –           | Tie                 | mixed     |
| 27  | Blood vs. Water                       | 857984 | Original › Post-Swap › Switched › Merged           | Relationship, RedemptionIsland Status | Redemption Island, Immunity                       | 28               | –              | –           | Tie, Deadlock       | mixed     |
| 28  | Cagayan                               | 850195 | Original › Switched › Merged                       | –                                     | –                                                 | 21               | –              | –           | Tie                 | mixed     |
| 29  | San Juan del Sur                      | 857985 | Original › Switched › Merged                       | Relationship                          | Exiled                                            | 22               | –              | –           | Tie                 | mixed     |
| 30  | Worlds Apart                          | 856152 | Original › Switched › Merged                       | –                                     | –                                                 | 23               | 1              | 14          | Tie                 | mixed     |
| 31  | Cambodia                              | 857422 | Original › Expanded › Switched › Merged            | –                                     | –                                                 | 24               | 1              | –           | Null, Deadlock      | mixed     |
| 32  | Kaôh Rōng                             | 855842 | Original › Switched › Merged                       | –                                     | –                                                 | 24               | 1              | 14          | Tie                 | mixed     |
| 33  | Millennials vs. Gen X                 | 852344 | Original › Expanded › Merged                       | –                                     | –                                                 | 24               | –              | –           | Tie, Deadlock       | mixed     |
| 34  | Game Changers                         | 855843 | Original › Expanded › Absorbed › Merged            | –                                     | –                                                 | 23               | 2              | –           | Null                | mixed     |
| 35  | Heroes vs. Healers vs. Hustlers       | 859179 | Original › Switched › Merged                       | –                                     | –                                                 | 22               | –              | –           | Tie                 | mixed     |
| 36  | Ghost Island                          | 859180 | Original › Switched › Expanded › Merged            | –                                     | Exiled                                            | 24               | 1              | –           | Tie                 | mixed     |
| 37  | David vs. Goliath                     | 859181 | Original Tribe1 › Expanded › Merged                | –                                     | –                                                 | 24               | 1              | 21          | –                   | mixed     |
| 38  | Edge of Extinction                    | 859182 | Original › Expanded › Merged                       | Edge ofExtinction Status              | Edge of Extinction                                | 23               | 1              | –           | Tie                 | mixed     |
| 39  | Island of the Idols                   | 861899 | Original › Switched › Merged                       | –                                     | Exiled                                            | 23               | –              | –           | Tie                 | mixed     |
| 40  | Winners at War                        | 861898 | Original › Expanded › Merged                       | Edge ofExtinction Status              | Edge of Extinction, BequeathedFire TokenRecipient | 25               | 1              | –           | Null                | mixed     |
| 41  | Survivor 41                           | 859186 | Original › Merged                                  | –                                     | Journey                                           | 23               | 3              | –           | Tie                 | mixed     |
| 42  | Survivor 42                           | 859188 | Original › Merged                                  | –                                     | Journey                                           | 23               | 2              | –           | Tie, Deadlock       | mixed     |
| 43  | Survivor 43                           | 860676 | Original › Merged                                  | –                                     | Journey                                           | 20               | 1              | –           | –                   | mixed     |
| 44  | Survivor 44                           | 859190 | Original › Shuffled › Merged                       | –                                     | Journey                                           | 20               | 1              | –           | –                   | mixed     |
| 45  | Survivor 45                           | 859191 | Original › Switched › Merged                       | –                                     | Journey                                           | 21               | –              | –           | Null                | endnote   |
| 46  | Survivor 46                           | 859192 | Original › Merged                                  | –                                     | Journey                                           | 21               | 1              | –           | Tie                 | mixed     |
| 47  | Survivor 47                           | 863755 | Original › Merged                                  | –                                     | Journey                                           | 21               | 1              | –           | Tie                 | mixed     |
| 48  | Survivor 48                           | 859195 | Original › Switched › Merged                       | –                                     | Journey                                           | 23               | 1              | –           | Null, Tie, Deadlock | endnote   |
| 49  | Survivor 49                           | 859196 | Original › Dissolved › Expanded › Merged           | –                                     | Journey                                           | 20               | 1              | 1           | –                   | mixed     |
| 50  | Survivor 50: In the Hands of the Fans | 864617 | Original › Switched › Merged                       | –                                     | Exiled, Journey                                   | 27               | 2              | 11          | Tie                 | mixed     |
| 51  | Survivor 51                           | 864936 | Original › Post-Mutiny › Expanded › Merged         | (Dis)advantagesOn Hand                | Exiled, Journey                                   | 25               | 3              | 25          | Tie, Deadlock       | cite [n]  |
