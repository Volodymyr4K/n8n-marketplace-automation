-- Auto-run by the Postgres container on first boot (docker-entrypoint-initdb.d).
-- Mirrors the table used by flow #1 (Inbound Triage) for structured logging.
CREATE TABLE IF NOT EXISTS triage_log (
  id               SERIAL PRIMARY KEY,
  external_id      TEXT,
  channel          TEXT,
  from_addr        TEXT,
  category         TEXT,
  priority         TEXT,
  confidence       REAL,
  path             TEXT,
  route            TEXT,
  used_llm         BOOLEAN,
  prompt_tokens    INT,
  output_tokens    INT,
  llm_latency_ms   INT,
  total_latency_ms INT,
  cost_equiv_usd   REAL,
  received_at      TIMESTAMPTZ,
  logged_at        TIMESTAMPTZ DEFAULT now()
);
