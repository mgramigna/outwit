-- Outwit schema. Rewrite freely until the first production deploy, then freeze (#8).
CREATE TABLE season (
  id TEXT PRIMARY KEY NOT NULL,
  number INTEGER NOT NULL UNIQUE CHECK (number >= 1),
  title TEXT,
  location TEXT,
  filming_start TEXT,
  filming_end TEXT,
  premiere_date TEXT,
  finale_date TEXT,
  day_count INTEGER CHECK (day_count IS NULL OR day_count >= 1)
);
