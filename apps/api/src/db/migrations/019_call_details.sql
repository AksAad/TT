-- Existing rows can have an agenda or prepared Teams link but no provider title.
ALTER TABLE scheduled_calls
  ADD COLUMN subject text,
  ADD COLUMN event_link text;
