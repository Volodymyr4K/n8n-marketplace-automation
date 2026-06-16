# Flow #1 — Inbound Triage (hero)

Takes an inbound customer message over a webhook, classifies it (rules first, LLM only
when needed), extracts useful fields, drafts a reply, and routes it — while logging the
path taken, latency, tokens, and an equivalent hosted cost.

This is the depth showcase of the repo. The other flows are lighter by design.

## Pipeline

The actual node graph (rules-first; the LLM runs only when the rules aren't confident):

```mermaid
flowchart TD
  WH([Webhook]) --> DEDUP["Idempotency check<br/>atomic Postgres claim"]
  DEDUP --> ISDUP{Duplicate?}
  ISDUP -- yes --> RDUP["Respond duplicate"]
  ISDUP -- no --> VAL["Validate + Auth<br/>required fields · X-Webhook-Secret"]
  VAL --> ISVALID{Valid?}
  ISVALID -- no --> R400["Respond 401 / 400"]
  ISVALID -- yes --> RULES["Rules classifier<br/>keyword rules; confident hits skip the LLM"]
  RULES --> NEEDLLM{Needs LLM?}
  NEEDLLM -- no --> ASM["Assemble + metrics<br/>category · route · cost/latency/tokens"]
  NEEDLLM -- yes --> LLM["LLM classify · Ollama"] --> PARSE["Parse output"] --> ASM
  ASM --> LOG[("Log to Postgres<br/>triage_log")]
  ASM --> ROUTE{Route}
  ASM --> R200["Respond 200<br/>full JSON result"]
  ROUTE --> T1[hot lead] & T2[priority] & T3[drop] & T4[sheets]
```

## Setup

1. Start n8n via the repo's dev script (sets the env these Code nodes need):
   `./scripts/dev.sh` → http://localhost:5678
2. Import this file: **Workflows → Import from File →** `inbound-triage.json`
3. Local LLM (zero cost):
   ```bash
   ollama serve
   ollama pull llama3.1:8b      # or set OLLAMA_MODEL to a model you have
   ```
4. Optional env (n8n reads these via `$env`):
   - `OLLAMA_BASE_URL` (default `http://localhost:11434`)
   - `OLLAMA_MODEL` (default `gemma4:latest`)
   - `WEBHOOK_SHARED_SECRET` (if set, requests must send `X-Webhook-Secret`)
5. Open the workflow and click **Execute workflow** (listens on the test webhook), or
   activate it for the production webhook.

## Test it

```bash
# A sales lead — rules catch "wholesale", no LLM call
curl -X POST http://localhost:5678/webhook-test/inbound-triage \
  -H 'Content-Type: application/json' \
  -d '{"from":"buyer@acme.com","subject":"Wholesale pricing","body":"Do you offer wholesale pricing for bulk orders?"}'

# An ambiguous message — rules miss, LLM classifies
curl -X POST http://localhost:5678/webhook-test/inbound-triage \
  -H 'Content-Type: application/json' \
  -d '{"from":"jane@x.com","subject":"Hi","body":"I got the package yesterday but the color is not what I expected."}'
```

The response includes `category`, `route`, `draft_reply`, and a `metrics` block
(`used_llm`, tokens, `total_latency_ms`, `cost_equiv_usd`).

## Verified runs (real, local on Ollama `gemma4`)

Measured end-to-end through the production webhook. Not mockups.

| Input | category | path | used LLM | total latency |
|-------|----------|------|----------|---------------|
| "Where is my order? tracking number?" | `order_status` | `rules` | no | **18 ms** |
| "Do you offer wholesale pricing for bulk orders?" | `sales_lead` → `telegram_hot_lead` | `rules+llm` | yes | ~21 s |
| "got the package but the color is not what I expected…" | `complaint` | `llm` | yes | ~20 s |
| `{from, subject}` with no `body` | `400 {"error":"missing or invalid field: body"}` | — | — | — |
| same `external_id` sent twice | 2nd returns `{"duplicate": true, "first_seen": …}`, not re-processed | — | — | — |

The rules-only path returns in ~18 ms with zero tokens; the LLM path adds the model's
latency. Note: `gemma4` (9.6 GB) is slow on an M1 Pro (~20 s/call). A smaller model
(`llama3.1:8b`, `qwen2.5:3b`) cuts that substantially — the point of rules-first is to
avoid that cost whenever possible.

## Honest status (v0)

What works (verified above):
- Webhook + auth + input validation (400/401 on bad input)
- Rules-first classification with LLM fallback (measured split)
- LLM classify/extract/draft via Ollama (provider-swappable)
- Cost / latency / token metrics in every response
- Routing switch + structured JSON response
- **Idempotency / dedup — atomic, concurrency-safe.** Each `external_id` is claimed with
  an atomic `INSERT … ON CONFLICT DO NOTHING` into a `processed_events` table; only the
  first of N simultaneous identical requests wins, the rest get `{"duplicate": true}`.
  Verified with 5 parallel identical requests → exactly 1 processed, 1 row claimed.
  *Trade-off (honest):* the id is claimed on arrival, so a run that fails *after* the
  claim leaves the id marked processed — re-driving a failed event needs the claim
  cleared (a `status` column + reaper is the next step). This trades retry-safety for
  concurrency-safety, which is the more important property for duplicate webhook deliveries.
- **Error workflow** — any unhandled failure auto-triggers `00 · Error handler`
  (verified: stopping Ollama made the LLM node fail and the handler ran)
- **Postgres logging** — every triage writes a row (path, tokens, latency, cost) to a
  `triage_log` table, branched off the response path so logging never blocks the reply

Real `triage_log` rows from local runs:

| external_id | category | path | used_llm | in/out tokens | llm_ms | cost_equiv_usd |
|-------------|----------|------|----------|---------------|--------|----------------|
| evt-LOG-C | order_status | rules | no | 0 / 0 | 0 | 0 |
| evt-LOG-D | complaint | llm | yes | 108 / 50 | 2439 | 0.000032 |

> **Setup note:** import *both* `inbound-triage.json` and `error-handler.json`, and
> **activate both**. An error workflow only fires when it is active. The Postgres node
> needs a credential pointing at the DB (`docker compose up -d` or a local Postgres on
> `127.0.0.1:5432`).

Not done yet (planned):
- **Route targets are stubs** (no-op nodes). Real Telegram / Google Sheets / CRM come
  with flows #3–#4 and the integration pass.

These are listed openly rather than hidden behind a screenshot. Numbers shown in the
README will come from real runs, not mockups.
