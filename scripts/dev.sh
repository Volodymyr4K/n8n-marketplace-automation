#!/usr/bin/env bash
# Start n8n locally for development with the settings this repo's workflows need.
# Usage: ./scripts/dev.sh
set -euo pipefail
cd "$(dirname "$0")/.."

# Load .env if present (export every line that isn't a comment).
if [ -f .env ]; then
  set -a; . ./.env; set +a
fi

# Code nodes in these workflows read provider/config from $env, which n8n blocks
# by default. Allow it for local dev.
export N8N_BLOCK_ENV_ACCESS_IN_NODE="${N8N_BLOCK_ENV_ACCESS_IN_NODE:-false}"

# Use 127.0.0.1 (not localhost) for Ollama: "localhost" can resolve to IPv6 ::1,
# where Ollama isn't listening, giving ECONNREFUSED ::1:11434.
export OLLAMA_BASE_URL="${OLLAMA_BASE_URL:-http://127.0.0.1:11434}"
export OLLAMA_MODEL="${OLLAMA_MODEL:-llama3.1:8b}"

export N8N_SECURE_COOKIE="${N8N_SECURE_COOKIE:-false}"
export N8N_DIAGNOSTICS_ENABLED="${N8N_DIAGNOSTICS_ENABLED:-false}"
# Skip the owner-signup screen for local dev (go straight to the editor).
export N8N_USER_MANAGEMENT_DISABLED="${N8N_USER_MANAGEMENT_DISABLED:-true}"

# Prefer a locally installed n8n (fast restarts); fall back to npx.
if [ -x node_modules/.bin/n8n ]; then
  exec node_modules/.bin/n8n start
else
  exec npx --yes n8n start
fi
