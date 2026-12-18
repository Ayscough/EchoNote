#!/bin/bash
cd -- "$(dirname -- "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v uv >/dev/null 2>&1; then
  echo "Please install uv first: https://docs.astral.sh/uv/getting-started/installation/"
  read -r -p "Press Return to close..."
  exit 1
fi
exec uv run --project . python app.py
