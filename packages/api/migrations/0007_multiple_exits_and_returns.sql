-- Several Exits per Appearance plus Returns (ADR 0006, #61).
-- SQLite cannot drop a UNIQUE constraint via ALTER TABLE, so rebuild `exit` without
-- `UNIQUE (appearance_id)` and recreate its indexes (plus an appearance_id index).
-- Nothing references `exit`, so foreign keys stay valid across the swap.
CREATE TABLE exit_new (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  appearance_id TEXT NOT NULL REFERENCES appearance (id),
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

CREATE INDEX exit_appearance ON exit (appearance_id, exit_order);

CREATE INDEX exit_episode ON exit (episode_id);

CREATE INDEX exit_tribal_council ON exit (tribal_council_id);

-- Cross-table uniqueness of `order` across `exit` and `return` is enforced by the domain validator (ADR 0004).
CREATE TABLE return (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  appearance_id TEXT NOT NULL REFERENCES appearance (id),
  return_order INTEGER NOT NULL CHECK (return_order >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('duel', 'return_challenge', 'voted_back', 'switched')),
  episode_id TEXT NOT NULL REFERENCES episode (id),
  day INTEGER CHECK (day IS NULL OR day >= 1),
  UNIQUE (season_id, return_order)
);

CREATE INDEX return_appearance ON return (appearance_id, return_order);

CREATE INDEX return_episode ON return (episode_id);
