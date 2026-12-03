#!/usr/bin/env bash
# LWFA PCC comparison harness v2.2 (Jalur A): HB, T2, T3 as standalone profiles (T0, T1 as ablation) on the
# 37 frozen assessments of PCC kit v0.8.1, diagnostics D01/D02 outside the denominator, optional verifier
# cost benchmark and optional Figure 1 block cadence. Offline only: it reads the kit, its frozen campaign
# and the researcher's HashCoC v010 package, and writes only into a NEW output directory.
#
# Usage:
#   bash run_all.sh KIT_DIR HASHCOC_DIR [CAMPAIGN_DIR] [OUT_DIR]
#   RUN_BENCH=1 bash run_all.sh KIT_DIR HASHCOC_DIR                 # also run the verifier cost benchmark
#   FIGURE1_DIR=/path/to/extracted/figure1-final25-v071-... bash run_all.sh KIT_DIR HASHCOC_DIR
# Defaults: CAMPAIGN_DIR=KIT_DIR/results/pcc-full-pc20261002T014736, OUT_DIR=$PWD/out/run-<UTC>-aN (never reused),
#           NODE=node, PYTHON=python3, BENCH_REPS=30, BENCH_WARMUP=3, BENCH_SEED=20261005.
# Exit codes: 0 = run COMPLETE and scientificMatch PASS; 2 = run COMPLETE but scientificMatch FAIL
#             (results differ from config/expected_outcomes.json); 1 = run FAILED (operational/structural).
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
USAGE="usage: bash run_all.sh KIT_DIR HASHCOC_DIR [CAMPAIGN_DIR] [OUT_DIR]"
die() { echo "STOP: $*" >&2; exit 1; }
NODE="${NODE:-node}"
PYTHON="${PYTHON:-python3}"
RUN_BENCH="${RUN_BENCH:-0}"
BENCH_REPS="${BENCH_REPS:-30}"
BENCH_WARMUP="${BENCH_WARMUP:-3}"
BENCH_SEED="${BENCH_SEED:-20261005}"

