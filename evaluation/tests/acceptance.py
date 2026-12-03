#!/usr/bin/env python3
"""Acceptance tests of harness v2.2, run by tests/run_acceptance.sh: the repair guide (G01-G06, L01-L04, R01-R06,
D01-D02, B01-B07, plus G00), the audit of v2.0 (V01-V12: A01 gate reads content, A02 benchmark bound to the
preflight and the locked provider, A03 statistics identical on every Python >= 3.8, A04 T3 NOT_EVALUATED,
section 8 final verification and source drift during a run) and the audit of v2.1 (V13-V16: R21-01 locks at
the end of the run checked as a whole, R21-02 receipt verdict and root-file coverage). 42 tests.

Every test works on COPIES under --work: fixtures are copies of the --base run, the kit/campaign copies
are hardlink copies (falling back to plain copies) and a file is only ever changed by unlinking it and
writing a new one, so the original kit, campaign, HashCoC package and this package are never modified.

Usage: python3 tests/acceptance.py --kit KIT --hc HC --camp CAMPAIGN --base COMPLETE_RUN_WITH_BENCH --work WORK_DIR
Writes WORK_DIR/acceptance_report.json and acceptance_report.md; exit 0 only when every test passes.
"""
import argparse, csv, io, json, os, random, shutil, signal, subprocess, sys, time

sys.dont_write_bytecode = True  # never leave __pycache__ inside scripts/ (the source lock rejects unlisted files)
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = os.path.join(HERE, 'scripts')
sys.path.insert(0, SCRIPTS)
import gate, bench_stats  # noqa: E402

NODE = os.environ.get('NODE', 'node')
PY = os.environ.get('PYTHON', sys.executable)
ENV = dict(os.environ, PYTHONDONTWRITEBYTECODE='1')
ENV.pop('FIGURE1_DIR', None)
ENV.pop('RUN_BENCH', None)
RESULTS = []


def load(p):
    with open(p, encoding='utf-8') as fh:
        return json.load(fh)


def dump(p, v):
    with open(p, 'w', encoding='utf-8') as fh:
        json.dump(v, fh, indent=1, ensure_ascii=False)
        fh.write('\n')


def rewrite(p, text):
    """Replace a file by unlink + new write (safe on hardlink copies)."""
    os.unlink(p)
    with open(p, 'w', encoding='utf-8', newline='') as fh:
        fh.write(text)


def flip_byte(p):
    with open(p, 'rb') as fh:
        b = bytearray(fh.read())
    i = len(b) // 2
    b[i] = b[i] ^ 0x01 if b[i] not in (0x0a, 0x0d) else 0x20
    os.unlink(p)
    with open(p, 'wb') as fh:
        fh.write(b)


def record(tid, title, ok, detail):
    RESULTS.append({'id': tid, 'title': title, 'status': 'PASS' if ok else 'FAIL', 'detail': str(detail)[:1500]})
    print('%s %-5s %s | %s' % ('PASS' if ok else 'FAIL', tid, title, str(detail)[:300]), flush=True)


def test(tid, title):
    def wrap(fn):
        def run():
            try:
                ok, detail = fn()
            except Exception as e:  # a crashing test is a failing test
                ok, detail = False, '%s: %s' % (type(e).__name__, e)
            record(tid, title, ok, detail)
        run.tid = tid
        TESTS.append(run)
        return fn
    return wrap


TESTS = []


def sh(args, timeout=900, env=None):
    p = subprocess.run(args, capture_output=True, text=True, timeout=timeout, env=env or ENV)
    return p.returncode, p.stdout + p.stderr


def run_all(out, kit=None, hc=None, camp='', pkg=HERE, env_extra=None):
    env = dict(ENV, **(env_extra or {}))
    return sh(['bash', os.path.join(pkg, 'run_all.sh'), kit or A.kit, hc or A.hc, camp, out], env=env)


def fails(output):
    return {line.split()[1] for line in output.splitlines() if line.startswith('FAIL ')}


def gate_run(run_dir, mode='validate'):
    code, out = sh([PY, os.path.join(SCRIPTS, 'gate.py'), mode, run_dir])
    return code, fails(out), out


# ---- fixtures ----------------------------------------------------------------------------------------
def fixture(name, completed=False):
    dst = os.path.join(A.work, 'fx', name)
    shutil.copytree(A.base, dst, symlinks=True)
    if not completed:  # back to the state just before `gate.py validate`
        rp = os.path.join(dst, 'run-receipt.json')
        r = load(rp)
        for k in ('rootFiles', 'stageManifests', 'gateExit', 'finalVerify', 'scientificMatchAtValidation'):
            r.pop(k, None)
        r.update(runStatus='RUNNING', scientificMatch='PENDING', stage='gate')
        dump(rp, r)
        os.remove(os.path.join(dst, 'validation.json'))
    return dst


def restamp(run_dir, stage):
    """Rewrite a stage manifest so that it lists exactly the files now present (simulates a run that
    wrote the mutated outputs itself; the content checks must still catch the defect)."""
    d = os.path.join(run_dir, stage)
    mp = os.path.join(d, 'stage-manifest.json')
    m = load(mp)
    files = []
    for t, p in sorted(gate.list_files(d), key=lambda x: x[1]):
        if p != 'stage-manifest.json':
            files.append({'path': p, 'bytes': os.path.getsize(os.path.join(d, p)), 'sha256': gate.sha_file(os.path.join(d, p))})
    m['files'] = files
    dump(mp, m)


def read_lines(p):
    with open(p, encoding='utf-8', newline='') as fh:
        return fh.read().splitlines(keepends=True)


def link_copy(src, dst):
    """Hardlink copy (fast, no extra disk); plain copy when hardlinks are impossible."""
    if subprocess.run(['cp', '-al', src, dst], capture_output=True).returncode != 0:
        shutil.rmtree(dst, ignore_errors=True)
        shutil.copytree(src, dst, symlinks=True)
    return dst


def pkg_copy(dst):
    shutil.copytree(HERE, dst, symlinks=True, ignore=lambda d, names: ['out'] if os.path.abspath(d) == HERE else [])
    return dst


# ---- G: gate --------------------------------------------------------------------------------------------
@test('G00', 'Run dasar lengkap lolos gate verify (read-only) dan validasinya reprodusibel')
def g00():
    code, f, out = gate_run(A.base, 'verify')
    return code == 0 and not f, 'exit=%d fails=%s' % (code, sorted(f))


@test('G01', 'Output directory kosong -> gate FAIL, exit nonzero')
def g01():
    d = os.path.join(A.work, 'fx', 'g01-empty')
    os.makedirs(d)
    c1, f1, _ = gate_run(d, 'validate')
    c2, f2, _ = gate_run(d, 'verify')
    ok = c1 == 1 and c2 == 1 and 'S01.receipt' in f1 and 'S01.receipt' in f2 and not os.listdir(d)
    return ok, 'validate exit=%d verify exit=%d fails=%s; nothing written: %s' % (c1, c2, sorted(f1), not os.listdir(d))


@test('G02', 'Hapus satu file wajib -> FAIL menyebut stage dan nama file')
def g02():
    d = fixture('g02')
    os.remove(os.path.join(d, 'capability', 'profile_table.csv'))
    restamp(d, 'capability')
    code, f, out = gate_run(d)
    named = any(l.startswith('FAIL S03.capability.mandatory') and 'profile_table.csv' in l for l in out.splitlines())
    # same deletion after COMPLETE, without restamping: the manifest no longer matches the directory
    d2 = fixture('g02b', completed=True)
    os.remove(os.path.join(d2, 'diagnostics', 'missing-tool', 'result.json'))
    c2, f2, out2 = gate_run(d2, 'verify')
    ok = code == 1 and named and c2 == 1 and 'S03.diagnostics.files-match-manifest' in f2
    return ok, 'restamped: exit=%d named=%s; after COMPLETE: exit=%d fails=%s' % (code, named, c2, sorted(f2)[:6])


@test('G03', 'Baris hilang diganti duplikat (jumlah tetap) -> FAIL exact key set dan uniqueness')
def g03():
    d = fixture('g03a')
    p = os.path.join(d, 'capability', 'normalized.jsonl')
    lines = read_lines(p)
    recs = [json.loads(l) for l in lines]
    i = next(k for k, r in enumerate(recs) if r['checker'] == 'T3' and r['rowID'] == 'SR-04/omitted-limitation')
    j = next(k for k, r in enumerate(recs) if r['checker'] == 'T3' and r['rowID'] == 'SR-00/normal')
    lines[i] = lines[j]
    rewrite(p, ''.join(lines))
    restamp(d, 'capability')
    c1, f1, _ = gate_run(d)
    d2 = fixture('g03b')
    p2 = os.path.join(d2, 'capability', 'profile_table.csv')
    rows = read_lines(p2)
    rows[5] = rows[1]
    rewrite(p2, ''.join(rows))
    restamp(d2, 'capability')
    c2, f2, _ = gate_run(d2)
    ok = c1 == 1 and {'C02.normalized.unique', 'C02.normalized.keyset'} <= f1 and len(lines) == len(recs) and c2 == 1 and 'C03.profile-table' in f2
    return ok, 'normalized: exit=%d fails=%s; profile_table: exit=%d fails=%s' % (c1, sorted(f1), c2, sorted(f2))


@test('G04', 'Urutan CSV/JSONL diacak tanpa mengubah isi -> PASS (pencocokan berbasis key)')
def g04():
    d = fixture('g04')
    rnd = random.Random(20261005)
    for f in ('profile_table.csv', 'dimension_states.csv'):
        p = os.path.join(d, 'capability', f)
        lines = read_lines(p)
        body = lines[1:]
        rnd.shuffle(body)
        rewrite(p, lines[0] + ''.join(body))
    p = os.path.join(d, 'capability', 'normalized.jsonl')
    lines = read_lines(p)
    rnd.shuffle(lines)
    rewrite(p, ''.join(lines))
    restamp(d, 'capability')
    code, f, _ = gate_run(d)
    return code == 0 and not f, 'exit=%d fails=%s' % (code, sorted(f))


