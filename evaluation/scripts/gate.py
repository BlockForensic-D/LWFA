#!/usr/bin/env python3
"""FIX-01 gate (v2.2). An independent (Python) check of one run directory against the run contract,
the locked registry and the frozen expected outcomes. It never trusts that a file exists because
an earlier step "should" have written it, and it never turns a missing output into SKIPPED.

v2.1 (audit A01/A02/section 8): every mandatory output is parsed, not only hashed; every raw envelope is
parsed and bound to its (rowID, checker) path and checker version; every normalized record is validated
against the full JSON schema AND re-derived from its raw output by an independent Python twin of
normalize.js (scripts/gate_twin.py); profile_table.csv, dimension_states.csv, class_summary.json,
cumulative_union.json, the author-requirement check, the legacy CSVs, the frozen 24-pair agreement and
the identity-scope summary are re-derived and compared by key; every benchmark sample is bound to the
preflight signature of its key, every preflight signature to the capability raw output (or the
capability replay receipt), and the provider to the locked file; the source lock is re-checked after
the run, and the harness files this gate reads are compared with the lock the run used.

v2.2 (audit of v2.1, R21-01/R21-02): every lock is checked as a whole, not by its digest field alone. Input
locks (campaign and Figure 1, before and after the run): format, key set, status PASS with no problems, digest
recomputed from their own file rows, the after-run rows equal to the before-run rows, the campaign equal to
its pin. Source locks: format, key set, status, identity of every pinned file (kit release manifest and
expectations, dependency lock, HashCoC release files, source origin and baseline, pins file, this harness),
the file counts, the top-level digest recomputed from its components, and the after-run lock equal to the
before-run lock field by field except createdAt and comparedTo (comparedTo must name the before-run lock
file). The receipt verdict is bound to validation.json and to the recomputed verdict (gateExit is the
integer 0 for PASS, 2 for FAIL; finalVerify.exit the same integer), and the receipt must list exactly the
root files of config/run_contract.json receiptRootFiles, each once, with their current hashes.
Limit stated precisely: sourceInventoryDigest is a digest over 358 (scope, path, sha256) rows that the
lock does not store, so this gate checks it for form and before/after equality only; recomputing it needs
the sources themselves (preflight.js source-lock does that at the start and the end of every run).

Usage:
  python3 gate.py validate RUN_DIR       used by run_all.sh before the receipt is completed; writes RUN_DIR/validation.json
  python3 gate.py verify RUN_DIR         read-only audit of a finished run: receipt COMPLETE and its final read-only
                                         verification recorded as PASS; writes nothing
  python3 gate.py final-verify RUN_DIR   used only by run_all.sh right after `receipt complete` (the receipt does not
                                         yet carry the final-verification record); otherwise identical to verify

Exit codes: 0 = structural PASS and scientificMatch PASS; 2 = structural PASS, scientificMatch FAIL;
1 = structural FAIL (missing/corrupt/foreign output, incomplete run). Every failing check is listed.
"""
import csv, hashlib, io, json, os, sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = os.path.join(HERE, 'config')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True  # no __pycache__ in scripts/ (the source lock rejects unlisted files)
import bench_stats  # noqa: E402  (same package; recomputation for B06)
import gate_twin as T  # noqa: E402  (same package; independent Python twins of the Node producers)


def sha_file(p):
    with open(p, 'rb') as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def load(p):
    with open(p, encoding='utf-8') as fh:
        return json.load(fh)


SCHEMA = load(os.path.join(CFG, 'schema_comparison_2.json'))
STATES = list(SCHEMA['x-states'])
DIMENSIONS = SCHEMA['x-dimensions']
ADVISORY = set(SCHEMA['x-advisoryCodes'])
PROFILES = SCHEMA['x-profiles']
CONTRACT = load(os.path.join(CFG, 'run_contract.json'))
PINS = load(os.path.join(CFG, 'source-pins.json'))
HARNESS_VERSION = CONTRACT['harnessVersion']
NORMALIZER = T.Normalizer(SCHEMA)
RAW_KEYS = {'format', 'runID', 'rowID', 'checker', 'checkerVersion', 'serialization', 'execution', 'error', 'output'}
DIAG_RAW_KEYS = {'format', 'runID', 'rowID', 'checker', 'checkerVersion', 'synthetic', 'execution', 'error', 'output'}
SERIALIZATION = 'CANON_VALUE_1: object keys sorted; Map -> {$map}, Buffer -> {$bytes:{sha256,length}}, BigInt -> {$bigint}; field values otherwise unchanged'
PROVIDER_FILE = 'scripts/lib/bench_provider_real.js'
CLASSES = ('A_PACKAGE_MANIPULATION', 'B_DISCLOSURE_OMISSION', 'C_HONEST_PACKAGE_OUTSTANDING_CONCERN', 'CONTROL')


class Report:
    def __init__(self):
        self.checks = []

    def add(self, cid, kind, ok, detail=''):
        self.checks.append({'id': cid, 'kind': kind, 'status': 'PASS' if ok else 'FAIL', 'detail': str(detail)[:2000]})
        return ok

    def s(self, cid, ok, detail=''):
        return self.add(cid, 'structural', ok, detail)

    def x(self, cid, ok, detail=''):
        return self.add(cid, 'scientific', ok, detail)

    def status(self, kind):
        rel = [c for c in self.checks if c['kind'] == kind]
        if not rel:
            return 'NOT_EVALUATED'
        return 'PASS' if all(c['status'] == 'PASS' for c in rel) else 'FAIL'


def outcome_of(rec):
    """Python twin of normalize.js outcomeOf(); the expected-outcome comparison key."""
    return {
        'execution': rec['execution'],
        'dimensions': {k: rec['dimensions'][k]['state'] for k in DIMENSIONS},
        'hardFindings': sorted('|'.join([f['dimension'], f['code'], f['rawReason'] or '', '+'.join(f['subjectRefs']), '+'.join(f['missingRefs'])]) for f in rec['hardFindings']),
        'advisories': sorted('|'.join([a['code'], '+'.join(a['subjectRefs'])]) for a in rec['advisories']),
    }


def compare_outcome(rec, expected):
    """None when the record's exact outcome equals the expected one, else a short difference."""
    got = outcome_of(rec)
    if expected is None:
        return 'no expected outcome'
    diffs = [k for k in ('execution', 'dimensions', 'hardFindings', 'advisories') if got[k] != expected.get(k)]
    return None if not diffs else '; '.join('%s got=%s want=%s' % (k, got[k], expected.get(k)) for k in diffs)


def schema_problems(rec, run_id):
    """Full JSON-schema validation (config/schema_comparison_2.json) plus the semantic rules the schema
    cannot express. Booleans must be real booleans, counts non-negative integers, enums exact."""
    p = T.schema_errors(rec, SCHEMA, SCHEMA)
    if p or not isinstance(rec, dict):
        return p
    if rec['runID'] != run_id:
        p.append('runID')
    for k, d in rec['dimensions'].items():
        if d['state'] == 'NOT_ASSESSED' and not d.get('reason'):
            p.append('NOT_ASSESSED without reason: %s' % k)
    for f in rec['hardFindings']:
        if f['dimension'] not in DIMENSIONS:
            p.append('finding dimension %s' % f['dimension'])
        elif rec['dimensions'][f['dimension']]['state'] != 'FAIL':
            p.append('finding on non-FAIL dimension %s' % f['dimension'])
        if f['sourcePath'] != rec['rawOutputRef']:
            p.append('finding sourcePath')
    for k, d in rec['dimensions'].items():
        if d['state'] == 'FAIL' and not any(f['dimension'] == k for f in rec['hardFindings']):
            p.append('FAIL without finding: %s' % k)
        if 'items' in d and d.get('checked') != len(d['items']):
            p.append('checked != len(items): %s' % k)
    for a in rec['advisories']:
        if a['sourcePath'] != rec['rawOutputRef']:
            p.append('advisory sourcePath')
    if rec['hardDetected'] is not bool(rec['hardFindings']) or rec['advisoryPresent'] is not bool(rec['advisories']) \
            or rec['anyFinding'] is not (rec['hardDetected'] or rec['advisoryPresent']):
        p.append('aggregate flags inconsistent')
    if (rec['execution'] == 'OPERATIONAL_ERROR') != ('error' in rec and rec['error'] is not None):
        p.append('error present iff OPERATIONAL_ERROR')
    if rec['execution'] == 'OPERATIONAL_ERROR' and (rec['hardFindings'] or rec['advisories'] or any(d['state'] != 'OPERATIONAL_ERROR' for d in rec['dimensions'].values())):
        p.append('operational error mixed with verdicts')
    return p


def checker_versions(sl):
    """checkerVersion each profile must carry, derived from the source lock the run used (capability.js)."""
    kit = 'kit-RELEASE_SHA256:%s' % sl['kit']['releaseManifestSHA256']
    return {'T0': 'harness-SHA256SUMS:%s' % sl['harness']['sha256sumsSHA256'], 'T1': kit,
            'HB': 'hashcoc-release-files:%s' % sl['hashcoc']['releaseFilesSHA256'], 'T2': kit, 'T3': kit}


