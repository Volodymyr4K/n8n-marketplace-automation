# System audit

Self-audit of the workflows and the system around them. Every finding below was
**reproduced** against the live workflows or read from the actual files — none are
theoretical. Severity: 🔴 High · 🟡 Medium · ⚪ Low.

Method: sent real requests through each running workflow, inspected the workflow JSON,
and checked what landed in Postgres / Pinecone.

---

## System-wide

- 🔴 **S1 — README run path doesn't actually work.** README step 1 says `npx n8n`, but
  flow #1's Code nodes read `$env` (needs `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`) and the
  LLM node needs `127.0.0.1` (not `localhost`, which resolves to IPv6 `::1`). Only
  `scripts/dev.sh` sets these. A cloner following the README hits failures.
  *Fix:* point the README at `./scripts/dev.sh`, or document the required env.

- 🔴 **S2 — "retry" was claimed but is not implemented.** No node sets `retryOnFail`
  (verified: count 0 across all workflows). The plan listed retry as a production touch
  for the external calls (LLM, Pinecone, Postgres). Today a single transient failure
  fails the whole execution.
  *Fix:* set `retryOnFail` (+ small wait) on the HTTP/Postgres nodes, or drop the claim.

- 🟡 **S3 — Committed JSON hardcodes a machine-specific credential id** (`CHQthfKj…` on
  the Postgres nodes). Not a secret, but a cloner's import points at a credential that
  doesn't exist until they re-select it.
  *Fix:* reference by name / strip the id, and document the one-time credential step.

- 🟡 **S4 — Open webhooks.** Only flow #1 has (optional, off-by-default) auth. Flows #2
  and #5 have none — anyone who can reach the URL triggers LLM/DB/Pinecone work. Fine
  locally; an abuse + cost vector if ever hosted publicly.
  *Fix:* shared-secret/header check + rate limiting before any public deploy.

- 🟡 **S5 — Observability is inconsistent.** Only flow #1 logs run metrics. #2 logs
  orders but no run metadata; #5 logs nothing.
  *Fix (optional):* a shared run-log table.

- ⚪ **S6 — Error workflow must be active to fire** (n8n behavior). Documented in flow
  #1's README only; should be in the top-level setup too.

- ⚪ **S7 — CI proves less than it looks.** `validate-workflows.mjs` checks JSON validity
  + hardcoded secrets; it does **not** execute the flows. Reasonable for a portfolio,
  but the green check is not proof the flows work. Stated here for honesty.

---

## Flow #1 — Inbound triage

- 🟡 **F1.1 — `confidence` for the LLM path is hardcoded `0.75`** in "Assemble + metrics".
  It is a placeholder, not a real model confidence — misleading if read as measured.
  *Fix:* derive it, or rename to make clear it's a static prior.

- 🟡 **F1.2 — Idempotency records the id before processing succeeds.** If a downstream
  step fails after the id is recorded, a legitimate retry is treated as a duplicate and
  dropped.
  *Fix:* record after success, or store a status alongside the id.

- 🟡 **F1.3 — Dedup store grows unbounded.** `seen` in workflow static data has no
  TTL/eviction; it grows forever. Fine for a demo, not for sustained traffic.
  *Fix:* cap/TTL, or move dedup to Redis/Postgres for real use.

- ⚪ **F1.4 — `sales_lead` rule (conf 0.8) always escalates to the LLM** because 0.8 <
  the 0.85 skip threshold, so that rule never decides on its own. Intended? worth a note.

- ⚪ **F1.5 — Route targets are no-op stubs** (documented). The flow classifies and
  routes-by-label but doesn't deliver anywhere yet.

---

## Flow #2 — Marketplace ingest

- 🔴 **F2.1 — No input validation; bad data enters silently.** A missing numeric field
  becomes `NaN` → stored as `NULL`. Reproduced: order `BAD-1` (no `quantity`) was stored
  with `qty=NULL, total=NULL` and a 200 response. Garbage enters the DB with no signal.
  *Fix:* validate required fields per source; reject or flag incomplete orders.

- 🟡 **F2.2 — No idempotency; duplicates accumulate.** Re-posting the same order inserts
  another row. Reproduced: count for one order went 1 → 2.
  *Fix:* dedupe on `(source, order_id, sku)` or upsert.

- ⚪ **F2.3 — CSV parser is a naive comma-split** (documented) — breaks on quoted commas.

- ⚪ **F2.4 — No per-source shape check** — a wrong-shaped payload yields partial/NULL
  rows instead of a clear error.

---

## Flow #5 — KB RAG

- 🟡 **F5.1 — No input validation.** An empty/missing `question` is not guarded
  (reproduced: `{}` returns an empty/failed response, not a clean 400).
  *Fix:* validate `question` is present and non-empty.

- 🟡 **F5.2 — No retrieval score threshold.** Low-relevance matches are still passed as
  context. The LLM correctly answered "I don't know" in tests, but a threshold would
  reduce borderline-hallucination risk.
  *Fix:* drop matches below a similarity score.

- ⚪ **F5.3 — Ingest is an offline script, not an n8n workflow** (documented) — so the
  *n8n* part is the query half only.

