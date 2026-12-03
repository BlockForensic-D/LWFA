#!/usr/bin/env python3
"""FIX-07 statistics from bench_raw.csv (FIX-06), after validating the raw samples (B03/B05).

Usage:  python3 bench_stats.py RUN_DIR            validate raw, write bench_summary.csv, bench_pairwise.csv,
                                                  bench_combined_estimate.csv, bench_summary.json
        python3 bench_stats.py RUN_DIR --check    recompute in memory and compare byte-for-byte (B06)

Quantile method: Hyndman-Fan type 7 (linear interpolation between order statistics; the default of
R quantile() and numpy.quantile). Only MEASURED samples enter any statistic; WARMUP samples are
validated but excluded.

Numeric policy (v2.1, audit A03): times stay integer nanoseconds; every quantile, median, sum,
difference and ratio is computed exactly with fractions.Fraction; the only rounding is at
serialisation, half-to-even to 6 decimals. No float enters a statistic, so the same raw file gives
byte-identical summaries on every supported Python (Python 3.12 changed the float algorithm of sum()).

Every sample is also bound to the preflight (v2.1, audit A02): its resultSignature and
expectedSignature must equal the preflight signature recorded in bench_validation.json for its
(rowID, checker) or (snapshotKey, REPLAY); the preflight key set must be exactly rows x profiles
plus the snapshots.
"""
import csv, hashlib, io, json, os, re, sys
from fractions import Fraction

COLS = ['runID', 'phase', 'unit', 'rowID', 'snapshotKey', 'checker', 'rep', 'orderIndex', 'elapsedNs', 'elapsedMs',
        'resultSignature', 'expectedSignature', 'validationStatus']
HEX64 = re.compile(r'^[0-9a-f]{64}$')
POS_INT = re.compile(r'^[1-9][0-9]*$')
INT = re.compile(r'^-?(0|[1-9][0-9]*)$')
QUANTILE_METHOD = 'Hyndman-Fan type 7 (linear; R quantile type 7 / numpy linear)'
SUMMARY_FORMAT = 'LWFA_BENCH_SUMMARY_3'
NUMERIC_POLICY = {
    'id': 'LWFA_EXACT_RATIONAL_HALF_EVEN_6DP_1',
    'rule': 'elapsedNs integer; quantile type 7, median, sum, selisih, dan rasio dihitung eksak dengan fractions.Fraction; satu-satunya pembulatan pada serialisasi: half-to-even ke 6 desimal',
    'reason': 'ringkasan identik byte-per-byte pada setiap Python yang didukung (>= 3.8); Python 3.12 mengubah algoritma sum() untuk float',
    'supersedes': 'LWFA_BENCH_SUMMARY_2 (float; dapat berbeda 1 ns pada digit terakhir antar versi Python)'}
P25, P50, P75 = Fraction(1, 4), Fraction(1, 2), Fraction(3, 4)
NS_PER_MS = 1000000


class RawInvalid(Exception):
    pass


def q7(xs, p):
    """Type 7 quantile, exact: xs are int or Fraction, p a Fraction; returns a Fraction."""
    xs = sorted(xs)
    h = (len(xs) - 1) * Fraction(p)
    lo = h.numerator // h.denominator
    hi = min(lo + 1, len(xs) - 1)
    return Fraction(xs[lo]) + (h - lo) * (Fraction(xs[hi]) - Fraction(xs[lo]))


def ms(ns):
    return Fraction(ns) / NS_PER_MS


