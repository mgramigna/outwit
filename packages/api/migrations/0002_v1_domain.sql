-- v1 domain: every entity besides Season (#16). Migrations are append-only: never edit or
-- delete an applied file; add the next numbered migration instead (Verify enforces this).
-- One table per entity, prefixed TEXT IDs, snake_case columns, dates as TEXT 'YYYY-MM-DD',
-- booleans as INTEGER 0/1, enums as TEXT. Derived columns are written only by the seed generator
-- from packages/domain derivations (ADR 0004). Rules spanning rows are validated by the domain.
CREATE TABLE castaway (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  birth_date TEXT
);

-- Castaways list order: (name, id).
CREATE INDEX castaway_name_id ON castaway (name, id);

CREATE TABLE appearance (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  castaway_id TEXT NOT NULL REFERENCES castaway (id),
  billed_name TEXT NOT NULL,
  age INTEGER CHECK (age IS NULL OR age >= 0),
  hometown TEXT,
  occupation TEXT,
  placement INTEGER CHECK (placement IS NULL OR placement >= 1),
  boot_order INTEGER NOT NULL CHECK (boot_order >= 1),
  is_finalist INTEGER NOT NULL CHECK (is_finalist IN (0, 1)),
  is_winner INTEGER NOT NULL CHECK (is_winner IN (0, 1)),
  is_juror INTEGER NOT NULL CHECK (is_juror IN (0, 1)),
  is_returnee INTEGER NOT NULL CHECK (is_returnee IN (0, 1)),
  UNIQUE (season_id, castaway_id),
  -- Also backs a Season's Appearances list order: (boot_order, id).
  UNIQUE (season_id, boot_order)
);

-- A Castaway's Appearances (joined to season for Season-number order).
CREATE INDEX appearance_castaway ON appearance (castaway_id);

CREATE TABLE episode (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  number INTEGER NOT NULL CHECK (number >= 1),
  title TEXT,
  air_date TEXT,
  first_day INTEGER CHECK (first_day IS NULL OR first_day >= 1),
  last_day INTEGER CHECK (last_day IS NULL OR last_day >= 1),
  -- Also the Episodes list order: (number, id).
  UNIQUE (season_id, number)
);

CREATE TABLE tribe (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  name TEXT NOT NULL,
  color TEXT,
  first_phase_ordinal INTEGER NOT NULL CHECK (first_phase_ordinal >= 1),
  UNIQUE (season_id, name)
);

-- Tribes list order: (first_phase_ordinal, name, id).
CREATE INDEX tribe_season_order ON tribe (season_id, first_phase_ordinal, name, id);

CREATE TABLE phase (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('original', 'swap', 'merged')),
  start_episode_id TEXT NOT NULL REFERENCES episode (id),
  start_day INTEGER CHECK (start_day IS NULL OR start_day >= 1),
  -- Also the Phases list order: (ordinal, id).
  UNIQUE (season_id, ordinal)
);

CREATE TABLE tribe_membership (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  appearance_id TEXT NOT NULL REFERENCES appearance (id),
  phase_id TEXT NOT NULL REFERENCES phase (id),
  tribe_id TEXT NOT NULL REFERENCES tribe (id),
  -- Set only for a move within a Phase (e.g. a mutiny).
  start_episode_id TEXT REFERENCES episode (id),
  start_day INTEGER CHECK (start_day IS NULL OR start_day >= 1)
);

CREATE INDEX tribe_membership_season ON tribe_membership (season_id);

CREATE INDEX tribe_membership_appearance ON tribe_membership (appearance_id);

CREATE TABLE tribal_council (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  episode_id TEXT NOT NULL REFERENCES episode (id),
  number INTEGER NOT NULL CHECK (number >= 1),
  day INTEGER CHECK (day IS NULL OR day >= 1),
  -- Also the Tribal Councils list order: (number, id).
  UNIQUE (season_id, number)
);

CREATE INDEX tribal_council_episode ON tribal_council (episode_id);

CREATE TABLE tribal_council_tribe (
  season_id TEXT NOT NULL REFERENCES season (id),
  tribal_council_id TEXT NOT NULL REFERENCES tribal_council (id),
  tribe_id TEXT NOT NULL REFERENCES tribe (id),
  PRIMARY KEY (tribal_council_id, tribe_id)
);

CREATE INDEX tribal_council_tribe_season ON tribal_council_tribe (season_id);

CREATE TABLE vote (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  tribal_council_id TEXT NOT NULL REFERENCES tribal_council (id),
  round INTEGER NOT NULL CHECK (round >= 1),
  -- NULL when the voter was never revealed.
  voter_id TEXT REFERENCES appearance (id),
  target_id TEXT NOT NULL REFERENCES appearance (id),
  nullified INTEGER NOT NULL CHECK (nullified IN (0, 1))
);

CREATE INDEX vote_season ON vote (season_id);

CREATE INDEX vote_tribal_council ON vote (tribal_council_id, round, id);

CREATE TABLE exit (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  appearance_id TEXT NOT NULL UNIQUE REFERENCES appearance (id),
  exit_order INTEGER NOT NULL CHECK (exit_order >= 1),
  kind TEXT NOT NULL CHECK (
    kind IN ('voted_out', 'rock_draw', 'fire_making', 'medevac', 'quit', 'removed', 'other')
  ),
  episode_id TEXT NOT NULL REFERENCES episode (id),
  day INTEGER CHECK (day IS NULL OR day >= 1),
  tribal_council_id TEXT REFERENCES tribal_council (id),
  UNIQUE (season_id, exit_order)
);

CREATE INDEX exit_episode ON exit (episode_id);

CREATE INDEX exit_tribal_council ON exit (tribal_council_id);

CREATE TABLE final_tribal_council (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL UNIQUE REFERENCES season (id),
  episode_id TEXT NOT NULL REFERENCES episode (id),
  day INTEGER CHECK (day IS NULL OR day >= 1),
  winner_id TEXT NOT NULL REFERENCES appearance (id)
);

CREATE TABLE jury_vote (
  id TEXT PRIMARY KEY NOT NULL,
  season_id TEXT NOT NULL REFERENCES season (id),
  final_tribal_council_id TEXT NOT NULL REFERENCES final_tribal_council (id),
  juror_id TEXT NOT NULL REFERENCES appearance (id),
  finalist_id TEXT NOT NULL REFERENCES appearance (id),
  UNIQUE (final_tribal_council_id, juror_id)
);

CREATE INDEX jury_vote_season ON jury_vote (season_id);
