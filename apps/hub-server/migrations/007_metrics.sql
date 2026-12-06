-- Configurable metrics (Docs/Specs/configurable-metrics.md).
-- No foreign keys, as in 004 and 006: a row must stay insertable without its
-- neighbours when the persistence queue dropped records during an outage.

CREATE TABLE IF NOT EXISTS metrics (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  description TEXT,
  definition  JSONB NOT NULL,
  builtin     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per car: its class and identity, so class filters work on past sessions.
-- Rows from before this migration have no class.
CREATE TABLE IF NOT EXISTS session_cars (
  session_key     TEXT NOT NULL,
  car_idx         INTEGER NOT NULL,
  car_class_id    INTEGER,
  car_class_name  TEXT,
  car_number      TEXT,
  team_name       TEXT,
  PRIMARY KEY (session_key, car_idx)
);
