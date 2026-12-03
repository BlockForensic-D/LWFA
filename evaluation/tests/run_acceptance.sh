#!/usr/bin/env bash
# Acceptance tests of harness v2.2: the repair guide (G00-G06, L01-L04, R01-R06, D01-D02, B01-B07), the audit of
# v2.0 (V01-V12: A01-A04 and section 8) and the audit of v2.1 (V13-V16: R21-01, R21-02). 42 tests.
# 1) runs run_all.sh once as the base run (operational test parameters RUN_BENCH=1 BENCH_REPS=2 BENCH_WARMUP=1:
#    a pipeline check, NOT paper numbers); 2) runs tests/acceptance.py on copies of that run and of the inputs.
# Reads KIT/HC/CAMPAIGN only; every modified input is a copy under WORK_DIR (hardlink copy where possible,
# files are only changed by unlink + new write). Needs free disk for one kit copy if hardlinks are impossible.
#
# Usage: bash tests/run_acceptance.sh KIT_DIR HASHCOC_DIR [CAMPAIGN_DIR] [WORK_DIR]
# Default WORK_DIR: $PWD/out/acceptance-<UTC>. Exit 0 only when every test passes.
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE="${NODE:-node}"; PYTHON="${PYTHON:-python3}"
die() { echo "STOP: $*" >&2; exit 1; }
[[ $# -ge 2 && $# -le 4 ]] || die "usage: bash tests/run_acceptance.sh KIT_DIR HASHCOC_DIR [CAMPAIGN_DIR] [WORK_DIR]"
KIT="$(cd "$1" && pwd)"; HC="$(cd "$2" && pwd)"
CAMP_ARG="${3:-}"; [[ -n "$CAMP_ARG" ]] || CAMP_ARG="$KIT/results/pcc-full-pc20261002T014736"
CAMP="$(cd "$CAMP_ARG" && pwd)"
WORK="${4:-$PWD/out/acceptance-$(date -u +%Y%m%dT%H%M%SZ)}"
case "$WORK" in /*) ;; *) WORK="$PWD/$WORK" ;; esac
"$NODE" "$HERE/scripts/preflight.js" guard-out --out "$WORK" --protect "$KIT" --protect "$HC" --protect "$CAMP" --protect "$HERE" --allow-under "$HERE/out"
mkdir -p "$(dirname "$WORK")"; mkdir "$WORK"
exec > >(trap '' INT TERM; exec tee "$WORK/acceptance.log") 2>&1
echo "UTC: $(date -u +%Y-%m-%dT%H:%M:%SZ)  work: $WORK"
echo "== base run (pipeline check; RUN_BENCH=1 BENCH_REPS=2 BENCH_WARMUP=1; NOT paper numbers) =="
set +e
env -u FIGURE1_DIR RUN_BENCH=1 BENCH_REPS=2 BENCH_WARMUP=1 BENCH_SEED=20261005 bash "$HERE/run_all.sh" "$KIT" "$HC" "$CAMP" "$WORK/base" > "$WORK/base.console" 2>&1
rc=$?
set -e
tail -3 "$WORK/base.console"
[[ "$rc" == "0" ]] || die "the base run must PASS before the acceptance tests can run (exit $rc; see $WORK/base.console)"
echo; echo "== acceptance tests =="
"$PYTHON" "$HERE/tests/acceptance.py" --kit "$KIT" --hc "$HC" --camp "$CAMP" --base "$WORK/base" --work "$WORK"
