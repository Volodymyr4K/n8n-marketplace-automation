-- Auto-run by the Postgres container on first boot (docker-entrypoint-initdb.d).
-- Canonical, normalized orders from any marketplace (flow #2).
CREATE TABLE IF NOT EXISTS marketplace_orders (
  id             SERIAL PRIMARY KEY,
  order_id       TEXT,
  source         TEXT,
  customer_name  TEXT,
  customer_email TEXT,
  sku            TEXT,
  qty            INT,
  unit_price     REAL,
  currency       TEXT,
  total          REAL,
  status         TEXT,
  ordered_at     TIMESTAMPTZ,
  ingested_at    TIMESTAMPTZ DEFAULT now()
);

-- Idempotency: re-posting the same order line updates instead of duplicating.
ALTER TABLE marketplace_orders
  DROP CONSTRAINT IF EXISTS uq_marketplace_order;
ALTER TABLE marketplace_orders
  ADD CONSTRAINT uq_marketplace_order UNIQUE (source, order_id, sku);
