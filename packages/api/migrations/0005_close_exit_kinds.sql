-- Close Exit.kind to the 14 modelled kinds, dropping 'other' (#51, #47, #59).
-- SQLite cannot ALTER a CHECK constraint, so rebuild `exit` and recreate its indexes.
-- Nothing references `exit`, so foreign keys stay valid across the swap.
CREATE TABLE exit_new (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  appearance_id TEXT NOT NULL UNIQUE REFERENCES appearance (id),
  exit_order INTEGER NOT NULL CHECK (exit_order >= 1),
  kind TEXT NOT NULL CHECK (
    kind IN (
      'voted_out',
      'rock_draw',
      'fire_making',
      'medevac',
      'quit',
      'removed',
      'past_votes',
      'tiebreaker_challenge',
      'coin_flip',
      'default',
      'unpicked',
      'duel',
      'return_challenge',
      'switched'
    )
  ),
  episode_id TEXT NOT NULL REFERENCES episode (id),
  day INTEGER CHECK (day IS NULL OR day >= 1),
  tribal_council_id TEXT REFERENCES tribal_council (id),
  UNIQUE (season_id, exit_order)
);

INSERT INTO
  exit_new (id, season_id, appearance_id, exit_order, kind, episode_id, day, tribal_council_id)
SELECT
  id,
  season_id,
  appearance_id,
  exit_order,
  kind,
  episode_id,
  day,
  tribal_council_id
FROM
  exit;

DROP TABLE exit;

ALTER TABLE exit_new RENAME TO exit;

CREATE INDEX exit_episode ON exit (episode_id);

CREATE INDEX exit_tribal_council ON exit (tribal_council_id);
