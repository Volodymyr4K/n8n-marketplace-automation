# Eval — does the LLM actually earn its keep?

`run-eval.mjs` sends every example from `datasets/triage-eval.jsonl` through the **real**
workflow webhook and compares predictions to the ground-truth label. It tests what
actually runs (rules + LLM together), not a reimplementation.

The headline question is not "what's the accuracy" — it's **whether escalating to the
LLM beats the cheap deterministic rules enough to justify its cost.** To answer that, the
workflow reports two things for every request:

- `rules_category` — what the deterministic rules alone would have predicted
- `category` — what the full system (rules + LLM) finally predicted

From those, the eval scores a **rules-only baseline** and the **LLM's marginal lift** on
the same examples — the honest way to value the model, instead of quoting one accuracy
number in isolation.

## Run

```bash
# n8n must be running with flow #1 active, and Ollama up
node eval/run-eval.mjs
# writes eval/report.md and prints the summary
```

Env: `WEBHOOK_URL` (default `http://localhost:5678/webhook/inbound-triage`),
`WEBHOOK_SHARED_SECRET` (only if the webhook auth is enabled).

## What it reports

- **Rules-only baseline vs rules + LLM** — the central comparison.
- **LLM corrections / regressions** — on the escalated examples, how often the model
  *fixed* the rules vs *broke* a correct rules answer. Both, honestly.
- **Lock-in errors** — cases where a confident keyword match short-circuited the LLM and
  stayed wrong. The cost of rules-first, shown not hidden.
- **Accuracy by deciding layer** — rules-decided vs LLM-decided.
- **Per-category precision / recall / F1** and **every misclassification**, with which
  layer decided and what the rules alone would have said.
- **Cost / latency** — equivalent hosted cost and avg end-to-end latency.

## Latest result

50-example author-labeled set (`llama3.1:8b`), measured across 3 runs. The rules-only
baseline is deterministic; the system figure moves run to run because the local model is
non-deterministic.

| | value |
|---|---|
| rules-only baseline ($0, deterministic) | **56%** (28/50) |
| rules + LLM (shipped) | **84–86%** (42–43/50 across runs) |
| LLM marginal lift | **+28 to +30 pp** |
| LLM corrected the rules | 16 of the 27 escalated examples |
| LLM regressed a correct rules answer | 1–2 |
| rules locked in a confident wrong answer | 3 |

See [`report.md`](report.md) for the full per-run breakdown.

**The honest read:** the LLM clearly earns its keep here — it buys +~29pp for ~$0.0016
total on this set, fixing far more than it breaks (net +14–15 examples). But it is **not**
a free win:

- It **regressed** correct rules answers 1–2 times (e.g. e48 — the model second-guessed a
  signal the rules had right). More capability ≠ strictly better.
- The rules layer **locked in 3 confident-but-wrong** answers (e41, e43, e44): a
  keyword fired a high-confidence rule, the LLM never ran, and the answer stayed wrong.
  That is the price of rules-first, and it's in the table rather than swept away.

## Why the set is built the way it is

The first 35 examples are clean, on-template messages. The last 15 are deliberately hard,
in three flavors — each one chosen to stress a specific seam:

1. **Rules-blind** (e36–e40): the right category with no keyword, so only the LLM can get
   it. These are most of the LLM's wins.
2. **False-fire** (e41–e44): a keyword that fires the *wrong* rule. When the wrong rule is
   low-confidence (complaint, e42) the LLM gets a chance to correct it; when it's
   high-confidence (e41/e43/e44) the LLM is short-circuited and the system stays wrong.
3. **Genuinely ambiguous** (e46–e48): a different but defensible label would flip the
   score. These stay as residual errors on purpose — pretending they're solved would be
   dishonest.

This is why the score is in the mid-80s, not near 100. A set the model aces proves only
that the set is easy.

## Honest caveats

- Labels are **author-assigned on a small set**, not a gold standard. The genuinely
  ambiguous examples carry a `hard` note in the dataset, and the closest judgment calls
  (e42, e48) a documented `why_label`.
- Numbers reflect this exact dataset + model, not production traffic.
- The local model is **non-deterministic** — quoting a single run's figure as stable is
  exactly the dressing-up this repo avoids, so we report a range across runs.
- The point isn't a high score; it's seeing **where** the LLM helps, where it hurts, and
  whether the escalation is worth paying for.