@test('G05', 'Benchmark tidak diminta -> NOT_REQUESTED; diminta tetapi raw/folder hilang -> FAIL; tidak ada SKIPPED')
def g05():
    res = []
    d = fixture('g05a-not-requested')
    rp = os.path.join(d, 'run-receipt.json')
    r = load(rp)
    r['requestedStages']['bench'] = False
    r['bench'] = None
    dump(rp, r)
    shutil.rmtree(os.path.join(d, 'bench'))
    c, f, _ = gate_run(d)
    v = load(os.path.join(d, 'validation.json'))
    res.append(c == 0 and v['stages']['bench'] == 'NOT_REQUESTED' and 'SKIPPED' not in json.dumps(v))
    d = fixture('g05b-raw-missing')
    os.remove(os.path.join(d, 'bench', 'bench_raw.csv'))
    restamp(d, 'bench')
    c2, f2, out2 = gate_run(d)
    res.append(c2 == 1 and 'S03.bench.mandatory' in f2 and 'B03.raw-valid' in f2 and 'bench_raw.csv' in out2)
    d = fixture('g05c-dir-missing')
    shutil.rmtree(os.path.join(d, 'bench'))
    c3, f3, _ = gate_run(d)
    res.append(c3 == 1 and 'S03.bench.dir' in f3)
    d = fixture('g05d-not-requested-but-present')
    rp = os.path.join(d, 'run-receipt.json')
    r = load(rp)
    r['requestedStages']['bench'] = False
    dump(rp, r)
    c4, f4, _ = gate_run(d)
    res.append(c4 == 1 and 'S03.bench.not-requested-absent' in f4)
    return all(res), 'not-requested exit=%d; raw missing exit=%d %s; dir missing exit=%d %s; unrequested dir exit=%d %s' % (
        c, c2, sorted(f2), c3, sorted(f3), c4, sorted(f4))


@test('G06', 'replay_diffs / reproduced / hash arsip tidak konsisten -> FAIL struktural; replay yang konsisten tetapi tidak reprodusibel -> scientificMatch FAIL')
def g06():
    res, det = [], []
    # a, b: a replay receipt that contradicts its own rows is a structural failure (C08); X05 fails as well
    d = fixture('g06a')
    p = os.path.join(d, 'capability', 'replay_diffs.json')
    os.unlink(p)
    dump(p, [{'rowID': 'SR-00/normal', 'keys': ['packageAssessment']}])
    restamp(d, 'capability')
    c, f, _ = gate_run(d)
    res.append(c == 1 and {'C08.replay-receipt-bound', 'X05.replay-37-canonical'} <= f)
    det.append('diffs: exit=%d %s' % (c, sorted(f)))
    d = fixture('g06b')
    p = os.path.join(d, 'capability', 'replay_receipt.json')
    rr = load(p)
    rr['reproduced'] = rr['rows'] - 1
    os.unlink(p)
    dump(p, rr)
    restamp(d, 'capability')
    c, f, _ = gate_run(d)
    res.append(c == 1 and {'C08.replay-receipt-bound', 'X05.replay-37-canonical'} <= f)
    det.append('reproduced-1: exit=%d %s' % (c, sorted(f)))
    # c: the archived copy replaced by the run's own T3 output (hides a non-reproduction): not the pinned campaign file
    d = fixture('g06c')
    rid, key = 'SR-04/omitted-limitation', 'SR-04__omitted-limitation'
    t3 = load(os.path.join(d, 'capability', 'raw', key, 'T3.json'))['output']
    ap = os.path.join(d, 'capability', 'archived', key + '.json')
    rewrite(ap, json.dumps(t3, indent=1) + '\n')
    p = os.path.join(d, 'capability', 'replay_receipt.json')
    rr = load(p)
    for x in rr['perRow']:
        if x['rowID'] == rid:
            x['archivedCanonicalSHA256'] = gate.T.canon_sha(t3)
    os.unlink(p)
    dump(p, rr)
    restamp(d, 'capability')
    c, f, out = gate_run(d)
    res.append(c == 1 and 'C08.replay-receipt-bound' in f and rid in out)
    det.append('archived copy forged: exit=%d %s' % (c, sorted(f)))
    # d: ... and the input-lock row of that file edited to match the forged copy: the lock digest no longer holds
    lp = os.path.join(d, 'input-lock-before.json')
    lk = load(lp)
    for x in lk['files']:
        if x['path'] == 'cases/SR-04/assessments/omitted-limitation.json':
            x['sha256'], x['bytes'] = gate.sha_file(ap), os.path.getsize(ap)
    os.unlink(lp)
    dump(lp, lk)
    os.remove(os.path.join(d, 'validation.json'))
    c, f, _ = gate_run(d)
    res.append(c == 1 and 'S02.input-lock-before' in f)
    det.append('+ input lock row edited: exit=%d %s' % (c, sorted(f)[:4]))
    # e: a consistent run whose T3 output really differs from the archive (field not used by any profile table):
    #    every structural check passes, the scientific match fails (exit 2)
    d = fixture('g06e')
    rp = os.path.join(d, 'run-receipt.json')
    r = load(rp)
    r['requestedStages']['bench'] = False
    r['bench'] = None
    dump(rp, r)
    shutil.rmtree(os.path.join(d, 'bench'))
    rid, key = 'SR-00/normal', 'SR-00__normal'
    envp = os.path.join(d, 'capability', 'raw', key, 'T3.json')
    env = load(envp)
    env['output']['disclosure']['meaning'] += ' [acceptance G06e: differs from archive]'
    rewrite(envp, json.dumps(env, indent=1, ensure_ascii=False) + '\n')
    np_, recs = norm_records(d)
    for x in recs:
        if (x['rowID'], x['checker']) == (rid, 'T3'):
            x['rawOutputSHA256'] = gate.sha_file(envp)
    write_records(np_, recs)
    p = os.path.join(d, 'capability', 'replay_receipt.json')
    rr = load(p)
    for x in rr['perRow']:
        if x['rowID'] == rid:
            x['t3CanonicalSHA256'], x['identical'] = gate.T.canon_sha(env['output']), False
    rr['reproduced'] = sum(x['identical'] for x in rr['perRow'])
    os.unlink(p)
    dump(p, rr)
    p = os.path.join(d, 'capability', 'replay_diffs.json')
    os.unlink(p)
    dump(p, [{'rowID': rid, 'keys': ['disclosure']}])
    cp = os.path.join(d, 'capability', 'compat', 'rq2_tier_ablation_offline_replay.csv')
    rows, cols = read_csv_rows(cp)
    for x in rows:
        if x['scenario'] + '/' + x['assessment'] == rid:
            x['T3_reproduces_archive'] = '0'
    write_csv_rows(cp, rows, cols)
    p = os.path.join(d, 'capability', 'compat', 'compat_check.json')
    cc = load(p)
    for x in cc['checks']:
        if x['file'] == 'rq2_tier_ablation_offline_replay.csv':
            x['status'] = 'FAIL'
    os.unlink(p)
    dump(p, cc)
    restamp(d, 'capability')
    c, f, out = gate_run(d)
    v = load(os.path.join(d, 'validation.json'))
    res.append(c == 2 and v['structural'] == 'PASS' and 'X05.replay-37-canonical' in f and all(x.startswith('X') for x in f))
    det.append('consistent non-reproduction: exit=%d structural=%s %s' % (c, v['structural'], sorted(f)))
    return all(res), '; '.join(det)


# ---- L: locks, output guard, interrupted runs ----------------------------------------------------------
def receipt_of(out):
    p = os.path.join(out, 'run-receipt.json')
    return load(p) if os.path.isfile(p) else {}


@test('L01', 'Ubah satu byte config harness / baseline HashCoC / modul kit -> berhenti di source-lock sebelum evaluasi')
def l01():
    res, det = [], []
    pc = pkg_copy(os.path.join(A.work, 'l01', 'pkg'))
    flip_byte(os.path.join(pc, 'config', 'obligation_matrix.csv'))
    out = os.path.join(A.work, 'l01', 'out-harness')
    code, _ = run_all(out, pkg=pc)
    sl, r = load(os.path.join(out, 'source-lock.json')), receipt_of(out)
    ok = code == 1 and sl['status'] == 'FAIL' and 'HARNESS_FILE_CHANGED: config/obligation_matrix.csv' in sl['problems'] \
        and r.get('runStatus') == 'FAILED' and r.get('stage') == 'source-lock' and not os.path.exists(os.path.join(out, 'capability'))
    res.append(ok)
    det.append('harness: exit=%d %s' % (code, sl['problems'][:2]))
    hc = os.path.join(A.work, 'l01', 'hashcoc')
    shutil.copytree(A.hc, hc, symlinks=True)
    flip_byte(os.path.join(hc, 'lib', 'baseline.js'))
    out = os.path.join(A.work, 'l01', 'out-hashcoc')
    code, _ = run_all(out, hc=hc, camp=A.camp)
    sl, r = load(os.path.join(out, 'source-lock.json')), receipt_of(out)
    ok = code == 1 and 'HASHCOC_BASELINE_SHA256' in sl['problems'] and 'HASHCOC_FILE_CHANGED: lib/baseline.js' in sl['problems'] \
        and r.get('runStatus') == 'FAILED' and not os.path.exists(os.path.join(out, 'capability'))
    res.append(ok)
    det.append('hashcoc: exit=%d %s' % (code, sl['problems'][:3]))
    kit = link_copy(A.kit, os.path.join(A.work, 'l01', 'kit'))
    flip_byte(os.path.join(kit, 'adapter', 'reference', 'verifier.js'))
    out = os.path.join(A.work, 'l01', 'out-kit')
    code, _ = run_all(out, kit=kit, camp=A.camp)
    sl, r = load(os.path.join(out, 'source-lock.json')), receipt_of(out)
    ok = code == 1 and 'KIT_FILE_CHANGED: adapter/reference/verifier.js' in sl['problems'] and r.get('runStatus') == 'FAILED' \
        and not os.path.exists(os.path.join(out, 'capability'))
    res.append(ok)
    det.append('kit: exit=%d %s' % (code, sl['problems'][:2]))
    return all(res), '; '.join(det)


