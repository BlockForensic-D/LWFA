#!/usr/bin/env python3
"""Table S1 (per class and load) from per_run_caliper_final.csv (read-only).

Writes tabel_s1_caliper_final.csv (dot decimals) and tabel_s1_markup.txt
(Indonesian decimal commas, one row per line, cells joined by ' | ').
Cells: median over the three runs, with min-max in brackets.
Usage: python3 -I -B tabel_s1.py per_run_caliper_final.csv OUTDIR
"""
import csv, os, statistics as st, sys

REPS = ['RM-INCIDENT', 'RM-ANALYSIS', 'ISSUE-DISPOSE', 'OBSERVATION-APPEND']


def cell(v, scale=1.0, nd=2, comma=True):
    v = [x * scale for x in v]
    s = '%.*f [%.*f–%.*f]' % (nd, st.median(v), nd, min(v), nd, max(v))
    return s.replace('.', ',') if comma else s


def main(path, out):
    rows = [r for r in csv.DictReader(open(path)) if r['profile'] in REPS]
    os.makedirs(out, exist_ok=True)
    head = ['Kelas', 'TPS', 'Stabil', 'Throughput (TPS)', 'Rata-rata (s)', 'p95 (s)',
            'Tunggu batch (s)', 'Setelah batch (s)', 'CPU jaringan (ms/tx)']
    csv_rows, mk = [], [' | '.join(head)]
    for p in REPS:
        for t in ('25', '30', '40', '45'):
            rr = [r for r in rows if r['profile'] == p and r['targetTPS'] == t]
            assert len(rr) == 3, (p, t)
            f = lambda k: [float(r[k]) for r in rr]
            stable = '%d/3' % sum(r['screeningPass'] == 'True' for r in rr)
            tps = t + ('ᵃ' if t == '25' else '')
            csv_rows.append({'profile': p, 'targetTPS': t, 'source': rr[0]['source'], 'stable': stable,
                             'throughputTPS': cell(f('throughputTPS'), nd=1, comma=False),
                             'latencyMeanS': cell(f('latencyMeanMs'), 1e-3, comma=False),
                             'latencyP95S': cell(f('latencyP95Ms'), 1e-3, comma=False),
                             'batchWaitS': cell(f('batchWaitMeanMs'), 1e-3, comma=False),
                             'afterBatchS': cell(f('afterBatchMeanMs'), 1e-3, comma=False),
                             'networkCpuMsPerTx': cell(f('networkCpuMsPerTx'), nd=0, comma=False)})
            mk.append(' | '.join([p if t == '25' else '', tps, stable, cell(f('throughputTPS'), nd=1),
                                  cell(f('latencyMeanMs'), 1e-3), cell(f('latencyP95Ms'), 1e-3),
                                  cell(f('batchWaitMeanMs'), 1e-3), cell(f('afterBatchMeanMs'), 1e-3),
                                  cell(f('networkCpuMsPerTx'), nd=0)]))
    with open(os.path.join(out, 'tabel_s1_caliper_final.csv'), 'w', newline='') as fh:
        w = csv.DictWriter(fh, fieldnames=list(csv_rows[0])); w.writeheader(); w.writerows(csv_rows)
    open(os.path.join(out, 'tabel_s1_markup.txt'), 'w').write('\n'.join(mk) + '\n')
    print('\n'.join(mk))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
