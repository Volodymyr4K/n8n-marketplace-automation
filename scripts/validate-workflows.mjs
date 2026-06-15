#!/usr/bin/env node
// Validate every workflow JSON: must parse, and must not contain hardcoded secrets.
// Run: node scripts/validate-workflows.mjs
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../workflows", import.meta.url).pathname;

// Patterns that look like real, leaked credentials. Placeholders in .env.example
// (empty values) never reach here because we only scan workflows/.
const SECRET_PATTERNS = [
  { name: "OpenAI key", re: /sk-[a-zA-Z0-9]{20,}/ },
  { name: "Anthropic key", re: /sk-ant-[a-zA-Z0-9-]{20,}/ },
  { name: "Bearer token", re: /Bearer\s+[a-zA-Z0-9._-]{20,}/ },
  { name: "Telegram bot token", re: /\d{8,10}:[A-Za-z0-9_-]{30,}/ },
  { name: "Generic API key assignment", re: /"(api[_-]?key|apikey|token|secret|password)"\s*:\s*"[^"]{12,}"/i },
];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (entry.endsWith(".json")) out.push(p);
  }
  return out;
}

let files = [];
try {
  files = walk(ROOT);
} catch {
  console.log("No workflows/ directory or no JSON files yet — nothing to validate.");
  process.exit(0);
}

if (files.length === 0) {
  console.log("No workflow JSON files yet — nothing to validate.");
  process.exit(0);
}

const errors = [];
for (const file of files) {
  const raw = readFileSync(file, "utf8");
  try {
    JSON.parse(raw);
  } catch (e) {
    errors.push(`${file}: invalid JSON — ${e.message}`);
    continue;
  }
  for (const { name, re } of SECRET_PATTERNS) {
    const m = raw.match(re);
    if (m) errors.push(`${file}: possible hardcoded secret (${name}): ${m[0].slice(0, 12)}…`);
  }
}

if (errors.length) {
  console.error("Workflow validation FAILED:\n" + errors.map((e) => "  - " + e).join("\n"));
  process.exit(1);
}
console.log(`OK — ${files.length} workflow file(s) valid, no hardcoded secrets.`);
