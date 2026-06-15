# Flow #5 — Knowledge-Base RAG (Pinecone)

Answers questions about AcmeSeller's policies using **retrieval-augmented generation**:
the question is embedded, the most relevant policy chunks are retrieved from a vector
database (Pinecone), and the LLM answers **using only those chunks**, with inline
citations. If the answer isn't in the knowledge base, it says so instead of guessing.

Built from primitives (HTTP + Code nodes) for transparency; n8n's native LangChain/
vector-store nodes are an alternative way to wire the same idea.

## Two parts

**Ingest (offline, one-time):** [`ingest.mjs`](ingest.mjs) reads the markdown docs in
[`kb/`](kb/), splits them into chunks, embeds each chunk locally with Ollama
(`nomic-embed-text`, 768-dim), and upserts the vectors into Pinecone.

```bash
set -a; . ./.env; set +a
node workflows/05-kb-rag-pinecone/ingest.mjs   # -> "embedded 17 chunks", upsert ok
```

**Query (live, in n8n):** `query.json`

```
Webhook → Embed question (Ollama) → Pinecone search (top-3) → Build prompt
        → LLM answer (cite-only-from-context) → Format + sources → Respond
```

## Verified runs (real, local)

| question | answer | cited |
|----------|--------|-------|
| "How many days to return an item?" | "30 days [1]" | returns.md |
| "Discounts for bulk orders and minimum?" | 100-unit minimum, 20/25/30% tiers [1][2][3] | wholesale.md |
| "Do you sell live animals?" (not in KB) | "I do not know. The context does not mention…" | — |

The third case is the important one: **grounded, and honest when the KB has no answer**
— no hallucination.

```bash
curl -X POST http://localhost:5678/webhook/kb-ask \
  -H 'Content-Type: application/json' \
  -d '{"question":"Is shipping free?"}'
```

## Setup

1. Pinecone free account → API key in `.env` as `PINECONE_API_KEY`.
2. Create the index (768 dims, cosine, serverless) and put its host in `PINECONE_HOST`:
   ```bash
   curl -X POST https://api.pinecone.io/indexes -H "Api-Key: $PINECONE_API_KEY" \
     -H "X-Pinecone-API-Version: 2025-01" -H "Content-Type: application/json" \
     -d '{"name":"acmeseller-kb","dimension":768,"metric":"cosine","spec":{"serverless":{"cloud":"aws","region":"us-east-1"}}}'
   ```
3. `ollama pull nomic-embed-text`
4. Run `ingest.mjs`, then import + activate `query.json`.

## Honest notes / limits

- Chunking is naive (one paragraph = one chunk). Real corpora need smarter splitting
  and overlap.
- `top-3` retrieval with a small KB; tune `topK` for larger corpora.
- Answer quality depends on the local model (`llama3.1:8b`); a larger model cites more
  precisely.
- The Pinecone API key is read from env, never committed (CI lints for this).
