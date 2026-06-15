#!/usr/bin/env node
// One-time (offline) indexing step for the RAG flow: read the KB markdown files,
// split them into chunks, embed each chunk locally with Ollama, and upsert the
// vectors into Pinecone. The live query side runs in n8n (query.json).
//
// Usage:  set -a; . ./.env; set +a;  node workflows/05-kb-rag-pinecone/ingest.mjs
import { readFileSync, readdirSync } from "node:fs";

const KEY = process.env.PINECONE_API_KEY;
const HOST = process.env.PINECONE_HOST;
const EMBED_MODEL = process.env.EMBED_MODEL || "nomic-embed-text";
const OLLAMA = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434";
const KB_DIR = new URL("./kb", import.meta.url).pathname;

if (!KEY || !HOST) {
  console.error("Missing PINECONE_API_KEY or PINECONE_HOST (load .env first).");
  process.exit(1);
}

const EXPECTED_DIM = Number(process.env.PINECONE_DIM || 768);
async function embed(text) {
  const r = await fetch(`${OLLAMA}/api/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: EMBED_MODEL, prompt: text }),
  });
  const d = await r.json();
  if (!d.embedding) throw new Error("no embedding returned: " + JSON.stringify(d));
  // Guard against a model/index dimension mismatch (silent Pinecone errors otherwise).
  if (d.embedding.length !== EXPECTED_DIM) {
    throw new Error(`embedding dim ${d.embedding.length} != index dim ${EXPECTED_DIM} (model ${EMBED_MODEL}). Recreate the index or change EMBED_MODEL.`);
  }
  return d.embedding;
}

// Chunk on blank lines (paragraphs); keep the doc title as context on each chunk.
function chunk(text) {
  const title = (text.match(/^#\s*(.+)$/m) || [, ""])[1].trim();
  return text
    .split(/\n\s*\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20 && !/^#\s/.test(s))
    .map((s) => (title ? `${title}: ${s}` : s));
}

const files = readdirSync(KB_DIR).filter((f) => f.endsWith(".md"));
const vectors = [];
for (const f of files) {
  const text = readFileSync(`${KB_DIR}/${f}`, "utf8");
  const chunks = chunk(text);
  for (let i = 0; i < chunks.length; i++) {
    const values = await embed(chunks[i]);
    vectors.push({ id: `${f}-${i}`, values, metadata: { source: f, text: chunks[i] } });
    process.stdout.write(".");
  }
}
console.log(`\nembedded ${vectors.length} chunks from ${files.length} docs`);

const res = await fetch(`https://${HOST}/vectors/upsert`, {
  method: "POST",
  headers: { "Api-Key": KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ vectors }),
});
const out = await res.json();
console.log("upsert:", JSON.stringify(out));
