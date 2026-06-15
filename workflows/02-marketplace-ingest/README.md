# Flow #2 — Marketplace Order Ingest

Takes an order from any of several marketplaces — which all use different field names
and formats — and normalizes it into one canonical schema, then stores it. The star is
a single **Function (Code) node** that maps each source's shape to the canonical row(s).

## Pipeline

```
Webhook → Normalize order (Code/JS) → Store orders (Postgres) → Summarize → Respond 200
```

## Request contract

```json
{ "source": "amazon" | "shopify" | "mercadolibre" | "csv",
  "payload": { ...marketplace-specific object... },
  "csv": "...used only when source = csv..." }
```

The normalizer maps each source to the canonical shape:

`order_id, source, customer_name, customer_email, sku, qty, unit_price, currency, total, status, ordered_at`

One order can produce **several rows** — Shopify and Mercado Libre carry multiple line
items per order, and each line item becomes its own canonical row.

## Verified runs (real, stored in `marketplace_orders`)

| source | input | rows produced |
|--------|-------|---------------|
| amazon | 1 item | 1 |
| shopify | order with 2 line items | 2 |
| mercadolibre | 1 line item | 1 |
| csv | 2-line batch | 2 |

Sample payloads: [`samples/marketplace-samples.json`](../../samples/marketplace-samples.json).

```bash
# example
curl -X POST http://localhost:5678/webhook/marketplace-ingest \
  -H 'Content-Type: application/json' \
  -d @- < <(jq .shopify samples/marketplace-samples.json)
```

## Setup

Same Postgres as flow #1 (`docker compose up -d` or local Postgres on `127.0.0.1:5432`).
The `marketplace_orders` table is created by `db/init/02-marketplace.sql`. Import the
workflow, attach the Postgres credential to the **Store orders** node, and activate.

## Honest notes / limits

- The CSV parser is a simple comma split — it does **not** handle quoted fields with
  commas inside. Fine for clean exports; a real feed would use a CSV library.
- Amazon is modeled as one item per order (simplified); Shopify/Mercado Libre handle
  multiple line items.
- Field mappings reflect representative payloads, not every edge of each marketplace's
  real API.