@test('L02', 'Ubah satu byte / tambah satu file input campaign -> input lock FAIL, tidak ada hasil COMPLETE')
def l02():
    res, det = [], []
    for variant in ('changed', 'extra'):
        camp = link_copy(A.camp, os.path.join(A.work, 'l02', 'camp-' + variant))
        if variant == 'changed':
            target = 'cases/SR-04/assessments/omitted-limitation.json'
            flip_byte(os.path.join(camp, target))
            want = 'CHANGED ' + target
        else:
            with open(os.path.join(camp, 'cases', 'SR-00', 'extra-note.txt'), 'w') as fh:
                fh.write('x\n')
            want = 'EXTRA cases/SR-00/extra-note.txt'
        out = os.path.join(A.work, 'l02', 'out-' + variant)
        code, _ = run_all(out, camp=camp)
        il, r = load(os.path.join(out, 'input-lock-before.json')), receipt_of(out)
        ok = code == 1 and il['status'] == 'FAIL' and want in il['problems'] and r.get('runStatus') == 'FAILED' \
            and r.get('stage') == 'input-lock-before' and not os.path.exists(os.path.join(out, 'capability')) and not os.path.exists(os.path.join(out, 'validation.json'))
        res.append(ok)
        det.append('%s: exit=%d %s' % (variant, code, [p for p in il['problems'] if not p.startswith('INPUT_DIGEST')][:2]))
    return all(res), '; '.join(det)


@test('L03', 'OUT sudah ada / di dalam input / ancestor input / symlink ke input -> ditolak sebelum file dibuat')
def l03():
    base = os.path.join(A.work, 'l03')
    os.makedirs(base)
    kit = link_copy(A.kit, os.path.join(base, 'kit'))
    camp = os.path.join(kit, 'results', 'pcc-full-pc20261002T014736')
    pc = pkg_copy(os.path.join(base, 'pkg'))
    snap = lambda p: sorted(os.listdir(p))
    before_kit, before_camp, before_res = snap(kit), snap(camp), snap(os.path.join(kit, 'results'))
    os.makedirs(os.path.join(base, 'exists'))
    os.symlink(camp, os.path.join(base, 'link-to-campaign'))
    cases = {
        'existing-empty-dir': os.path.join(base, 'exists'),
        'inside-campaign': os.path.join(camp, 'out-test'),
        'inside-kit': os.path.join(kit, 'results', 'out-test'),
        'ancestor-of-campaign': os.path.join(kit, 'results'),
        'symlink-to-campaign': os.path.join(base, 'link-to-campaign'),
        'through-symlink-into-campaign': os.path.join(base, 'link-to-campaign', 'newdir'),
        'inside-package-not-out': os.path.join(pc, 'config', 'out-test'),
    }
    det, res = [], []
    for name, out in cases.items():
        code, text = run_all(out, kit=kit, camp='', pkg=pc)
        stop = next((l for l in text.splitlines() if l.startswith('STOP')), '')
        ok = code == 1 and ('OUT_EXISTS' in stop or 'OUT_INSIDE_INPUT' in stop or 'OUT_IS_ANCESTOR' in stop)
        res.append(ok)
        det.append('%s:%s' % (name, stop.split(':')[1].strip().split()[0] if ':' in stop else stop))
    untouched = snap(kit) == before_kit and snap(camp) == before_camp and snap(os.path.join(kit, 'results')) == before_res \
        and os.listdir(os.path.join(base, 'exists')) == [] and not os.path.exists(os.path.join(pc, 'config', 'out-test'))
    return all(res) and untouched, 'untouched=%s %s' % (untouched, det)


def interrupted(name, sig):
    out = os.path.join(A.work, 'l04', name)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    p = subprocess.Popen(['bash', os.path.join(HERE, 'run_all.sh'), A.kit, A.hc, '', out], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         env=ENV, start_new_session=True)
    deadline = time.time() + 120
    while time.time() < deadline and not os.path.isdir(os.path.join(out, 'capability', 'raw')):
        time.sleep(0.2)
    time.sleep(1.0)  # some raw outputs written, capability not finished
    os.killpg(p.pid, sig)
    p.wait(timeout=120)
    time.sleep(1.0)
    return out


@test('L04', 'Run diputus setelah sebagian output (SIGKILL dan SIGTERM) -> receipt bukan COMPLETE; gate tidak lulus')
def l04():
    out9 = interrupted('kill9', signal.SIGKILL)
    r9 = receipt_of(out9)
    c9, f9, _ = gate_run(out9, 'verify')
    out15 = interrupted('term', signal.SIGTERM)
    r15 = receipt_of(out15)
    c15, f15, _ = gate_run(out15, 'verify')
    ok = r9.get('runStatus') == 'RUNNING' and c9 == 1 and 'S01.receipt.status' in f9 and not os.path.exists(os.path.join(out9, 'validation.json')) \
        and r15.get('runStatus') == 'FAILED' and c15 == 1 and 'S01.receipt.status' in f15
    return ok, 'SIGKILL: receipt=%s gate exit=%d; SIGTERM: receipt=%s stage=%s gate exit=%d' % (r9.get('runStatus'), c9, r15.get('runStatus'), r15.get('stage'), c15)


# ---- R: registry, normalisation, expected outcomes -------------------------------------------------------
@test('R01', 'Registry: class asing, rowID duplikat, ref salah, class kosong -> preflight/capability FAIL, tidak default CONTROL')
def r01():
    reg = load(os.path.join(HERE, 'config', 'rows.json'))
    variants = {}
    v = json.loads(json.dumps(reg)); v['rows'][0]['defectClass'] = 'X_UNKNOWN'; variants['unknown-class'] = (v, 'REGISTRY_UNKNOWN_CLASS')
    v = json.loads(json.dumps(reg)); v['rows'][1] = json.loads(json.dumps(v['rows'][0])); variants['duplicate-rowID'] = (v, 'REGISTRY_DUPLICATE_ROWID')
    v = json.loads(json.dumps(reg)); v['rows'][2]['requestRef']['kind'] = 'PACKAGE_RECORD'; variants['ref-wrong-kind'] = (v, 'REGISTRY_BAD_REF')
    v = json.loads(json.dumps(reg)); del v['rows'][3]['defectClass']; variants['class-missing'] = (v, 'REGISTRY_ROW_FIELDS')
    v = json.loads(json.dumps(reg)); v['rows'] = v['rows'][:-1]; variants['row-count'] = (v, 'REGISTRY_ROW_COUNT')
    v = json.loads(json.dumps(reg)); del v['expectedRowCount']; variants['row-count-missing'] = (v, 'REGISTRY_ROW_COUNT')
    det, res = [], []
    for name, (doc, code_want) in variants.items():
        f = os.path.join(A.work, 'r01', name + '.json')
        os.makedirs(os.path.dirname(f), exist_ok=True)
        dump(f, doc)
        code, out = sh([NODE, os.path.join(SCRIPTS, 'preflight.js'), 'registry', '--rows', f])
        res.append(code == 1 and code_want in out)
        det.append('%s:%s' % (name, 'rejected' if code == 1 and code_want in out else 'exit %d %s' % (code, out[-120:])))
    # A reference with a valid shape but a wrong commitment passes static checks and must stop the capability
    # step before any checker runs (package copy with the altered registry and its own SHA256SUMS).
    pc = pkg_copy(os.path.join(A.work, 'r01', 'pkg'))
    rp = os.path.join(pc, 'config', 'rows.json')
    doc = load(rp)
    c = doc['rows'][0]['packageRecordRef']['commitment']
    doc['rows'][0]['packageRecordRef']['commitment'] = ('0' if c[0] != '0' else '1') + c[1:]
    os.unlink(rp)
    dump(rp, doc)
    sh(['bash', os.path.join(pc, 'maintainer', 'make_sha256sums.sh')])
    out = os.path.join(A.work, 'r01', 'out-wrong-commitment')
    code, text = run_all(out, pkg=pc)
    raw = os.path.join(out, 'capability', 'raw')
    ok = code == 1 and 'REGISTRY_PACKAGE_REF' in text and not os.path.exists(raw) and receipt_of(out).get('runStatus') == 'FAILED'
    res.append(ok)
    det.append('wrong-commitment: exit=%d stoppedBeforeCheckers=%s' % (code, not os.path.exists(raw)))
    return all(res), det


def base_records():
    with open(os.path.join(A.base, 'capability', 'normalized.jsonl'), encoding='utf-8') as fh:
        return [json.loads(l) for l in fh if l.strip()]


@test('R02', 'Replay 37 input asli lewat Jalur A -> raw T3 cocok canonical 37/37; exact outcome 185/185')
def r02():
    rr = load(os.path.join(A.base, 'capability', 'replay_receipt.json'))
    v = load(os.path.join(A.base, 'validation.json'))
    st = {c['id']: c['status'] for c in v['checks']}
    exp = load(os.path.join(HERE, 'config', 'expected_outcomes.json'))['outcomes']
    recs = base_records()
    mism = [r['rowID'] + '/' + r['checker'] for r in recs if gate.compare_outcome(r, exp.get(r['rowID'], {}).get(r['checker']))]
    ok = rr['reproduced'] == rr['rows'] == 37 and st.get('X05.replay-37-canonical') == 'PASS' and st.get('X01.expected-outcomes') == 'PASS' and len(recs) == 185 and not mism
    return ok, 'reproduced=%s/%s records=%d mismatches=%s' % (rr['reproduced'], rr['rows'], len(recs), mism[:3])


def raw_out(rec):
    return load(os.path.join(A.base, rec['rawOutputRef']))['output']


@test('R03', 'Context gagal dengan materialResults kosong -> materialIntegrity NOT_ASSESSED, bukan PASS')
def r03():
    hits, bad = 0, []
    for r in base_records():
        if r['checker'] not in ('T2', 'T3'):
            continue
        o = raw_out(r)
        pa = o if r['checker'] == 'T2' else o['packageAssessment']
        if pa.get('context') == 'UNSATISFIED' and not pa.get('materialResults'):
            hits += 1
            m = r['dimensions']['materialIntegrity']
            if not (m['state'] == 'NOT_ASSESSED' and m.get('reason') == 'CONTEXT_FAILURE'):
                bad.append(r['rowID'] + '/' + r['checker'])
    never = [r['rowID'] + '/' + r['checker'] for r in base_records() for k in ('materialIntegrity', 'toolIntegrity')
             if r['dimensions'][k]['state'] == 'PASS' and r['dimensions'][k].get('checked', 1) == 0]
    return hits >= 2 and not bad and not never, 'context-failed rows with empty materialResults=%d wrong=%s PASS-with-0-checked=%s' % (hits, bad, never)