def raw_envelope_problems(env, keys, run_id, row_id, checker, version):
    p = []
    if not isinstance(env, dict) or set(env) != keys:
        return ['envelope keys %s' % (sorted(set(env) ^ keys) if isinstance(env, dict) else type(env).__name__)]
    if env['format'] != 'LWFA_RAW_OUTPUT_2' or env['runID'] != run_id or env['rowID'] != row_id or env['checker'] != checker:
        p.append('format/runID/rowID/checker not bound to this path')
    if env['checkerVersion'] != version:
        p.append('checkerVersion %s != %s' % (env['checkerVersion'], version))
    if 'serialization' in keys and env['serialization'] != SERIALIZATION:
        p.append('serialization')
    if 'synthetic' in keys and env['synthetic'] is not True:
        p.append('synthetic flag')
    if env['execution'] == 'COMPLETED':
        if env['error'] is not None or not isinstance(env['output'], dict) or not env['output']:
            p.append('COMPLETED needs error null and a non-empty output object')
    elif env['execution'] == 'OPERATIONAL_ERROR':
        if env['output'] is not None or not isinstance(env['error'], dict) or set(env['error']) != {'name', 'code', 'message'}:
            p.append('OPERATIONAL_ERROR needs output null and error {name, code, message}')
    else:
        p.append('execution %r' % env['execution'])
    return p


def parse_mandatory(path):
    """None when the file parses according to its type and is not empty; else the problem."""
    try:
        if os.path.getsize(path) == 0:
            return 'empty file'
        with open(path, encoding='utf-8', newline='') as fh:
            text = fh.read()
        if path.endswith('.jsonl'):
            lines = [l for l in text.split('\n') if l.strip()]
            if not lines:
                return 'no JSON lines'
            for l in lines:
                json.loads(l)
        elif path.endswith('.json'):
            v = json.loads(text)
            if v in ({}, [], None) and not path.endswith('replay_diffs.json'):
                return 'empty JSON value'
        elif path.endswith('.csv'):
            rows = list(csv.reader(io.StringIO(text)))
            if len(rows) < 2 or not rows[0] or any(len(r) != len(rows[0]) for r in rows[1:]):
                return 'CSV without header + rows of equal width'
        elif not text.strip():
            return 'blank text'
    except Exception as e:
        return '%s: %s' % (type(e).__name__, e)
    return None


def harness_lock_problems(sl):
    """The package this gate runs from must be the package the run was locked to (SHA256SUMS file and
    every file it lists, including config/, scripts/ and the benchmark provider)."""
    p = []
    sums = os.path.join(HERE, 'SHA256SUMS')
    if not os.path.isfile(sums):
        return ['SHA256SUMS missing'], {}
    if sha_file(sums) != (sl or {}).get('harness', {}).get('sha256sumsSHA256'):
        p.append('SHA256SUMS of this package %s != the run\'s source lock %s' % (sha_file(sums), (sl or {}).get('harness', {}).get('sha256sumsSHA256')))
    listed = {}
    with open(sums, encoding='utf-8') as fh:
        for line in fh:
            h, _, f = line.rstrip('\n').partition('  ')
            listed[f] = h
    for f, h in listed.items():
        fp = os.path.join(HERE, f)
        if not os.path.isfile(fp) or sha_file(fp) != h:
            p.append('changed: %s' % f)
    return p, listed


def inventory_digest(lock):
    """common.js inventory(): SHA-256 of JSON.stringify(rows), rows {path, bytes, sha256} in lock order."""
    try:
        files = lock['files']
        if any(not isinstance(f, dict) or set(f) != {'path', 'bytes', 'sha256'} or type(f['bytes']) is not int for f in files) \
                or len({f['path'] for f in files}) != len(files) or len(files) != lock.get('fileCount'):
            return None  # row order is the depth-first walk of common.js; the digest itself binds it
        rows = [{'path': f['path'], 'bytes': f['bytes'], 'sha256': f['sha256']} for f in files]
        return hashlib.sha256(json.dumps(rows, ensure_ascii=False, separators=(',', ':')).encode('utf-8')).hexdigest()
    except Exception:
        return None


def is_hex64(v):
    return isinstance(v, str) and len(v) == 64 and all(c in '0123456789abcdef' for c in v)


INPUT_LOCK_KEYS = {'format', 'runID', 'createdAt', 'root', 'pin', 'policy', 'status', 'problems', 'digestEncoding', 'sha256', 'fileCount', 'files'}


def input_lock_problems(lock, pin_name=None, before=None, is_after=False):
    """v2.2 (R21-01): preflight.js input-lock output checked as a whole. A copied top-level digest is not
    enough: the digest is recomputed from the lock's own rows, an after-run lock must list exactly the rows
    of the before-run lock, and the campaign lock must equal its pin."""
    if not isinstance(lock, dict):
        return ['lock missing, unreadable or of another runID']
    p = []
    if set(lock) != INPUT_LOCK_KEYS:
        p.append('keys %s' % sorted(set(lock) ^ INPUT_LOCK_KEYS))
    if lock.get('format') != 'LWFA_INPUT_LOCK_2':
        p.append('format %r' % lock.get('format'))
    if lock.get('status') != 'PASS' or lock.get('problems') != []:
        p.append('status %r with problems %r (PASS needs an empty list)' % (lock.get('status'), lock.get('problems')))
    if lock.get('pin') != pin_name:
        p.append('pin %r != %r' % (lock.get('pin'), pin_name))
    if lock.get('digestEncoding') != 'SHA256_UTF8_JSON_STRINGIFY_SORTED_FILE_ROWS':
        p.append('digestEncoding %r' % lock.get('digestEncoding'))
    files = lock.get('files')
    if not isinstance(files, list) or any(not isinstance(f, dict) or not isinstance(f.get('path'), str) or not is_hex64(f.get('sha256'))
                                          or type(f.get('bytes')) is not int or f['bytes'] < 0 for f in files):
        p.append('file rows not {path, bytes >= 0, sha256 hex}')
    dig = inventory_digest(lock)
    if dig is None or dig != lock.get('sha256'):
        p.append('digest recomputed from the %s file rows %s != declared %s (fileCount %r)' % (
            len(files) if isinstance(files, list) else '?', dig or '(rows malformed, duplicated or not fileCount)', lock.get('sha256'), lock.get('fileCount')))
    if pin_name:
        pin = PINS[pin_name]
        if lock.get('sha256') != pin['inventorySHA256'] or lock.get('fileCount') != pin['fileCount']:
            p.append('not the pinned %s inventory %s (%d files)' % (pin_name, pin['inventorySHA256'][:12], pin['fileCount']))
    if is_after:
        if not isinstance(before, dict):
            p.append('before-run lock missing')
        else:
            if lock.get('runID') != before.get('runID'):
                p.append('runID differs from the before-run lock')
            for k in ('root', 'pin', 'digestEncoding', 'sha256', 'fileCount'):
                if lock.get(k) != before.get(k):
                    p.append('%s differs from the before-run lock' % k)
            if files != before.get('files'):
                bf = before.get('files') if isinstance(before.get('files'), list) else []
                a_rows = {json.dumps(f, sort_keys=True) for f in (files if isinstance(files, list) else [])}
                b_rows = {json.dumps(f, sort_keys=True) for f in bf}
                p.append('file rows differ from the before-run lock (%d rows only after, %d only before, order or duplicates otherwise)' % (len(a_rows - b_rows), len(b_rows - a_rows)))
    return p


SOURCE_LOCK_KEYS = {'format', 'runID', 'createdAt', 'status', 'problems', 'harness', 'kit', 'hashcoc', 'vendorEquivalence', 'pins', 'runtime',
                    'sourceInventory', 'sourceInventoryDigest', 'comparedTo', 'digest'}
SOURCE_LOCK_VARYING = {'createdAt', 'comparedTo'}  # the only fields in which the after-run lock may differ, each with its own rule


