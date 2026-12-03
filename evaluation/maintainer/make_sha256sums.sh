#!/usr/bin/env bash
# MAINTAINER TOOL: regenerate SHA256SUMS for every shipped file (run after any edit, before zipping).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
find . -type f ! -name SHA256SUMS ! -path './out/*' ! -name '*.pyc' ! -path '*/__pycache__/*' -printf '%P\n' | LC_ALL=C sort | xargs -d '\n' sha256sum > SHA256SUMS
echo "SHA256SUMS: $(wc -l < SHA256SUMS) files"
