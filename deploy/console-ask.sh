#!/usr/bin/env bash
# Turn on the language model that helps Ask GhanaWatch read questions (optional; see docs/ask.md).
#   bash /opt/ghanawatch/deploy/console-ask.sh [model]
# Starts the Ollama service, downloads the model once (about 2.5 GB for the default), points the website at
# it and restarts the website. Needs about 4 GB of free memory. Run it again with another model to switch;
# to turn it off, delete the two ASK_LLM_ lines from .env.production and restart the website.
set -euo pipefail
cd "$(dirname "$0")/.."
MODEL="${1:-phi4-mini}"
ENV_FILE=.env.production
[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE here; run deploy/console-setup.sh first." >&2; exit 1; }
DC="docker compose --env-file $ENV_FILE --profile ask"

$DC up -d ollama
echo "Downloading $MODEL (once)…"
$DC exec -T ollama ollama pull "$MODEL"

sed -i '/^ASK_LLM_URL=/d; /^ASK_LLM_MODEL=/d' "$ENV_FILE"
printf 'ASK_LLM_URL=http://ollama:11434/v1\nASK_LLM_MODEL=%s\n' "$MODEL" >> "$ENV_FILE"
$DC up -d web
echo "Done. Ask GhanaWatch now reads questions with $MODEL; the built-in rules still check every reading."