- ⚪ **F5.4 — Embedding-model ↔ index-dimension coupling (768) is implicit.** Changing
  `EMBED_MODEL` to a different-dimension model silently breaks upsert/query.
  *Fix:* assert the dimension on startup.

---

## What held up (audited, no findings)

- **Secret hygiene** — no secrets in committed JSON (CI-verified); keys via env/credential.
- **Flow #1 depth is real** — auth, dedup, error-workflow, Postgres logging, eval all
  reproduced end-to-end.
- **RAG grounding** — cites sources and honestly says "I don't know" off-corpus (reproduced).
- **Marketplace normalization** — multi-line-item split is correct (Shopify → 2 rows).
- **Eval harness** — tests the real pipeline; honest numbers, scored against a rules-only
  baseline so the LLM's marginal lift is measured, not assumed.

---

## Priority order to fix

1. **S1** (README run path) — blocks anyone from running the repo. Highest.
2. **S2** (retry: implement or stop claiming) — honesty + robustness.
3. **F2.1 / F5.1** (input validation on #2 and #5) — silent bad data / unclear errors.
4. **S3** (credential id) — import-and-run friction for cloners.
5. The remaining ⚪ items are acceptable, documented portfolio limitations.

---

## Resolutions (applied and re-verified)

**Fixed:**
- **S1** — README now starts n8n via `scripts/dev.sh` and explains the required env.
- **S2** — `retryOnFail` (3 tries, 1s wait) added to every external-call node (LLM,
  Pinecone, Postgres). Verified present in all three flows.
- **S3** — README documents the one-time credential selection (n8n exports keep the id
  by convention; cloners re-select — standard behavior).
- **S6** — README setup now says to activate the error workflow.
- **F1.1** — LLM-path `confidence` is now `null` with a `confidence_source` field
  (`rules`/`llm`) instead of a fake `0.75`. Verified.
- **F1.2** — id is recorded *after* successful processing (failed runs can retry).
- **F1.3** — dedup store is bounded to the last 5000 ids.
- **F2.1** — input validation rejects bad/incomplete orders with **422**; verified a
  missing `qty` is no longer stored (0 rows).
- **F2.2** — Postgres unique constraint `(source, order_id, sku)` + upsert; verified a
  re-posted order keeps the row count at 1.
- **F5.1** — empty/missing question returns a clean **400**; verified.
- **F5.2** — retrieval score threshold (0.3) drops weak matches before the LLM.

**Second pass — upgraded from "documented" to fixed:**
- **S4** — optional `X-Webhook-Secret` auth added to flows #2 and #5 (matching #1).
  Verified: no header → 401, correct header → processes.
- **F1.2 / F1.3 (now concurrency-safe)** — static-data dedup replaced with an **atomic
  Postgres claim** (`processed_events`, `INSERT … ON CONFLICT DO NOTHING`). Verified with
  5 parallel identical requests → exactly 1 processed, 1 row. New honest trade-off:
  claim-on-arrival means a failed run leaves a claim (retry needs the claim cleared) —
  noted in the flow README.
- **F1.4** — `sales_lead` rule keywords tightened and its confidence raised to 0.85 so
  clear wholesale is decided by rules (no LLM). Eval re-run after the change: no regression.
- **F5.4** — `ingest.mjs` now asserts the embedding dimension matches the index.

**Still documented as known limitations (honest scoping):**
- **S5** uneven observability, **S7** CI scope, **F1.5** route stubs (become real in
  #3/#4), **F2.3** quoted-CSV, **F2.4** (largely covered by validation now), **F5.3**
  offline ingest script — acceptable for a portfolio; each noted in its README.

---

## Third pass — findings introduced by the fixes themselves (honest)

- 🟡 **N2 — the atomic dedup (B1) put Postgres on the critical path.** The claim now runs
  for every request *before* processing, so a sustained Postgres outage fails **all**
  triage — even rules-only requests that previously needed no DB. This is a classic
  **fail-closed vs fail-open** choice: fail-closed (current) drops messages when the DB is
  down but never double-processes; fail-open would process without dedup during an outage
  but risk duplicates. We keep fail-closed (concurrency-safety matters more for duplicate
  webhook deliveries) and **name the trade-off** rather than half-implement graceful
  degradation. *Fix is a judgement call, not a clear win — left documented on purpose.*

- 🟡 **N6 — retry × timeout could hang the caller (FIXED).** LLM nodes had `retryOnFail`
  ×3 with a 60s timeout → up to ~3 minutes synchronous wait. Reduced to 2 tries / 30s
  timeout (worst case ~60s).

- ⚪ **N9 — marketplace validation is all-or-nothing.** One bad row rejects the whole
  batch (422). Deliberate: the batch is treated atomically. A partial-accept variant
  (store good rows, report bad ones) is possible but is a different product decision.

- ⚪ **F1.2 retry-gap (carried over)** — claim-on-arrival means a run that fails *after*
  the claim leaves the id marked processed. The complete fix is a `status` column +
  reaper; low priority for a portfolio. Noted in the flow #1 README.
