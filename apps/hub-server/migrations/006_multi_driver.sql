-- Multi-driver tracking (issue #6, Docs/Specs/multi-driver-tracking.md):
-- laps, pit stops and samples gain a car and a driver, and stints, occupancy,
-- incidents and a per-car series are stored for every car in the field.
--
-- Rows written before this migration belong to the player's car and get
-- car_idx = -1 (legacy). Readers treat -1 as the player's car.
-- As in 004, no foreign keys: the persistence queue may drop records during a
-- long outage, and a row must stay insertable without its neighbours.

-- laps: (session_key, lap) -> (session_key, car_idx, lap)
ALTER TABLE laps ADD COLUMN car_idx INTEGER NOT NULL DEFAULT -1;
ALTER TABLE laps ADD COLUMN driver_id TEXT;
ALTER TABLE laps ALTER COLUMN car_idx DROP DEFAULT;
DO $$
DECLARE c TEXT;
BEGIN
  SELECT conname INTO c FROM pg_constraint WHERE conrelid = 'laps'::regclass AND contype = 'p';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE laps DROP CONSTRAINT %I', c); END IF;
END $$;
ALTER TABLE laps ADD PRIMARY KEY (session_key, car_idx, lap);

-- pit_stops: UNIQUE (session_key, entered_at) -> (session_key, car_idx, entered_at).
-- `serviced` is only known for the player's car.
ALTER TABLE pit_stops ADD COLUMN car_idx INTEGER NOT NULL DEFAULT -1;
ALTER TABLE pit_stops ADD COLUMN driver_id TEXT;
ALTER TABLE pit_stops ALTER COLUMN car_idx DROP DEFAULT;
ALTER TABLE pit_stops ALTER COLUMN serviced DROP NOT NULL;
DO $$
DECLARE c TEXT;
BEGIN
  SELECT conname INTO c FROM pg_constraint WHERE conrelid = 'pit_stops'::regclass AND contype = 'u';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE pit_stops DROP CONSTRAINT %I', c); END IF;
END $$;
ALTER TABLE pit_stops ADD UNIQUE (session_key, car_idx, entered_at);

-- The player's own telemetry, attributed to the driver in the car.
ALTER TABLE telemetry_samples ADD COLUMN driver_id TEXT;

-- Who was in each car, and when. driver_id is NULL while the occupant is unknown.
CREATE TABLE IF NOT EXISTS car_occupancy (
  session_key  TEXT NOT NULL,
  car_idx      INTEGER NOT NULL,
  driver_id    TEXT,
  driver_name  TEXT,
  started_at   TIMESTAMPTZ NOT NULL,
  ended_at     TIMESTAMPTZ,
  -- The change was seen on track, later than expected after a pit exit.
  mid_stint    BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (session_key, car_idx, started_at)
);

-- A stint is the stretch of a car's session between pit exits.
CREATE TABLE IF NOT EXISTS stints (
  session_key    TEXT NOT NULL,
  car_idx        INTEGER NOT NULL,
  stint_no       INTEGER NOT NULL,
  driver_id      TEXT,
  started_at     TIMESTAMPTZ NOT NULL,
  ended_at       TIMESTAMPTZ,
  start_lap      INTEGER,
  end_lap        INTEGER,
  laps           INTEGER,
  -- pit_entry | session_end | closed_on_recovery
  closed_reason  TEXT,
  PRIMARY KEY (session_key, car_idx, stint_no)
);

-- source: 'driver' (the player's own count) or 'team' (a team-mate's, from the team count).
CREATE TABLE IF NOT EXISTS car_incidents (
  session_key  TEXT NOT NULL,
  car_idx      INTEGER NOT NULL,
  driver_id    TEXT,
  ts           TIMESTAMPTZ NOT NULL,
  lap          INTEGER,
  delta        INTEGER NOT NULL,
  source       TEXT NOT NULL,
  PRIMARY KEY (session_key, car_idx, ts, source)
);

-- Lower-rate series of what every car provides (the CarIdx* arrays).
-- Retention deletes by time across all sessions, like telemetry_samples.
CREATE TABLE IF NOT EXISTS car_samples (
  session_key     TEXT NOT NULL,
  car_idx         INTEGER NOT NULL,
  ts              TIMESTAMPTZ NOT NULL,
  driver_id       TEXT,
  lap             INTEGER,
  lap_dist_pct    REAL,
  position        SMALLINT,
  class_position  SMALLINT,
  gap_to_leader   REAL,
  on_pit_road     BOOLEAN,
  track_surface   SMALLINT,
  PRIMARY KEY (session_key, car_idx, ts)
);
CREATE INDEX IF NOT EXISTS car_samples_ts_brin ON car_samples USING BRIN (ts);
