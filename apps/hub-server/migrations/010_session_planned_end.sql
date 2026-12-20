-- When a Race session is due to end: its first frame's time plus the time remaining (Docs/Specs/schedule-forecast.md §2).
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS planned_end_at timestamptz;