def source_lock_problems(lock, before=None, before_sha=None):
    """v2.2 (R21-01): preflight.js source-lock output checked as a whole. Returns {'form', 'identity', 'vsBefore'}.
    form: format, key set, status PASS with no problems, counts, digest recomputed from its components.
    identity: every pinned file named in the lock equals config/source-pins.json and this harness package.
    vsBefore (after-run lock only): equal to the before-run lock except createdAt, comparedTo naming that file."""
    out = {'form': [], 'identity': [], 'vsBefore': []}
    if not isinstance(lock, dict):
        out['form'].append('lock missing, unreadable or of another runID')
        return out
    f, i = out['form'], out['identity']
    if set(lock) != SOURCE_LOCK_KEYS:
        f.append('keys %s' % sorted(set(lock) ^ SOURCE_LOCK_KEYS))
    if lock.get('format') != 'LWFA_SOURCE_LOCK_2':
        f.append('format %r' % lock.get('format'))
    if lock.get('status') != 'PASS' or lock.get('problems') != []:
        f.append('status %r with problems %r (PASS needs an empty list)' % (lock.get('status'), lock.get('problems')))
    try:
        h, k, hc, deps = lock['harness'], lock['kit'], lock['hashcoc'], lock['kit']['dependencies']
        tree = deps.get('nodeModulesTree') or {}
        counts = (h.get('filesVerified'), k.get('filesVerified'), hc.get('filesVerified'))
        if any(type(c) is not int or c <= 0 for c in counts) or lock['sourceInventory'].get('files') != sum(counts):
            f.append('sourceInventory.files %r != harness + kit + HashCoC files verified %r' % (lock['sourceInventory'].get('files'), counts))
        if not is_hex64(lock.get('sourceInventoryDigest')):
            f.append('sourceInventoryDigest %r' % lock.get('sourceInventoryDigest'))
        if not is_hex64(tree.get('sha256')) or type(tree.get('entries')) is not int or tree['entries'] <= 0:
            f.append('dependencies.nodeModulesTree %r' % {x: tree.get(x) for x in ('sha256', 'entries')})
        if type(deps.get('packagesVerified')) is not int or deps['packagesVerified'] <= 0:
            f.append('dependencies.packagesVerified %r' % deps.get('packagesVerified'))
        ve = lock['vendorEquivalence'].get('filesCompared')
        if type(ve) is not int or ve <= 0:
            f.append('vendorEquivalence.filesCompared %r' % ve)
        rt = lock['runtime']
        if not isinstance(rt, dict) or set(rt) != {'node', 'platform', 'arch', 'python'} or not all(isinstance(rt[x], str) and rt[x] for x in ('node', 'platform', 'arch')):
            f.append('runtime %r' % rt)
        digest = T.canon_sha({'harness': h.get('sha256sumsSHA256'), 'kit': k.get('releaseManifestSHA256'), 'hashcoc': hc.get('releaseFilesSHA256'),
                              'deps': deps.get('lockSHA256'), 'pins': lock['pins'].get('sha256')})
        if lock.get('digest') != digest:
            f.append('digest %s != recomputed from the lock\'s own components %s' % (lock.get('digest'), digest))
        sums = os.path.join(HERE, 'SHA256SUMS')
        with open(sums, encoding='utf-8') as fh:
            n_sums = sum(1 for line in fh if line.strip())
        if h.get('version') != HARNESS_VERSION or h.get('sha256sumsSHA256') != sha_file(sums) or h.get('filesVerified') != n_sums:
            i.append('harness %r != this package (version %s, SHA256SUMS %s, %d files)' % (h, HARNESS_VERSION, sha_file(sums)[:12], n_sums))
        for field, pin in (('releaseManifestSHA256', 'releaseManifestSHA256'), ('expectationsSHA256', 'expectationsSHA256')):
            if k.get(field) != PINS['kit'][pin]:
                i.append('kit.%s %s != pin' % (field, k.get(field)))
        if deps.get('lockSHA256') != PINS['kit']['dependencyLockSHA256'] or deps.get('fabricShim') != PINS['kit']['fabricShimVersion']:
            i.append('kit dependency lock %s / fabric-shim %s != pins' % (deps.get('lockSHA256'), deps.get('fabricShim')))
        for field in ('releaseFilesSHA256', 'sourceOriginSHA256', 'baselineSHA256'):
            if hc.get(field) != PINS['hashcoc'][field]:
                i.append('hashcoc.%s %s != pin' % (field, hc.get(field)))
        if lock['pins'] != {'file': 'config/source-pins.json', 'sha256': sha_file(os.path.join(CFG, 'source-pins.json'))}:
            i.append('pins %r != config/source-pins.json of this package' % lock['pins'])
    except (KeyError, TypeError, AttributeError) as e:
        f.append('malformed: %s: %s' % (type(e).__name__, e))
    if before is None:
        if lock.get('comparedTo') is not None:
            f.append('before-run lock carries comparedTo')
    else:
        if lock.get('comparedTo') != {'file': 'source-lock.json', 'sha256': before_sha} or not before_sha:
            out['vsBefore'].append('comparedTo %r is not the before-run lock file (sha256 %s)' % (lock.get('comparedTo'), before_sha))
        if not isinstance(before, dict):
            out['vsBefore'].append('before-run lock missing')
        else:
            diff = sorted(x for x in SOURCE_LOCK_KEYS - SOURCE_LOCK_VARYING if lock.get(x) != before.get(x))
            if diff:
                out['vsBefore'].append('differs from the before-run lock in %s' % diff)
    return out


def list_files(root):
    out = []
    for dp, dn, fn in os.walk(root):
        for d in dn:
            if os.path.islink(os.path.join(dp, d)):
                out.append(('SYMLINK', os.path.relpath(os.path.join(dp, d), root)))
        for f in fn:
            full = os.path.join(dp, f)
            out.append(('SYMLINK' if os.path.islink(full) else 'FILE', os.path.relpath(full, root).replace(os.sep, '/')))
    return out


def read_csv(path):
    with open(path, newline='', encoding='utf-8') as fh:
        return list(csv.DictReader(fh))


