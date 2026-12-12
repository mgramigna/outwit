# Phases scope tribe membership

A Tribe is identified by its name within a Season and keeps that identity through every Swap. Whether a tribe is "starting", "swapped" or "merged" is a property of a **Phase**: an ordered stretch of the Season (`original`, one `swap` per Swap, `merged`) with a start Episode. A Tribe Membership links an Appearance, a Phase and a Tribe. This mirrors the Survivor wiki's cast tables, which have one tribe column per Phase (e.g. Original / Expanded / Switched / Merged), so the scraper maps them one-to-one.

## Considered Options

- **Tribe unique on (name, kind)** (Bayon-starting and Bayon-swapped as separate Tribes): this breaks on Season 31 (Cambodia), where Bayon exists after both the Day 7 expansion and the Day 14 switch, so two swapped Bayons collide. Fixing that needs a swap number, which rebuilds Phases by hand, and it splits one tribe's history across several records.
- **Tribe by name, kind on the Tribe, with membership as intervals bounded by Episode or Day**: keeps tribe continuity, but kind can only say how a tribe came into being, and "who was on Bayon after the swap" has to be reconstructed from intervals at a point in time.

## Consequences

- The Merge is the `merged` Phase. It is never stored as a separate event.
- A move within a Phase that isn't a Swap (e.g. the Season 13 mutiny) adds a second Tribe Membership in the same Phase, with its own start Episode. It does not create a new Phase.
- Exile Island, Redemption Island, Edge of Extinction and Season 7's Outcasts are not Tribes and have no Tribe Memberships. The Outcasts are castaways out of the game (ADR 0006), even though they competed in a challenge, so the wiki's "Outcasts Twist" column is not a Phase.
- Earn the Merge (survivoR's "Mergatory") is the start of the `merged` Phase, not a Phase of its own: the wiki's cast tables have no column for it, and nobody lives or competes in a "Mergatory" Tribe. A castaway voted out then has a merged Tribe Membership only if they had already joined the merged Tribe, as the cast table's Merged column shows: Season 44's Josh Wilder hadn't, while Season 50's Kamilla Karthigesu had, because all 17 castaways merged the day before the Blood Moon councils. The survivoR check therefore reads "Mergatory" as the `merged` Phase with no Tribe yet.
- A Season can reach the Merge by absorption: in Season 10 Koror took in Ulong's last member, so the remaining castaways formed a single Tribe and competed as individuals without a new Tribe or buffs. That stretch is the `merged` Phase, on the surviving Tribe, even though the wiki says no merge occurred and labels the column "Absorbed Tribe". The scraper reads a last Tribe column naming a single Tribe this way.
