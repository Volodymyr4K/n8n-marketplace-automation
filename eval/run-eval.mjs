#!/usr/bin/env node
// Evaluate the inbound-triage classifier against a labeled set by sending each
// example through the REAL workflow webhook and comparing predictions to the
// ground-truth label. It tests what actually runs (rules + LLM together), not a
// reimplementation — honest by construction.
//
// Beyond raw accuracy, it answers the question this whole repo is about:
// *does escalating to the LLM actually pay?* To do that it compares two things
// the workflow now reports for every request:
//   - rules_category : what the deterministic rules alone would have predicted
//   - category       : what the full system (rules + LLM) finally predicted
// From those it computes a rules-only baseline, the LLM's marginal lift, and a
// per-example breakdown of where the LLM corrected the rules vs made them worse.
//
// Usage: node eval/run-eval.mjs
// Env:   WEBHOOK_URL (default http://localhost:5678/webhook/inbound-triage)
//        WEBHOOK_SHARED_SECRET (optional, if the webhook auth is enabled)
import { readFileSync, writeFileSync } from "node:fs";

const WEBHOOK = process.env.WEBHOOK_URL || "http://localhost:5678/webhook/inbound-triage";
const DATA = new URL("./datasets/triage-eval.jsonl", import.meta.url).pathname;
const CATEGORIES = ["order_status", "refund", "shipping", "complaint", "sales_lead", "spam", "other"];