def gate(run_dir, mode):
    R = Report()
    run_dir = os.path.abspath(run_dir)
    P = lambda *a: os.path.join(run_dir, *a)
    # ---- receipt -----------------------------------------------------------------------------------
    try:
        receipt = load(P('run-receipt.json'))
        ok = receipt.get('format') == 'LWFA_RUN_RECEIPT_2' and receipt.get('runID') and isinstance(receipt.get('requestedStages'), dict)
    except Exception as e:  # missing or unreadable
        R.s('S01.receipt', False, 'run-receipt.json missing or unreadable: %s' % e)
        return R, None, {}
    if not R.s('S01.receipt', ok, 'format/runID/requestedStages'):
        return R, None, {}
    run_id = receipt['runID']
    want_status = 'RUNNING' if mode == 'validate' else 'COMPLETE'
    R.s('S01.receipt.status', receipt.get('runStatus') == want_status, 'runStatus=%s (required %s for %s)' % (receipt.get('runStatus'), want_status, mode))
    R.s('S01.receipt.harness-version', receipt.get('harnessVersion') == HARNESS_VERSION,
        'run harnessVersion=%s, this gate=%s (verify a run with the package version that produced it)' % (receipt.get('harnessVersion'), HARNESS_VERSION))
    fv = receipt.get('finalVerify')
    if mode == 'verify':  # COMPLETE counts only once run_all.sh recorded that its own read-only re-verification agreed
        # v2.2 (R21-02): exact record, integer exits (a boolean or string never equals an exit code here)
        R.s('S01.receipt.final-verify', isinstance(fv, dict) and set(fv) == {'status', 'exit', 'at'} and fv.get('status') == 'PASS'
            and type(fv.get('exit')) is int and type(receipt.get('gateExit')) is int and fv.get('exit') == receipt.get('gateExit'),
            'final read-only verification recorded in the receipt: %s, gateExit %r (missing = run stopped between complete and final verify)' % (fv, receipt.get('gateExit')))
    elif mode == 'final-verify':
        R.s('S01.receipt.final-verify', fv is None, 'final verification not yet recorded (run_all.sh records it after this check)')
    requested = receipt['requestedStages']
    stages = {}

    # ---- root files and locks ------------------------------------------------------------------------
    def jroot(name):
        try:
            v = load(P(name))
            return v if v.get('runID') == run_id else None
        except Exception:
            return None
    for f in CONTRACT['rootFiles'] + (CONTRACT['rootFilesAfterComplete'] if mode != 'validate' else []):
        R.s('S02.root.' + f, os.path.isfile(P(f)) and not os.path.islink(P(f)), 'mandatory root file')
    if mode == 'validate':
        R.s('S02.root.validation.json-absent', not os.path.exists(P('validation.json')), 'validation.json must not exist before validation')
    sl, ib, ia = jroot('source-lock.json'), jroot('input-lock-before.json'), jroot('input-lock-after.json')
    sla = jroot('source-lock-after.json')
    # v2.2 (R21-01): each lock is checked as a whole (form, recomputed digest, pinned identities), and each
    # after-run lock against its before-run lock, so that a digest copied over contradictory metadata is refused.
    slp = source_lock_problems(sl)
    R.s('S02.source-lock', not slp['form'], 'source-lock.json: format, keys, status PASS without problems, counts, digest recomputed: %s' % slp['form'][:4])
    R.s('S02.source-lock.pins', not slp['identity'], 'pinned identities in source-lock.json == config/source-pins.json and this harness package: %s' % slp['identity'][:4])
    hl, harness_listed = harness_lock_problems(sl)
    R.s('S02.harness-lock', not hl, 'this gate\'s package == the harness locked by the run: %s' % hl[:5])
    sl_sha = sha_file(P('source-lock.json')) if os.path.isfile(P('source-lock.json')) and not os.path.islink(P('source-lock.json')) else None
    slap = source_lock_problems(sla, before=sl if sl is not None else {}, before_sha=sl_sha)
    slap_all = slap['form'] + slap['identity'] + slap['vsBefore']
    R.s('S02.source-lock-after', not slap_all,
        'source lock re-checked after the run: well formed, pinned identities, digest recomputed, equal to the before-run lock except createdAt '
        'and comparedTo (== source-lock.json): %s' % slap_all[:4])
    ibp = input_lock_problems(ib, 'campaign')
    R.s('S02.input-lock-before', not ibp, 'before-run lock: well formed, digest recomputed from its file rows, equal to the pinned campaign: %s' % ibp[:4])
    iap = input_lock_problems(ia, 'campaign', before=ib, is_after=True)
    R.s('S02.input-lock-after', not iap, 'after-run lock: well formed, digest recomputed from its file rows, pinned campaign, rows identical to the before-run lock: %s' % iap[:4])
    rows_sha = sha_file(os.path.join(CFG, 'rows.json'))
    R.s('S02.registry-snapshot', os.path.isfile(P('registry-snapshot.json')) and sha_file(P('registry-snapshot.json')) == rows_sha, 'registry snapshot byte-identical to config/rows.json')
    registry = load(os.path.join(CFG, 'rows.json'))
    rows = registry['rows']
    row_ids = [r['rowID'] for r in rows]
    R.s('S02.registry.unique', len(set(row_ids)) == len(row_ids) == registry.get('expectedRowCount'), 'registry rowIDs unique and count == expectedRowCount')
    reg_by_id = {r['rowID']: r for r in rows}

    if mode != 'validate':
        # v2.2 (R21-02): the receipt must cover exactly the contract's root files and requested stages, each once
        want_rf = CONTRACT['receiptRootFiles']
        rfl = receipt.get('rootFiles')
        rf_ok = isinstance(rfl, list) and all(isinstance(x, dict) and set(x) == {'path', 'sha256'} for x in rfl)
        paths = [x['path'] for x in rfl] if rf_ok else []
        rf_ok = rf_ok and len(paths) == len(set(paths)) and set(paths) == set(want_rf)
        changed = [x['path'] for x in rfl if not (os.path.isfile(P(x['path'])) and not os.path.islink(P(x['path'])) and sha_file(P(x['path'])) == x['sha256'])] if rf_ok else []
        R.s('S02.receipt.rootFiles', rf_ok and not changed,
            'receipt rootFiles must list exactly %s, each once (listed: %s); changed since COMPLETE: %s' % (want_rf, paths if rf_ok else rfl, changed))
        sml = receipt.get('stageManifests')
        sm_ok = isinstance(sml, list) and all(isinstance(x, dict) and set(x) == {'stage', 'sha256'} for x in sml)
        stages_listed = [x['stage'] for x in sml] if sm_ok else []
        sm_ok = sm_ok and len(stages_listed) == len(set(stages_listed)) and set(stages_listed) == {s for s in CONTRACT['stages'] if requested.get(s)}
        R.s('S02.receipt.stageManifests', sm_ok and all(os.path.isfile(P(x['stage'], 'stage-manifest.json')) and sha_file(P(x['stage'], 'stage-manifest.json')) == x['sha256'] for x in sml),
            'receipt stageManifests: each requested stage exactly once (listed: %s), manifests unchanged since COMPLETE' % stages_listed)

    # ---- stage directories ------------------------------------------------------------------------------
    for stage, spec in CONTRACT['stages'].items():
        d = P(stage)
        if not requested.get(stage):
            stages[stage] = 'NOT_REQUESTED'
            R.s('S03.%s.not-requested-absent' % stage, not os.path.exists(d), 'stage not requested before the run; its directory must not exist')
            continue
        stages[stage] = 'REQUESTED'
        if not R.s('S03.%s.dir' % stage, os.path.isdir(d) and not os.path.islink(d), 'requested stage directory'):
            continue
        try:
            man = load(os.path.join(d, 'stage-manifest.json'))
        except Exception as e:
            R.s('S03.%s.manifest' % stage, False, 'stage-manifest.json missing/unreadable: %s' % e)
            continue
        R.s('S03.%s.manifest.runID' % stage, man.get('runID') == run_id and man.get('stage') == stage, 'manifest runID/stage')
        listed = {f['path']: f for f in man.get('files', [])}
        on_disk = list_files(d)
        links = [p for t, p in on_disk if t == 'SYMLINK']
        disk = {p for t, p in on_disk if t == 'FILE'} - {'stage-manifest.json'}
        R.s('S03.%s.no-symlinks' % stage, not links, links)
        R.s('S03.%s.files-match-manifest' % stage, disk == set(listed), 'unlisted=%s missing=%s' % (sorted(disk - set(listed))[:5], sorted(set(listed) - disk)[:5]))
        bad = [p for p in sorted(disk & set(listed)) if sha_file(os.path.join(d, p)) != listed[p]['sha256']]
        R.s('S03.%s.sha256' % stage, not bad, 'changed after manifest: %s' % bad[:5])
        missing = [f for f in spec['mandatoryFiles'] if f not in listed or not os.path.isfile(os.path.join(d, f))]
        R.s('S03.%s.mandatory' % stage, not missing, 'missing mandatory: %s' % missing)
        if stage != 'diagnostics':  # diagnostics also keeps its synthetic work copies; every other stage holds contract files only
            pattern = ('raw/', 'archived/') if stage == 'capability' else ()
            unknown = sorted(p for p in disk if p not in spec['mandatoryFiles'] and not p.startswith(pattern or ('\0',)))
            R.s('S03.%s.known-files' % stage, not unknown, 'files outside the run contract: %s' % unknown[:5])
    if not requested.get('capability') or not requested.get('diagnostics'):
        R.s('S03.mandatory-stages-requested', False, 'capability and diagnostics are mandatory in every run')

    # every mandatory output parses according to its type and is not empty (a file with a valid hash is not a result by itself)
    bad = []
    for stage, spec in CONTRACT['stages'].items():
        if stages.get(stage) == 'REQUESTED':
            for f in spec['mandatoryFiles']:
                if os.path.isfile(P(stage, f)):
                    pr = parse_mandatory(P(stage, f))
                    if pr:
                        bad.append('%s/%s: %s' % (stage, f, pr))
    R.s('S05.mandatory-content', not bad, bad[:5])

    expected = load(os.path.join(CFG, 'expected_outcomes.json'))
    if stages.get('capability') == 'REQUESTED' and os.path.isdir(P('capability')):
        check_capability(R, P, run_id, rows, reg_by_id, expected, sl, ib)
    if stages.get('diagnostics') == 'REQUESTED' and os.path.isdir(P('diagnostics')):
        check_diagnostics(R, P, run_id, expected, reg_by_id)
    if stages.get('bench') == 'REQUESTED' and os.path.isdir(P('bench')):
        check_bench(R, P, run_id, receipt, rows, sl, ib, harness_listed)
    if stages.get('cadence') == 'REQUESTED' and os.path.isdir(P('cadence')):
        check_cadence(R, P, run_id)

    if mode != 'validate':
        # Mode-specific checks (receipt state, validation.json presence, receipt hashes) differ by design;
        # every other check must have the same id set and the same status as when the run was validated.
        def shared(checks):
            return {c['id']: c['status'] for c in checks if c['id'] not in MODE_SPECIFIC and not c['id'].startswith(('S02.receipt.', 'S04.'))}
        stored = None
        try:
            stored = load(P('validation.json'))
            mine = shared(R.checks)
            same = stored.get('runID') == run_id and stored.get('mode') == 'validate' and shared(stored.get('checks', [])) == mine \
                and stored.get('structural') == 'PASS' and stored.get('scientificMatch') == R.status('scientific') \
                and stored.get('overall') == ('PASS' if stored.get('scientificMatch') == 'PASS' else 'FAIL')
            detail = 'stored validation.json equals this re-validation' if same else 'differs: %s (stored structural/scientificMatch/overall %s/%s/%s)' % (sorted(
                k for k in set(mine) | set(shared(stored.get('checks', []))) if mine.get(k) != shared(stored.get('checks', [])).get(k))[:8],
                stored.get('structural'), stored.get('scientificMatch'), stored.get('overall'))
        except Exception as e:
            same, detail = False, 'validation.json unreadable: %s' % e
        R.s('S04.validation-reproducible', same, detail)
        # v2.2 (R21-02): the receipt verdict is the verdict of validation.json and of this recomputation
        vp = receipt_verdict_problems(receipt, stored, R.status('scientific'))
        R.s('S01.receipt.verdict', not vp, 'receipt scientificMatch/gateExit == validation.json == recomputed (PASS -> 0, FAIL -> 2): %s' % vp)
    return R, run_id, stages


MODE_SPECIFIC = {'S01.receipt.status', 'S01.receipt.final-verify', 'S01.receipt.verdict', 'S02.root.validation.json-absent', 'S02.root.validation.json'}
EXIT_OF = {'PASS': 0, 'FAIL': 2}  # run_all.sh exit for a COMPLETE run; 1 is never the exit of a COMPLETE run


def receipt_verdict_problems(receipt, stored, recomputed):
    """v2.2 (R21-02): receipt.scientificMatch and gateExit bound to validation.json and to the recomputed verdict."""
    p = []
    sm, ge = receipt.get('scientificMatch'), receipt.get('gateExit')
    if sm not in EXIT_OF:
        p.append('receipt scientificMatch %r is not PASS or FAIL' % (sm,))
    if type(ge) is not int or ge not in EXIT_OF.values():
        p.append('receipt gateExit %r is not the integer 0 or 2' % (ge,))
    elif sm in EXIT_OF and ge != EXIT_OF[sm]:
        p.append('receipt gateExit %d does not belong to scientificMatch %s' % (ge, sm))
    if not isinstance(stored, dict) or stored.get('scientificMatch') != sm:
        p.append('receipt scientificMatch %r != validation.json %r' % (sm, stored.get('scientificMatch') if isinstance(stored, dict) else None))
    if recomputed != sm:
        p.append('receipt scientificMatch %r != recomputed %r' % (sm, recomputed))
    return p


