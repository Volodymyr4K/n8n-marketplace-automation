-- Auto-run by the Postgres container on first boot (docker-entrypoint-initdb.d).
-- Atomic, concurrency-safe idempotency for flow #1: each event id is claimed once.
CREATE TABLE IF NOT EXISTS processed_events (
  external_id TEXT PRIMARY KEY,
  claimed_at  TIMESTAMPTZ DEFAULT now()
);
