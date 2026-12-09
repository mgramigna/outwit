# Leaving and coming back is several Exits plus a Return

On Redemption Island (Seasons 22, 23, 27), the Edge of Extinction (38, 40) and the Outcasts (7), a castaway voted out can come back into the game. An Appearance can therefore have **several Exits**, and a **Return** re-enters it into the game. Being voted out to RI/EoE is an Exit linked to its Tribal Council, as before. Losing a duel or a return challenge, or quitting RI/EoE, is a later Exit with no council. The stretch spent on RI/EoE is never stored. It follows from the sequence: an Appearance is in the game from the start, or from a Return, until its next Exit. Exits and Returns share one chronological `order` across the Season, unique across both, so a Return sits exactly between Exits even when it happens on the same Day (S27 Laura B. was voted out and re-entered on Day 1). Same-event departures that the source doesn't order (multi-way duels, the Day 35 return challenges) are ordered by each one's previous Exit.

**Placement and Boot Order follow each Appearance's last Exit from the game**, ignoring later Exits from RI/EoE. S38 Reem (voted out Day 3, lost the Day 35 return challenge) places by her vote-out, and S22 Matt by his Day 21 vote-out after his return. This matches how the Survivor wiki sorts these Seasons. It also avoids a 13-way tie in Season 40, whose order the source doesn't give. A Finalist is an Appearance in the game at the Final Tribal Council (no Exit after its last Return). Jurors are still whoever cast a Jury Vote (ADR 0003), so a Juror who joins the jury at their second departure needs nothing new. "Removed from Jury" on return (S38 Chris, S40 Natalie) is not represented.

## Considered Options

- **One Exit per Appearance (the final departure), with the vote-out to RI/EoE as a separate record**: keeps "at most one Exit", but the Tribal Council that sent a returnee away would have no Exit, and a second, parallel departure concept would be needed.
- **RI/EoE as a Tribe or Phase**: reuses Tribe Membership, but a Tribe is people living and competing together in the game, and these Appearances are out of it.
- **Placement by final Exit** (when the Appearance finally left the Season): arguably truer to how long someone lasted, but in Seasons 38 and 40 it ties 10 and 13 Appearances on one Placement, and Boot Order would need an order the source doesn't give.

## Consequences

- The validator drops "one Exit per Appearance" and instead checks that each Appearance's sequence fits: in the game → Exit → (Return → in the game | Exit from RI/EoE → out). A Tribal Council's Exit must be an Exit from the game. Voters, targets and new Tribe Memberships must be in the game, judged by `order`.
- The API's Appearance carries `exits` and `returns` arrays, and an Episode lists its Returns next to its Exits.
- Exit kinds gain `duel`, `return_challenge` and `switched`; quitting RI/EoE is `quit`. Return kinds are a closed set too: `duel`, `return_challenge`, `voted_back`, `switched`.
