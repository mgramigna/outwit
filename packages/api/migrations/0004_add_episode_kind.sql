-- Add Episode.kind to distinguish regular and recap Episodes (#50, #58).
ALTER TABLE episode ADD COLUMN kind TEXT NOT NULL DEFAULT 'regular' CHECK (kind IN ('regular', 'recap'));
