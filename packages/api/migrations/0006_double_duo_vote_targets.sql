-- Double Duo ballots (#51, #60): a Vote can target a pair, stored on one row per ballot.
-- `second_target_id` is NULL everywhere except Double Duo ballots.
ALTER TABLE vote ADD COLUMN second_target_id TEXT REFERENCES appearance (id) CHECK (second_target_id IS NULL OR second_target_id != target_id);
