#!/usr/bin/env python3
"""Final Caliper analysis for the LWFA manuscript (read-only on the archives).

Inputs (extracted, logs not needed):
  --f1  <dir containing figure1-final25-v071-.../>      Figure 1, 25 TPS, LOCKED v0.7.1
  --f2  <dir containing figure2-<profile>-304045-...>/   one per profile (4x)
  --out <output dir>

Per run it recomputes latency from per-transaction rows (reconciliation.json),
joins every measured txID to its block (ledger-evidence.json), and splits each
Caliper latency (connector timeFinal - timeCreate, the latency Caliper reports)
into two client-side parts, both from the connector timestamps:
  within-block start offset = timeCreate of the last measured transaction that
                              joined the same block - timeCreate of this one
  remaining response time   = timeFinal of this one - that same point
The split point is a client timestamp, not the orderer's block-cut time, so the
parts are a descriptive decomposition, not measured orderer phases. It also
reads host CPU (/proc/stat deltas) and disk metrics over the dispatch window
(first to last submission), and rebuilds the 10 s cohort growth ratio used by
the frozen screening rule. Nothing in the input directories is written.
"""
import argparse, collections, csv, glob, json, math, os, statistics as st

MAX_MSG = 100            # channel batch_size.max_message_count (channel-audit)
REPS = ['RM-INCIDENT', 'RM-ANALYSIS', 'ISSUE-DISPOSE', 'OBSERVATION-APPEND']
T_975 = {1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365,
         8: 2.306, 9: 2.262, 10: 2.228}


def rank_pct(sorted_vals, q):
    """Nearest-rank percentile (same method as the harness)."""
    k = max(1, math.ceil(q / 100.0 * len(sorted_vals)))
    return sorted_vals[k - 1]