@test('R04', 'HB input VALID tetapi file hilang -> toolIntegrity FAIL, raw NOT_OBTAINED tersimpan (D02)')
def r04():
    dg = os.path.join(A.base, 'diagnostics', 'missing-tool')
    man = load(os.path.join(dg, 'manifest.json'))
    hb = load(os.path.join(dg, 'raw', 'treatment-missing-tool', 'HB.json'))['output']
    with open(os.path.join(dg, 'normalized', 'treatment-missing-tool.jsonl'), encoding='utf-8') as fh:
        norm = {json.loads(l)['checker']: json.loads(l) for l in fh if l.strip()}
    t = [x for x in hb['toolResults'] if x['relativePath'] == man['removed']['relativePath']]
    n = norm['HB']
    ok = hb['input'] == 'VALID' and len(t) == 1 and t[0]['status'] == 'NOT_OBTAINED' and n['dimensions']['toolIntegrity']['state'] == 'FAIL' \
        and any(f['code'] == 'TOOL_NOT_OBTAINED' for f in n['hardFindings'])
    return ok, 'HB input=%s tool=%s normalized=%s codes=%s' % (hb['input'], t[0]['status'] if t else None, n['dimensions']['toolIntegrity']['state'], [f['code'] for f in n['hardFindings']])


@test('R05', 'Kontrol SR-03/correct-version dan SR-06/shared-source -> advisory persis seperti diharapkan; hard finding kosong')
def r05():
    by = {(r['rowID'], r['checker']): r for r in base_records()}
    det, res = [], []
    for rid in ('SR-03/correct-version', 'SR-06/shared-source'):
        adv = [(a['code'], a['subjectRefs']) for a in by[(rid, 'T3')]['advisories']]
        hard = [p for p in gate.PROFILES if by[(rid, p)]['hardFindings']]
        ok = [c for c, _ in adv] == ['UNRESOLVED_PREDECESSOR_CHALLENGE'] and all(s for _, s in adv) and not hard
        res.append(ok)
        det.append('%s advisories=%s hard=%s' % (rid, adv, hard))
    return all(res), det


@test('R06', 'Flag benar tetapi missing ID salah -> expected-outcome FAIL: unit, gate (record tidak lagi turunan raw), dan run penuh dengan ekspektasi berbeda (exit 2)')
def r06():
    recs = base_records()
    exp = load(os.path.join(HERE, 'config', 'expected_outcomes.json'))['outcomes']
    i = next(k for k, r in enumerate(recs) if any(f['missingRefs'] for f in r['hardFindings']))
    r = json.loads(json.dumps(recs[i]))
    f = next(f for f in r['hardFindings'] if f['missingRefs'])
    f['missingRefs'] = [f['missingRefs'][0] + '-wrong'] + f['missingRefs'][1:]
    unit = gate.compare_outcome(r, exp[r['rowID']][r['checker']])
    d = fixture('r06')
    p = os.path.join(d, 'capability', 'normalized.jsonl')
    lines = read_lines(p)
    lines[i] = json.dumps(r, ensure_ascii=False) + '\n'
    rewrite(p, ''.join(lines))
    restamp(d, 'capability')
    code, fl, _ = gate_run(d)
    # full run with a package copy whose frozen expectation for that record names the wrong missing ID
    pc = pkg_copy(os.path.join(A.work, 'r06', 'pkg'))
    ep = os.path.join(pc, 'config', 'expected_outcomes.json')
    doc = load(ep)
    doc['outcomes'][r['rowID']][r['checker']]['hardFindings'] = gate.outcome_of(r)['hardFindings']
    os.unlink(ep)
    dump(ep, doc)
    sh(['bash', os.path.join(pc, 'maintainer', 'make_sha256sums.sh')])
    out = os.path.join(A.work, 'r06', 'out-expectation-differs')
    c2, _ = run_all(out, pkg=pc)
    rc = receipt_of(out)
    v = load(os.path.join(out, 'validation.json')) if os.path.isfile(os.path.join(out, 'validation.json')) else {}
    f2 = {x['id'] for x in v.get('checks', []) if x['status'] != 'PASS'}
    ok = unit is not None and code == 1 and {'C02.normalized.from-raw', 'X01.expected-outcomes'} <= fl \
        and c2 == 2 and rc.get('runStatus') == 'COMPLETE' and rc.get('scientificMatch') == 'FAIL' and (rc.get('finalVerify') or {}).get('exit') == 2 \
        and f2 == {'X01.expected-outcomes'}
    return ok, '%s/%s: unit diff=%s; edited record: exit=%d %s; full run: exit=%d receipt=%s/%s fails=%s' % (
        r['rowID'], r['checker'], bool(unit), code, sorted(fl), c2, rc.get('runStatus'), rc.get('scientificMatch'), sorted(f2))


# ---- D: diagnostics -------------------------------------------------------------------------------------
@test('D01', 'Creator record di S\\D diubah pada clone -> HB mismatch; T3 sama dengan kontrol; kontrol positif di D -> T3 mismatch')
def d01():
    dg = os.path.join(A.base, 'diagnostics', 'identity-outside-D')
    out = lambda f, p: load(os.path.join(dg, 'raw', f, p + '.json'))['output']
    res = load(os.path.join(dg, 'result.json'))
    hb, t3c, t3t, t3p = out('treatment-outside-D', 'HB'), out('control-unchanged', 'T3'), out('treatment-outside-D', 'T3'), out('positive-inside-D', 'T3')
    ok = res['status'] == 'PASS' and hb['creatorBinding'] == 'MISMATCH' and t3t == t3c and t3p['disclosure']['creatorBinding']['status'] == 'MISMATCH'
    return ok, 'HB=%s T3 treatment==control:%s T3 positive=%s' % (hb['creatorBinding'], t3t == t3c, t3p['disclosure']['creatorBinding']['status'])


@test('D02', 'Tool SR-00 hilang pada salinan (v0.8.1) -> HB NOT_OBTAINED; T1-T3 toolIntegrity NOT_REPORTED; raw tersimpan')
def d02():
    dg = os.path.join(A.base, 'diagnostics', 'missing-tool')
    res = load(os.path.join(dg, 'result.json'))
    with open(os.path.join(dg, 'normalized', 'treatment-missing-tool.jsonl'), encoding='utf-8') as fh:
        norm = {json.loads(l)['checker']: json.loads(l) for l in fh if l.strip()}
    raws = all(os.path.isfile(os.path.join(dg, 'raw', 'treatment-missing-tool', p + '.json')) for p in gate.PROFILES)
    t = {p: norm[p]['dimensions']['toolIntegrity']['state'] for p in gate.PROFILES}
    ok = res['status'] == 'PASS' and raws and t['HB'] == 'FAIL' and all(t[p] == 'NOT_REPORTED' for p in ('T1', 'T2', 'T3'))
    return ok, 'toolIntegrity=%s raw kept=%s' % (t, raws)


# ---- B: benchmark ---------------------------------------------------------------------------------------
def stub_bench(name, mode, reps='3', warmup='1', seed='7'):
    out = os.path.join(A.work, 'b', name)
    os.makedirs(out)
    env = dict(ENV, LWFA_BENCH_PROVIDER=os.path.join(HERE, 'tests', 'stub_provider.js'), LWFA_STUB_MODE=mode)
    code, text = sh([NODE, os.path.join(SCRIPTS, 'bench.js'), '--out', out, '--run-id', 'stub-' + name, '--reps', reps, '--warmup', warmup, '--seed', seed], env=env)
    return out, code, text


@test('B01', 'Checker berubah output setelah preflight -> benchmark FAIL saat signature berubah')
def b01():
    out, code, _ = stub_bench('b01', 'change-after-preflight')
    v = load(os.path.join(out, 'bench', 'bench_validation.json'))
    s, _ = sh([PY, os.path.join(SCRIPTS, 'bench_stats.py'), out])
    ok = code == 1 and v['status'] == 'FAILED' and v['failure']['validationStatus'] == 'SIGNATURE_MISMATCH' \
        and not os.path.exists(os.path.join(out, 'bench', 'bench_raw.csv')) and os.path.exists(os.path.join(out, 'bench', 'bench_raw.partial.csv')) and s == 1
    return ok, 'exit=%d status=%s at %s/%s; summary refused=%s' % (code, v['status'], v['failure'].get('checker'), v['failure'].get('phase'), s == 1)


@test('B02', 'Replay berisi lain dengan jumlah record sama -> validasi replay FAIL (preflight dan loop terukur)')
def b02():
    o1, c1, _ = stub_bench('b02a', 'replay-content-change')
    v1 = load(os.path.join(o1, 'bench', 'bench_validation.json'))
    o2, c2, _ = stub_bench('b02b', 'replay-wrong-at-preflight')
    v2 = load(os.path.join(o2, 'bench', 'bench_validation.json'))
    ok = c1 == 1 and v1['failure'].get('checker') == 'REPLAY' and v1['failure'].get('validationStatus') == 'SIGNATURE_MISMATCH' \
        and c2 == 1 and v2['stage'] == 'preflight' and 'capabilityReplaySignature' in v2['failure']
    return ok, 'timed: exit=%d %s; preflight: exit=%d stage=%s' % (c1, v1['failure'].get('validationStatus'), c2, v2['stage'])


