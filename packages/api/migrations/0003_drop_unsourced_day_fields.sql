-- Drop Day fields that no wiki source supplies (#52, #57).
ALTER TABLE episode DROP COLUMN first_day;
ALTER TABLE episode DROP COLUMN last_day;
ALTER TABLE phase DROP COLUMN start_day;
ALTER TABLE tribe_membership DROP COLUMN start_day;