def check_capability(R, P, run_id, rows, reg_by_id, expected, sl, ib):
    cap = lambda *a: P('capability', *a)
    row_key = lambda rid: rid.replace('/', '__', 1)
    raw_ref = lambda rid, c: 'capability/raw/%s/%s.json' % (row_key(rid), c)
    versions = checker_versions(sl) if sl else {}
    # raw output set, and every raw envelope parsed and bound to its path (A01)
    want_raw = {'raw/%s/%s.json' % (row_key(r['rowID']), c) for r in rows for c in PROFILES}
    have_raw = {p for t, p in list_files(cap()) if p.startswith('raw/')}
    R.s('C01.raw.exact-set', have_raw == want_raw, 'missing=%d extra=%d' % (len(want_raw - have_raw), len(have_raw - want_raw)))
    want_arch = {'archived/%s.json' % row_key(r['rowID']) for r in rows}
    have_arch = {p for t, p in list_files(cap()) if p.startswith('archived/')}
    R.s('C01.archived.exact-set', have_arch == want_arch, 'archived assessment copies: missing=%d extra=%d' % (len(want_arch - have_arch), len(have_arch - want_arch)))
    envs, bad = {}, []
    for r in rows:
        for c in PROFILES:
            path = P(raw_ref(r['rowID'], c))
            try:
                env = load(path)
            except Exception as e:
                bad.append('%s: unreadable (%s)' % (raw_ref(r['rowID'], c), type(e).__name__))
                continue
            pr = raw_envelope_problems(env, RAW_KEYS, run_id, r['rowID'], c, versions.get(c))
            if pr:
                bad.append('%s: %s' % (raw_ref(r['rowID'], c), pr))
            else:
                envs[(r['rowID'], c)] = env
    R.s('C01.raw.envelope', not bad and len(envs) == len(rows) * len(PROFILES), '%d/%d envelopes valid; %s' % (len(envs), len(rows) * len(PROFILES), bad[:3]))
    # normalized
    recs, problems = [], []
    try:
        with open(cap('normalized.jsonl'), encoding='utf-8') as fh:
            for i, line in enumerate(fh, 1):
                if line.strip():
                    recs.append(json.loads(line))
    except Exception as e:
        R.s('C02.normalized.parse', False, e)
        return
    R.s('C02.normalized.parse', bool(recs), '%d records' % len(recs))
    for r in recs:
        pr = schema_problems(r, run_id)
        if pr:
            problems.append('%s/%s: %s' % (r.get('rowID') if isinstance(r, dict) else '?', r.get('checker') if isinstance(r, dict) else '?', pr[:3]))
    R.s('C02.normalized.schema', not problems, problems[:5])
    if problems:
        return  # nothing below can be trusted on records that violate the contract
    keys = [(r['rowID'], r['checker']) for r in recs]
    want = {(rid, c) for rid in reg_by_id for c in PROFILES}
    R.s('C02.normalized.unique', len(keys) == len(set(keys)), 'duplicate (rowID, checker) keys: %d' % (len(keys) - len(set(keys))))
    R.s('C02.normalized.keyset', set(keys) == want, 'missing=%s extra=%s' % (sorted(want - set(keys))[:3], sorted(set(keys) - want)[:3]))
    raw_bad = [r['rawOutputRef'] for r in recs if r['rawOutputRef'] != raw_ref(r['rowID'], r['checker']) or not os.path.isfile(P(r['rawOutputRef']))
               or sha_file(P(r['rawOutputRef'])) != r['rawOutputSHA256']]
    R.s('C02.normalized.raw-refs', not raw_bad, 'raw ref must be capability/raw/<rowKey>/<checker>.json with the file\'s SHA-256: %s' % raw_bad[:3])
    ver_bad = [k for k, r in zip(keys, recs) if r['checkerVersion'] != versions.get(r['checker'])]
    R.s('C02.normalized.checker-version', not ver_bad, 'checkerVersion derived from the source lock: %s' % ver_bad[:3])
    by = {(r['rowID'], r['checker']): r for r in recs}
    if set(keys) != want or len(keys) != len(set(keys)):
        return  # tables below cannot be trusted without the exact key set
    # every normalized record re-derived from its raw output by the Python twin of normalize.js (A01)
    deriv = []
    for k, r in sorted(by.items()):
        env = envs.get(k)
        if env is None:
            deriv.append('%s/%s: no valid raw envelope' % k)
            continue
        try:
            mine = NORMALIZER.normalize(run_id, k[0], k[1], env['checkerVersion'], env['output'], env['error'], r['rawOutputRef'], r['rawOutputSHA256'],
                                        reg_by_id[k[0]]['presentedDisclosurePath'] is not None)
        except T.TwinError as e:
            deriv.append('%s/%s: raw output cannot be normalised (%s)' % (k[0], k[1], e))
            continue
        if T.strict_json(mine) != T.strict_json(r):
            fields = sorted(f for f in set(mine) | set(r) if T.strict_json(mine.get(f)) != T.strict_json(r.get(f)))
            deriv.append('%s/%s: differs in %s' % (k[0], k[1], fields))
    R.s('C02.normalized.from-raw', not deriv, '%d/%d records re-derived identically from raw; %s' % (len(by) - len(deriv), len(by), deriv[:3]))
    # profile table: header exact, key-based, every cell (flags AND finding/advisory text) reconstructed (A01)
    try:
        table = read_csv(cap('profile_table.csv'))
        with open(cap('profile_table.csv'), encoding='utf-8', newline='') as fh:
            header = next(csv.reader(fh))
        tkeys = [t['rowID'] for t in table]
        ok = header == T.PROFILE_TABLE_COLUMNS and len(tkeys) == len(set(tkeys)) and set(tkeys) == set(reg_by_id)
        diffs = []
        for t in table if ok else []:
            mine = T.profile_table_row(reg_by_id[t['rowID']], by, PROFILES)
            diffs += ['%s.%s' % (t['rowID'], c) for c in T.PROFILE_TABLE_COLUMNS if t[c] != mine[c]]
        R.s('C03.profile-table', ok and not diffs, 'header/key set ok=%s; cells differing from normalized.jsonl: %s' % (ok, diffs[:5]))
    except Exception as e:
        R.s('C03.profile-table', False, e)
    # dimension_states.csv: exact key set rows x profiles x dimensions, every value from normalized.jsonl (A01)
    try:
        ds = read_csv(cap('dimension_states.csv'))
        with open(cap('dimension_states.csv'), encoding='utf-8', newline='') as fh:
            header = next(csv.reader(fh))
        dkeys = [(d['rowID'], d['checker'], d['dimension']) for d in ds]
        want_d = {(rid, c, dim) for rid in reg_by_id for c in PROFILES for dim in DIMENSIONS}
        ok = header == T.DIMENSION_STATES_COLUMNS and len(dkeys) == len(set(dkeys)) and set(dkeys) == want_d
        diffs = [] if not ok else ['%s/%s/%s' % k for k, d in zip(dkeys, ds) if T.dimension_state_cells(by[k[:2]], k[2]) != dict(d)]
        R.s('C05.dimension-states', ok and not diffs, '%d records (want %d unique), header ok=%s; values differing: %s' % (len(ds), len(want_d), header == T.DIMENSION_STATES_COLUMNS, diffs[:5]))
    except Exception as e:
        R.s('C05.dimension-states', False, e)
    # class summary recomputed
    try:
        cs = load(cap('class_summary.json'))
        mine = {}
        for cls in CLASSES:
            ids = [r['rowID'] for r in rows if r['defectClass'] == cls]
            mine[cls] = {'n': len(ids), 'hard': {p: sum(by[(i, p)]['hardDetected'] for i in ids) for p in PROFILES},
                         'advisory': {'T3': sum(by[(i, 'T3')]['advisoryPresent'] for i in ids)}, 'any': {'T3': sum(by[(i, 'T3')]['anyFinding'] for i in ids)},
                         'operationalErrors': sum(any(by[(i, p)]['execution'] != 'COMPLETED' for p in PROFILES) for i in ids)}
        ctl = [{'rowID': r['rowID'], 'advisories': [a['code'] for a in by[(r['rowID'], 'T3')]['advisories']]} for r in rows
               if r['defectClass'] == 'CONTROL' and by[(r['rowID'], 'T3')]['advisoryPresent']]
        ok = cs.get('format') == 'LWFA_CLASS_SUMMARY_2' and cs.get('runID') == run_id and cs.get('rows') == len(rows) and set(cs.get('classes', {})) == set(CLASSES) \
            and all(cs['classes'][c] == v for c, v in mine.items()) and [{k: x.get(k) for k in ('rowID', 'advisories')} for x in cs.get('controlsWithAdvisory', [])] == ctl
        R.s('C04.class-summary', ok, 'class_summary.json recomputed from normalized.jsonl')
        exp = expected['classCounts']['classes']
        diff = [c for c, v in exp.items() if mine[c]['n'] != v['n'] or mine[c]['any']['T3'] != v['anyT3'] or any(mine[c]['hard'][p] != n for p, n in v['hard'].items())]
        R.x('X02.class-counts', not diff, 'differ from expected (guide §2.2): %s' % diff)
    except Exception as e:
        R.s('C04.class-summary', False, e)
    # cumulative_union.json recomputed (diagnostic, but a mandatory output)
    try:
        cu = load(cap('cumulative_union.json'))
        order = [('T0', 'hard'), ('T1', 'hard'), ('HB', 'hard'), ('T2', 'hard'), ('T3', 'hard'), ('T3', 'any')]
        flag = lambda rid, pk: by[(rid, pk[0])]['anyFinding' if pk[1] == 'any' else 'hardDetected']
        want_cu = {c: {'n': sum(r['defectClass'] == c for r in rows),
                       'union': [sum(any(flag(r['rowID'], o) for o in order[:i + 1]) for r in rows if r['defectClass'] == c) for i in range(len(order))]} for c in CLASSES}
        ok = cu.get('format') == 'LWFA_CUMULATIVE_UNION_1' and cu.get('runID') == run_id and cu.get('order') == ['%s_%s' % o for o in order] \
            and cu.get('classes') == want_cu and 'Bukan profil tunggal' in cu.get('warning', '')
        R.s('C06.cumulative-union', ok, 'cumulative_union.json recomputed from normalized.jsonl (diagnostic label kept)')
    except Exception as e:
        R.s('C06.cumulative-union', False, e)
    R.s('C07.obligation-matrix', os.path.isfile(cap('obligation_matrix.csv')) and sha_file(cap('obligation_matrix.csv')) == sha_file(os.path.join(CFG, 'obligation_matrix.csv')),
        'obligation_matrix.csv byte-identical to config/obligation_matrix.csv')
    # exact expected outcomes (R02, R06)
    mism = []
    for (rid, c), r in sorted(by.items()):
        d = compare_outcome(r, expected['outcomes'].get(rid, {}).get(c))
        if d:
            mism.append('%s/%s: %s' % (rid, c, d))
    R.x('X01.expected-outcomes', not mism, '%d mismatches %s' % (len(mism), mism[:3]))
    op_err = sorted('%s/%s' % (r['rowID'], r['checker']) for r in recs if r['execution'] != 'COMPLETED')
    R.x('X08.no-operational-errors', not op_err, 'records with execution != COMPLETED: %d %s' % (len(op_err), op_err[:5]))
    # the campaign contract requires T3 to assess creator identity and authority on every row (A04): NOT_ASSESSED there = incomplete evaluation
    na = ['%s:%s' % (rid, k) for rid in reg_by_id for k in ('creatorIdentity', 'authority', 'disclosureCoverage')
          if by[(rid, 'T3')]['dimensions'][k]['state'] not in ('PASS', 'FAIL')]
    R.x('X12.t3-obligations-assessed', not na, 'T3 creatorIdentity/authority/disclosureCoverage not assessed (evaluation incomplete): %s' % na[:5])
    # controls (R05)
    ca = expected['controlAdvisories']['rows']
    bad = []
    for r in rows:
        if r['defectClass'] != 'CONTROL':
            continue
        t3 = by[(r['rowID'], 'T3')]
        codes = sorted(a['code'] for a in t3['advisories'])
        if any(by[(r['rowID'], p)]['hardFindings'] for p in PROFILES) or codes != sorted(ca.get(r['rowID'], [])):
            bad.append(r['rowID'])
    R.x('X03.control-advisories', not bad, 'controls with unexpected findings/advisories: %s' % bad)
    # replay (G06): receipt bound to this run's raw T3 outputs
    try:
        diffs = load(cap('replay_diffs.json'))
        rr = load(cap('replay_receipt.json'))
        per = {p['rowID']: p for p in rr.get('perRow', [])}
        bound = len(per) == len(rr.get('perRow', [])) and set(per) == set(reg_by_id) and all(
            (rid, 'T3') in envs and T.canon_sha(envs[(rid, 'T3')]['output']) == per[rid]['t3CanonicalSHA256']
            and per[rid]['identical'] is (per[rid]['t3CanonicalSHA256'] == per[rid]['archivedCanonicalSHA256']) for rid in per)
        # the archived side is bound to the pinned campaign: byte copy == its input-lock row, canonical hash recomputed
        locked = {f.get('path'): f.get('sha256') for f in (ib or {}).get('files', []) if isinstance(f, dict)}
        arch_bad = []
        for r in rows:
            cp = cap('archived', row_key(r['rowID']) + '.json')
            if not os.path.isfile(cp) or os.path.islink(cp) or sha_file(cp) != locked.get(r['archivedAssessmentPath']) or r['rowID'] not in per \
                    or T.canon_sha(load(cp)) != per[r['rowID']]['archivedCanonicalSHA256']:
                arch_bad.append(r['rowID'])
        bound = bound and not arch_bad
        snaps_ok = sorted((s['snapshotPath'], s['caseID']) for s in rr.get('snapshots', [])) == sorted({(r['snapshotPath'], r['requestRef']['caseID']) for r in rows}) \
            and all(isinstance(s.get('replaySignature'), str) and len(s['replaySignature']) == 64 for s in rr.get('snapshots', []))
        R.s('C08.replay-receipt-bound', rr.get('format') == 'LWFA_REPLAY_RECEIPT_2' and rr.get('runID') == run_id and bound and snaps_ok and isinstance(diffs, list)
            and rr.get('reproduced') == sum(p['identical'] for p in per.values()) and len(diffs) == rr.get('rows', 0) - rr.get('reproduced', 0),
            'replay receipt: t3CanonicalSHA256 == canonical SHA-256 of this run\'s raw T3 output; archivedCanonicalSHA256 == canonical SHA-256 of '
            'capability/archived/<row>.json whose bytes equal the pinned campaign file (input lock); snapshots == registry; counts consistent. '
            'archived not bound: %s' % arch_bad[:5])
        ok = diffs == [] and rr.get('runID') == run_id and rr.get('rows') == len(rows) and rr.get('reproduced') == len(rows) \
            and set(per) == set(reg_by_id) and all(p['identical'] and p['t3CanonicalSHA256'] == p['archivedCanonicalSHA256'] for p in per.values())
        R.x('X05.replay-37-canonical', ok, 'replay_diffs=%d reproduced=%s/%d' % (len(diffs) if isinstance(diffs, list) else -1, rr.get('reproduced'), len(rows)))
    except Exception as e:
        R.x('X05.replay-37-canonical', False, e)
    # author requirements: re-evaluated by the Python twin of assertions.js on this run's raw T3 outputs
    try:
        rq = load(cap('requirements_check.json'))
        req_doc = load(os.path.join(CFG, 'requirements.json'))
        n_req = len(req_doc['requirements'])
        mine = T.evaluate_requirements(req_doc, {rid: envs[(rid, 'T3')]['output'] for rid in reg_by_id if (rid, 'T3') in envs})
        stored = rq.get('results', [])
        same = len(stored) == len(mine) and all((a['rowID'], a['checker'], a['source'], a.get('macro'), a['checks'], a['status'], a['nFailures'])
                                                == (b.get('rowID'), b.get('checker'), b.get('source'), b.get('macro'), b.get('checks'), b.get('status'), len(b.get('failures', [])))
                                                for a, b in zip(mine, stored))
        R.s('C09.requirements-recomputed', same and rq.get('runID') == run_id and rq.get('total') == len(stored) and rq.get('passed') == sum(b.get('status') == 'PASS' for b in stored)
            and rq.get('failed') == len(stored) - rq.get('passed', -1), 'requirements_check.json == re-evaluation of config/requirements.json on raw T3 outputs')
        R.x('X04.author-requirements', rq.get('runID') == run_id and rq.get('total') == n_req and rq.get('failed') == 0 and rq.get('passed') == n_req
            and sum(a['status'] == 'PASS' for a in mine) == n_req and rq.get('requirementsSHA256') == sha_file(os.path.join(CFG, 'requirements.json')),
            '%s/%s passed (gate re-evaluation: %d)' % (rq.get('passed'), n_req, sum(a['status'] == 'PASS' for a in mine)))
    except Exception as e:
        R.s('C09.requirements-recomputed', False, '%s: %s' % (type(e).__name__, e))
    check_compat(R, P, run_id, rows, by)
    check_hb_frozen(R, P, run_id, envs, reg_by_id)