def raw_mutations(text):
    rows = list(csv.DictReader(io.StringIO(text)))
    cols = list(rows[0].keys())
    m = [i for i, r in enumerate(rows) if r['phase'] == 'MEASURED']

    def emit(rs):
        buf = io.StringIO()
        w = csv.DictWriter(buf, fieldnames=cols, lineterminator='\n')
        w.writeheader()
        w.writerows(rs)
        return buf.getvalue()

    def with_field(i, **kw):
        rs = [dict(r) for r in rows]
        rs[i].update(kw)
        return emit(rs)
    return {
        'rep-missing': emit([r for k, r in enumerate(rows) if k != m[0]]),
        'rep-duplicate': emit(rows + [rows[m[0]]]),
        'foreign-checker': with_field(m[1], checker='TX'),
        'time-NaN': with_field(m[2], elapsedNs='NaN'),
        'time-negative': with_field(m[3], elapsedNs='-5', elapsedMs='-0.000005'),
        'time-zero': with_field(m[4], elapsedNs='0', elapsedMs='0.000000'),
        'ms-inconsistent': with_field(m[5], elapsedMs='999.000000'),
        'rep-out-of-range': with_field(m[6], rep='9999'),
        'signature-mismatch': with_field(m[7], resultSignature='0' * 64),
    }


@test('B03', 'Rep hilang/duplikat, checker asing, waktu NaN/negatif/nol -> validasi timing FAIL (juga di gate)')
def b03():
    env = load(os.path.join(A.base, 'bench', 'bench_env.json'))
    with open(os.path.join(A.base, 'bench', 'bench_raw.csv'), newline='', encoding='utf-8') as fh:
        text = fh.read()
    bench_stats.validate(text, env)  # the untouched raw must be accepted
    det, res = [], []
    for name, t in raw_mutations(text).items():
        try:
            bench_stats.validate(t, env)
            res.append(False)
            det.append(name + ':ACCEPTED')
        except bench_stats.RawInvalid:
            res.append(True)
    d = fixture('b03-gate')
    p = os.path.join(d, 'bench', 'bench_raw.csv')
    rewrite(p, raw_mutations(text)['rep-missing'])
    restamp(d, 'bench')
    code, f, _ = gate_run(d)
    res.append(code == 1 and 'B03.raw-valid' in f)
    return all(res), 'mutations rejected=%d/%d %s; gate exit=%d fails=%s' % (sum(res[:-1]), len(res) - 1, det, code, sorted(f))


@test('B04', 'Reps/warmup/seed tidak valid -> ditolak sebelum timing loop dan sebelum OUT dibuat')
def b04():
    det, res = [], []
    for reps, warmup, seed in (('0', '1', '7'), ('abc', '1', '7'), ('3', '-1', '7'), ('3', '1', '4294967296'), ('1.5', '1', '7')):
        out = os.path.join(A.work, 'b', 'b04-%s-%s-%s' % (reps, warmup, seed))
        os.makedirs(out)
        code, text = sh([NODE, os.path.join(SCRIPTS, 'bench.js'), '--out', out, '--run-id', 'x', '--reps', reps, '--warmup', warmup, '--seed', seed])
        res.append(code == 1 and not os.path.exists(os.path.join(out, 'bench')))
        det.append('%s/%s/%s:%s' % (reps, warmup, seed, 'rejected' if res[-1] else 'exit %d' % code))
    out = os.path.join(A.work, 'b', 'b04-run_all')
    code, _ = run_all(out, env_extra={'RUN_BENCH': '1', 'BENCH_REPS': '0'})
    res.append(code == 1 and not os.path.exists(out))
    det.append('run_all BENCH_REPS=0: exit=%d OUT created=%s' % (code, os.path.exists(out)))
    return all(res), det


@test('B05', 'Warmup dan rep terukur ada -> statistik hanya dari rep terukur; sample set lengkap')
def b05():
    out, code, _ = stub_bench('b05', 'slow-warmup', reps='5', warmup='2')
    s, _ = sh([PY, os.path.join(SCRIPTS, 'bench_stats.py'), out])
    env = load(os.path.join(out, 'bench', 'bench_env.json'))
    with open(os.path.join(out, 'bench', 'bench_raw.csv'), newline='', encoding='utf-8') as fh:
        rows = list(csv.DictReader(fh))
    meas = [r for r in rows if r['phase'] == 'MEASURED']
    warm = [r for r in rows if r['phase'] == 'WARMUP']
    e = env['expectedSamples']
    complete = len(meas) == e['measuredVerifier'] + e['measuredReplay'] and len(warm) == e['warmupVerifier'] + e['warmupReplay']
    with open(os.path.join(out, 'bench', 'bench_summary.csv'), newline='', encoding='utf-8') as fh:
        summ = [r for r in csv.DictReader(fh) if r['level'] == 'ROW']
    ok_n = all(r['n'] == '5' for r in summ)
    # independent recomputation of one ROW median from MEASURED rows only (type 7 median == ordinary median)
    row = next(r for r in summ if r['checker'] == 'T3')
    xs = sorted(int(r['elapsedNs']) for r in meas if r['rowID'] == row['id'] and r['checker'] == 'T3')
    med = xs[len(xs) // 2] if len(xs) % 2 else (xs[len(xs) // 2 - 1] + xs[len(xs) // 2]) / 2
    slow_warm = min(int(r['elapsedNs']) for r in warm if r['unit'] == 'ASSESSMENT') >= 3000000
    max_ok = all(float(r['max_ms']) < 3.0 for r in summ if r['checker'] != 'REPLAY')
    ok = code == 0 and s == 0 and complete and ok_n and abs(float(row['median_ms']) - med / 1e6) < 1e-6 and slow_warm and max_ok
    return ok, 'complete=%s n=reps:%s median recomputed=%s warmup slow (>=3 ms)=%s measured max<3 ms=%s' % (
        complete, ok_n, abs(float(row['median_ms']) - med / 1e6) < 1e-6, slow_warm, max_ok)


@test('B06', 'Ringkasan dihitung ulang dari raw yang sama -> identik (Hyndman-Fan type 7); satu digit diubah -> FAIL')
def b06():
    c1, t1 = sh([PY, os.path.join(SCRIPTS, 'bench_stats.py'), A.base, '--check'])
    d = fixture('b06')
    p = os.path.join(d, 'bench', 'bench_summary.csv')
    lines = read_lines(p)
    parts = lines[1].split(',')
    parts[4] = parts[4][:-1] + ('1' if parts[4][-1] != '1' else '2')
    lines[1] = ','.join(parts)
    rewrite(p, ''.join(lines))
    c2, t2 = sh([PY, os.path.join(SCRIPTS, 'bench_stats.py'), d, '--check'])
    restamp(d, 'bench')
    c3, f3, _ = gate_run(d)
    ok = c1 == 0 and 'recomputed identical' in t1 and c2 == 1 and c3 == 1 and 'B06.summary-recomputed' in f3
    return ok, 'base --check exit=%d; altered --check exit=%d; gate exit=%d fails=%s' % (c1, c2, c3, sorted(f3))


@test('B07', 'Bench dengan provider STUB tidak pernah diterima sebagai hasil ilmiah')
def b07():
    d = fixture('b07')
    p = os.path.join(d, 'bench', 'bench_env.json')
    env = load(p)
    env['provider']['kind'] = 'STUB'
    os.unlink(p)
    dump(p, env)
    resummarise(d)  # the summary carries the provider record (v2.1), so it is rewritten consistently
    restamp(d, 'bench')
    code, f, _ = gate_run(d)
    return code == 2 and f == {'B00.bench-provider-real'}, 'exit=%d fails=%s' % (code, sorted(f))


# ---- V: audit of harness v2.0 (LWFA_Audit_Harness_v2_20261005: A01-A04 and section 8) ---------------------
def norm_records(d, *rel):
    p = os.path.join(d, *(rel or ('capability', 'normalized.jsonl')))
    with open(p, encoding='utf-8') as fh:
        return p, [json.loads(l) for l in fh if l.strip()]


def write_records(p, recs):
    rewrite(p, ''.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) + '\n' for r in recs))


def read_csv_rows(p):
    with open(p, newline='', encoding='utf-8') as fh:
        rows = list(csv.DictReader(fh))
    return rows, list(rows[0])


def write_csv_rows(p, rows, cols):
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=cols, lineterminator='\n')
    w.writeheader()
    w.writerows(rows)
    rewrite(p, buf.getvalue())


def resummarise(d):
    """Rewrite the bench summary from the (mutated) raw with the package's own statistics, as a run would."""
    b = os.path.join(d, 'bench')
    env, val = load(os.path.join(b, 'bench_env.json')), load(os.path.join(b, 'bench_validation.json'))
    with open(os.path.join(b, 'bench_raw.csv'), newline='', encoding='utf-8') as fh:
        outs = bench_stats.summarise(fh.read(), env, bench_stats.preflight_map(val, env))
    for f, text in zip(bench_stats.FILES, outs):
        rewrite(os.path.join(b, f), text)


def mutate_bench_rows(d, match, **kw):
    p = os.path.join(d, 'bench', 'bench_raw.csv')
    rows, cols = read_csv_rows(p)
    hit = [r for r in rows if match(r)]
    for r in hit:
        r.update(kw)
    write_csv_rows(p, rows, cols)
    return len(hit)


NODE_CASES = []


def node_normalize(cases):
    """scripts/lib/normalize.js on each case, through tests/normalize_cli.js."""
    NODE_CASES.append(cases)
    p = os.path.join(A.work, 'v', 'normalize-cases-%d.json' % len(NODE_CASES))
    os.makedirs(os.path.dirname(p), exist_ok=True)
    dump(p, cases)
    code, out = sh([NODE, os.path.join(HERE, 'tests', 'normalize_cli.js'), 'cases', p])
    if code != 0:
        raise RuntimeError('normalize_cli: ' + out[-400:])
    return json.loads(out)


def twin_normalize(case):
    """The gate's independent Python twin on the same case; same result shape as node_normalize."""
    try:
        rec = gate.NORMALIZER.normalize('acceptance', case['rowID'], case['checker'], 'acceptance', case['raw'], None,
                                        'capability/raw/acceptance/%s.json' % case['checker'], '0' * 64, case['presented'])
        return {'ok': True, 'record': rec}
    except gate.T.TwinError as e:
        return {'ok': False, 'error': str(e)}


def code_of(res):
    return None if res['ok'] else res['error'].split()[0]


def base_raw(rid, checker):
    return load(os.path.join(A.base, 'capability', 'raw', rid.replace('/', '__', 1), checker + '.json'))['output']


def presented_of(rid):
    reg = load(os.path.join(HERE, 'config', 'rows.json'))
    return next(r for r in reg['rows'] if r['rowID'] == rid)['presentedDisclosurePath'] is not None


