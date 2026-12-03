#!/usr/bin/env python3
"""Read-only recomputation of archived verifier timing summaries."""
import importlib.util
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else root / 'results/timing'
spec = importlib.util.spec_from_file_location('bench_stats', root / 'evaluation/scripts/bench_stats.py')
stats = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stats)
env = json.loads((folder / 'bench_env.json').read_text())
validation = json.loads((folder / 'bench_validation.json').read_text())
if validation.get('status') != 'PASS':
    raise ValueError('BENCH_VALIDATION_NOT_PASS')
outputs = stats.summarise((folder / 'bench_raw.csv').read_text(), env, stats.preflight_map(validation, env))
for name, result in zip(stats.FILES, outputs):
    if (folder / name).read_text() != result:
        raise ValueError('SUMMARY_MISMATCH:' + name)
print('TIMING_SUMMARIES_MATCH:', len(outputs))
