-- Columns and indexes behind the list filters.
-- search_name and search_title are the case- and accent-folded name and title that `?name=` and
-- `?title=` match, derived at import (ADR 0004). The seed import that follows every migration
-- rewrites all rows, so the '' default is never served.
ALTER TABLE castaway ADD COLUMN search_name TEXT NOT NULL DEFAULT '';
ALTER TABLE season ADD COLUMN search_title TEXT;

-- `?voter=` and `?target=` look up Tribal Councils by ballot.
CREATE INDEX vote_voter ON vote (voter_id, tribal_council_id);

CREATE INDEX vote_target ON vote (target_id, tribal_council_id);

-- Only Double Duo ballots have a second target.
CREATE INDEX vote_second_target ON vote (second_target_id, tribal_council_id) WHERE second_target_id IS NOT NULL;

-- `?hasNullifiedVote=` and `?hasRevote=`: few ballots match either, so each index stays small.
CREATE INDEX vote_nullified ON vote (tribal_council_id) WHERE nullified = 1;

CREATE INDEX vote_revote ON vote (tribal_council_id) WHERE round > 1;
