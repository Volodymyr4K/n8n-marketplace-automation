# Engineering decisions (ADR-lite)

Short records of the non-obvious choices in this repo and why. The point is to show
the reasoning, not just the result.

## 1. Provider-agnostic LLM via one env switch
**Decision:** All AI nodes read the provider from `LLM_PROVIDER`; no provider is
hardcoded into a workflow.
**Why:** Different deployments want different models (cost, privacy, availability). A
clone with no GPU should run on a free hosted API; a privacy-sensitive run should use
a local model. Hardcoding one vendor makes the repo useless to everyone else.
**Trade-off:** A thin indirection layer instead of using a provider's native node
directly. Worth it for portability.

## 2. Rules before the LLM
**Decision:** Deterministic rules (keywords, regex, field checks) classify first; the
LLM only runs on cases the rules can't decide.
**Why:** Most real traffic is easy and repetitive. Sending everything to an LLM burns
tokens and adds latency for no accuracy gain. Rules-first is cheaper and faster.
**Trade-off:** Rules need maintenance and can drift, and rules-first has a real,
measured cost: a confident keyword match can short-circuit the LLM and lock in a wrong
answer (3 such cases in the eval). We measure both the split (how often the LLM is
needed) and that cost, so neither is assumed.

## 3. Measure the classifier honestly
**Decision:** The hero workflow's classifier is evaluated on a labeled dataset with
accuracy/precision/recall and a cost estimate, **scored against a rules-only baseline**
so the LLM's marginal lift is measured, not assumed (`eval/`).
**Why:** "It works" is not a claim you can back without numbers, and "the LLM helps" is
not one you can back without a baseline. An automation that mis-routes silently is worse
than no automation. The baseline justifies the rules-vs-LLM threshold *and* quantifies
what the model buys (+~29pp on this set) against what it costs and occasionally breaks.
**Trade-off:** Building and maintaining a labeled set is work. We keep it small but
real.

## 4. Telegram as the working messenger, WhatsApp documented
**Decision:** The support bot runs on Telegram. WhatsApp parity is documented, not
shipped.
**Why:** A real WhatsApp Business API integration requires Meta approval and can incur
cost. Telegram is free and demonstrates the identical pattern (webhook in → LLM →
reply out). Shipping a fake WhatsApp demo would be dishonest.
**Trade-off:** Reviewers who specifically want WhatsApp see the pattern, not a live
WhatsApp instance.

## 5. Pinecone for the RAG store, Chroma as a local fallback
**Decision:** The knowledge-base workflow uses Pinecone (free tier); a local Chroma
path is documented for fully offline runs.
**Why:** Pinecone is a common managed vector DB and shows the hosted-vector-store
pattern. Chroma keeps the repo runnable with zero accounts.
**Trade-off:** Two code paths to keep working. The interface (embed → upsert → query)
is the same, so the divergence is small.

## 6. One coherent company instead of disconnected demos
**Decision:** All five workflows serve one fictional seller and share data schemas and
a knowledge base; they reference each other.
**Why:** A set of unrelated demos shows you can use nodes. A small system that fits
together shows you can think about a system. The second is the harder, rarer signal.
**Trade-off:** More upfront design (shared schemas) before the first workflow is done.

## 7. Depth concentrated, not spread thin
**Decision:** One hero workflow carries the full production apparatus (auth,
idempotency, retries, logging, eval). The others each demonstrate one production
concern.
**Why:** Hardening all five identically would balloon scope and bury the signal.
Concentrating depth where it's visible, with breadth around it, reads better and ships
faster.
**Trade-off:** The non-hero workflows are intentionally lighter; that's a deliberate
scoping choice, noted here so it doesn't read as an oversight.

## 8. Postgres via docker-compose for cloners, local Postgres fine for dev
**Decision:** The repo ships a `docker-compose.yml` (+ `db/init/`) that brings up
Postgres with the schema pre-created. Development can use any local Postgres on
`127.0.0.1:5432`; the workflows don't care which.
**Why:** Two different needs. Reproducibility for *other people* is best served by
Docker — one command, identical DB, no "install Postgres 16 and create this role"
checklist that breaks across machines and PG versions. But for *our own* development,
a Postgres that's already installed and running is more convenient and equally valid,
because the workflow connects to the same `127.0.0.1:5432` either way.
**Trade-off:** Two provisioning paths documented instead of one. They're kept in sync
by using the same role/db/port and the same DDL (`db/init/01-schema.sql` mirrors the
table the workflow writes to). The compose path mirrors the locally validated setup;
smoke-test it on a machine without a local Postgres before relying on it.