# ---- arguments and parameters: validated before anything is written -------------------------------
[[ $# -ge 2 && $# -le 4 ]] || die "$USAGE"
[[ "$RUN_BENCH" == "0" || "$RUN_BENCH" == "1" ]] || die "RUN_BENCH must be 0 or 1, got '$RUN_BENCH'"
# v2.1: the benchmark provider of a run is always the locked scripts/lib/bench_provider_real.js.
[[ -z "${LWFA_BENCH_PROVIDER:-}" ]] || die "LWFA_BENCH_PROVIDER is a test-only override (tests/stub_provider.js) and is refused by run_all.sh; unset it"
command -v "$NODE" >/dev/null || die "node not found (NODE=$NODE)"
command -v "$PYTHON" >/dev/null || die "python not found (PYTHON=$PYTHON)"
"$PYTHON" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' || die "Python >= 3.8 required ($("$PYTHON" --version 2>&1))"
KIT="$(cd "$1" 2>/dev/null && pwd)" || die "KIT_DIR not found: $1"
HC="$(cd "$2" 2>/dev/null && pwd)" || die "HASHCOC_DIR not found: $2"
CAMP_ARG="${3:-}"
[[ -n "$CAMP_ARG" ]] || CAMP_ARG="$KIT/results/pcc-full-pc20261002T014736"
CAMP="$(cd "$CAMP_ARG" 2>/dev/null && pwd)" || die "CAMPAIGN_DIR not found: $CAMP_ARG"
FIG=""
if [[ -n "${FIGURE1_DIR:-}" ]]; then FIG="$(cd "$FIGURE1_DIR" 2>/dev/null && pwd)" || die "FIGURE1_DIR not found: $FIGURE1_DIR"; fi
test -d "$CAMP/cases/SR-00/snapshots" || die "$CAMP has no cases/*/snapshots (wrong campaign directory?)"
test -f "$HC/lib/baseline.js" || die "$HC/lib/baseline.js not found (HASHCOC_DIR must be the extracted LWFA_HashCoC_Comparison_v010 folder)"
if [[ "$RUN_BENCH" == "1" ]]; then
  "$NODE" "$HERE/scripts/preflight.js" params --reps "$BENCH_REPS" --warmup "$BENCH_WARMUP" --seed "$BENCH_SEED"
fi

if [[ -n "${4:-}" ]]; then
  OUT="$4"
else
  base="$PWD/out/run-$(date -u +%Y%m%dT%H%M%SZ)"; n=1
  while [[ -e "$base-a$n" || -L "$base-a$n" ]]; do n=$((n + 1)); done
  OUT="$base-a$n"
fi
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT" ;; esac
PROTECT=(--protect "$KIT" --protect "$HC" --protect "$CAMP" --protect "$HERE")
[[ -n "$FIG" ]] && PROTECT+=(--protect "$FIG")
"$NODE" "$HERE/scripts/preflight.js" guard-out --out "$OUT" "${PROTECT[@]}" --allow-under "$HERE/out"
mkdir -p "$(dirname "$OUT")"
mkdir "$OUT"                      # fails if something appeared in the meantime; never reuses a directory
# tee ignores INT/TERM so that an interrupted run can still log and mark its receipt FAILED (it exits at EOF).
exec > >(trap '' INT TERM; exec tee "$OUT/run_all.log") 2>&1

RUN_ID="lwfa-v2.2-$(date -u +%Y%m%dT%H%M%SZ)-$(od -An -N4 -tx4 /dev/urandom | tr -d ' \n')"
PYV="$("$PYTHON" --version 2>&1)"
R() { "$NODE" "$HERE/scripts/receipt.js" "$@" --out "$OUT"; }
STAGE=init
COMPLETED=0
on_exit() {
  local rc=$?
  if [[ "$COMPLETED" != "1" && -f "$OUT/run-receipt.json" ]]; then
    R fail --stage "$STAGE" --error "exit $rc at stage $STAGE" || echo "WARNING: could not mark the receipt FAILED" >&2
    echo "RUN FAILED at stage '$STAGE' (exit $rc). runStatus=FAILED; nothing in $OUT is a result."
  fi
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
stage() { STAGE="$1"; R stage --stage "$1"; echo; echo "== $1 ($(date -u +%H:%M:%SZ)) =="; }
done_stage() { R done --stage "$1"; }

ARGS_JSON="$("$NODE" -e 'const [k,h,c,o,f,b,n,p]=process.argv.slice(1); console.log(JSON.stringify({kit:k,hashcoc:h,campaign:c,out:o,figure1:f||null,runBench:b,node:n,python:p}))' \
  "$KIT" "$HC" "$CAMP" "$OUT" "$FIG" "$RUN_BENCH" "$("$NODE" --version)" "$PYV")"
R init --run-id "$RUN_ID" --args "$ARGS_JSON" --bench "$RUN_BENCH" --reps "$BENCH_REPS" --warmup "$BENCH_WARMUP" --seed "$BENCH_SEED" --cadence "$([[ -n "$FIG" ]] && echo 1 || echo 0)"

echo "UTC: $(date -u +%Y-%m-%dT%H:%M:%SZ)   runID: $RUN_ID"
echo "Package: $HERE"
echo "Kit: $KIT"
echo "HashCoC v010: $HC"
echo "Campaign: $CAMP"
echo "Figure 1: ${FIG:-(not requested)}"
echo "Output: $OUT"
echo "Node: $("$NODE" --version)   Python: $PYV   RUN_BENCH=$RUN_BENCH"

stage source-lock
"$NODE" "$HERE/scripts/preflight.js" source-lock --kit "$KIT" --hc "$HC" --out "$OUT/source-lock.json" --run-id "$RUN_ID" --python "$PYV"

stage input-lock-before
"$NODE" "$HERE/scripts/preflight.js" input-lock --root "$CAMP" --out "$OUT/input-lock-before.json" --run-id "$RUN_ID" \
  --pin campaign --reference "$HC/results/offline-20261005/input-lock.json"

stage registry
"$NODE" "$HERE/scripts/preflight.js" registry --out "$OUT/registry-snapshot.json"

stage capability
"$NODE" "$HERE/scripts/capability.js" --kit "$KIT" --hc "$HC" --camp "$CAMP" --out "$OUT" --run-id "$RUN_ID"
done_stage capability

stage diagnostics
"$NODE" "$HERE/scripts/diagnostics.js" --kit "$KIT" --hc "$HC" --camp "$CAMP" --out "$OUT" --run-id "$RUN_ID"
done_stage diagnostics

if [[ "$RUN_BENCH" == "1" ]]; then
  stage bench
  echo "reps=$BENCH_REPS warmup=$BENCH_WARMUP seed=$BENCH_SEED; about 10-12 s per repetition. Keep the machine otherwise idle."
  "$NODE" "$HERE/scripts/bench.js" --kit "$KIT" --hc "$HC" --camp "$CAMP" --out "$OUT" --run-id "$RUN_ID" \
    --reps "$BENCH_REPS" --warmup "$BENCH_WARMUP" --seed "$BENCH_SEED" --python "$PYV"
  "$PYTHON" "$HERE/scripts/bench_stats.py" "$OUT"
  done_stage bench
fi

if [[ -n "$FIG" ]]; then
  stage cadence
  mkdir "$OUT/cadence"
  "$NODE" "$HERE/scripts/preflight.js" input-lock --root "$FIG" --out "$OUT/cadence/figure1-input-lock-before.json" --run-id "$RUN_ID"
  "$PYTHON" "$HERE/scripts/figure1_block_cadence.py" "$FIG" "$OUT/cadence/figure1_block_cadence.csv" | tee "$OUT/cadence/summary.txt"
  "$NODE" "$HERE/scripts/preflight.js" input-lock --root "$FIG" --out "$OUT/cadence/figure1-input-lock-after.json" --run-id "$RUN_ID" \
    --compare-to "$OUT/cadence/figure1-input-lock-before.json"
  done_stage cadence
fi

stage input-lock-after
"$NODE" "$HERE/scripts/preflight.js" input-lock --root "$CAMP" --out "$OUT/input-lock-after.json" --run-id "$RUN_ID" \
  --pin campaign --compare-to "$OUT/input-lock-before.json"

# v2.1: the source lock is checked again at the end (outside every timer) and must equal the before-run lock
# file by file, including the runtime dependency tree.
stage source-lock-after
"$NODE" "$HERE/scripts/preflight.js" source-lock --kit "$KIT" --hc "$HC" --out "$OUT/source-lock-after.json" --run-id "$RUN_ID" --python "$PYV" \
  --compare-to "$OUT/source-lock.json"

stage gate
set +e
"$PYTHON" "$HERE/scripts/gate.py" validate "$OUT"
GATE=$?
set -e
[[ "$GATE" == "0" || "$GATE" == "2" ]] || die "gate: structural FAIL (exit $GATE); see the FAIL lines above and $OUT/validation.json"
R complete --gate-exit "$GATE"
# v2.1: COMPLETE is final only after the read-only re-verification agrees. If it does not (or the run is
# interrupted here), on_exit marks the receipt FAILED with FINAL_VERIFY_FAILED, replacing COMPLETE.
STAGE=final-verify
echo; echo "== read-only re-verification of the finished run =="
set +e
"$PYTHON" "$HERE/scripts/gate.py" final-verify "$OUT"
VERIFY=$?
set -e
[[ "$VERIFY" == "$GATE" ]] || { echo "STOP: gate verify exit $VERIFY != validate exit $GATE"; exit 1; }
R final-verified --verify-exit "$VERIFY"
COMPLETED=1

echo
if [[ "$GATE" == "0" ]]; then
  echo "RESULT: runStatus=COMPLETE scientificMatch=PASS (exit 0). Results: $OUT"
else
  echo "RESULT: runStatus=COMPLETE scientificMatch=FAIL (exit 2): outputs are complete but differ from config/expected_outcomes.json."
  echo "        Read the FAIL X.. lines above; do not report these numbers until the difference is understood."
fi
exit "$GATE"
