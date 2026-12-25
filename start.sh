#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d ".venv" ]; then
  echo "Creating virtual environment..."
  python3 -m venv .venv
fi

source .venv/bin/activate
echo "Checking dependencies..."
pip install -q -r requirements.txt

echo "Starting Shorts Master Composer..."
python run.py
