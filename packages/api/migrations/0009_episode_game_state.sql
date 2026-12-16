-- Derived Game State per Episode: one row per Episode and in-game Appearance (ADR 0004, #146).
CREATE TABLE episode_game_state (
  season_id TEXT NOT NULL REFERENCES season (id),
  episode_id TEXT NOT NULL REFERENCES episode (id),
  phase_id TEXT NOT NULL REFERENCES phase (id),
  appearance_id TEXT NOT NULL REFERENCES appearance (id),
  tribe_id TEXT REFERENCES tribe (id),
  PRIMARY KEY (episode_id, appearance_id)
);

CREATE INDEX episode_game_state_season ON episode_game_state (season_id);
