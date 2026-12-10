-- Metrics offered to overlays (Docs/Specs/overlay-metrics.md). `slug` is the key
-- templates use (`metrics.<slug>`). It stays NULL until a metric is first
-- exposed, so existing rows are untouched; uniqueness only applies to set slugs.

ALTER TABLE metrics
  ADD COLUMN IF NOT EXISTS exposed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS slug TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'metrics_slug_format') THEN
    ALTER TABLE metrics
      ADD CONSTRAINT metrics_slug_format CHECK (slug IS NULL OR slug ~ '^[a-z][a-z0-9_]{0,39}$');
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS metrics_slug_key ON metrics (slug) WHERE slug IS NOT NULL;