@test('V01', 'A01: dimension_states.csv hanya header / teks temuan palsu di profile_table / salinan acuan HB beku diubah -> gate FAIL')
def v01():
    res, det = [], []
    d = fixture('v01a')
    p = os.path.join(d, 'capability', 'dimension_states.csv')
    with open(p, encoding='utf-8', newline='') as fh:
        head = fh.readline()
    rewrite(p, head)
    restamp(d, 'capability')
    c, f, _ = gate_run(d)
    res.append(c == 1 and 'C05.dimension-states' in f)
    det.append('header only: exit=%d %s' % (c, sorted(f)))
    d = fixture('v01b')
    p = os.path.join(d, 'capability', 'profile_table.csv')
    rows, cols = read_csv_rows(p)
    next(x for x in rows if x['rowID'] == 'SR-01/substituted-byte')['HB_findings'] = 'binding:TEMUAN_PALSU(FAKE)'
    write_csv_rows(p, rows, cols)
    restamp(d, 'capability')
    c, f, _ = gate_run(d)
    res.append(c == 1 and f == {'C03.profile-table'})
    det.append('fake findings text: exit=%d %s' % (c, sorted(f)))
    d = fixture('v01c')
    p = os.path.join(d, 'capability', 'hb_frozen_reference.csv')
    rows, cols = read_csv_rows(p)
    rows[0]['baseline_binding'] = 'MISMATCH' if rows[0]['baseline_binding'] != 'MISMATCH' else 'MATCH'
    write_csv_rows(p, rows, cols)
    restamp(d, 'capability')
    c, f, _ = gate_run(d)
    res.append(c == 1 and 'C11.hb-frozen-recomputed' in f)
    det.append('frozen copy edited: exit=%d %s' % (c, sorted(f)))
    return all(res), '; '.join(det)


@test('V02', 'A01: raw bukan JSON (hash diperbarui) / raw ditukar antar baris / checked = -1 / record bukan turunan raw -> gate FAIL')
def v02():
    res, det = [], []
    d = fixture('v02a')
    p, recs = norm_records(d)
    r = next(x for x in recs if (x['rowID'], x['checker']) == ('SR-00/normal', 'T3'))
    raw = os.path.join(d, r['rawOutputRef'])
    rewrite(raw, 'ini bukan JSON\n')
    r['rawOutputSHA256'] = gate.sha_file(raw)
    write_records(p, recs)
    restamp(d, 'capability')
    c, f, _ = gate_run(d)
    res.append(c == 1 and 'C01.raw.envelope' in f)
    det.append('raw not JSON: exit=%d %s' % (c, sorted(f)[:5]))
    d = fixture('v02b')
    p, recs = norm_records(d)
    a = os.path.join(d, 'capability', 'raw', 'SR-00__normal', 'T3.json')
    b = os.path.join(d, 'capability', 'raw', 'SR-01__positive-control', 'T3.json')
    ta, tb = open(a, encoding='utf-8').read(), open(b, encoding='utf-8').read()
    rewrite(a, tb)
    rewrite(b, ta)
    for x in recs:
        if x['checker'] == 'T3' and x['rowID'] in ('SR-00/normal', 'SR-01/positive-control'):
            x['rawOutputSHA256'] = gate.sha_file(os.path.join(d, x['rawOutputRef']))
    write_records(p, recs)
    restamp(d, 'capability')
    c, f, _ = gate_run(d)
    res.append(c == 1 and 'C01.raw.envelope' in f)
    det.append('raw swapped between rows: exit=%d %s' % (c, sorted(f)[:5]))
    d = fixture('v02c')
    p, recs = norm_records(d)
    r = next(x for x in recs if x['checker'] == 'T3' and type(x['dimensions']['materialIntegrity'].get('checked')) is int)
    r['dimensions']['materialIntegrity']['checked'] = -1
    write_records(p, recs)
    restamp(d, 'capability')
    c, f, _ = gate_run(d)
    res.append(c == 1 and 'C02.normalized.schema' in f)
    det.append('checked=-1: exit=%d %s' % (c, sorted(f)[:5]))
    d = fixture('v02d')
    p, recs = norm_records(d)
    r = next(x for x in recs if (x['rowID'], x['checker']) == ('SR-00/normal', 'HB'))
    r['dimensions']['binding']['scope'] = 'ALL_RECORDS'  # schema-valid, not what the raw output says
    write_records(p, recs)
    restamp(d, 'capability')
    c, f, _ = gate_run(d)
    res.append(c == 1 and 'C02.normalized.from-raw' in f)
    det.append('record not derived from raw: exit=%d %s' % (c, sorted(f)[:5]))
    return all(res), '; '.join(det)


@test('V03', 'A02: signature sampel bukan signature preflight -> statistik menolak, gate FAIL; preflight ikut dipalsukan -> gate FAIL')
def v03():
    res, det = [], []
    sel = lambda r: r['rowID'] == 'SR-09/historical-control' and r['checker'] == 'T3' and r['rep'] == '0'
    d = fixture('v03a')
    n = mutate_bench_rows(d, sel, resultSignature='a' * 64, expectedSignature='a' * 64)
    try:
        resummarise(d)
        refused = False
    except bench_stats.RawInvalid:
        refused = True
    restamp(d, 'bench')
    c, f, _ = gate_run(d)
    res.append(n > 0 and refused and c == 1 and 'B03.raw-valid' in f)
    det.append('samples (%d rows): summary refused=%s; gate exit=%d %s' % (n, refused, c, sorted(f)))
    d = fixture('v03b')
    mutate_bench_rows(d, lambda r: r['rowID'] == 'SR-09/historical-control' and r['checker'] == 'T3', resultSignature='a' * 64, expectedSignature='a' * 64)
    vp = os.path.join(d, 'bench', 'bench_validation.json')
    val = load(vp)
    for e in val['preflight']:
        if (e.get('rowID'), e.get('checker')) == ('SR-09/historical-control', 'T3'):
            e['signature'] = 'a' * 64
    os.unlink(vp)
    dump(vp, val)
    resummarise(d)
    restamp(d, 'bench')
    c, f, _ = gate_run(d)
    res.append(c == 1 and 'B02.preflight-vs-capability' in f)
    det.append('preflight forged too: exit=%d %s' % (c, sorted(f)))
    return all(res), '; '.join(det)


@test('V04', 'A02: provider tidak terkunci berlabel REAL -> gate FAIL; run_all menolak LWFA_BENCH_PROVIDER sebelum OUT dibuat')
def v04():
    d = fixture('v04a')
    p = os.path.join(d, 'bench', 'bench_env.json')
    env = load(p)
    env['provider'].update(file='unlocked-provider.js', sha256='b' * 64)
    os.unlink(p)
    dump(p, env)
    resummarise(d)
    restamp(d, 'bench')
    c, f, _ = gate_run(d)
    out = os.path.join(A.work, 'v04', 'out-provider-env')
    c2, text = run_all(out, env_extra={'RUN_BENCH': '1', 'LWFA_BENCH_PROVIDER': os.path.join(HERE, 'tests', 'stub_provider.js')})
    ok = c == 1 and 'B00.bench-provider-locked' in f and c2 == 1 and 'LWFA_BENCH_PROVIDER' in text and not os.path.exists(out)
    return ok, 'unlocked provider: exit=%d %s; run_all with LWFA_BENCH_PROVIDER: exit=%d OUT created=%s' % (c, sorted(f), c2, os.path.exists(out))


@test('V05', 'A03: ringkasan benchmark identik byte-per-byte dan gate verify PASS pada setiap Python >= 3.8 yang tersedia; pembulatan half-even')
def v05():
    from fractions import Fraction as Fr
    unit = [bench_stats.f6(Fr(25, 10 ** 7)) == '0.000002', bench_stats.f6(Fr(35, 10 ** 7)) == '0.000004', bench_stats.f6(Fr(-25, 10 ** 7)) == '-0.000002',
            bench_stats.f6(Fr(1, 3)) == '0.333333', bench_stats.q7([1, 2, 3, 4], Fr(1, 4)) == Fr(7, 4), bench_stats.q7([5], Fr(1, 2)) == 5]
    seen, det = [], []
    for minor in range(8, 20):
        py = shutil.which('python3.%d' % minor)
        if not py:
            continue
        c1, _ = sh([py, os.path.join(SCRIPTS, 'bench_stats.py'), A.base, '--check'])
        c2, out = sh([py, os.path.join(SCRIPTS, 'gate.py'), 'verify', A.base])
        seen.append(c1 == 0 and c2 == 0)
        det.append('3.%d: stats=%d verify=%d' % (minor, c1, c2))
    return all(unit) and seen and all(seen), 'half-even/type-7 unit=%s; %s' % (all(unit), det or 'no python3.X on PATH')