LEGACY = os.path.join(HERE, 'reference', 'legacy_ladder')


def legacy_compare(ours, ref):
    """capability.js cmpCsv: key scenario/assessment, every column except ms_* equal as text."""
    key = lambda x: x['scenario'] + '/' + x['assessment']
    drop = lambda x: {k: v for k, v in x.items() if not k.startswith('ms_')}
    A, B = {key(x): drop(x) for x in ref}, {key(x): drop(x) for x in ours}
    problems = ['DUPLICATE_KEYS'] if len(A) != len(ref) or len(B) != len(ours) else []
    for k in sorted(set(A) | set(B)):
        if k not in A or k not in B:
            problems.append('%s: only in %s' % (k, 'legacy' if k in A else 'new'))
            continue
        problems += ['%s.%s' % (k, c) for c in sorted(set(A[k]) | set(B[k])) if A[k].get(c) != B[k].get(c)]
    return problems


def check_compat(R, P, run_id, rows, by):
    try:
        identical = {p['rowID']: p['identical'] for p in load(P('capability', 'replay_receipt.json')).get('perRow', [])}
        cc = load(P('capability', 'compat', 'compat_check.json'))
        e1 = read_csv(P('capability', 'compat', 'rq2_tier_ablation_offline_replay.csv'))
        hb = read_csv(P('capability', 'compat', 'hashcoc_vs_tiers.csv'))
        rid = lambda x: x['scenario'] + '/' + x['assessment']
        flags = []
        for x in e1:
            r = rid(x)
            want = {'T0': by[(r, 'T0')]['hardDetected'], 'T1': by[(r, 'T1')]['hardDetected'], 'T2': by[(r, 'T2')]['hardDetected'],
                    'T3_hard': by[(r, 'T3')]['hardDetected'], 'T3': by[(r, 'T3')]['anyFinding']}
            want['T3_reproduces_archive'] = identical.get(r)
            flags += ['rq2 %s.%s' % (r, c) for c, v in want.items() if not isinstance(v, bool) or x[c] != str(int(v))]
        for x in hb:
            r = rid(x)
            want = {'T0': by[(r, 'T0')]['hardDetected'], 'T1': by[(r, 'T1')]['hardDetected'], 'B': by[(r, 'HB')]['hardDetected'],
                    'T2': by[(r, 'T2')]['hardDetected'], 'T3_hard': by[(r, 'T3')]['hardDetected'], 'T3': by[(r, 'T3')]['anyFinding']}
            flags += ['hb %s.%s' % (r, c) for c, v in want.items() if x[c] != str(int(v))]
        mine = {'rq2_tier_ablation_offline_replay.csv': legacy_compare(e1, read_csv(os.path.join(LEGACY, 'rq2_tier_ablation_offline_replay.csv'))),
                'hashcoc_vs_tiers.csv': legacy_compare(hb, read_csv(os.path.join(LEGACY, 'hashcoc_vs_tiers.csv')))}
        stored = {c.get('file'): c for c in cc.get('checks', [])}
        consistent = cc.get('runID') == run_id and set(stored) == set(mine) and all(
            stored[f]['status'] == ('FAIL' if mine[f] else 'PASS') and stored[f].get('legacySHA256') == sha_file(os.path.join(LEGACY, f)) for f in mine)
        R.s('C10.compat-consistent', consistent and not flags and len(e1) == len(hb) == len(rows),
            'legacy CSV flags == normalized hardDetected/anyFinding and T3_reproduces_archive == replay receipt (%s); compat_check.json == gate comparison' % flags[:3])
        R.x('X06.legacy-compat', not mine['rq2_tier_ablation_offline_replay.csv'] and not mine['hashcoc_vs_tiers.csv'],
            'gate comparison with reference/legacy_ladder (ms_* excluded): %s' % {f: p[:3] for f, p in mine.items()})
    except Exception as e:
        R.s('C10.compat-consistent', False, '%s: %s' % (type(e).__name__, e))