def ols(xs, ys):
    n = len(xs); mx, my = st.mean(xs), st.mean(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    b = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx
    a = my - b * mx
    res = [y - (a + b * x) for x, y in zip(xs, ys)]
    s2 = sum(r * r for r in res) / (n - 2)
    se = math.sqrt(s2 / sxx)
    t = T_975.get(n - 2, 1.96)
    return {'n': n, 'slopeMsPerTPS': b, 'ci95Low': b - t * se, 'ci95High': b + t * se,
            'interceptMs': a}


def spearman(xs, ys):
    def ranks(v):
        order = sorted(range(len(v)), key=lambda i: v[i]); r = [0] * len(v)
        for pos, i in enumerate(order): r[i] = pos + 1
        return r
    rx, ry = ranks(xs), ranks(ys); n = len(xs)
    return 1 - 6 * sum((a - b) ** 2 for a, b in zip(rx, ry)) / (n * (n * n - 1))


def host_window(att, t0, t1):
    out = {}
    hp = os.path.join(att, 'resources', 'host.ndjson')
    if os.path.exists(hp):
        samples = []
        for line in open(hp):
            d = json.loads(line)
            if t0 <= d['atMs'] <= t1:
                f = [int(x) for x in d['procStat'].split()[1:]]
                vm = dict(l.split() for l in d.get('vmstatRaw', '').splitlines() if len(l.split()) == 2)
                psi = None
                for l in str(d.get('ioPressureRaw') or '').splitlines():
                    if l.startswith('some'):
                        psi = float(l.split()[1].split('=')[1])
                samples.append((d['atMs'], f, d.get('loadavg', [None])[0], vm, psi))
        if len(samples) >= 2:
            a, b = samples[0][1], samples[-1][1]
            tot = sum(b) - sum(a)
            idle = (b[3] - a[3]) + (b[4] - a[4])
            out['hostCpuBusyPct'] = 100.0 * (tot - idle) / tot if tot else None
            out['hostIowaitPct'] = 100.0 * (b[4] - a[4]) / tot if tot else None
            out['hostLoad1Max'] = max(s[2] for s in samples)
            va, vb = samples[0][3], samples[-1][3]
            secs = (samples[-1][0] - samples[0][0]) / 1000.0
            for k in ('pswpin', 'pswpout', 'pgpgin', 'pgpgout', 'pgmajfault'):
                if k in va and k in vb:
                    out[k + 'PerS'] = (int(vb[k]) - int(va[k])) / secs
            psis = [s[4] for s in samples if s[4] is not None]
            if psis:
                out['ioPressureSomeAvg10Max'] = max(psis)
    io = os.path.join(att, 'host-io.csv')
    if os.path.exists(io):
        sda = [r for r in csv.DictReader(open(io))
               if r['phase'] == 'measure_dispatch' and r['device'] == 'sda' and r['busyPercent']]
        if sda:
            busy = [float(r['busyPercent']) for r in sda]
            out['diskBusyMeanPct'] = st.mean(busy); out['diskBusyMaxPct'] = max(busy)
            out['diskReadKBps'] = st.mean(float(r['readBytesPerSecond']) for r in sda) / 1000
            out['diskWriteKBps'] = st.mean(float(r['writeBytesPerSecond']) for r in sda) / 1000
            cm = [float(r['meanCompletionMs']) for r in sda if r['meanCompletionMs']]
            if cm:
                out['diskCompletionMsMean'] = st.mean(cm)
    return out


def analyse_attempt(att, row):
    rec = json.load(open(os.path.join(att, 'reconciliation.json')))
    rows = [r for r in rec['rows'] if r.get('phase') == 'measure' and not r.get('readOnly')]
    ev = json.load(open(os.path.join(att, 'ledger-evidence.json')))
    by_tx = collections.defaultdict(list)
    per_block_all = collections.Counter()
    for t in ev['transactions']:
        by_tx[t['txID']].append(t)
        per_block_all[int(t['blockNumber'])] += 1
    out = {'measuredTx': len(rows)}
    if not rows:
        return out, []
    for r in rows:   # Caliper connector timestamps; connectorLatencyMs = timeFinal - timeCreate
        s = r['statuses'][0]
        assert s['timeFinal'] - s['timeCreate'] == r['connectorLatencyMs'], r['txID']
        r['_c'], r['_f'] = s['timeCreate'], s['timeFinal']
    conn = sorted(r['connectorLatencyMs'] for r in rows)
    out.update(recMeanMs=st.mean(conn), recP50Ms=rank_pct(conn, 50), recP95Ms=rank_pct(conn, 95),
               recP99Ms=rank_pct(conn, 99), recMaxMs=conn[-1], recMinMs=conn[0])
    valid_once = sum(1 for r in rows if len(by_tx.get(r['txID'], [])) == 1
                     and by_tx[r['txID']][0]['valid'] and by_tx[r['txID']][0]['code'] == 0)
    out['validExactlyOnce'] = valid_once
    out['txIDsWithCopies'] = sum(1 for r in rows if len(by_tx.get(r['txID'], [])) > 1)
    out['payloadBytesMean'] = st.mean(r['payloadBytes'] for r in rows)
    # blocks
    blocks = collections.defaultdict(list)
    for r in rows:
        b = int(by_tx[r['txID']][0]['blockNumber'])
        blocks[b].append(r)
    nums = sorted(blocks)
    interior = nums[1:-1] if len(nums) > 2 else nums
    # block response time: median client response (timeFinal) of the block's transactions
    respond = {b: st.median(r['_f'] for r in blocks[b]) for b in nums}
    last_start = {b: max(r['_c'] for r in blocks[b]) for b in nums}
    first_start = {b: min(r['_c'] for r in blocks[b]) for b in nums}
    gaps = [respond[b] - respond[a] for a, b in zip(nums, nums[1:]) if a in interior or b in interior]
    gaps_int = [respond[b] - respond[a] for a, b in zip(interior, interior[1:])]
    out['blocksWithMeasuredTx'] = len(nums)
    out['txPerBlockInteriorMean'] = st.mean(per_block_all[b] for b in interior)
    out['txPerBlockInteriorMax'] = max(per_block_all[b] for b in interior)
    out['blocksAtMaxMessageCount'] = sum(1 for b in nums if per_block_all[b] >= MAX_MSG)
    out['blockResponseIntervalMedianS'] = st.median(gaps_int) / 1000 if gaps_int else None
    out['blockResponseIntervalMeanS'] = st.mean(gaps_int) / 1000 if gaps_int else None
    out['blockResponseIntervalMaxS'] = max(gaps) / 1000 if gaps else None
    out['startSpanMeanS'] = st.mean(last_start[b] - first_start[b] for b in interior) / 1000
    offset = [last_start[int(by_tx[r['txID']][0]['blockNumber'])] - r['_c'] for r in rows]
    remaining = [r['_f'] - last_start[int(by_tx[r['txID']][0]['blockNumber'])] for r in rows]
    out['startOffsetMeanMs'] = st.mean(offset)
    out['remainingMeanMs'] = st.mean(remaining)
    out['remainingP95Ms'] = rank_pct(sorted(remaining), 95)
    out['startOffsetSharePct'] = 100.0 * st.mean(offset) / (st.mean(offset) + st.mean(remaining))
    # 10 s start cohorts (screening rule rebuilt: bins by request start, Caliper latency)
    t0 = min(r['startedAtMs'] for r in rows); t_stop = max(r['startedAtMs'] for r in rows)
    coh = collections.defaultdict(list)
    for r in rows:
        coh[int((r['startedAtMs'] - t0) // 10000)].append(r['connectorLatencyMs'])
    keys = sorted(k for k in coh if k < 6)
    cm = [st.mean(coh[k]) for k in keys]
    out['cohortMeansMs'] = ';'.join('%.0f' % m for m in cm)
    out['cohortGrowthLastFirst'] = cm[-1] / cm[0]
    out['cohortMaxOverMin'] = max(cm) / min(cm)
    out.update(host_window(att, t0, t_stop))   # dispatch window, same as the disk phase
    block_rows = [{'block': b, 'txAll': per_block_all[b], 'txMeasured': len(blocks[b]),
                   'interior': b in interior,
                   'responseMs': respond[b], 'startSpanMs': last_start[b] - first_start[b],
                   'minLatencyMs': min(r['connectorLatencyMs'] for r in blocks[b]),
                   'maxLatencyMs': max(r['connectorLatencyMs'] for r in blocks[b])} for b in nums]
    return out, block_rows


def f(x, nd=3):
    if x is None or x == '':
        return ''
    if isinstance(x, bool):
        return str(x)
    if isinstance(x, (int,)):
        return str(x)
    try:
        return ('%.' + str(nd) + 'f') % float(x)
    except (TypeError, ValueError):
        return str(x)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--f1', required=True); ap.add_argument('--f2', nargs=4, required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args(); os.makedirs(a.out, exist_ok=True)

    runs, blocks_out = [], []
    # Figure 2 cohorts
    for d in a.f2:
        camp = glob.glob(os.path.join(d, 'figure2-*'))[0]
        rows = list(csv.DictReader(open(os.path.join(camp, 'runs-all.csv'))))
        rows.sort(key=lambda r: r['startedAt'])
        for seq, r in enumerate(rows, 1):
            att = glob.glob(os.path.join(camp, 'conditions', r['conditionID'] + '-*', 'attempts', r['runID']))[0]
            x, br = analyse_attempt(att, r)
            runs.append(dict(source='FIG2', campaign=os.path.basename(camp), profile=r['profile'],
                             targetTPS=int(r['targetTPS']), slot=r['conditionID'], sequenceInProfile=seq,
                             block=r['block'], runID=r['runID'], startedAt=r['startedAt'],
                             screeningPass=r['screeningPass'] == 'True', failedChecks=r['failedChecks'],
                             configurationHash=r['configurationHash'], payloadHash=r['payloadHash'],
                             attempted=int(r['attempted']), ledgerValid=int(r['ledgerValid']),
                             ledgerInvalid=int(r['ledgerInvalid']), ledgerUnconfirmed=int(r['ledgerUnconfirmed']),
                             clientFailed=int(r['clientFailed']), peerConverged=r['peerConverged'],
                             sendTPS=float(r['actualSendRateTPS']), throughputTPS=float(r['clientSuccessThroughputTPS']),
                             latencyMeanMs=float(r['latencyMeanMs']), latencyP95Ms=float(r['latencyP95Ms']),
                             latencyMaxS=float(r['nativeMaxLatencySeconds']), pendingAtStop=int(r['pendingAtDispatchStop']),
                             pendingFraction=float(r['pendingFraction']),
                             drainS=float(r['drainSeconds']), temporalGrowth=float(r['temporalGrowth']),
                             chaincodeCpuMsPerTx=float(r['chaincodeCpuMsPerAttemptEstimate']),
                             networkCpuMsPerTx=float(r['networkCpuMsPerAttemptEstimate']),
                             networkMeanCpuPct=float(r['networkMeanCpuPercent']), **x))
            for b in br:
                blocks_out.append(dict(runID=r['runID'], profile=r['profile'], targetTPS=r['targetTPS'], **b))
    # Figure 1 (25 TPS) all profiles
    camp = glob.glob(os.path.join(a.f1, 'figure1-*'))[0]
    rows = list(csv.DictReader(open(os.path.join(camp, 'runs-all.csv'))))
    rows.sort(key=lambda r: r['startedAt'])
    for seq, r in enumerate(rows, 1):
        att = os.path.join(camp, 'attempts', r['runID'])
        x, br = analyse_attempt(att, r) if r['profile'] != 'RECORD-READ' else ({}, [])
        runs.append(dict(source='FIG1', campaign=os.path.basename(camp), profile=r['profile'],
                         targetTPS=int(r['targetTPS']), slot='', sequenceInProfile=int(r['repetition']),
                         block='', runID=r['runID'], startedAt=r['startedAt'],
                         screeningPass=r['status'] == 'PASS_CANDIDATE', failedChecks=r['failedChecks'],
                         configurationHash=r['configurationHash'], payloadHash=r['payloadHash'],
                         attempted=int(r['attempted']), ledgerValid=int(r['ledgerValid']),
                         ledgerInvalid=int(r['ledgerInvalid']), ledgerUnconfirmed=int(r['ledgerUnconfirmed']),
                         clientFailed=int(r['clientFailed']), peerConverged=r['peerConverged'],
                         sendTPS=float(r['actualSendRateTPS']), throughputTPS=float(r['clientSuccessThroughputTPS']),
                         latencyMeanMs=float(r['latencyMeanMs']), latencyP95Ms=float(r['latencyP95Ms']),
                         latencyMaxS=float(r['nativeMaxLatencySeconds']), pendingAtStop=int(r['pendingAtDispatchStop']),
                         pendingFraction=float(r['pendingFraction']),
                         drainS=float(r['drainSeconds']), temporalGrowth=float(r['temporalGrowth']),
                         chaincodeCpuMsPerTx=float(r['chaincodeCpuMsPerAttemptEstimate']),
                         networkCpuMsPerTx=float(r['networkCpuMsPerAttemptEstimate']),
                         networkMeanCpuPct=float(r['networkMeanCpuPercent']), **x))
        for b in br:
            blocks_out.append(dict(runID=r['runID'], profile=r['profile'], targetTPS=r['targetTPS'], **b))

    for r in runs:
        r['networkCores'] = r['sendTPS'] * r['networkCpuMsPerTx'] / 1000.0
        r['chaincodeCores'] = r['sendTPS'] * r['chaincodeCpuMsPerTx'] / 1000.0
        if 'recMeanMs' in r:
            r['recheckMeanAbsDiffMs'] = abs(r['recMeanMs'] - r['latencyMeanMs'])
            r['recheckP95AbsDiffMs'] = abs(r['recP95Ms'] - r['latencyP95Ms'])
            r['recheckGrowthAbsDiff'] = abs(r['cohortGrowthLastFirst'] - r['temporalGrowth'])

    keys = []
    for r in runs:
        for k in r:
            if k not in keys: keys.append(k)
    with open(os.path.join(a.out, 'per_run_caliper_final.csv'), 'w', newline='') as fh:
        w = csv.DictWriter(fh, fieldnames=keys); w.writeheader()
        for r in runs: w.writerow({k: f(r.get(k), 6 if k == 'pendingFraction' else 3)
                                   if isinstance(r.get(k), float) else r.get(k, '') for k in keys})
    with open(os.path.join(a.out, 'per_block_caliper_final.csv'), 'w', newline='') as fh:
        w = csv.DictWriter(fh, fieldnames=list(blocks_out[0])); w.writeheader(); w.writerows(blocks_out)

    # cells: Figure 2 (4 profiles x 3 loads) + 25 TPS reference of the same profiles
    cells = []
    for prof in REPS:
        for tps in (25, 30, 40, 45):
            rs = [r for r in runs if r['profile'] == prof and r['targetTPS'] == tps]
            if not rs: continue
            def agg(k):
                v = [r[k] for r in rs if r.get(k) is not None]
                return v
            c = {'profile': prof, 'targetTPS': tps, 'source': rs[0]['source'], 'runs': len(rs),
                 'pass': sum(r['screeningPass'] for r in rs)}
            for k in ['throughputTPS', 'latencyMeanMs', 'latencyP95Ms', 'latencyMaxS', 'pendingFraction',
                      'drainS', 'startOffsetMeanMs', 'remainingMeanMs', 'startOffsetSharePct',
                      'blockResponseIntervalMeanS', 'txPerBlockInteriorMean', 'chaincodeCpuMsPerTx',
                      'networkCpuMsPerTx', 'networkCores', 'hostCpuBusyPct', 'diskBusyMeanPct',
                      'cohortGrowthLastFirst']:
                v = agg(k)
                if not v: continue
                c[k + '_median'] = st.median(v); c[k + '_min'] = min(v); c[k + '_max'] = max(v)
                c[k + '_mean'] = st.mean(v); c[k + '_sd'] = st.stdev(v) if len(v) > 1 else 0.0
            cells.append(c)
    ck = []
    for c in cells:
        for k in c:
            if k not in ck: ck.append(k)
    with open(os.path.join(a.out, 'per_cell_caliper_final.csv'), 'w', newline='') as fh:
        w = csv.DictWriter(fh, fieldnames=ck); w.writeheader()
        for c in cells: w.writerow({k: f(c.get(k), 6 if k.startswith('pendingFraction') else 3)
                                    if isinstance(c.get(k), float) else c.get(k, '') for k in ck})

    # summaries
    f2 = [r for r in runs if r['source'] == 'FIG2']
    f1w = [r for r in runs if r['source'] == 'FIG1' and r['profile'] != 'RECORD-READ']
    f1r = [r for r in runs if r['source'] == 'FIG1' and r['profile'] == 'RECORD-READ']
    summ = {'figure2': {}, 'figure1': {}, 'slopes': {}, 'orderEffects': {}}
    S = summ['figure2']
    S['runs'] = len(f2); S['pass'] = sum(r['screeningPass'] for r in f2)
    S['nonPass'] = [(r['profile'], r['targetTPS'], r['slot'], r['failedChecks'], r['pendingAtStop'],
                     r['attempted'], r['pendingFraction']) for r in f2 if not r['screeningPass']]
    S['measuredTx'] = sum(r['measuredTx'] for r in f2)
    S['validExactlyOnce'] = sum(r['validExactlyOnce'] for r in f2)
    S['ledgerInvalid'] = sum(r['ledgerInvalid'] for r in f2)
    S['ledgerUnconfirmed'] = sum(r['ledgerUnconfirmed'] for r in f2)
    S['clientFailed'] = sum(r['clientFailed'] for r in f2)
    S['txIDsWithCopies'] = sum(r['txIDsWithCopies'] for r in f2)
    S['peerConvergedAll'] = all(r['peerConverged'] == 'True' for r in f2)
    S['configurationHashes'] = sorted(set(r['configurationHash'] for r in f2))
    S['blocksAtMaxMessageCount'] = sum(r['blocksAtMaxMessageCount'] for r in f2)
    S['blocksWithMeasuredTx'] = sum(r['blocksWithMeasuredTx'] for r in f2)
    for k in ['latencyMeanMs', 'latencyP95Ms', 'throughputTPS', 'blockResponseIntervalMeanS', 'txPerBlockInteriorMean',
              'startOffsetMeanMs', 'remainingMeanMs', 'startOffsetSharePct', 'hostCpuBusyPct', 'diskBusyMeanPct',
              'diskBusyMaxPct', 'cohortGrowthLastFirst', 'pendingFraction', 'drainS', 'latencyMaxS',
              'recheckMeanAbsDiffMs', 'recheckP95AbsDiffMs', 'recheckGrowthAbsDiff', 'hostIowaitPct', 'hostLoad1Max']:
        v = [r[k] for r in f2 if r.get(k) is not None]
        S[k] = {'min': min(v), 'mean': st.mean(v), 'max': max(v)}
    S['throughputOverSendMin'] = min(r['throughputTPS'] / r['sendTPS'] for r in f2)
    S['at45'] = {p: {'throughputMin': min(r['throughputTPS'] for r in f2 if r['profile'] == p and r['targetTPS'] == 45),
                     'throughputMax': max(r['throughputTPS'] for r in f2 if r['profile'] == p and r['targetTPS'] == 45)}
                 for p in REPS}
    T = summ['figure1']
    T['writeRuns'] = len(f1w); T['readRuns'] = len(f1r); T['pass'] = sum(r['screeningPass'] for r in f1w + f1r)
    T['writeTx'] = sum(r['measuredTx'] for r in f1w); T['validExactlyOnce'] = sum(r['validExactlyOnce'] for r in f1w)
    T['readLatencyMeanMs'] = [r['latencyMeanMs'] for r in f1r]
    for k in ['latencyMeanMs', 'latencyP95Ms', 'blockResponseIntervalMeanS', 'txPerBlockInteriorMean',
              'startOffsetMeanMs', 'remainingMeanMs', 'startOffsetSharePct', 'chaincodeCpuMsPerTx',
              'networkCpuMsPerTx']:
        v = [r[k] for r in f1w if r.get(k) is not None]
        T[k] = {'min': min(v), 'mean': st.mean(v), 'max': max(v)}
    prof_means = collections.defaultdict(list)
    for r in f1w: prof_means[r['profile']].append(r['latencyMeanMs'])
    T['perProfileMeanOfMeans'] = {p: st.mean(v) for p, v in sorted(prof_means.items())}
    # load slopes per class: Figure 2 runs only (30-45 TPS, n = 9); the 25 TPS cohort is never pooled
    for p in REPS:
        rs = [r for r in f2 if r['profile'] == p]
        summ['slopes'][p] = {
            'meanLatency_30to45': ols([r['targetTPS'] for r in rs], [r['latencyMeanMs'] for r in rs]),
            'remaining_30to45': ols([r['targetTPS'] for r in rs], [r['remainingMeanMs'] for r in rs]),
            'startOffset_30to45': ols([r['targetTPS'] for r in rs], [r['startOffsetMeanMs'] for r in rs]),
        }
        summ['orderEffects'][p] = {
            'spearmanSequenceVsMeanLatency': spearman([r['sequenceInProfile'] for r in rs], [r['latencyMeanMs'] for r in rs]),
            'firstRun': min(r['startedAt'] for r in rs), 'lastRun': max(r['startedAt'] for r in rs)}
    # correlations across the 36 Figure 2 runs
    def corr(xs, ys):
        mx, my = st.mean(xs), st.mean(ys)
        return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / math.sqrt(
            sum((x - mx) ** 2 for x in xs) * sum((y - my) ** 2 for y in ys))
    # Associations only (Pearson r), not causes. The two latency parts are left out: they are
    # components of the latency itself, so their correlation with it is not independent evidence.
    lat = [r['latencyMeanMs'] for r in f2]
    summ['correlationsFig2'] = {k: corr([r[k] for r in f2], lat) for k in
                                ['networkCpuMsPerTx', 'networkCores',
                                 'hostCpuBusyPct', 'diskBusyMeanPct', 'targetTPS', 'blockResponseIntervalMeanS',
                                 'hostIowaitPct', 'diskReadKBps', 'diskWriteKBps', 'diskCompletionMsMean',
                                 'pswpinPerS', 'pswpoutPerS', 'pgmajfaultPerS', 'ioPressureSomeAvg10Max']}
    # within-condition association over all 72 write runs: deviation of each run from the mean of its
    # condition (25 TPS: profile; 30-45 TPS: profile x load), which removes class, load and cohort
    dev = collections.defaultdict(list)
    w72 = f2 + f1w
    for r in w72:
        cell = [x for x in w72 if x['source'] == r['source'] and x['profile'] == r['profile']
                and x['targetTPS'] == r['targetTPS']]
        for k in ['latencyMeanMs', 'diskCompletionMsMean', 'hostIowaitPct', 'diskBusyMeanPct', 'diskWriteKBps',
                  'diskReadKBps', 'hostCpuBusyPct', 'pswpinPerS', 'pgmajfaultPerS']:
            dev[k].append(r[k] - st.mean(x[k] for x in cell))
    summ['withinConditionCorrelationWithLatency72'] = {k: corr(dev[k], dev['latencyMeanMs']) for k in dev
                                                       if k != 'latencyMeanMs' and st.pstdev(dev[k]) > 0}
    summ['withinConditionLatencySpreadMaxS'] = max(
        (max(x['latencyMeanMs'] for x in c) - min(x['latencyMeanMs'] for x in c)) / 1000
        for c in [[x for x in w72 if (x['source'], x['profile'], x['targetTPS']) == key]
                  for key in sorted({(x['source'], x['profile'], x['targetTPS']) for x in w72})])
    with open(os.path.join(a.out, 'ringkasan_caliper_final.json'), 'w') as fh:
        json.dump(summ, fh, indent=1, sort_keys=True)
    print(json.dumps(summ, indent=1, sort_keys=True))


if __name__ == '__main__':
    main()
