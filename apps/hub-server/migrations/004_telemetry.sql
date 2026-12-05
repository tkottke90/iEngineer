-- Reset (2026-12): durable telemetry-derived records, keyed by the hub's
-- session key (Docs/Specs/contracts/redis-streams.md "Session identity").
--
-- No foreign keys between tables on purpose: the hub's persistence queue may
-- drop records during a long PostgreSQL outage, and a lap row must still be
-- insertable if its session row was dropped.
--
-- Volume (provisional, 1 Hz samples): ~3,600 sample rows per driving hour,
-- roughly 0.4 MB/hour including indexes. Samples are deleted after
-- TELEMETRY_RETENTION_DAYS (default 30); sessions, laps and pit stops are kept.

CREATE TABLE IF NOT EXISTS sessions (
  session_key     TEXT PRIMARY KEY,
  sub_session_id  BIGINT,
  session_id      BIGINT,
  session_num     INTEGER,
  track_name      TEXT,
  car_name        TEXT,
  session_type    TEXT,
  started_at      TIMESTAMPTZ NOT NULL,
  ended_at        TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS sessions_started_at_idx ON sessions (started_at DESC);

CREATE TABLE IF NOT EXISTS laps (
  session_key     TEXT NOT NULL,
  lap             INTEGER NOT NULL,
  lap_time        DOUBLE PRECISION,
  fuel_start      REAL,
  fuel_end        REAL,
  fuel_used       REAL,
  valid_for_fuel  BOOLEAN NOT NULL,
  valid_for_pace  BOOLEAN NOT NULL,
  exclusions      TEXT[] NOT NULL DEFAULT '{}',
  completed_at    TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (session_key, lap)
);

CREATE TABLE IF NOT EXISTS pit_stops (
  id                        BIGSERIAL PRIMARY KEY,
  session_key               TEXT NOT NULL,
  lap                       INTEGER NOT NULL,
  entered_at                TIMESTAMPTZ NOT NULL,
  exited_at                 TIMESTAMPTZ NOT NULL,
  duration_s                REAL NOT NULL,
  fuel_before               REAL,
  fuel_after                REAL,
  fuel_added                REAL,
  serviced                  BOOLEAN NOT NULL,
  repair_left_at_entry      REAL,
  opt_repair_left_at_entry  REAL,
  UNIQUE (session_key, entered_at)
);
CREATE INDEX IF NOT EXISTS pit_stops_session_idx ON pit_stops (session_key);

CREATE TABLE IF NOT EXISTS telemetry_samples (
  session_key   TEXT NOT NULL,
  ts            TIMESTAMPTZ NOT NULL,
  session_time  DOUBLE PRECISION,
  lap           INTEGER,
  lap_dist_pct  REAL,
  speed         REAL,
  gear          SMALLINT,
  rpm           REAL,
  throttle      REAL,
  brake         REAL,
  fuel_level    REAL,
  on_pit_road   BOOLEAN,
  PRIMARY KEY (session_key, ts)
);
-- Retention deletes by time across all sessions; BRIN stays tiny for
-- append-only, time-ordered data.
CREATE INDEX IF NOT EXISTS telemetry_samples_ts_brin ON telemetry_samples USING BRIN (ts);
