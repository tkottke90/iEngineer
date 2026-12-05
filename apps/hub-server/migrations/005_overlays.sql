-- Stream overlays (Docs/Specs/overlays.md §8). Files are stored as blobs; no
-- revision history (saves overwrite, guarded by etag in the application).

CREATE TABLE IF NOT EXISTS overlays (
  id          BIGSERIAL PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  name        TEXT NOT NULL,
  width       INTEGER CHECK (width BETWEEN 1 AND 7680),
  height      INTEGER CHECK (height BETWEEN 1 AND 4320),
  poll_ms     INTEGER NOT NULL DEFAULT 1000 CHECK (poll_ms >= 250),
  live        BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS overlay_files (
  overlay_id    BIGINT NOT NULL REFERENCES overlays(id) ON DELETE CASCADE,
  path          TEXT NOT NULL CHECK (path ~ '^[A-Za-z0-9-][A-Za-z0-9._-]*(/[A-Za-z0-9-][A-Za-z0-9._-]*)*$'),
  content       BYTEA NOT NULL,
  content_type  TEXT NOT NULL,
  size          INTEGER NOT NULL,
  etag          TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (overlay_id, path)
);
