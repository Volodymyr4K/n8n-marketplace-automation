# n8n Automation Suite — "AcmeSeller"

[![CI](https://github.com/Volodymyr4K/n8n-marketplace-automation/actions/workflows/validate.yml/badge.svg)](https://github.com/Volodymyr4K/n8n-marketplace-automation/actions/workflows/validate.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Built with n8n](https://img.shields.io/badge/built%20with-n8n-EA4B71)
![LLM: provider-agnostic](https://img.shields.io/badge/LLM-Ollama%20%7C%20OpenRouter%20%7C%20OpenAI%20%7C%20Claude%20%7C%20Gemini-blue)

Production-minded [n8n](https://n8n.io) workflows for a small online marketplace
seller. Not a tutorial grab-bag: five workflows that **compose into one system** —
shared data schemas, a shared knowledge base, consistent error handling and logging.

The goal is to show what real automation work looks like: input validation, webhook
auth, idempotency, retries, structured logging, cost/latency tracking, and an honest
evaluation of the AI classification — not just "connect node A to node B".

> **Status:** work in progress. The table below is the source of truth for what
> actually runs today vs. what's still being built. No screenshots of features that
> don't exist yet.

## Architecture

How the five workflows compose. Dashed = planned; solid = runs today.

```mermaid
flowchart LR
  F1["#1 · Inbound triage<br/>rules → LLM → route → log"]
  F2["#2 · Order ingest<br/>validate → normalize → upsert"]
  F5["#5 · KB RAG<br/>retrieve → cite → answer"]
  F3["#3 · CRM sync · Bitrix24<br/>· planned ·"]
  F4["#4 · Support bot · Telegram<br/>· planned ·"]
  PG[("Postgres<br/>triage_log · orders · dedup")]
  PC[("Pinecone<br/>knowledge base")]
  LLM{{"LLM provider<br/>Ollama · OpenRouter · OpenAI · Claude · Gemini"}}
  ERR[["Shared error handler"]]

  msg["Customer message"] --> F1
  ord["Order / CSV"] --> F2
  ask["KB question"] --> F5
  tg["Telegram message"] -.-> F4

  F1 --> PG
  F2 --> PG
  F5 --> PC
  F1 --> LLM
  F5 --> LLM
  F4 -. uses KB .-> F5
  F1 -. hot lead .-> F3
  ERR -. on failure .-> F1

  classDef planned stroke-dasharray:5 5,opacity:0.55;
  class F3,F4 planned;
```

## Workflows

| # | Workflow | What it does | Status |
|---|----------|--------------|--------|
| 1 | **Inbound triage** (hero) | Customer message → rules → LLM classify/extract/draft → route → log → error workflow | ✅ done — full depth + eval (see below) |
| 2 | **Marketplace order ingest** | Amazon/Shopify/Mercado Libre/CSV → normalize (Function node) → Postgres | ✅ done |
| 3 | **CRM sync (Bitrix24)** | New customer/lead → Bitrix24 via REST + auth + retry | ⏳ planned |
| 4 | **Support bot (Telegram)** | Telegram → LLM → answers from the KB (uses #5) | ⏳ planned |
| 5 | **Knowledge-base RAG** | Docs → embeddings → Pinecone → LLM cited Q&A | ✅ done |

Each workflow folder has its own README with the node-by-node pipeline, setup, sample
payloads, and how to test it.

## Does the LLM earn its keep? (the eval)

The hero classifier isn't just scored on accuracy — it's scored **against a rules-only
baseline**, so the LLM's marginal value is *measured*, not assumed. Both are run on the
same 50-example labeled set (35 clean + 15 deliberately hard). Live numbers:

| system | accuracy |
|--------|----------|
| rules only (baseline, $0, deterministic) | **56 %** (28/50) |
| **rules + LLM (this system)** | **84–86 %** (42–43/50 across runs) |
| LLM marginal lift | **≈ +29 pp** for ≈ **$0.0016** total |

Honest, not cherry-picked: on the escalated examples the LLM **corrected** the rules 16
times but **regressed** a correct answer 1–2 times, and the rules layer **locked in 3
confident-but-wrong** answers the LLM never got to fix. All of it is in the report.

→ [`eval/report.md`](eval/report.md) (full run) · [`eval/README.md`](eval/README.md)
(how it's built and why the score is in the 80s, not near 100).

## Design at a glance

- **Provider-agnostic LLM** via a single `LLM_PROVIDER` env switch — Ollama (local, zero
  cost) or OpenRouter / OpenAI / Claude / Gemini. No hard vendor lock.
- **Rules before LLM.** Cheap deterministic rules handle the easy cases; the LLM is a
  fallback only — saving tokens and latency, and the split is measured (see eval above).
- **Production touches, not toys.** Webhook auth, atomic Postgres dedup (idempotency),
  input validation, retries on external calls, structured run-metric logging, and a
  shared error workflow.
- **No secrets in the repo.** Credentials come from env / n8n credentials. CI lints
  every workflow JSON for hardcoded keys on each push.

See [`docs/DECISIONS.md`](docs/DECISIONS.md) for the engineering rationale, and
[`docs/AUDIT.md`](docs/AUDIT.md) for a self-audit (real findings, fixes, and the
trade-offs left documented on purpose).

## Repo map

```
workflows/        the five flows; each has its own README + exported JSON
  01-inbound-triage/   hero: rules→LLM triage, dedup, error handler
  02-marketplace-ingest/
  05-kb-rag-pinecone/   query flow + offline embedding ingest + sample KB
eval/             rules-only-vs-LLM harness, labeled dataset, latest report
db/init/          Postgres schema (auto-applied by docker compose)
samples/          sample webhook payloads for manual testing
scripts/          dev.sh (starts n8n with the right env) + CI validator
docs/             DECISIONS.md (ADR-lite) · AUDIT.md (self-audit)
```

## Run it

```bash
# 1. Configure environment
cp .env.example .env   # then fill in what you need

# 2. (zero-cost local LLM) run Ollama
ollama serve
ollama pull llama3.1:8b   # or any chat model you have

# 3. (flow #1/#2 storage) start Postgres — easiest reproducible way:
docker compose up -d      # Postgres on 127.0.0.1:5432, tables auto-created
# ...or point at any local Postgres and run the files in db/init/ yourself

# 4. Start n8n via the dev script — it sets the env these workflows need
#    (env access in Code nodes, 127.0.0.1 for Ollama), which plain `npx n8n` does not:
./scripts/dev.sh          # opens http://localhost:5678

# 5. For each workflow in workflows/<flow>/: import the JSON, attach its credentials
#    (the Postgres nodes show "credential not found" until you select one — n8n stores
#    secrets outside the workflow on purpose), and ACTIVATE it. Activate the error
#    handler too — an error workflow only fires while it is active.
```

## License

MIT — see [LICENSE](LICENSE).