@test('V06', 'A04: T3 creator/authority NOT_EVALUATED -> NOT_ASSESSED dengan alasan, tanpa hard finding (Node = twin Python); juga pada panggilan kit nyata tanpa identitas')
def v06():
    rid = 'SR-00/normal'
    base = base_raw(rid, 'T3')
    cr = json.loads(json.dumps(base))
    cr['disclosure']['creatorBinding'] = {'status': 'NOT_EVALUATED', 'reason': 'No block-derived creator identities supplied', 'records': []}
    cr['disclosure']['flags'] = sorted(cr['disclosure']['flags'] + ['CREATOR_BINDING_NOT_EVALUATED'])
    au = json.loads(json.dumps(base))
    au['disclosure']['authority'].update(status='NOT_EVALUATED', roleEvidence='NO_CERTIFICATE_EVIDENCE')
    au['disclosure']['flags'] = sorted(au['disclosure']['flags'] + ['AUTHORITY_NOT_EVALUATED'])
    cases = [{'id': 'creator', 'rowID': rid, 'checker': 'T3', 'raw': cr, 'presented': presented_of(rid)},
             {'id': 'authority', 'rowID': rid, 'checker': 'T3', 'raw': au, 'presented': presented_of(rid)}]
    node = node_normalize(cases)
    res, det = [], []
    for c in cases:
        n, t = node[c['id']], twin_normalize(c)
        k = 'creatorIdentity' if c['id'] == 'creator' else 'authority'
        ok = n['ok'] and t['ok'] and gate.T.strict_json(n['record']) == gate.T.strict_json(t['record']) \
            and n['record']['dimensions'][k]['state'] == 'NOT_ASSESSED' and n['record']['dimensions'][k].get('reason') \
            and not any(f['dimension'] == k for f in n['record']['hardFindings'])
        res.append(bool(ok))
        det.append('%s: node=%s twin=%s' % (c['id'], n['record']['dimensions'][k] if n['ok'] else n['error'], 'same' if n['ok'] and t['ok'] and n['record'] == t['record'] else t))
    code, out = sh([NODE, os.path.join(HERE, 'tests', 'normalize_cli.js'), 't3-no-identities', A.kit, A.hc, A.camp, rid])
    real = json.loads(out) if code == 0 else {'ok': False, 'error': out[-300:]}
    if real.get('ok'):
        t = twin_normalize({'rowID': rid, 'checker': 'T3', 'raw': real['output'], 'presented': real['presented']})
        dims = real['record']['dimensions']
        ok = {'AUTHORITY_NOT_EVALUATED', 'CREATOR_BINDING_NOT_EVALUATED'} <= set(real['output']['disclosure']['flags']) \
            and dims['creatorIdentity']['state'] == dims['authority']['state'] == 'NOT_ASSESSED' and t['ok'] \
            and gate.T.strict_json(t['record']) == gate.T.strict_json(real['record'])
        res.append(bool(ok))
        det.append('real kit call: flags=%s creator=%s authority=%s twin same=%s' % (real['output']['disclosure']['flags'], dims['creatorIdentity'],
                                                                                    dims['authority'], t['ok'] and t['record'] == real['record']))
    else:
        res.append(False)
        det.append('real kit call failed: %s' % real.get('error'))
    return all(res), '; '.join(det)


@test('V07', 'Flag T3 yang menyatakan ulang status harus cocok dua arah; HB NOT_PRESENTED hanya sah bila tidak ada disclosure yang diserahkan (Node = twin)')
def v07():
    rid = 'SR-00/normal'
    t3 = base_raw(rid, 'T3')
    mm = json.loads(json.dumps(t3))
    mm['disclosure']['creatorBinding'] = dict(mm['disclosure']['creatorBinding'], status='MISMATCH')
    dis = json.loads(json.dumps(t3))
    dis['disclosure']['flags'] = sorted(dis['disclosure']['flags'] + ['CREATOR_BINDING_NOT_EVALUATED'])
    reg = load(os.path.join(HERE, 'config', 'rows.json'))['rows']
    hb_rid = next(r['rowID'] for r in reg if r['presentedDisclosurePath'] is None and base_raw(r['rowID'], 'HB')['input'] == 'VALID'
                  and base_raw(r['rowID'], 'HB')['presentedRecordsIntegrity'] == 'NOT_PRESENTED')
    hb = base_raw(hb_rid, 'HB')
    cases = [{'id': 'flag-missing', 'rowID': rid, 'checker': 'T3', 'raw': mm, 'presented': presented_of(rid), 'want': 'NORMALIZE_FLAG_MISSING'},
             {'id': 'flag-disagrees', 'rowID': rid, 'checker': 'T3', 'raw': dis, 'presented': presented_of(rid), 'want': 'NORMALIZE_FLAG_STATUS_DISAGREE'},
             {'id': 'hb-says-not-presented-but-presented', 'rowID': hb_rid, 'checker': 'HB', 'raw': hb, 'presented': True, 'want': 'NORMALIZE_HB_PRESENTED_STATE'},
             {'id': 'hb-not-presented', 'rowID': hb_rid, 'checker': 'HB', 'raw': hb, 'presented': False, 'want': None}]
    node = node_normalize(cases + [{'id': 'presented-flag-missing', 'rowID': hb_rid, 'checker': 'HB', 'raw': hb}])
    res, det = [], []
    for c in cases:
        n, t = node[c['id']], twin_normalize(c)
        ok = code_of(n) == code_of(t) == c['want'] and (c['want'] is not None or n['record']['dimensions']['presentedRecordsIntegrity']['state'] == 'NOT_PRESENTED')
        res.append(ok)
        det.append('%s: node=%s twin=%s' % (c['id'], code_of(n), code_of(t)))
    res.append(code_of(node['presented-flag-missing']) == 'NORMALIZE_PRESENTED_FLAG_REQUIRED')
    det.append('presented flag omitted: %s' % code_of(node['presented-flag-missing']))
    return all(res), '; '.join(det)


@test('V08', 'Bagian 8: verifikasi akhir gagal setelah receipt complete -> receipt FAILED (FINAL_VERIFY_FAILED), exit 1; gate verify FAIL')
def v08():
    wrap = os.path.join(A.work, 'v08', 'python-fails-final-verify.sh')
    os.makedirs(os.path.dirname(wrap))
    with open(wrap, 'w') as fh:
        fh.write('#!/usr/bin/env bash\nif [[ "${2:-}" == "final-verify" ]]; then echo "FAIL INJECTED.final-verify simulated failure"; exit 1; fi\nexec %s "$@"\n' % PY)
    os.chmod(wrap, 0o755)
    out = os.path.join(A.work, 'v08', 'out')
    code, _ = run_all(out, env_extra={'PYTHON': wrap})
    r = receipt_of(out)
    c2, f2, _ = gate_run(out, 'verify')
    ok = code == 1 and r.get('runStatus') == 'FAILED' and r.get('stage') == 'final-verify' and str(r.get('error', '')).startswith('FINAL_VERIFY_FAILED') \
        and r.get('scientificMatch') == 'NOT_EVALUATED' and r.get('scientificMatchAtValidation') == 'PASS' and (r.get('finalVerify') or {}).get('status') == 'FAILED' \
        and c2 == 1 and 'S01.receipt.status' in f2
    return ok, 'run exit=%d receipt=%s; gate verify exit=%d %s' % (code, {k: r.get(k) for k in ('runStatus', 'stage', 'error', 'scientificMatch', 'scientificMatchAtValidation')}, c2, sorted(f2)[:4])


@test('V09', 'Bagian 8: file kit terkunci berubah saat run berjalan -> FAILED di source-lock-after, bukan COMPLETE')
def v09():
    kit = link_copy(A.kit, os.path.join(A.work, 'v09', 'kit'))
    target = os.path.join(kit, 'adapter', 'docs', 'FILE_MAP.md')
    out = os.path.join(A.work, 'v09', 'out')
    p = subprocess.Popen(['bash', os.path.join(HERE, 'run_all.sh'), kit, A.hc, A.camp, out], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=ENV)
    deadline = time.time() + 300
    while time.time() < deadline and not os.path.isdir(os.path.join(out, 'capability', 'raw')) and p.poll() is None:
        time.sleep(0.2)
    with open(target, 'rb') as fh:
        b = fh.read()
    os.unlink(target)  # hardlink copy: replace, never write through
    with open(target, 'wb') as fh:
        fh.write(b + b'\n<!-- drift during run (acceptance V09) -->\n')
    code = p.wait(timeout=1800)
    r = receipt_of(out)
    sla = load(os.path.join(out, 'source-lock-after.json')) if os.path.isfile(os.path.join(out, 'source-lock-after.json')) else {}
    probs = sla.get('problems', [])
    ok = code == 1 and r.get('runStatus') == 'FAILED' and r.get('stage') == 'source-lock-after' and sla.get('status') == 'FAIL' \
        and any(x.startswith('SOURCE_FILES_CHANGED_DURING_RUN') for x in probs) and not os.path.exists(os.path.join(out, 'validation.json'))
    return ok, 'exit=%d receipt=%s/%s problems=%s' % (code, r.get('runStatus'), r.get('stage'), [x[:90] for x in probs][:3])


@test('V10', 'Bagian 8: receipt COMPLETE tanpa catatan verifikasi akhir (run terhenti di antara complete dan final verify) -> gate verify FAIL')
def v10():
    d = fixture('v10', completed=True)
    rp = os.path.join(d, 'run-receipt.json')
    r = load(rp)
    r.pop('finalVerify', None)
    dump(rp, r)
    c, f, _ = gate_run(d, 'verify')
    return c == 1 and f == {'S01.receipt.final-verify'}, 'exit=%d fails=%s' % (c, sorted(f))


@test('V11', 'Run dari versi harness lain / paket gate berbeda dari harness yang dikunci run -> gate FAIL')
def v11():
    d = fixture('v11a')
    rp = os.path.join(d, 'run-receipt.json')
    r = load(rp)
    r['harnessVersion'] = '2.0'
    dump(rp, r)
    c1, f1, _ = gate_run(d)
    d = fixture('v11b')
    sp = os.path.join(d, 'source-lock.json')
    sl = load(sp)
    sl['harness']['sha256sumsSHA256'] = 'c' * 64
    os.unlink(sp)
    dump(sp, sl)
    c2, f2, _ = gate_run(d)
    ok = c1 == 1 and f1 == {'S01.receipt.harness-version'} and c2 == 1 and 'S02.harness-lock' in f2
    return ok, 'version 2.0: exit=%d %s; other harness locked: exit=%d %s' % (c1, sorted(f1), c2, sorted(f2)[:4])


@test('V12', 'Diagnostik: raw diubah (hash diperbarui) -> record diagnostik tidak lagi turunan raw, gate FAIL')
def v12():
    d = fixture('v12')
    rp = os.path.join(d, 'diagnostics', 'missing-tool', 'raw', 'treatment-missing-tool', 'HB.json')
    env = load(rp)
    for x in env['output']['toolResults']:
        if x['status'] == 'NOT_OBTAINED':
            x['status'] = 'HASH_MATCH'
    rewrite(rp, json.dumps(env, indent=1, ensure_ascii=False) + '\n')
    np_, recs = norm_records(d, 'diagnostics', 'missing-tool', 'normalized', 'treatment-missing-tool.jsonl')
    for x in recs:
        if x['checker'] == 'HB':
            x['rawOutputSHA256'] = gate.sha_file(rp)
    write_records(np_, recs)
    restamp(d, 'diagnostics')
    c, f, _ = gate_run(d)
    return c == 1 and 'D01.normalized-from-raw' in f, 'exit=%d fails=%s' % (c, sorted(f))


