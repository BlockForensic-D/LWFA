#!/usr/bin/env python3
"""Per-profile Caliper summary from recorded run-level statistics.

Cells contain the mean across three runs and the run minimum and maximum.
The mean of run-level p95 values is not a pooled transaction p95. Completion
throughput includes the drain period. Outputs contain all write conditions
and the read profile; reads have no block-based latency decomposition.

Usage: python3 tabel_s1.py per_run_caliper_final.csv OUTPUT_DIR
"""
import csv, os, statistics as st, sys

REPS = ['RM-INCIDENT', 'RM-ANALYSIS', 'ISSUE-DISPOSE', 'OBSERVATION-APPEND']
OTHERS = ['RM-ARTIFACT', 'RM-EXAMINATION', 'RM-FINDING', 'RM-REPORT', 'REVIEW-OPEN',
          'PACKAGE-REGISTER', 'ISSUE-RECORD', 'ISSUE-RESPOND']


def cell(v, scale=1.0, nd=2, comma=True):
    if not v:
        return '–'
    v = [x * scale for x in v]
    s = '%.*f [%.*f–%.*f]' % (nd, st.mean(v), nd, min(v), nd, max(v))
    return s.replace('.', ',') if comma else s


def main(path, out):
    rows = list(csv.DictReader(open(path)))
    os.makedirs(out, exist_ok=True)
    head = ['Profil', 'TPS', 'Stabil', 'Throughput penyelesaian (TPS)', 'Rata-rata (s)', 'p95 (s)',
            'Selisih awal dalam blok (s)', 'Sisa waktu respons (s)', 'CPU jaringan (ms/tx)']
    plan = [(p, t) for p in REPS for t in ('25', '30', '40', '45')]
    plan += [(p, '25') for p in OTHERS] + [('RECORD-READ', '25')]
    csv_rows, mk = [], [' | '.join(head)]
    for i, (p, t) in enumerate(plan):
        rr = [r for r in rows if r['profile'] == p and r['targetTPS'] == t]
        assert len(rr) == 3, (p, t)
        f = lambda k: [float(r[k]) for r in rr if r.get(k)]
        stable = '%d/3' % sum(r['screeningPass'] == 'True' for r in rr)
        tps = t + ('ᵃ' if t == '25' else '')
        nl = 3 if p == 'RECORD-READ' else 2      # reads take milliseconds
        vals = [(f('throughputTPS'), 1.0, 1), (f('latencyMeanMs'), 1e-3, nl), (f('latencyP95Ms'), 1e-3, nl),
                (f('startOffsetMeanMs'), 1e-3, 2), (f('remainingMeanMs'), 1e-3, 2),
                (f('networkCpuMsPerTx'), 1.0, 0)]
        names = ['throughputTPS', 'latencyMeanS', 'latencyP95S', 'startOffsetS', 'remainingS', 'networkCpuMsPerTx']
        row = {'profile': p, 'targetTPS': t, 'source': rr[0]['source'], 'stable': stable}
        row.update({n: cell(v, s, nd, comma=False) for n, (v, s, nd) in zip(names, vals)})
        csv_rows.append(row)
        first = i == 0 or plan[i - 1][0] != p
        mk.append(' | '.join([p if first else '', tps, stable] + [cell(v, s, nd) for v, s, nd in vals]))
    with open(os.path.join(out, 'tabel_s1_caliper_final.csv'), 'w', newline='') as fh:
        w = csv.DictWriter(fh, fieldnames=list(csv_rows[0])); w.writeheader(); w.writerows(csv_rows)
    open(os.path.join(out, 'tabel_s1_markup.txt'), 'w').write('\n'.join(mk) + '\n')
    print('\n'.join(mk))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