def check_hb_frozen(R, P, run_id, envs, reg_by_id):
    try:
        hb = load(P('capability', 'hb_vs_frozen_comparison.json'))
        ref = P('capability', 'hb_frozen_reference.csv')
        frozen = read_csv(ref)
        status = lambda rs: '|'.join(T.js_str(x.get('status', T.UNDEF)) for x in rs) if isinstance(rs, list) and rs else 'NOT_ASSESSED'
        problems = []
        for f in frozen:
            rid = f['id'].replace('__', '/', 1)
            if (rid, 'HB') not in envs or (rid, 'T3') not in envs:
                problems.append(rid + ': not in registry')
                continue
            b, p = envs[(rid, 'HB')]['output'], envs[(rid, 'T3')]['output']
            pa, pc = p['packageAssessment'], p['presentedDisclosureCheck']
            ob = b['obligations']
            ours = {'baseline_binding': b['binding'], 'baseline_blob_statuses': status(b.get('materialResults')), 'baseline_creator': b['creatorBinding'],
                    'baseline_context': ob['basisContextCompleteness'], 'baseline_history': ob['presentedHistoryCompleteness'],
                    'pcc_binding': pa['binding'], 'pcc_context': pa['context'], 'pcc_blob_statuses': status(pa.get('materialResults')),
                    'pcc_flags': T.js_join(p['disclosure']['flags'], '|'), 'pcc_presented_coverage': pc.get('coverageStatus') or pc.get('status'),
                    'pcc_missing_record_ids': T.js_join(list((pa.get('contextFailure') or {}).get('missing') or []) + list(pc.get('missingRecordIDs') or []), '|')}
            problems += ['%s.%s: frozen=%s new=%s' % (rid, k, f.get(k), T.js_str(v)) for k, v in ours.items() if T.js_str(v) != f.get(k)]
        pin = PINS['hashcoc']['frozenComparisonSHA256']
        R.s('C11.hb-frozen-recomputed', hb.get('runID') == run_id and sha_file(ref) == pin and hb.get('frozenSHA256') == pin and hb.get('pairs') == len(frozen)
            and hb.get('problems') == problems and hb.get('status') == ('FAIL' if problems else 'PASS'),
            'frozen copy == pinned HashCoC comparison.csv; hb_vs_frozen_comparison.json == gate re-derivation from raw HB/T3')
        R.x('X07.hb-frozen-24', not problems and len(frozen) == 24, 'gate re-derivation: %d pairs, problems %s' % (len(frozen), problems[:3]))
    except Exception as e:
        R.s('C11.hb-frozen-recomputed', False, '%s: %s' % (type(e).__name__, e))


def check_diagnostics(R, P, run_id, expected, reg_by_id):
    dg = lambda *a: P('diagnostics', *a)
    out = lambda *a: load(dg(*a))['output']
    # every diagnostic normalized record re-derived from its raw envelope (A01)
    bad, n = [], 0
    for dname, labels in (('identity-outside-D', ('control-unchanged', 'treatment-outside-D', 'positive-inside-D')),
                          ('missing-tool', ('control-copy', 'treatment-missing-tool'))):
        for label in labels:
            try:
                with open(dg(dname, 'normalized', label + '.jsonl'), encoding='utf-8') as fh:
                    recs = [json.loads(l) for l in fh if l.strip()]
            except Exception as e:
                bad.append('%s/%s: %s' % (dname, label, e))
                continue
            for r in recs:
                n += 1
                try:
                    ref = 'diagnostics/%s/raw/%s/%s.json' % (dname, label, r.get('checker'))
                    env = load(P(ref))
                    parent = r['rowID'].split('#')[0]
                    pr = schema_problems(r, run_id) + raw_envelope_problems(env, DIAG_RAW_KEYS, run_id, '%s#%s' % (parent, label), r['checker'], 'diagnostic')
                    if r['rawOutputRef'] != ref or r['rawOutputSHA256'] != sha_file(P(ref)) or parent not in reg_by_id or r['rowID'] != '%s#%s' % (parent, label):
                        pr.append('raw ref/sha/rowID')
                    if not pr:
                        mine = NORMALIZER.normalize(run_id, r['rowID'], r['checker'], 'diagnostic', env['output'], env['error'], ref, r['rawOutputSHA256'],
                                                    reg_by_id[parent]['presentedDisclosurePath'] is not None)
                        if T.strict_json(mine) != T.strict_json(r):
                            pr.append('differs from re-derivation')
                    if pr:
                        bad.append('%s/%s/%s: %s' % (dname, label, r.get('checker'), pr[:3]))
                except Exception as e:
                    bad.append('%s/%s/%s: %s: %s' % (dname, label, r.get('checker'), type(e).__name__, e))
    R.s('D01.normalized-from-raw', not bad and n == 3 * 2 + 2 * 5, '%d diagnostic records; %s' % (n, bad[:3]))
    try:
        s = load(dg('summary.json'))
        R.s('D00.summary', s.get('runID') == run_id, 'diagnostics summary runID')
        isc = load(dg('identity-scope', 'summary.json'))
        rows_is = read_csv(dg('identity-scope', 'identity_scope.csv'))
        detail = read_csv(dg('identity-scope', 'identity_scope_detail.csv'))
        legacy = read_csv(os.path.join(LEGACY, 'identity_scope.csv'))
        key = lambda r: r['scenario'] + '/' + r['assessment']
        L = {key(r): r for r in legacy}
        leg = ['%s: missing in legacy' % key(r) if key(r) not in L else '%s.%s' % (key(r), c) for r in rows_is for c in (L.get(key(r)) or {'-': None})
               if key(r) not in L or r.get(c) != L[key(r)][c]]
        if len(L) != len(rows_is):
            leg.append('row count differs from legacy')
        pairs = {d['snapshotKey'] + '|' + i for d in detail if d['outsideD'] for i in d['outsideD'].split('|')}
        case_recs = {d['rowID'].split('/')[0] + '|' + i for d in detail if d['outsideD'] for i in d['outsideD'].split('|')}
        mine = {'assessments': len(rows_is), 'P_subset_D': sum(r['P_subset_D'] == '1' for r in rows_is), 'D_equals_required': sum(r['D_equals_required'] == '1' for r in rows_is),
                'T3_creatorBound': sum(r['T3_creatorBinding'] == 'BOUND' for r in rows_is), 'withRecordsOutsideD': sum(int(r['S_not_in_D']) > 0 for r in rows_is),
                'occurrencesOutsideD': sum(int(r['S_not_in_D']) for r in rows_is), 'uniqueSnapshotRecordPairsOutsideD': len(pairs), 'uniqueCaseRecordsOutsideD': len(case_recs)}
        consistent = all(isc.get(k) == v for k, v in mine.items()) and isc.get('runID') == run_id and isc.get('legacyCompat', {}).get('status') == ('FAIL' if leg else 'PASS') \
            and [d['rowID'] for d in detail] == [key(r) for r in rows_is] and all(int(r['S_not_in_D']) == (len(d['outsideD'].split('|')) if d['outsideD'] else 0) for r, d in zip(rows_is, detail))
        R.s('C12.identity-scope-recomputed', consistent, 'identity-scope/summary.json == recomputation from identity_scope.csv and identity_scope_detail.csv')
        want = expected['identityScope']['values']
        R.x('X09.identity-scope', all(mine.get(k) == v for k, v in want.items()) and not leg, {'recomputed': {k: mine.get(k) for k in want}, 'legacy': leg[:3]})
        r1 = load(dg('identity-outside-D', 'result.json'))
        ctl, trt = (lambda f: out('identity-outside-D', 'raw', f, 'HB.json')), (lambda f: out('identity-outside-D', 'raw', f, 'T3.json'))
        hb_t, t3_c, t3_t, t3_p = ctl('treatment-outside-D'), trt('control-unchanged'), trt('treatment-outside-D'), trt('positive-inside-D')
        ok = r1.get('status') == 'PASS' and r1.get('runID') == run_id and hb_t['creatorBinding'] == 'MISMATCH' and hb_t.get('reason') == 'RECORD_ACTOR_CREATOR_MISMATCH' \
            and t3_t == t3_c and t3_c['disclosure']['creatorBinding']['status'] == 'BOUND' and t3_p['disclosure']['creatorBinding']['status'] == 'MISMATCH' \
            and ctl('control-unchanged')['creatorBinding'] == 'BOUND'
        R.x('X10.D01-identity-outside-D', ok, 'HB treatment=%s/%s; T3 treatment==control: %s; T3 positive=%s' % (hb_t['creatorBinding'], hb_t.get('reason'), t3_t == t3_c, t3_p['disclosure']['creatorBinding']['status']))
        r2 = load(dg('missing-tool', 'result.json'))
        man = load(dg('missing-tool', 'manifest.json'))
        hb = out('missing-tool', 'raw', 'treatment-missing-tool', 'HB.json')
        t3 = out('missing-tool', 'raw', 'treatment-missing-tool', 'T3.json')
        pa = t3['packageAssessment']
        tool = [t for t in hb['toolResults'] if t['relativePath'] == man['removed']['relativePath']]
        with open(dg('missing-tool', 'normalized', 'treatment-missing-tool.jsonl'), encoding='utf-8') as fh:
            norm = {json.loads(l)['checker']: json.loads(l) for l in fh if l.strip()}
        ok = r2.get('status') == 'PASS' and r2.get('runID') == run_id and hb['input'] == 'VALID' and len(tool) == 1 and tool[0]['status'] == 'NOT_OBTAINED' \
            and pa['binding'] == 'MATCH' and pa['context'] == 'SATISFIED' and len(pa['materialResults']) == 7 and all(m['status'] == 'HASH_MATCH' for m in pa['materialResults']) \
            and t3['disclosure']['flags'] == [] and t3['procedure']['status'] == 'NOT_RUN' \
            and all(norm[p]['dimensions']['toolIntegrity']['state'] == 'NOT_REPORTED' and not norm[p]['hardDetected'] for p in ('T1', 'T2', 'T3')) \
            and norm['HB']['dimensions']['toolIntegrity']['state'] == 'FAIL'
        R.x('X11.D02-missing-tool', ok, 'HB tool=%s; T3 binding=%s context=%s flags=%s; T1-T3 toolIntegrity=%s' % (
            tool[0]['status'] if tool else None, pa['binding'], pa['context'], t3['disclosure']['flags'], [norm[p]['dimensions']['toolIntegrity']['state'] for p in ('T1', 'T2', 'T3')]))
    except Exception as e:
        R.s('D00.diagnostics-readable', False, '%s: %s' % (type(e).__name__, e))


