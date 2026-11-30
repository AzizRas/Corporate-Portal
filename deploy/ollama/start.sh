#!/bin/sh
set -eu
model=${OLLAMA_MODEL:-qwen3:4b}

# Bootstrap on loopback, then open the private listener once the model is available.
OLLAMA_HOST=127.0.0.1:11434 ollama serve &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
export OLLAMA_HOST=127.0.0.1:11434
attempt=0
until ollama list >/dev/null 2>&1; do
  kill -0 "$pid"
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 60 ]; then
    echo 'Ollama failed to start' >&2
    exit 1
  fi
  sleep 1
done
ollama show "$model" >/dev/null 2>&1 || ollama pull "$model"
kill "$pid"
wait "$pid" || true
trap - EXIT TERM INT

export OLLAMA_HOST=${OLLAMA_LISTEN:-'[::]:11434'}
exec ollama serve
