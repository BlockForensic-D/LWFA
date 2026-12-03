#!/usr/bin/env python3
"""Block cadence vs write latency in the Figure 1 v0.7.1 archive (read-only).

Usage: python3 figure1_block_cadence.py <extracted figure1-final25-v071-... dir> <out.csv>
Inputs per write run: attempts/<runID>/ledger-evidence.json (tx -> blockNumber),
attempts/<runID>/payload-profile.json, and runs-all.csv. Blocks with <= 20 tx are
warm-up blocks (5 TPS) and are excluded from the cadence estimate.
"""
import collections, csv, glob, json, os, statistics as st, sys

root, out = sys.argv[1], sys.argv[2]
runs = {r['runID']: r for r in csv.DictReader(open(os.path.join(root, 'runs-all.csv')))}
rows = []
for f in sorted(glob.glob(os.path.join(root, 'attempts', '*', 'ledger-evidence.json'))):
    rid = os.path.basename(os.path.dirname(f))
    r = runs.get(rid)
    if not r or r['profile'] == 'RECORD-READ':
        continue
    ev = json.load(open(f))
    per_block = collections.Counter(int(t['blockNumber']) for t in ev['transactions'])
    measured = [n for n in per_block.values() if n > 20]
    pp = json.load(open(os.path.join(os.path.dirname(f), 'payload-profile.json')))
    rate = float(r['actualSendRateTPS'])
    tpb = st.mean(measured)
    interval_s = tpb / rate
    lat = float(r['latencyMeanMs'])
    rows.append({
        'profile': r['profile'], 'runID': rid, 'repetition': r['repetition'],
        'blocks': len(per_block), 'measureBlocks': len(measured),
        'txPerMeasureBlockMean': round(tpb, 2), 'sendRateTPS': round(rate, 3),
        'impliedBlockIntervalS': round(interval_s, 3),
        'latencyMeanMs': round(lat, 1), 'latencyP95Ms': r['latencyP95Ms'],
        'nativeMinLatencyS': r['nativeMinLatencySeconds'],
        'latencyMinusHalfIntervalMs': round(lat - interval_s * 500, 1),
        'chaincodeCpuMsPerAttempt': r['chaincodeCpuMsPerAttemptEstimate'],
        'payloadMinBytes': pp.get('minBytes'), 'payloadMaxBytes': pp.get('maxBytes'),
    })

def corr(a, b):
    ma, mb = st.mean(a), st.mean(b)
    num = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    return num / (sum((x - ma) ** 2 for x in a) * sum((y - mb) ** 2 for y in b)) ** 0.5

with open(out, 'w', newline='') as fh:
    w = csv.DictWriter(fh, fieldnames=list(rows[0]))
    w.writeheader(); w.writerows(rows)
lat = [x['latencyMeanMs'] for x in rows]
print('write runs', len(rows))
print('implied block interval s: median %.2f, range %.2f-%.2f' % (
    st.median(x['impliedBlockIntervalS'] for x in rows),
    min(x['impliedBlockIntervalS'] for x in rows), max(x['impliedBlockIntervalS'] for x in rows)))
for k in ['txPerMeasureBlockMean', 'chaincodeCpuMsPerAttempt', 'payloadMinBytes']:
    print('pearson r(latencyMean, %s) = %.2f' % (k, corr([float(x[k]) for x in rows], lat)))
res = [x['latencyMinusHalfIntervalMs'] for x in rows]
print('latency - interval/2 ms: median %.0f, range %.0f-%.0f' % (st.median(res), min(res), max(res)))