const rows = readFileSync(DATA, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const runId = Date.now();

const results = [];
let llmCount = 0, totalCost = 0, totalLatency = 0, errors = 0;

console.log(`Evaluating ${rows.length} examples against ${WEBHOOK}\n`);
for (let i = 0; i < rows.length; i++) {
  const ex = rows[i];
  const payload = {
    from: "eval@test.com",
    subject: ex.subject,
    body: ex.body,
    external_id: `eval-${runId}-${ex.id}`,
  };
  try {
    const headers = { "Content-Type": "application/json" };
    if (process.env.WEBHOOK_SHARED_SECRET) headers["X-Webhook-Secret"] = process.env.WEBHOOK_SHARED_SECRET;
    const res = await fetch(WEBHOOK, { method: "POST", headers, body: JSON.stringify(payload) });
    const d = await res.json();
    const predicted = d.category;
    if (!predicted) { errors++; results.push({ ...ex, predicted: "(none)", rulesPred: "(none)", usedLlm: false, correct: false, rulesCorrect: false }); continue; }
    const m = d.metrics || {};
    const usedLlm = m.used_llm ?? (d.path !== "rules");
    if (usedLlm) llmCount++;
    totalCost += m.cost_equiv_usd || 0;
    totalLatency += m.total_latency_ms || 0;
    // What the rules alone would have said. A pure rules system, when no rule
    // fires, falls back to the safe default 'other'.
    const rulesPred = d.rules_category || "other";
    const correct = predicted === ex.expected;
    const rulesCorrect = rulesPred === ex.expected;
    results.push({ ...ex, predicted, rulesPred, usedLlm, correct, rulesCorrect });
    process.stdout.write(correct ? "." : "x");
  } catch (e) {
    errors++;
    results.push({ ...ex, predicted: "(error)", rulesPred: "(error)", usedLlm: false, correct: false, rulesCorrect: false });
    process.stdout.write("E");
  }
}
console.log("\n");

const n = results.length;
const pct = (x) => (x * 100).toFixed(1) + "%";

// --- Headline: system vs rules-only baseline -------------------------------
const sysCorrect = results.filter((r) => r.correct).length;
const rulesCorrect = results.filter((r) => r.rulesCorrect).length;
const sysAcc = sysCorrect / n;
const rulesAcc = rulesCorrect / n;

// --- Where the LLM earned (or lost) its keep --------------------------------
// Only meaningful on the examples the system actually escalated to the LLM.
const escalated = results.filter((r) => r.usedLlm);
const corrections = escalated.filter((r) => !r.rulesCorrect && r.correct);   // LLM fixed the rules
const regressions = escalated.filter((r) => r.rulesCorrect && !r.correct);   // LLM broke a correct rules answer
// Errors the rules locked in with high confidence (never escalated, still wrong).
const lockInErrors = results.filter((r) => !r.usedLlm && !r.correct);

// --- Accuracy split by which layer made the final decision ------------------
const rulesDecided = results.filter((r) => !r.usedLlm);
const llmDecided = results.filter((r) => r.usedLlm);
const accOf = (arr) => (arr.length ? arr.filter((r) => r.correct).length / arr.length : 0);

// --- Per-category precision / recall / F1 (final system) --------------------
function prf(cat) {
  const tp = results.filter((r) => r.expected === cat && r.predicted === cat).length;
  const fp = results.filter((r) => r.predicted === cat && r.expected !== cat).length;
  const fn = results.filter((r) => r.expected === cat && r.predicted !== cat).length;
  const support = results.filter((r) => r.expected === cat).length;
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { precision, recall, f1, support };
}

const lines = [];
lines.push(`# Triage classifier — evaluation report`);
lines.push("");
lines.push(`Generated by \`eval/run-eval.mjs\` against the live workflow webhook.`);
lines.push(`Examples: **${n}** · Errors (no response): **${errors}**`);
lines.push("");

lines.push(`## Does the LLM earn its keep?`);
lines.push("");
lines.push(`The point of this eval is not a high score — it's measuring whether escalating`);
lines.push(`to the LLM actually beats the cheap deterministic rules. Both are scored on the`);
lines.push(`same examples; the rules-only column is what the system would output if it never`);
lines.push(`called the model (falling back to \`other\` when no rule fires).`);
lines.push("");
lines.push(`| system | accuracy |`);
lines.push(`|--------|----------|`);
lines.push(`| rules only (baseline, $0) | ${pct(rulesAcc)} (${rulesCorrect}/${n}) |`);
lines.push(`| **rules + LLM (shipped)** | **${pct(sysAcc)}** (${sysCorrect}/${n}) |`);
lines.push(`| LLM marginal lift | ${(sysAcc - rulesAcc >= 0 ? "+" : "")}${((sysAcc - rulesAcc) * 100).toFixed(1)} pp |`);
lines.push("");
lines.push(`On the **${escalated.length}** examples the system escalated to the LLM (${pct(escalated.length / n)} of traffic):`);
lines.push("");
lines.push(`- LLM **corrected** the rules: **${corrections.length}** ${corrections.length ? "(" + corrections.map((r) => r.id).join(", ") + ")" : ""}`);
lines.push(`- LLM **regressed** a correct rules answer: **${regressions.length}** ${regressions.length ? "(" + regressions.map((r) => r.id).join(", ") + ")" : ""}`);
lines.push(`- net examples won by escalating: **${corrections.length - regressions.length}**`);
lines.push("");
if (lockInErrors.length) {
  lines.push(`The rules also **locked in ${lockInErrors.length} wrong answer(s)** with high confidence`);
  lines.push(`(${lockInErrors.map((r) => r.id).join(", ")}) — a confident keyword match short-circuited`);
  lines.push(`the LLM, so escalation could not have saved them. This is the real cost of rules-first,`);
  lines.push(`shown honestly rather than hidden.`);
  lines.push("");
}
const costPerFix = corrections.length ? totalCost / corrections.length : 0;
lines.push(`Cost to buy that lift: **$${totalCost.toFixed(6)}** total (${pct(llmCount / n)} of requests hit the LLM)` +
  (corrections.length ? ` — ~$${costPerFix.toFixed(6)} per corrected example.` : `.`));
lines.push("");

lines.push(`## Accuracy by deciding layer`);
lines.push("");
lines.push(`| decided by | n | accuracy |`);
lines.push(`|------------|---|----------|`);
lines.push(`| rules (no LLM call) | ${rulesDecided.length} | ${pct(accOf(rulesDecided))} |`);
lines.push(`| LLM (escalated) | ${llmDecided.length} | ${pct(accOf(llmDecided))} |`);
lines.push("");

lines.push(`## Per-category (final system)`);
lines.push("");
lines.push(`| category | precision | recall | F1 | support |`);
lines.push(`|----------|-----------|--------|----|---------|`);
for (const c of CATEGORIES) {
  const { precision, recall, f1, support } = prf(c);
  lines.push(`| ${c} | ${pct(precision)} | ${pct(recall)} | ${pct(f1)} | ${support} |`);
}
lines.push("");

const misses = results.filter((r) => !r.correct);
if (misses.length) {
  lines.push(`## Misclassifications (${misses.length})`);
  lines.push("");
  lines.push(`\`decided\` = which layer made the final call. \`rules-only\` = what the rules`);
  lines.push(`alone predicted, for comparison.`);
  lines.push("");
  lines.push(`| id | expected | predicted | decided | rules-only | text |`);
  lines.push(`|----|----------|-----------|---------|-----------|------|`);
  for (const m of misses) {
    lines.push(`| ${m.id} | ${m.expected} | ${m.predicted} | ${m.usedLlm ? "LLM" : "rules"} | ${m.rulesPred} | ${m.body.slice(0, 50)} |`);
  }
  lines.push("");
}

lines.push(`> Caveat: the labels are author-assigned on a small set, not a gold standard.`);
lines.push(`> The harder half of the set includes deliberately ambiguous cases (e.g. e46, e47)`);
lines.push(`> where a different but defensible label would change the score. Numbers reflect`);
lines.push(`> this exact dataset + model, not production traffic, and the local model is`);
lines.push(`> non-deterministic so the figure moves run to run.`);

const report = lines.join("\n") + "\n";
writeFileSync(new URL("./report.md", import.meta.url).pathname, report);
console.log(report);
