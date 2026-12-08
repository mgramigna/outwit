# Final Tribal Council is not a Tribal Council

A Season's **Final Tribal Council** is modeled as its own concept: an Episode, an optional Day, an explicit Winner, and a list of **Jury Votes** (a Juror and a Finalist each). It is not a Tribal Council with a `final` kind. The two only look alike. At a Tribal Council, players still in the game vote across Revote rounds, idols can nullify Votes, and the result is an Exit. At the Final Tribal Council, players who have already left vote once for a Finalist, nothing can be nullified, and nobody leaves. If both were stored as one shape, every rule and query would need a branch for the final one. Kept apart, each type can only hold valid data.

The Winner is stored rather than taken from the most Jury Votes, so a tied jury vote and an unrevealed vote need no special case. **Jurors** are not stored: a Juror is whoever cast a Jury Vote. That includes a Finalist who breaks a tie, as in Season 36, where the finalist with no votes cast the deciding Jury Vote.

## Considered Options

- **Tribal Council with a `final` kind**: reuses the Episode, Day and Vote shape, but one Vote type would need two incompatible sets of rules.
- **Stored jury list**: covers a juror who sat on the jury but didn't vote, such as the juror removed from the final vote in Season 32. It also duplicates the Jury Votes in every normal Season. It is deferred until that case is modeled.

## Consequences

- Tribal Council numbering counts only Tribal Councils. The Final Tribal Council is not part of the sequence.
- Placement comes from two sources. Every Exit has an order across the whole Season, and Exits fill the places from last up. Finalists fill the top places by Jury Vote count, with the stored Winner first. Finalists with equal counts share a Placement.
- A Juror who didn't vote (Season 32) can't be represented until a stored jury list exists.