# ---- V13-V16: audit of v2.1 (R21-01 locks at the end of the run, R21-02 receipt verdict and coverage) ----------
def edit_json(p, fn):
    v = load(p)
    fn(v)
    os.unlink(p)
    dump(p, v)


A64 = 'a' * 64


@test('V13', 'R21-01: input-lock-after bertentangan (sha baris, baris duplikat, problems tidak kosong, format asing) -> structural FAIL S02.input-lock-after; '
             'aturan yang sama untuk lock Figure 1')
def v13():
    cases = {
        'row-sha': lambda v: next(x for x in v['files'] if x['path'] == 'assessments-all.csv').update(sha256=A64),
        'dup-row': lambda v: v['files'].__setitem__(5, dict(v['files'][4])),
        'problems': lambda v: v.update(problems=['INPUT_CHANGED_DURING_RUN: fixture']),
        'format': lambda v: v.update(format='LWFA_INPUT_LOCK_X'),
    }
    res, det = [], []
    for name, fn in cases.items():
        d = fixture('v13-' + name)
        edit_json(os.path.join(d, 'input-lock-after.json'), fn)
        c, f, _ = gate_run(d)
        res.append(c == 1 and f == {'S02.input-lock-after'})
        det.append('%s: exit=%d %s' % (name, c, sorted(f)))
    # Figure 1 locks (K01) use the same function; the base run has no cadence stage, so it is checked on the campaign locks
    a = load(os.path.join(A.base, 'input-lock-before.json'))
    b = json.loads(json.dumps(load(os.path.join(A.base, 'input-lock-after.json'))))
    a['pin'] = b['pin'] = None
    ok_same = gate.input_lock_problems(b, before=a, is_after=True) == [] and gate.input_lock_problems(a) == []
    b['files'][0]['sha256'] = A64
    bad_row = gate.input_lock_problems(b, before=a, is_after=True)
    res.append(ok_same and any('digest recomputed' in x for x in bad_row) and any('file rows differ' in x for x in bad_row))
    det.append('K01 function: consistent=%s contradictory=%s' % (ok_same, [x[:60] for x in bad_row]))
    return all(res), '; '.join(det)


@test('V14', 'R21-01: source-lock-after / source-lock bertentangan dengan pin, harness, atau lock awal (digest lama disalin) -> structural FAIL')
def v14():
    cases = {
        'kit-manifest': ('source-lock-after.json', lambda v: v['kit'].update(releaseManifestSHA256=A64), {'S02.source-lock-after'}),
        'hashcoc': ('source-lock-after.json', lambda v: v['hashcoc'].update(releaseFilesSHA256=A64), {'S02.source-lock-after'}),
        'count': ('source-lock-after.json', lambda v: v['sourceInventory'].update(files=v['sourceInventory']['files'] - 1), {'S02.source-lock-after'}),
        'runtime': ('source-lock-after.json', lambda v: v['runtime'].update(node='v99.0.0'), {'S02.source-lock-after'}),
        'compared-to': ('source-lock-after.json', lambda v: v['comparedTo'].update(file='other-lock.json'), {'S02.source-lock-after'}),
    }
    res, det = [], []
    for name, (fname, fn, want) in cases.items():
        d = fixture('v14-' + name)
        edit_json(os.path.join(d, fname), fn)
        c, f, _ = gate_run(d)
        res.append(c == 1 and f == want)
        det.append('%s: exit=%d %s' % (name, c, sorted(f)))
    # both locks agree with each other (comparedTo restamped) but not with the pins: the before-run lock fails its pin check
    d = fixture('v14-both-expectations')
    for fname in ('source-lock.json', 'source-lock-after.json'):
        edit_json(os.path.join(d, fname), lambda v: v['kit'].update(expectationsSHA256=A64))
    edit_json(os.path.join(d, 'source-lock-after.json'), lambda v: v['comparedTo'].update(sha256=gate.sha_file(os.path.join(d, 'source-lock.json'))))
    c, f, _ = gate_run(d)
    res.append(c == 1 and {'S02.source-lock.pins', 'S02.source-lock-after'} <= f)
    det.append('both-expectations: exit=%d %s' % (c, sorted(f)))
    return all(res), '; '.join(det)


@test('V15', 'R21-02: verdict receipt bertentangan dengan validation.json atau bertipe salah -> FAIL S01.receipt.verdict; receipt.js complete '
             'menolak gate-exit yang tidak sesuai verdict')
def v15():
    cases = {
        'fail-2-2': lambda r: (r.update(scientificMatch='FAIL', gateExit=2), r['finalVerify'].update(exit=2)),
        'bool': lambda r: (r.update(gateExit=False), r['finalVerify'].update(exit=False)),
        'string': lambda r: (r.update(gateExit='0'), r['finalVerify'].update(exit='0')),
        'pass-2': lambda r: (r.update(gateExit=2), r['finalVerify'].update(exit=2)),
    }
    res, det = [], []
    for name, fn in cases.items():
        d = fixture('v15-' + name, completed=True)
        edit_json(os.path.join(d, 'run-receipt.json'), fn)
        c, f, _ = gate_run(d, 'verify')
        res.append(c == 1 and 'S01.receipt.verdict' in f and f <= {'S01.receipt.verdict', 'S01.receipt.final-verify'})
        det.append('%s: exit=%d %s' % (name, c, sorted(f)))
    # validation.json whose overall contradicts its own structural/scientificMatch (receipt hash restamped)
    d = fixture('v15-overall', completed=True)
    vp = os.path.join(d, 'validation.json')
    edit_json(vp, lambda v: v.update(overall='FAIL'))
    edit_json(os.path.join(d, 'run-receipt.json'), lambda r: next(x for x in r['rootFiles'] if x['path'] == 'validation.json').update(sha256=gate.sha_file(vp)))
    c, f, _ = gate_run(d, 'verify')
    res.append(c == 1 and f == {'S04.validation-reproducible'})
    det.append('overall: exit=%d %s' % (c, sorted(f)))
    # producer side: receipt complete with an exit that does not belong to validation.json's verdict is refused
    d = fixture('v15-complete')
    shutil.copyfile(os.path.join(A.base, 'validation.json'), os.path.join(d, 'validation.json'))
    rc = os.path.join(SCRIPTS, 'receipt.js')
    c_bad, out_bad = sh([NODE, rc, 'complete', '--out', d, '--gate-exit', '2'])
    still = receipt_of(d).get('runStatus')
    c_ok, _ = sh([NODE, rc, 'complete', '--out', d, '--gate-exit', '0'])
    r = receipt_of(d)
    res.append(c_bad != 0 and 'GATE_EXIT_DISAGREES_WITH_VALIDATION' in out_bad and still == 'RUNNING' and c_ok == 0 and r.get('runStatus') == 'COMPLETE'
               and r.get('gateExit') == 0 and [x['path'] for x in r.get('rootFiles', [])] == gate.CONTRACT['receiptRootFiles'])
    det.append('receipt.js complete --gate-exit 2 on PASS: exit=%d status=%s; --gate-exit 0: exit=%d rootFiles=%d' % (c_bad, still, c_ok, len(r.get('rootFiles', []))))
    return all(res), '; '.join(det)


@test('V16', 'R21-02: rootFiles receipt tidak lengkap, duplikat, atau berisi tambahan; stageManifests duplikat -> FAIL')
def v16():
    cases = {
        'root-one': (lambda r: r.update(rootFiles=[x for x in r['rootFiles'] if x['path'] == 'validation.json']), {'S02.receipt.rootFiles'}),
        'root-dup': (lambda r: r['rootFiles'].append(dict(r['rootFiles'][0])), {'S02.receipt.rootFiles'}),
        'root-extra': (lambda r: r['rootFiles'].append({'path': 'run_all.log', 'sha256': A64}), {'S02.receipt.rootFiles'}),
        'stage-dup': (lambda r: r['stageManifests'].append(dict(r['stageManifests'][0])), {'S02.receipt.stageManifests'}),
    }
    res, det = [], []
    for name, (fn, want) in cases.items():
        d = fixture('v16-' + name, completed=True)
        edit_json(os.path.join(d, 'run-receipt.json'), fn)
        c, f, _ = gate_run(d, 'verify')
        res.append(c == 1 and f == want)
        det.append('%s: exit=%d %s' % (name, c, sorted(f)))
    return all(res), '; '.join(det)


def main():
    global A
    ap = argparse.ArgumentParser()
    for k in ('kit', 'hc', 'camp', 'base', 'work'):
        ap.add_argument('--' + k, required=True)
    ap.add_argument('--only', default='')
    A = ap.parse_args()
    for k in ('kit', 'hc', 'camp', 'base', 'work'):
        setattr(A, k, os.path.abspath(getattr(A, k)))
    only = set(A.only.split(',')) - {''}
    t0 = time.time()
    for t in TESTS:
        if not only or t.tid in only:
            t()
    n_fail = sum(r['status'] != 'PASS' for r in RESULTS)
    rep = {'format': 'LWFA_ACCEPTANCE_3', 'base': A.base, 'createdAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
           'seconds': round(time.time() - t0, 1), 'passed': len(RESULTS) - n_fail, 'failed': n_fail, 'tests': RESULTS}
    dump(os.path.join(A.work, 'acceptance_report.json'), rep)
    with open(os.path.join(A.work, 'acceptance_report.md'), 'w', encoding='utf-8') as fh:
        fh.write('# Laporan uji penerimaan harness v2.2\n\nRun dasar: `%s`\n\nLulus %d dari %d uji (%.0f detik).\n\n| ID | Status | Uji | Detail |\n|---|---|---|---|\n'
                 % (A.base, rep['passed'], len(RESULTS), rep['seconds']))
        for r in RESULTS:
            fh.write('| %s | %s | %s | %s |\n' % (r['id'], r['status'], r['title'], r['detail'].replace('|', '/').replace('\n', ' ')[:400]))
    print('\nACCEPTANCE: %d/%d PASS -> %s' % (rep['passed'], len(RESULTS), 'PASS' if n_fail == 0 else 'FAIL'))
    sys.exit(0 if n_fail == 0 else 1)


if __name__ == '__main__':
    main()