def f6(x):
    """Serialise an exact value with 6 decimals, rounding half to even (the only rounding step)."""
    q = round(Fraction(x) * 1000000)
    return '%s%d.%06d' % ('-' if q < 0 else '', abs(q) // 1000000, abs(q) % 1000000)


def preflight_map(val, env):
    """Exact preflight key set -> signature; raise RawInvalid on a missing, duplicate, extra or malformed key."""
    profiles, snaps = env['units']['profiles'], env['units']['snapshots']
    want = {(u['rowID'], p) for u in env['units']['rows'] for p in profiles} | {(s, 'REPLAY') for s in snaps}
    got = {}
    for e in val.get('preflight') or []:
        key = (e.get('snapshotKey'), 'REPLAY') if e.get('checker') == 'REPLAY' else (e.get('rowID'), e.get('checker'))
        if key in got:
            raise RawInvalid('preflight duplicate key %s' % (key,))
        if not isinstance(e.get('signature'), str) or not HEX64.match(e['signature']):
            raise RawInvalid('preflight signature malformed for %s' % (key,))
        if e.get('checker') == 'REPLAY' and e.get('capabilityReplayMatch') is not True:
            raise RawInvalid('preflight replay %s not matched to the capability replay' % (key,))
        if e.get('checker') != 'REPLAY' and e.get('expectedOutcome') != 'MATCH':
            raise RawInvalid('preflight %s without expected-outcome MATCH' % (key,))
        got[key] = e['signature']
    if set(got) != want:
        raise RawInvalid('preflight key set: missing %d %s extra %d %s' % (len(want - set(got)), sorted(want - set(got), key=str)[:3],
                                                                            len(set(got) - want), sorted(set(got) - want, key=str)[:3]))
    return got


def validate(raw_text, env, preflight=None):
    """Return (measured, warmup) lists of dict rows; raise RawInvalid on any defect. With preflight
    (from preflight_map) every sample's signatures must equal the preflight signature of its key."""
    rows = list(csv.DictReader(io.StringIO(raw_text)))
    header = raw_text.split('\n', 1)[0].strip().split(',')
    if header != COLS:
        raise RawInvalid('header %s' % header)
    profiles = env['units']['profiles']
    units = {u['rowID']: u['snapshotKey'] for u in env['units']['rows']}
    snaps = env['units']['snapshots']
    reps, warm = env['reps'], env['warmup']
    if not isinstance(reps, int) or reps < 1 or not isinstance(warm, int) or warm < 0:
        raise RawInvalid('bad reps/warmup in bench_env')
    if len(units) != len(env['units']['rows']):
        raise RawInvalid('duplicate rowID in bench_env units')
    per_rep_n = len(units) * len(profiles) + len(snaps)
    seen, order = set(), {}
    for i, r in enumerate(rows, 2):
        where = 'line %d' % i
        if r['runID'] != env['runID']:
            raise RawInvalid('%s runID %s' % (where, r['runID']))
        if r['phase'] not in ('WARMUP', 'MEASURED'):
            raise RawInvalid('%s phase %s' % (where, r['phase']))
        if not INT.match(r['rep']) or not INT.match(r['orderIndex']):
            raise RawInvalid('%s rep/orderIndex not integer' % where)
        rep = int(r['rep'])
        if (r['phase'] == 'MEASURED') != (rep >= 0) or not (-warm <= rep < reps):
            raise RawInvalid('%s rep %d out of range for phase %s' % (where, rep, r['phase']))
        if r['unit'] == 'ASSESSMENT':
            if r['checker'] not in profiles:
                raise RawInvalid('%s unknown checker %s' % (where, r['checker']))
            if r['rowID'] not in units or units[r['rowID']] != r['snapshotKey']:
                raise RawInvalid('%s unknown row or snapshot %s %s' % (where, r['rowID'], r['snapshotKey']))
            key = (r['rowID'], r['checker'], rep)
        elif r['unit'] == 'REPLAY':
            if r['checker'] != 'REPLAY' or r['rowID'] != '' or r['snapshotKey'] not in snaps:
                raise RawInvalid('%s bad replay row' % where)
            key = (r['snapshotKey'], 'REPLAY', rep)
        else:
            raise RawInvalid('%s unit %s' % (where, r['unit']))
        if key in seen:
            raise RawInvalid('%s duplicate sample %s' % (where, key))
        seen.add(key)
        if not POS_INT.match(r['elapsedNs']):
            raise RawInvalid('%s elapsedNs not a positive integer: %r' % (where, r['elapsedNs']))
        ns = int(r['elapsedNs'])
        if r['elapsedMs'] != '%d.%06d' % (ns // 1000000, ns % 1000000):
            raise RawInvalid('%s elapsedMs %r inconsistent with elapsedNs' % (where, r['elapsedMs']))
        if r['validationStatus'] != 'VALID' or not HEX64.match(r['resultSignature']) or r['resultSignature'] != r['expectedSignature']:
            raise RawInvalid('%s not validated (%s)' % (where, r['validationStatus']))
        if preflight is not None and r['expectedSignature'] != preflight.get(key[:2]):
            raise RawInvalid('%s signature differs from the preflight signature of %s' % (where, key[:2]))
        order.setdefault(rep, []).append(int(r['orderIndex']))
    expected = set()
    for rep in range(-warm, reps):
        for rid in units:
            for p in profiles:
                expected.add((rid, p, rep))
        for s in snaps:
            expected.add((s, 'REPLAY', rep))
    if seen != expected:
        missing, extra = sorted(expected - seen, key=str)[:5], sorted(seen - expected, key=str)[:5]
        raise RawInvalid('sample set incomplete: missing %d %s extra %d %s' % (len(expected - seen), missing, len(seen - expected), extra))
    for rep, idx in order.items():
        if sorted(idx) != list(range(per_rep_n)):
            raise RawInvalid('orderIndex of rep %d is not 0..%d' % (rep, per_rep_n - 1))
    measured = [r for r in rows if r['phase'] == 'MEASURED']
    warmup = [r for r in rows if r['phase'] == 'WARMUP']
    if len(measured) != env['expectedSamples']['measuredVerifier'] + env['expectedSamples']['measuredReplay']:
        raise RawInvalid('measured count %d != bench_env expectedSamples' % len(measured))
    return measured, warmup


def summarise(raw_text, env, preflight):
    measured, _ = validate(raw_text, env, preflight)
    profiles = env['units']['profiles']
    units = [u['rowID'] for u in env['units']['rows']]
    snap_of = {u['rowID']: u['snapshotKey'] for u in env['units']['rows']}
    snaps = env['units']['snapshots']
    t = {}
    for r in measured:
        k = (r['rowID'] or r['snapshotKey'], r['checker'])
        t.setdefault(k, {})[int(r['rep'])] = int(r['elapsedNs'])
    stats = lambda vals: (q7(vals, P50), q7(vals, P25), q7(vals, P75), min(vals), max(vals))

    summary_rows, med = [], {}
    def row(level, ident, checker, vals, extra=''):
        m, a, b, lo, hi = stats([ms(v) for v in vals])
        med[(ident, checker)] = m
        summary_rows.append([level, ident, checker, str(len(vals)), f6(m), f6(a), f6(b), f6(b - a), f6(lo), f6(hi), extra])
    for rid in units:
        for p in profiles:
            row('ROW', rid, p, list(t[(rid, p)].values()))
    for s in snaps:
        row('SNAPSHOT', s, 'REPLAY', list(t[(s, 'REPLAY')].values()))
    agg = {}
    for p in profiles + ['REPLAY']:
        ids = snaps if p == 'REPLAY' else units
        meds = [med[(i, p)] for i in ids]
        m, a, b, lo, hi = stats(meds)
        agg[p] = {'units': len(meds), 'medianOfMedians_ms': f6(m), 'q1_ms': f6(a), 'q3_ms': f6(b), 'min_ms': f6(lo), 'max_ms': f6(hi), 'sumOfMedians_ms': f6(sum(meds))}
        summary_rows.append(['PROFILE_ACROSS_UNITS', 'ALL', p, str(len(meds)), f6(m), f6(a), f6(b), f6(b - a), f6(lo), f6(hi), f6(sum(meds))])
    summary_csv = 'level,id,checker,n,median_ms,q1_ms,q3_ms,iqr_ms,min_ms,max_ms,sum_of_medians_ms\n' + ''.join(','.join(r) + '\n' for r in summary_rows)

    pair_rows, deltas, ratios = [], {'T3': [], 'T2': []}, {'T3': [], 'T2': []}
    for rid in units:
        hb = med[(rid, 'HB')]
        line = [rid, f6(hb), f6(med[(rid, 'T2')]), f6(med[(rid, 'T3')])]
        for p in ('T2', 'T3'):
            d = med[(rid, p)] - hb
            deltas[p].append(d)
            ratios[p].append(med[(rid, p)] / hb)
            line += [f6(d), f6(med[(rid, p)] / hb)]
        pair_rows.append(line)
    pairwise_csv = 'rowID,median_HB_ms,median_T2_ms,median_T3_ms,delta_T2_minus_HB_ms,ratio_T2_over_HB,delta_T3_minus_HB_ms,ratio_T3_over_HB\n' + ''.join(','.join(r) + '\n' for r in pair_rows)

    comb_rows = []
    for rid in units:
        rep_t = t[(snap_of[rid], 'REPLAY')]
        for p in ('HB', 'T2', 'T3'):
            vals = [ms(rep_t[k] + t[(rid, p)][k]) for k in sorted(t[(rid, p)])]
            m, a, b, lo, hi = stats(vals)
            comb_rows.append([rid, p, str(len(vals)), f6(m), f6(a), f6(b), f6(b - a)])
    combined_csv = 'rowID,checker,n,median_ms,q1_ms,q3_ms,iqr_ms\n' + ''.join(','.join(r) + '\n' for r in comb_rows)

    dist = lambda xs: {'n': len(xs), 'median': f6(q7(xs, P50)), 'q1': f6(q7(xs, P25)), 'q3': f6(q7(xs, P75)), 'min': f6(min(xs)), 'max': f6(max(xs))}
    summary = {
        'format': SUMMARY_FORMAT, 'runID': env['runID'], 'harnessVersion': env.get('harnessVersion'),
        'rawSHA256': hashlib.sha256(raw_text.encode()).hexdigest(),
        'provider': {k: env['provider'].get(k) for k in ('kind', 'file', 'sha256', 'override')},
        'preflightBinding': 'setiap sampel WARMUP dan MEASURED: resultSignature == expectedSignature == signature preflight untuk (rowID, checker) atau (snapshotKey, REPLAY)',
        'quantileMethod': QUANTILE_METHOD,
        'numericPolicy': NUMERIC_POLICY,
        'samples': {'measured': len(measured), 'rows': len(units), 'profiles': profiles, 'snapshots': len(snaps), 'reps': env['reps'], 'warmupExcluded': env['warmup']},
        'perProfileAcrossRows': agg,
        'pairedVsHB': {p: {'deltaMedian_ms': dist(deltas[p]), 'perRowRatio': dist(ratios[p]),
                           'ratioOfSumsOfMedians': f6(sum(med[(r, p)] for r in units) / sum(med[(r, 'HB')] for r in units)), 'rowsUsed': units}
                       for p in ('T2', 'T3')},
        'combinedEstimate': {'file': 'bench_combined_estimate.csv', 'label': 'ESTIMASI_GABUNGAN_DARI_FASE_TERPISAH',
                             'definition': 'per baris dan rep: waktu replay-plus-identity snapshot baris itu pada rep yang sama + waktu checker; statistik dihitung atas jumlah per pasangan',
                             'amortisation': 'tidak diamortisasi: setiap baris dihitung dengan satu replay penuh, walau 37 baris berbagi 24 snapshot'},
        'interpretation': [
            'IQR per baris = variasi pengukuran dalam workload yang sama.',
            'Sebaran median antarbaris = heterogenitas ukuran/jalur asesmen, bukan ketidakpastian dari 37 kasus independen.',
            'Rasio jumlah median (sum_row median T / sum_row median HB) berbeda dari rasio median global; keduanya tidak boleh dipertukarkan.',
            'T3 v0.8.1 memanggil D.assess dua kali pada baris dengan presented disclosure (5 baris); biaya adalah biaya implementasi, bukan batas bawah kewajiban PCC.',
            'Bukan biaya tulis Fabric, jaringan, konsensus, atau eksekusi tool; tidak digabung dengan Figure 1/2.'],
    }
    return summary_csv, pairwise_csv, combined_csv, json.dumps(summary, indent=1, ensure_ascii=False) + '\n'


FILES = ['bench_summary.csv', 'bench_pairwise.csv', 'bench_combined_estimate.csv', 'bench_summary.json']


def run(run_dir, check=False):
    b = os.path.join(run_dir, 'bench')
    env = json.load(open(os.path.join(b, 'bench_env.json')))
    val = json.load(open(os.path.join(b, 'bench_validation.json')))
    if val.get('status') != 'PASS':
        raise RawInvalid('bench_validation.json status %s' % val.get('status'))
    with open(os.path.join(b, 'bench_raw.csv'), newline='') as fh:
        raw_text = fh.read()
    outs = summarise(raw_text, env, preflight_map(val, env))
    if check:
        diffs = [f for f, text in zip(FILES, outs) if not os.path.exists(os.path.join(b, f)) or open(os.path.join(b, f), newline='').read() != text]
        return diffs
    for f, text in zip(FILES, outs):
        with open(os.path.join(b, f), 'x', newline='') as fh:
            fh.write(text)
    return []


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    try:
        diffs = run(sys.argv[1], check='--check' in sys.argv[2:])
    except RawInvalid as e:
        print('STOP: bench raw invalid: %s' % e, file=sys.stderr)
        sys.exit(1)
    if diffs:
        print('STOP: recomputed summary differs: %s' % diffs, file=sys.stderr)
        sys.exit(1)
    s = json.load(open(os.path.join(sys.argv[1], 'bench', 'bench_summary.json')))
    print('bench stats: %s (%s)' % ('recomputed identical' if '--check' in sys.argv[2:] else 'written', s['quantileMethod']))
    for p, a in s['perProfileAcrossRows'].items():
        print('  %-6s units=%2d medianOfMedians=%s ms  q1=%s  q3=%s  sumOfMedians=%s ms' % (p, a['units'], a['medianOfMedians_ms'], a['q1_ms'], a['q3_ms'], a['sumOfMedians_ms']))
    for p, v in s['pairedVsHB'].items():
        print('  %s-HB paired delta median=%s ms; ratio of sums of medians=%s; per-row ratio median=%s' % (p, v['deltaMedian_ms']['median'], v['ratioOfSumsOfMedians'], v['perRowRatio']['median']))
