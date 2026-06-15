# n8n Automation Suite — "AcmeSeller"

Production-minded [n8n](https://n8n.io) workflows for a small online marketplace
seller. Not a tutorial grab-bag: five workflows that **compose into one system** —
shared data schemas, a shared knowledge base, consistent error handling and logging.

The goal is to show what real automation work looks like: input validation, webhook
auth, idempotency, retries, structured logging, cost/latency tracking, and an honest
evaluation of the AI classification — not just "connect node A to node B".

> **Status:** work in progress. The table below is the source of truth for what
> actually runs today vs. what's still being built. No screenshots of features that
> don't exist yet.

## Workflows

| # | Workflow | What it does | Status |
|---|----------|--------------|--------|
| 1 | **Inbound triage** (hero) | Customer message → rules → LLM classify/extract/draft → route → log → error workflow | ✅ done — full depth + eval (rules-only 56% → +LLM 84–86%) |
| 2 | **Marketplace order ingest** | Amazon/Shopify/Mercado Libre/CSV → normalize (Function node) → Postgres | ✅ done |
| 3 | **CRM sync (Bitrix24)** | New customer/lead → Bitrix24 via REST + auth + retry | ⏳ planned |
| 4 | **Support bot (Telegram)** | Telegram → LLM → answers from the KB (uses #5) | ⏳ planned |
| 5 | **Knowledge-base RAG** | Docs → embeddings → Pinecone → LLM cited Q&A | ✅ done |

## Design at a glance

- **Provider-agnostic LLM** via a single `LLM_PROVIDER` env switch. Run it on
  **Ollama** (local, zero cost) or **OpenRouter / OpenAI / Claude / Gemini**. No hard
  vendor lock.
- **Rules before LLM.** Cheap deterministic rules handle the easy cases; the LLM is a
  fallback only. Saves tokens and latency, and it's measured (see `eval/`).
- **Honest evaluation.** The hero classifier is scored on a labeled set against a
  **rules-only baseline**, so the LLM's marginal lift is measured (+~29pp here), not
  assumed — including where the LLM *regresses* a correct rules answer and where rules
  lock in a confident wrong one. Real numbers, including the bad ones.
- **No secrets in the repo.** Credentials come from env / n8n credentials. CI lints
  every workflow JSON for hardcoded keys.

See [`docs/DECISIONS.md`](docs/DECISIONS.md) for the engineering rationale behind these
choices.

## Run it

```bash
# 1. Configure environment
cp .env.example .env   # then fill in what you need

# 2. (zero-cost local LLM) run Ollama
ollama serve
ollama pull llama3.1:8b   # or any model you have

# 3. (flow #1/#2 storage) start Postgres — easiest reproducible way:
docker compose up -d      # Postgres on 127.0.0.1:5432, tables auto-created
# ...or point at any local Postgres and run the files in db/init/ yourself

# 4. Start n8n. Use the dev script — it sets the env these workflows need
#    (env access in Code nodes, 127.0.0.1 for Ollama), which plain `npx n8n` does not:
./scripts/dev.sh          # opens http://localhost:5678

# 5. For each workflow in workflows/<flow>/: import the JSON, attach its credentials
#    (the Postgres nodes show "credential not found" until you select one — n8n stores
#    secrets outside the workflow on purpose), and ACTIVATE it. Activate the error
#    handler too — an error workflow only fires while it is active.
```

Each workflow folder has its own README with setup, sample payloads, and how to test
it.

## License

MIT — see [LICENSE](LICENSE).