def check_bench(R, P, run_id, receipt, rows, sl, ib, listed):
    b = lambda *a: P('bench', *a)
    try:
        env = load(b('bench_env.json'))
        val = load(b('bench_validation.json'))
    except Exception as e:
        R.s('B00.bench-files', False, e)
        return
    R.s('B00.bench-validation', val.get('runID') == run_id and val.get('status') == 'PASS' and val.get('format') == 'LWFA_BENCH_VALIDATION_2', 'bench_validation.json status %s' % val.get('status'))
    bp = receipt.get('bench') or {}
    R.s('B00.bench-params', env.get('runID') == run_id and (env.get('reps'), env.get('warmup'), env.get('seed')) == (bp.get('reps'), bp.get('warmup'), bp.get('seed')),
        'bench_env params == params requested before the run')
    units_ok = [(u['rowID'], u['snapshotKey']) for u in env['units']['rows']] == [(r['rowID'], r['snapshotKey']) for r in rows] \
        and env['units']['profiles'] == PROFILES and sorted(env['units']['snapshots']) == sorted({r['snapshotKey'] for r in rows})
    R.x('B00.bench-provider-real', env.get('provider', {}).get('kind') == 'REAL', 'provider=%s (a STUB provider is never a scientific result)' % env.get('provider', {}).get('kind'))
    prov = env.get('provider', {})
    pf = os.path.join(HERE, PROVIDER_FILE)
    R.s('B00.bench-provider-locked', prov.get('file') == PROVIDER_FILE and prov.get('override') is False and os.path.isfile(pf)
        and prov.get('sha256') == listed.get(PROVIDER_FILE) == sha_file(pf),
        'provider file=%s override=%s sha256 == SHA256SUMS entry of %s (the label REAL alone is not enough)' % (prov.get('file'), prov.get('override'), PROVIDER_FILE))
    R.s('B00.bench-units', units_ok, 'bench units == registry rows x profiles; snapshots == registry snapshots')
    locks = env.get('locks') or {}
    R.s('B00.bench-locks', bool(sl) and bool(ib) and locks.get('sourceLockDigest') == sl.get('digest') and locks.get('inputLockSHA256') == ib.get('sha256')
        and locks.get('expectedOutcomesSHA256') == sha_file(os.path.join(CFG, 'expected_outcomes.json')) and locks.get('registrySHA256') == sha_file(os.path.join(CFG, 'rows.json'))
        and env.get('harnessVersion') == HARNESS_VERSION and env.get('format') == 'LWFA_BENCH_ENV_2',
        'bench ran under this run\'s source/input lock, registry, expected outcomes and harness version')
    e = env.get('expectedSamples') or {}
    nu, npf, ns = len(rows), len(PROFILES), len({r['snapshotKey'] for r in rows})
    counts_ok = e == {'measuredVerifier': nu * npf * env['reps'], 'measuredReplay': ns * env['reps'], 'warmupVerifier': nu * npf * env['warmup'], 'warmupReplay': ns * env['warmup']} \
        and val.get('samples') == {'measured': e['measuredVerifier'] + e['measuredReplay'], 'warmup': e['warmupVerifier'] + e['warmupReplay']} \
        and val.get('allCallsValidated') == sum(e.values()) and val.get('stage') == 'complete'
    R.s('B04.bench-counts', counts_ok, 'expected samples, validated samples and calls consistent across bench_env and bench_validation')
    # preflight: exact key set, each checker signature == canonical projection of this run's capability raw output, each replay == capability replay receipt (A02)
    try:
        pre = bench_stats.preflight_map(val, env)
        R.s('B01.preflight-keyset', True, '%d preflight keys (rows x profiles + snapshots)' % len(pre))
    except Exception as ex:
        R.s('B01.preflight-keyset', False, ex)
        return
    try:
        rr = load(P('capability', 'replay_receipt.json'))
        rsig = {(s['snapshotPath'], s['caseID']): s['replaySignature'] for s in rr['snapshots']}
        snap_of = {r['snapshotKey']: (r['snapshotPath'], r['requestRef']['caseID']) for r in rows}
        bad = []
        for (k, c), sig in sorted(pre.items()):
            if c == 'REPLAY':
                if rsig.get(snap_of.get(k)) != sig:
                    bad.append('%s REPLAY' % k)
                continue
            out = load(P('capability', 'raw', k.replace('/', '__', 1), c + '.json'))['output']
            if T.projection_signature(out, c) != sig:
                bad.append('%s %s' % (k, c))
        R.s('B02.preflight-vs-capability', not bad, 'preflight signatures not equal to the capability raw projection / replay receipt: %s' % bad[:5])
    except Exception as ex:
        R.s('B02.preflight-vs-capability', False, '%s: %s' % (type(ex).__name__, ex))
    try:
        with open(b('bench_raw.csv'), newline='', encoding='utf-8') as fh:
            measured, warm = bench_stats.validate(fh.read(), env, pre)
        n = nu * npf * env['reps'] + ns * env['reps']
        R.s('B03.raw-valid', len(measured) == n, 'measured=%d expected=%d (warmup %d excluded); every sample bound to its preflight signature' % (len(measured), n, len(warm)))
    except Exception as ex:
        R.s('B03.raw-valid', False, ex)
        return
    try:
        diffs = bench_stats.run(P(''), check=True)
        s = load(b('bench_summary.json'))
        R.s('B06.summary-recomputed', not diffs and s.get('runID') == run_id and s.get('numericPolicy') == bench_stats.NUMERIC_POLICY and s.get('format') == bench_stats.SUMMARY_FORMAT,
            'recomputed summary differs: %s (numericPolicy %s)' % (diffs, (s.get('numericPolicy') or {}).get('id')))
    except Exception as ex:
        R.s('B06.summary-recomputed', False, ex)


def check_cadence(R, P, run_id):
    try:
        rows = read_csv(P('cadence', 'figure1_block_cadence.csv'))
        a, b = load(P('cadence', 'figure1-input-lock-before.json')), load(P('cadence', 'figure1-input-lock-after.json'))
        with open(P('cadence', 'summary.txt'), encoding='utf-8') as fh:
            lines = fh.read().splitlines()
        iv = sorted(float(r['impliedBlockIntervalS']) for r in rows)
        med = iv[len(iv) // 2] if len(iv) % 2 else (iv[len(iv) // 2 - 1] + iv[len(iv) // 2]) / 2
        head = ['write runs %d' % len(rows), 'implied block interval s: median %.2f, range %.2f-%.2f' % (med, iv[0], iv[-1])]
        # v2.2: the Figure 1 input locks are checked like the campaign locks (rows recomputed, after == before)
        lp = input_lock_problems(a) + ['after: %s' % x for x in input_lock_problems(b, before=a, is_after=True)]
        R.s('K01.cadence', len(rows) > 0 and a.get('runID') == run_id and b.get('runID') == run_id and not lp
            and lines[:2] == head and sum(l.startswith('pearson r(') for l in lines) == 3,
            '%d cadence rows; summary.txt head == recomputation from the CSV; Figure 1 input locks well formed, digests recomputed, unchanged: %s' % (len(rows), lp[:3]))
    except Exception as e:
        R.s('K01.cadence', False, e)


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ('validate', 'verify', 'final-verify'):
        sys.exit(__doc__)
    mode, run_dir = sys.argv[1], sys.argv[2]
    R, run_id, stages = gate(run_dir, mode)
    structural, scientific = R.status('structural'), R.status('scientific')
    if structural != 'PASS':
        scientific = scientific if scientific == 'FAIL' else 'NOT_EVALUATED'
    overall = 'PASS' if structural == 'PASS' and scientific == 'PASS' else 'FAIL'
    result = {'format': 'LWFA_VALIDATION_2', 'runID': run_id, 'mode': mode, 'structural': structural, 'scientificMatch': scientific,
              'overall': overall, 'stages': stages, 'checks': [c for c in R.checks if c['id'] != 'S01.receipt.status']}
    for c in R.checks:
        if c['status'] != 'PASS':
            print('FAIL %-34s %s' % (c['id'], c['detail']))
    print('gate %s: structural=%s scientificMatch=%s stages=%s -> OVERALL: %s' % (mode, structural, scientific, stages, overall))
    if mode == 'validate' and run_id is not None:
        with open(os.path.join(run_dir, 'validation.json'), 'x', encoding='utf-8') as fh:
            json.dump(result, fh, indent=1, ensure_ascii=False)
            fh.write('\n')
    sys.exit(0 if overall == 'PASS' else 1 if structural != 'PASS' else 2)


if __name__ == '__main__':
    main()
