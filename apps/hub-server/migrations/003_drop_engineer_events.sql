-- Reset (2026-12): the Racing Engineer LLM audit table is retired with the
-- engineer feature. 001/002 created and extended it; drop it on databases that
-- applied them. Fresh databases never had it, so IF EXISTS keeps this a no-op.
DROP TABLE IF EXISTS engineer_events;
