#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

command -v node >/dev/null 2>&1 || {
    echo "Missing dependency: node (required for JavaScript syntax checks)." >&2
    exit 1
}
command -v python3 >/dev/null 2>&1 || {
    echo "Missing dependency: python3 (required for project checks)." >&2
    exit 1
}

node --check extension.js
node --check prefs.js
bash -n install.sh
python3 tests/validate_project.py

if command -v glib-compile-schemas >/dev/null 2>&1; then
    glib-compile-schemas --strict --dry-run schemas
else
    echo "SKIP: glib-compile-schemas is unavailable; install libglib2.0-bin for schema validation."
fi

echo "All available Wallpaperz validation checks passed."
