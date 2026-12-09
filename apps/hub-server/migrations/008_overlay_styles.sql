-- Shared overlay styles (Docs/Specs/overlay-styles.md §5): CSS plus the assets
-- it references, attached to at most one style per overlay. RESTRICT keeps a
-- style from being deleted while an overlay still uses it.

CREATE TABLE IF NOT EXISTS overlay_styles (
  id          BIGSERIAL PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS overlay_style_files (
  style_id      BIGINT NOT NULL REFERENCES overlay_styles(id) ON DELETE CASCADE,
  path          TEXT NOT NULL CHECK (path ~ '^[A-Za-z0-9-][A-Za-z0-9._-]*(/[A-Za-z0-9-][A-Za-z0-9._-]*)*$'),
  content       BYTEA NOT NULL,
  content_type  TEXT NOT NULL,
  size          INTEGER NOT NULL,
  etag          TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (style_id, path)
);

ALTER TABLE overlays
  ADD COLUMN IF NOT EXISTS style_id BIGINT REFERENCES overlay_styles(id) ON DELETE RESTRICT;
