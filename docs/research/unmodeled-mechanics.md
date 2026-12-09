# Research: Real Season mechanics the domain can't represent yet

Answers [#40](https://github.com/mgramigna/outwit/issues/40) (map: [#36](https://github.com/mgramigna/outwit/issues/36)).
Researched 2026-12-09 against `main` at `db67d5e`.

No wiki content is reproduced here. Facts are restated in my own words and located by Season, Episode (`E`) and Day (`D`).

## Sources

- **Domain model** at `db67d5e`: `GLOSSARY.md`, ADRs 0001–0004, `packages/domain/src/*.ts`, every rule in
  [`packages/domain/src/rules/season.ts`](https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts)
  and [`derive.ts`](https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/derive.ts).
- **Survivor wiki**, read through `https://survivor.fandom.com/api.php` (`action=parse&prop=wikitext|revid`): for **every**
  Season 1–51, the season page (Castaways table, Twists list), `Template:S<n>epguide` and `Template:S<n>votetable`. That is
  153 pages. I also expanded the wiki's `{{common footnotes|<key>}}` text (`action=expandtemplates`) for the keys the older vote
  tables use instead of free-text notes. About 175 requests in total, serial, about one per second, with a generic descriptive
  User-Agent. Season 51 is airing: 6 castaways are still in the game, and the Final Tribal Council is `TBD`. Season 52 has no
  page yet.
- **Method.** I swept all 51 Seasons by script for every non-standard Finish cell (`Eliminated`, `Returnee`, `Switched`,
  `Quit`, `Removed from Jury`, several departures in one cell, …), every vote-table note and footnote key, recap rows, the
  Final Tribal Council tally, and Episodes holding departures from different Phases. I then read each hit by hand against the
  rules. Every Season-specific claim below cites the pages in the revision table at the end.

## Verdicts

- **Blocks**: no faithful encoding of the Season passes `validateDataset`. The Season can't ship until the domain changes, or an
  override records something false.
- **Loses detail**: an encoding exists that validates, but it drops or flattens a fact, usually by using Exit kind `other` or by
  leaving out a ballot.
- **Fits**: already modeled.

## Summary

| #   | Mechanic                                                                                                         | Seasons (Episode)                                                                                      | Concept / rule broken                                                                                                                                        | Verdict                                  | Ticket          |
| --- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- | --------------- |
| 1a  | Redemption Island: voted out, then returns to the game                                                           | 22 (E8, E14), 23 (E8, E15), 27 (E8, E14)                                                               | One Exit per Appearance ([L509–528]); membership after Exit ([L878–935]); voter or target already exited ([L1073–1103]); Council without Exit ([L1033–1038]) | **Blocks**                               | #47             |
| 1b  | Edge of Extinction: voted out, then returns                                                                      | 38 (E6, E13), 40 (E8, E14)                                                                             | As 1a, plus a Winner with an Exit (S38) and a Finalist with an Exit (S40) ([L1218–1247])                                                                     | **Blocks**                               | #47             |
| 1c  | The Outcasts: a tribe of voted-out castaways, who vote two back in                                               | 7 (E7, E8)                                                                                             | As 1a; Tribe Memberships for exited Appearances; a Finalist with an Exit (Lillian)                                                                           | **Blocks**                               | #48             |
| 1d  | Blood vs. Water Day 1 switch: voted-out Laura B. takes Rupert's place, Rupert goes to RI                         | 27 (E1)                                                                                                | As 1a (Laura B. re-enters after an Exit), plus two Phases starting in E1 ([L695–735])                                                                        | **Blocks**                               | #47 (not named) |
| 1e  | Second departure from RI/EoE: duel loss, return-challenge loss, quitting EoE                                     | 22, 23, 27, 38, 40                                                                                     | Exit outside any Tribal Council; second Exit; several Appearances leaving in one event                                                                       | **Blocks** (as part of 1a–b)             | #47             |
| 2   | Unpicked at the schoolyard pick, eliminated with no Tribe                                                        | 10 (E1, D2: Jonathan, Wanda)                                                                           | Every Appearance needs a Phase 1 Tribe Membership ([L801–823])                                                                                               | **Blocks**                               | **none**        |
| 3   | Recap episode numbered inside the Season's episode list                                                          | 2, 3, 4, 5, 6, 8, 12, 13, 15, 17, 18, 19, 21, 23                                                       | Glossary: a recap is not an Episode. Episode numbers must run 1…n with no gaps ([L587–596])                                                                  | **Blocks** (as the Glossary reads today) | **none**        |
| 4   | Double Duo: ballots cast against a pair, and the pair leaves together                                            | 50 (E8), 51 (E8)                                                                                       | `Vote.targetId` is a single Appearance ([`tribal-council.ts` L10])                                                                                           | Loses detail (tallies distort)           | none            |
| 5   | Departures the Exit kinds can't name                                                                             | 2, 3, 10, 27, 31, 34, 42, 48, 51 (+ RI/EoE)                                                            | `ExitKind` has no past-votes tiebreak, tiebreaker challenge, consensus, default, coin flip, unpicked or switched ([`tribal-council.ts` L28–36])              | Loses detail (`other`)                   | none            |
| 6   | Convened council whose vote was cancelled                                                                        | 24 (E1, D3)                                                                                            | Council without Exit ([L1033–1038]) if it is recorded as a Tribal Council                                                                                    | Loses detail (record it as called off)   | none            |
| 7   | Jurors who didn't vote, left the jury, or were taken off it                                                      | 32 (Neal removed), 51 (Brady withdrew), 39 (Dan not seated), 38 and 40 ("Removed from Jury" on return) | No stored jury list (ADR 0003)                                                                                                                               | Loses detail                             | out of scope    |
| 8   | Voting variants: lost vote, Shot in the Dark, extra vote, vote steal, blocked or controlled votes, vote restarts | many (S1 onward, most in S41–S51)                                                                      | A Vote is one ballot; nothing records why a ballot is missing or extra                                                                                       | Loses detail                             | none            |
| 9   | Tribe-level oddities: exile at a swap, kidnaps, mutiny shown as a Phase, no merge, fake merges, split councils   | 5, 7, 8, 10, 12, 13, 14, 17, 32, 34, 36, 37, 41–51                                                     | None (mid-Phase memberships and multi-council Episodes already fit)                                                                                          | Loses detail                             | none            |
| 10  | Final Tribal Council variants: final two or three, juries of 7–16, a tied jury                                   | all                                                                                                    | None                                                                                                                                                         | **Fits**                                 | —               |
| 11  | Revotes, deadlocks, rock draws, fire-making at a final-four tie or by format                                     | most Seasons (rock draws: 4, 27, 33)                                                                   | None                                                                                                                                                         | **Fits**                                 | —               |

Rule links: [L509–528] `validateSeasonNaturalKeys` (duplicate Exit) · [L587–596] `validateEpisodes` · [L695–735]
`validatePhases` (start Episodes strictly increase) · [L801–823] and [L878–935] `validateTribeMemberships` · [L1033–1038],
[L1040–1063] and [L1073–1103] `validateTribalCouncilsAndVotes` · [L1154–1203] `validateExits` (order vs Episode) ·
[L1218–1247] and [L1252–1274] `validateFinalTribalCouncil`.

[L509–528]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L509-L528
[L587–596]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L587-L596
[L695–735]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L695-L735
[L801–823]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L801-L823
[L878–935]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L878-L935
[L1033–1038]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L1033-L1038
[L1040–1063]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L1040-L1063
[L1073–1103]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L1073-L1103
[L1154–1203]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L1154-L1203
[L1218–1247]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L1218-L1247
[L1252–1274]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L1252-L1274
[`tribal-council.ts` L10]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/tribal-council.ts#L10
[`tribal-council.ts` L28–36]: https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/tribal-council.ts#L28-L36

**Groupings.** Rows 1a–1e are **one modeling problem**: an Appearance that leaves the game and comes back. The Outcasts (1c)
and the S27 Day 1 switch (1d) are variants of it. #48 depends on #47 for that reason. Rows 2 and 3 are unrelated to each other
and to returns. Each is small but blocking, and neither has a ticket. Rows 4–9 share a theme: the dataset records **that**
something happened (a ballot, an Exit, a Tribe Membership) but not **why**. They are all candidates for "later, as detail",
like idols and advantages in the map's out-of-scope list.

## 1. Leaving and coming back (blocks: #47, #48)

### What happened, by Season

| Season | Appearance   | Departures (and returns)                                                                                                               |
| ------ | ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| 7      | Burton       | Voted out E4 D12 · joined the Outcasts · voted back in E8 D19 · voted out again D36 (5th Juror)                                        |
| 7      | Lillian      | Voted out E3 D9 · Outcasts · voted back in E8 D19 · **Finalist** (runner-up)                                                           |
| 7      | 4 others     | Nicole, Ryan S., Michelle and Trish (the other first six boots) formed the Outcasts and stayed out                                     |
| 22     | Matt         | Voted out E2 D5 · won RI duels · returned E8 D19 · voted out E8 D21 · lost a three-way duel E14 D36 (6th Juror)                        |
| 22     | Andrea       | Voted out D32 · won the final duel and returned E14 D36 · voted out D37 (8th Juror)                                                    |
| 23     | Ozzy         | Voted out E7 D18 (at his own request) · returned E8 D19 · voted out again D22 · returned E15 D36 · voted out D38. **Three** departures |
| 23     | Christine    | Voted out D5 · won duels until she lost one on D19                                                                                     |
| 27     | Laura B.     | Voted out (Tadhana) E1 D1 · re-entered E1 D1 on Galang, taking husband Rupert's place · voted out D18 · lost a duel D19                |
| 27     | Rupert       | Not voted out: switched places with Laura B. E1 D1, went to RI · lost a duel E2 D4                                                     |
| 27     | Laura M.     | Voted out D13 · returned E8 D19 · voted out D26 · lost a duel E14 D36 (6th Juror)                                                      |
| 27     | Tina         | Voted out D24 · returned E14 D36 · voted out D38 (8th Juror)                                                                           |
| 27     | Katie        | Lost a **rock draw** D32 and went to RI · lost a duel D33 (4th Juror)                                                                  |
| 27     | Colton       | Quit E3 D7 with no vote, before his duel                                                                                               |
| 38     | Rick         | Voted out D11 · returned from EoE E6 D17 · lost fire-making D38 (13th Juror)                                                           |
| 38     | Chris        | Voted out D8 · returned from EoE E13 D35 · **Winner**. The wiki marks him "Removed from Jury"                                          |
| 38     | Keith, Wendy | Voted out D6, D16 · both **quit EoE** on D17                                                                                           |
| 38     | 10 others    | Lost the D35 return challenge together. The pre-merge boots (Reem, Aubry) became Jurors only then                                      |
| 40     | Tyson        | Voted out D11 · returned E8 D19 · voted out D25 · lost the D35 return challenge                                                        |
| 40     | Natalie      | Voted out E1 D2 · returned E14 D35 · **Finalist** (runner-up), "Removed from Jury"                                                     |
| 40     | Sandra       | Voted out D16 · **quit EoE** E7 D16                                                                                                    |
| 40     | 12 others    | Lost the D35 return challenge together, with Tyson. Pre-merge boots joined the jury then                                               |

In the RI seasons, everyone voted out at Tribal Council went to Redemption Island, so **every** pre-return boot is a two-step
departure (voted out, then lost a duel), not only the returnees. In S38 and S40, everyone voted out went to the Edge.

### Why every single-Exit encoding fails

- **Store each departure as an Exit:** fails "one Exit per Appearance" ([L509–528]). Even if that rule went, the first Exit
  drives the membership check ([L878–935] reads `firstExitByAppearanceId`), so Matt's Murlonio membership (Phase starts E7/E8)
  would land after his E2 Exit. His later ballots and the votes against him fail "already exited before Tribal Council"
  ([L1073–1103]). `validateFinalTribalCouncil` treats "has an Exit" as "not a Finalist" ([L1218–1247]): S38 Chris (Winner),
  S40 Natalie and S7 Lillian would all fail. `derive.ts` keeps only the last Exit per Appearance (L111) and places by it (L144).
- **Store only the final departure:** the Tribal Council that sent a returnee away has no Exit when the returnee was its only
  departure. That is every case above: Matt D5, Ozzy D18 and D22, Laura M. D13, Rick D11, Chris D8, Natalie D2, Tyson D11,
  Burton D12, Lillian D9. That fails [L1033–1038]. Exit order would also break, because a D36 duel loss would sit among
  D5-era boots ([L1154–1203]).
- **Several Appearances leave in one event**: a three-way duel (S22 E14 D36: Grant, Matt, Mike), two-loser duels (S23 D25 Jim
  and Keith; S23 D28 Dawn and Whitney), and the EoE return challenges (S38 and S40, D35, 10 and 13 people). The validator
  needs each Exit order to be unique ([`validateExits`](https://github.com/mgramigna/outwit/blob/db67d5e/packages/domain/src/rules/season.ts#L1119-L1128)),
  so #47 must decide how simultaneous departures are ordered and placed.
- **Jury timing:** RI and EoE jurors join when they finally leave, not when voted out (S38 Reem: voted out D3, juror D35).
  Jurors are derived from Jury Votes, so this needs no rule change, but any "joined the jury" fact would need the second departure.
- **The wiki's own ordering.** The Castaways table lists every departure for these Appearances in one Finish cell. In S22, the
  sort key follows the Appearance's last vote-out number (Matt sorts 8th, Andrea 16th), not the last departure. There is no
  ready-made "Placement" to copy: #47 has to define Placement and Boot Order.

### The Outcasts (S7) in detail (#48)

- The wiki's Castaways table gives S7 **four** tribe columns: Original, **Outcasts Twist**, **Post-Re-Entry**, Merged. The six
  earliest boots sit on an `outcasts` tribe in the second column. Read as Phases, that means Tribe Memberships for exited
  Appearances ([L878–935]).
- E7 D19: the Outcasts beat both tribes in a challenge, so Drake and Morgan both went to Tribal Council (Shawn voted out; Osten
  quit at Tribal Council).
- E8 D19: the episode guide lists a council where the six Outcasts voted **two back into** the game (tally 3-3-2-2-1-1). If it
  is recorded as a Tribal Council, every voter has already exited ([L1073–1103]) and nobody leaves ([L1033–1038]). The
  returnees went back to their original tribes (Post-Re-Entry), and the tribes then merged into Balboa, both within **E8**. Two
  Phases starting in E8 fail "start Episodes strictly increase" ([L695–735]).
- Burton and Lillian had immunity at their next Tribal Council. Lillian finished runner-up: a Finalist with an Exit.

### The S27 Day 1 switch (bears on #47, which doesn't name it)

In E1, on D1 and with no challenge, each tribe voted one member out: Laura B. from Tadhana and Candice from Galang. Each one's
partner could take their place on RI. Rupert did, so Laura B. **re-entered** on Galang the same day and Rupert left without a vote.
John didn't, so Candice went to RI. The wiki models this as a separate **Post-Swap** column (Phase) starting in E1, the same
Episode as the Original Phase ([L695–735]). Laura B. moves from Tadhana to Galang after an Exit ([L878–935]). Rupert's
departure has no vote and no fitting Exit kind. #47 should cover it alongside Laura M. and Tina.

## 2. An Appearance with no Tribe (S10; blocks, no ticket)

Palau opened with a schoolyard pick. The last two unpicked, Jonathan and Wanda, were eliminated on D2 in E1, with no vote and
without ever joining a Tribe. The wiki's vote table puts them under a "Tribe Selection" heading before the Original Tribes.
`validateTribeMemberships` requires every Appearance to have a Tribe Membership in Phase 1 ([L801–823]), so S10 can't
validate. Faking a membership would invent a fact. The Exit itself fits (no Tribal Council, kind `other`), but "unpicked" has
no kind (see §5).

Related but **fits**: Appearances that sat out the initial tribe division on Exile Island and joined a tribe later in Phase 1,
such as S14 Sylvia and S51 Lewis. A Phase 1 membership with a later `startEpisodeId` covers them.

## 3. Recap episodes inside the numbered list (blocks, no ticket)

The wiki's episode guides number a mid-season **Recap Episode** like any other Episode: S2 E9, S3 E8, S4 E9, S5 E11, S6 E10,
S8 E9, S12 E7, S13 E7, S15 E10, S17 E10, S18 E6, S19 E11, S21 E11, S23 E11. The Glossary says Episodes follow the wiki's
numbering **and** that recap specials are not Episodes. Leaving the recap out leaves a gap, which `validateEpisodes` rejects
([L587–596]). Keeping it contradicts the Glossary, and an Episode with no Tribal Council is otherwise fine. Reunion broadcasts
are numbered **last** (for example S22 E15), so dropping them leaves no gap. Only mid-season recaps collide. This is a small
decision (allow gaps, renumber, or keep recaps as Episodes), but until it is made it blocks 14 Seasons.

## 4. Votes against a pair (Double Duo; loses detail)

In S50 E8 (D16) and S51 E8 (D15), castaways were paired and each ballot named a **pair**. The pair with the most votes left
together: Chrissy & Coach (10-1-1, "11th & 12th Voted Out") and Kristin & Kilby (1-0-0). Idols and Shots in the Dark also
applied to pairs. A Vote names one target. Writing one Vote per pair member validates, because both partners have Exits at
that council, but it doubles every tally. Writing one Vote against one member loses the other target. No rule fails, but
vote counts become wrong. That is worth a decision before S50 and S51 ship, even if the answer is "record one ballot per
member and say so".

## 5. Departures the Exit kinds can't name (loses detail)

`ExitKind` is `voted_out | rock_draw | fire_making | medevac | quit | removed | other`. Each of these validates as `other`
(or arguably `voted_out`) but loses how the departure happened:

| How                                                       | Where                                                                           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Deadlock broken by **past votes**                         | S2 E4 D12 (Mitchell), S2 E7 D21 (Jeff), S3 E6 D18 (Lindsey)                     |
| Deadlock at a first council: **tiebreaker challenge**     | S3 E3 D9 (Carl)                                                                 |
| Deadlock settled by **consensus** (no rock draw needed)   | S31 E14 D36 (Kimmi), S42 E3 D7 (Jenny), S48 E3 D7 (Justin), S51 E5 D10 (Linnea) |
| **Eliminated by default** after a null vote               | S34 E12 D36 (Cirie: everyone else immune, all votes negated)                    |
| **Coin flip** at Tribal Council                           | S51 E9 D17 (Lewis, the Million-Dollar Coin)                                     |
| **Unpicked**                                              | S10 E1 D2 (Jonathan, Wanda)                                                     |
| **Switched** out for a loved one                          | S27 E1 D1 (Rupert)                                                              |
| **Duel loss**, **return-challenge loss**, **quit RI/EoE** | S22, S23, S27, S38, S40 (part of #47)                                           |

Do or Die (S41, S42, D21) could also eliminate by chance, but both times the player survived. `fire_making` already covers the
two-person tribe council (S10 E8 D21, Bobby Jon) and the final-four ties (S10, S12, S13, S17, S30, S32).

## 6. Tribal Councils that don't fit the definition

- **Convened, vote cancelled** (S24 E1 D3): Kourtney was evacuated and Salani went to Tribal Council, but the vote was called
  off. The Glossary says a called-off council is not a Tribal Council, so the scraper should leave it out and record Kourtney's
  Exit with no council. Recorded literally, it would be a council with no Exit ([L1033–1038]). This is a scraper rule, not a
  model change. Councils that were cancelled outright are already excluded: S29 (Julie quit), S32 (Neal evacuated).
- **S7 E8 vote-back council**: see §1.
- **Fits as-is:** councils with an Exit and **zero** ballots, such as quits at Tribal Council (S7 Osten, S10 Janu, S45 Hannah),
  S34's verbal unanimous vote (Jeff Varner), S34 Cirie by default, S51 Lewis's coin flip, and every final-four "immunity winner
  picks, other two make fire" council (S35–S50). Also double eliminations, joint councils of two tribes, split councils of one
  merged tribe (S14, S36, S44 and most of S41–S50), and S50's Power Broker, who voted at both of one night's councils.
- **Phase granularity.** `validateTribalCouncilsAndVotes` matches a council's Tribes to the Phase active in its **Episode**
  ([L1040–1063]). I checked every Season for Episodes holding departures from both sides of a Phase change. The only problems
  are S7 E8 and S27 E1, both inside §1. Elsewhere, a swap in the middle of an Episode keeps the tribe names, and no Episode mixes
  pre-merge and merged-tribe councils.

## 7. Jury edge cases (loses detail; out of scope on the map)

- S32: Neal (evacuated D19, already a Juror) was **removed from the jury** by Michele's final reward on D38 (E14). This is the
  known case from ADR 0003.
- S51: Brady, voted out E7 D14 as the first post-merge boot, **withdrew from the jury** to get medical treatment.
- S39: Dan was ejected (E12 D36) and not seated on the jury. `removed` fits.
- S38 Chris and S40 Natalie were "Removed from Jury" on returning to the game (part of #47).

None of these blocks validation, because a Juror is whoever cast a Jury Vote. All of them are lost if a jury list matters later.

## 8. Voting variants (loses detail)

Each fits the "one ballot = one Vote" shape. Nothing records why a ballot is missing or extra:

- **No ballot**: lost vote (Ghost Island, summits, journeys, Exile, auction: S36, S42–S50), Shot in the Dark (S41–S50), Beware
  advantage (S41, S42, S45), Vote Blocker (S35, S39, S47–S49), Safety Without Power (S40, S47), banked vote (S44, S49),
  abstaining to extend an idol (S45), the vote-steal victim (S31, S34, S37, S40, S43, S47, S50), and finalists who couldn't
  vote at a final-three council (S1, S2, S4, S6, S7, S11, S12, S16, S18, S28).
- **Two ballots from one voter**: extra vote (S30, S32, S34, S36, S38, S41, S42, S44, S46, S48, S49, S51) and vote steal. No
  rule demands one ballot per voter per round, so these fit.
- **Ballot cast on someone else's behalf**: a vote controlled by another player (S44). An anonymous ballot from another tribe
  at Lulu's council, negated by Hannah's quit (S45 E1). A forced self-vote (S50 Christian). They fit, but who really chose is lost.
- **A round after all votes were negated** (S31, S34, S40, S45, S48) is a vote restart, not a tie Revote. It is stored as round
  2 like a Revote.
- Rafe's S11 "immunity vote" (deciding who got his necklace) is not a Vote and has no place.

## 9. Tribe and Phase oddities (loses detail)

- **Exile at a swap, joining a tribe later** (S12 Bruce, S14 Lisi, S17, S32, S34 Debbie, S37 Carl, plus S14 Sylvia and S51 Lewis
  at the start): a mid-Phase Tribe Membership fits. The stretch on Exile is lost.
- **Kidnaps and visiting winners** (S7 Rupert, who also competed for Morgan; S8 Kathy; S12 Sally; S13 Nate and Candice):
  temporary stays the wiki doesn't treat as membership changes.
- **Mutiny shown as a Phase**: S13's vote table has "Post-Mutiny Tribes" and S51's cast table a "Post-Mutiny" column. ADR 0002
  models a mutiny as an in-Phase move. This is an assembly mapping rule for #39 or #44, not a model change.
- **No merge**: in S10, Stephenie was absorbed into Koror (wiki column "Absorbed Tribe"). Mapping it to the `merged` Phase with
  the one Tribe Koror validates. Fake merges (S5, S17), the new era's Earn the Merge, and S50's Blood Moon merge all fit too.

## 10–11. Checked and fit

- **Final Tribal Council**: final two in S1–S12, S16, S18 and S28; final three elsewhere. Juries of 7 (S1–S12, S15, S17, S18),
  8, 9, 10, 11, 13 (S38) and 16 (S40). The only tied jury vote is S36 (5-5, broken by second runner-up Laurel), which ADR 0003
  already covers. Every other Winner has strictly more Jury Votes ([L1252–1274]). S51 is airing: `finalTribalCouncil: null`
  with 6 still in the game fits.
- **Revotes, deadlocks and rock draws**: S4 E14 (Paschal, final four), S27 (Katie, sent to RI, which is part of #47), S33 E10
  (Jessica). Fire-making by format at the final four in S35–S50. Medevacs, quits and the S39 ejection all fit with
  `tribalCouncilId: null`.
- **Cast-table traps, not model gaps** (for #39 and #44): S39's mentors (Rob Mariano, Sandra Diaz-Twine) appear in the Castaways
  table with a shared "Mentor" Finish cell, but they are not Appearances. S27 has a Relationship column and S51 a
  "(Dis)advantages On Hand" column.

## Caveats

- The sweep reads Finish cells, notes, footnote keys and the episode guides. It does not reassemble every ballot. The prototype
  (#44) will find any ballot-level surprise this missed.
- Episode and Day facts come from the episode guide and vote table revisions below, which can change. Season 51 is still airing.

## Revisions read

<details>
<summary>Season page, episode guide and vote table revision per Season (all fetched 2026-12-09)</summary>

| Season | Season page @ rev                                  | `S<n>epguide` | `S<n>votetable` |
| ------ | -------------------------------------------------- | ------------- | --------------- |
| 1      | Survivor: Borneo @ 861754                          | 861821        | 861718          |
| 2      | Survivor: The Australian Outback @ 861753          | 861822        | 861721          |
| 3      | Survivor: Africa @ 863313                          | 861857        | 863314          |
| 4      | Survivor: Marquesas @ 863319                       | 861864        | 863320          |
| 5      | Survivor: Thailand @ 861800                        | 861866        | 861811          |
| 6      | Survivor: The Amazon @ 863323                      | 861891        | 863324          |
| 7      | Survivor: Pearl Islands @ 863350                   | 863283        | 863184          |
| 8      | Survivor: All-Stars @ 863347                       | 863284        | 863348          |
| 9      | Survivor: Vanuatu @ 863202                         | 863285        | 863205          |
| 10     | Survivor: Palau @ 863217                           | 863286        | 863215          |
| 11     | Survivor: Guatemala @ 863281                       | 863287        | 864174          |
| 12     | Survivor: Panama @ 864571                          | 864181        | 864251          |
| 13     | Survivor: Cook Islands @ 864573                    | 864256        | 864270          |
| 14     | Survivor: Fiji @ 864574                            | 864332        | 864345          |
| 15     | Survivor: China @ 864576                           | 864410        | 861423          |
| 16     | Survivor: Micronesia @ 864577                      | 864558        | 864659          |
| 17     | Survivor: Gabon @ 864578                           | 864615        | 864619          |
| 18     | Survivor: Tocantins @ 864620                       | 864625        | 864626          |
| 19     | Survivor: Samoa @ 864660                           | 864674        | 864673          |
| 20     | Survivor: Heroes vs. Villains @ 864676             | 864677        | 864678          |
| 21     | Survivor: Nicaragua @ 864732                       | 864764        | 864770          |
| 22     | Survivor: Redemption Island @ 865482               | 864781        | 864789          |
| 23     | Survivor: South Pacific @ 864808                   | 864857        | 860992          |
| 24     | Survivor: One World @ 846001                       | 863297        | 860996          |
| 25     | Survivor: Philippines @ 864876                     | 863298        | 861000          |
| 26     | Survivor: Caramoan @ 852257                        | 863299        | 861005          |
| 27     | Survivor: Blood vs. Water @ 857984                 | 862913        | 861009          |
| 28     | Survivor: Cagayan @ 850195                         | 863300        | 861013          |
| 29     | Survivor: San Juan del Sur @ 857985                | 863301        | 861018          |
| 30     | Survivor: Worlds Apart @ 856152                    | 863302        | 861022          |
| 31     | Survivor: Cambodia @ 857422                        | 863071        | 861027          |
| 32     | Survivor: Kaôh Rōng @ 855842                       | 863312        | 861032          |
| 33     | Survivor: Millennials vs. Gen X @ 852344           | 863303        | 861037          |
| 34     | Survivor: Game Changers @ 855843                   | 863304        | 861042          |
| 35     | Survivor: Heroes vs. Healers vs. Hustlers @ 859179 | 863305        | 861047          |
| 36     | Survivor: Ghost Island @ 859180                    | 863306        | 861052          |
| 37     | Survivor: David vs. Goliath @ 859181               | 863307        | 861057          |
| 38     | Survivor: Edge of Extinction @ 859182              | 863308        | 861063          |
| 39     | Survivor: Island of the Idols @ 861899             | 863309        | 861069          |
| 40     | Survivor: Winners at War @ 861898                  | 863310        | 861073          |
| 41     | Survivor 41 @ 859186                               | 863311        | 861078          |
| 42     | Survivor 42 @ 859188                               | 860309        | 861084          |
| 43     | Survivor 43 @ 860676                               | 860319        | 861089          |
| 44     | Survivor 44 @ 859190                               | 860310        | 861095          |
| 45     | Survivor 45 @ 859191                               | 860311        | 861100          |
| 46     | Survivor 46 @ 859192                               | 860312        | 861105          |
| 47     | Survivor 47 @ 863755                               | 860313        | 861110          |
| 48     | Survivor 48 @ 859195                               | 860314        | 861115          |
| 49     | Survivor 49 @ 859196                               | 860315        | 861120          |
| 50     | Survivor 50: In the Hands of the Fans @ 864617     | 860316        | 861125          |
| 51     | Survivor 51 @ 864936                               | 865194        | 864943          |

</details>
