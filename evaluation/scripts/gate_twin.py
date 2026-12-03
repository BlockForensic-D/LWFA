#!/usr/bin/env python3
"""Python twins used by gate.py (v2.1, audit A01/A02).

Independent Python re-implementations of the parts of the Node harness whose output the gate must
re-derive instead of trusting a stored file:
  - canonical JSON and SHA-256 signatures      (scripts/lib/common.js canonValue + JSON.stringify)
  - benchmark semantic projection              (scripts/lib/project.js)
  - normalisation to LWFA_COMPARISON_2         (scripts/lib/normalize.js)
  - author-assertion evaluator                 (scripts/lib/assertions.js)
  - profile_table / dimension_states text      (scripts/capability.js)
  - a JSON-Schema interpreter for exactly the keywords used by config/schema_comparison_2.json;
    a schema that uses any other validation keyword is refused, never silently half-checked.
Two implementations in two languages must agree on every record; a change to one without the other
is a gate failure by design. JavaScript semantics that matter are reproduced explicitly
(undefined vs null, truthiness, String(), default sort order, property order of integer-like keys).
"""
import decimal, hashlib, json, re


class TwinError(Exception):
    """The Node code would have thrown (or the input is outside what it can produce)."""


class _Undefined:
    def __repr__(self):
        return 'undefined'

    def __bool__(self):
        return False


UNDEF = _Undefined()

# ---- JavaScript value semantics ------------------------------------------------------------------------
_INDEX = re.compile(r'^(0|[1-9][0-9]*)$')


def u16(s):
    """Sort key giving JavaScript's default string order (UTF-16 code units)."""
    return s.encode('utf-16-be', 'surrogatepass')


def g(o, k):
    """Optional chaining o?.k (also JavaScript property access that yields undefined)."""
    if isinstance(o, dict):
        return o.get(k, UNDEF)
    if isinstance(o, list):
        if k == 'length':
            return len(o)
        return o[int(k)] if _INDEX.match(k) and int(k) < len(o) else UNDEF
    if isinstance(o, str) and k == 'length':
        return len(o)
    return UNDEF


def gs(o, k):
    """Strict o.k: JavaScript throws a TypeError on undefined/null."""
    if o is None or o is UNDEF:
        raise TwinError('TypeError: cannot read %r of %r' % (k, o))
    return g(o, k)


def truthy(v):
    if v is None or v is UNDEF or v is False:
        return False
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return v == v and v != 0
    if isinstance(v, str):
        return v != ''
    return True


def num_str(x):
    """ECMAScript Number::toString for a finite number."""
    if isinstance(x, bool):
        raise TwinError('boolean is not a number')
    if isinstance(x, int):
        return str(x)
    if x != x or x in (float('inf'), float('-inf')):
        raise TwinError('non-finite number')
    if x == 0:
        return '0'
    t = decimal.Decimal(repr(abs(x))).normalize().as_tuple()
    d = ''.join(map(str, t.digits))
    k, n = len(d), t.exponent + len(d)
    if k <= n <= 21:
        s = d + '0' * (n - k)
    elif 0 < n <= 21:
        s = d[:n] + '.' + d[n:]
    elif -6 < n <= 0:
        s = '0.' + '0' * (-n) + d
    else:
        e = n - 1
        s = (d if k == 1 else d[0] + '.' + d[1:]) + 'e' + ('+' if e >= 0 else '-') + str(abs(e))
    return ('-' if x < 0 else '') + s


def js_str(v):
    """String(v) / template-literal conversion."""
    if v is UNDEF:
        return 'undefined'
    if v is None:
        return 'null'
    if v is True:
        return 'true'
    if v is False:
        return 'false'
    if isinstance(v, (int, float)):
        return num_str(v)
    if isinstance(v, str):
        return v
    if isinstance(v, list):
        return js_join(v, ',')
    return '[object Object]'


def js_join(xs, sep):
    """Array.prototype.join: null and undefined elements become ''."""
    return sep.join('' if x is None or x is UNDEF else js_str(x) for x in xs)


def sorted_unique(a):
    """[...new Set(a)].sort(): first occurrence kept, default (string) sort, undefined last."""
    seen, out = set(), []
    for x in a:
        key = (type(x).__name__, json.dumps(x, sort_keys=True) if isinstance(x, (dict, list)) else x if x is not UNDEF else 'UNDEF')
        if key not in seen:
            seen.add(key)
            out.append(x)
    return sorted([x for x in out if x is not UNDEF], key=lambda x: u16(js_str(x))) + [x for x in out if x is UNDEF]


def clean(v):
    """What JSON.stringify keeps: undefined properties dropped, undefined array elements -> null."""
    if isinstance(v, dict):
        return {k: clean(x) for k, x in v.items() if x is not UNDEF}
    if isinstance(v, list):
        return [None if x is UNDEF else clean(x) for x in v]
    return v


def strict_json(v):
    """Type-exact comparison key (true != 1, 1 != "1")."""
    return json.dumps(v, sort_keys=True, ensure_ascii=False, separators=(',', ':'))


# ---- canonical JSON (common.js canon / canonSha on values read back from JSON) -------------------------
def _key_order(keys):
    idx = sorted((k for k in keys if _INDEX.match(k) and int(k) < 2 ** 32 - 1), key=int)
    return idx + sorted((k for k in keys if not (_INDEX.match(k) and int(k) < 2 ** 32 - 1)), key=u16)


def canon(v):
    """JSON.stringify(canonValue(v)) for a value that came from JSON: keys sorted (then JavaScript puts
    integer-like keys first, in numeric order), arrays in order, undefined -> null, no whitespace."""
    if v is None or v is UNDEF:
        return 'null'
    if v is True:
        return 'true'
    if v is False:
        return 'false'
    if isinstance(v, (int, float)):
        return num_str(v)
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False)
    if isinstance(v, list):
        return '[' + ','.join(canon(x) for x in v) + ']'
    if isinstance(v, dict):
        return '{' + ','.join(json.dumps(k, ensure_ascii=False) + ':' + canon(v[k]) for k in _key_order([k for k in v if v[k] is not UNDEF])) + '}'
    raise TwinError('canon: unsupported %s' % type(v).__name__)


def canon_sha(v):
    return hashlib.sha256(canon(v).encode('utf-8')).hexdigest()


# project.js EXCLUDED_FIELDS (top-level, non-semantic byte buffers kept by the core verifier).
EXCLUDED_FIELDS = {'T0': [], 'T1': ['blobBytes', 'toolBytes'], 'HB': [], 'T2': ['blobBytes', 'toolBytes'], 'T3': []}


def projection_signature(output, profile):
    if profile not in EXCLUDED_FIELDS:
        raise TwinError('unknown profile ' + profile)
    if not isinstance(output, dict):
        raise TwinError('output is not an object')
    return canon_sha({k: v for k, v in output.items() if k not in EXCLUDED_FIELDS[profile]})


# ---- normalize.js twin ----------------------------------------------------------------------------------
class Normalizer:
    UNRESOLVED = {'OPEN', 'ANSWERED'}
    RESTATE_FLAGS = {'ACTOR_CREATOR_MISMATCH': ('creatorIdentity', 'MISMATCH'), 'CREATOR_BINDING_INCOMPLETE': ('creatorIdentity', 'INCOMPLETE'),
                     'CREATOR_BINDING_NOT_EVALUATED': ('creatorIdentity', 'NOT_EVALUATED'), 'AUTHORITY_VIOLATION': ('authority', 'VIOLATIONS'),
                     'AUTHORITY_INCOMPLETE': ('authority', 'INCOMPLETE'), 'AUTHORITY_NOT_EVALUATED': ('authority', 'NOT_EVALUATED')}
    NOT_RUN_NOTE = 'Profil ini tidak menjalankan prosedur forensik'
    T1_TOOL_NOTE = 'REF-LIFECYCLE v0.8.1: tool hilang (ENOENT) tidak dilaporkan; hash tool salah menjadi penolakan input pada binding'
    CORE_TOOL_NOTE = 'PCC v0.8.1: tidak ada hasil per tool; tool hilang (ENOENT) tidak dilaporkan, hash tool salah menjadi penolakan input pada binding (FIX-08A)'
    OUTSIDE_T0 = ['creatorIdentity', 'disclosureCoverage', 'presentedDisclosure', 'presentedRecordsIntegrity', 'authority']

    def __init__(self, schema):
        self.states = list(schema['x-states'])
        self.dimensions = schema['x-dimensions']
        self.advisory = schema['x-advisoryCodes']

    @staticmethod
    def dim(state, extra=None):
        d = {'state': state}
        d.update(extra or {})
        return d

    def ne(self, note=None):
        return self.dim('NOT_EVALUATED', {'note': note} if truthy(note) else {})

    @staticmethod
    def blob_subject(b):
        o = gs(b, 'ownerVersionRef')
        return '%s/v%s/%s' % (js_str(gs(o, 'objectID')), js_str(gs(o, 'version')), js_str(gs(b, 'slotID')))

    @staticmethod
    def proc_subject(r):
        return '%s/v%s' % (js_str(gs(r, 'objectID')), js_str(gs(r, 'version')))

    def items(self, results, kind, subject_of, upstream=None):
        if not truthy(results) or len(results) == 0:
            return self.dim('NOT_ASSESSED', {'reason': upstream if truthy(upstream) else 'NO_ITEMS_CHECKED', 'checked': 0}), []
        rows = [{'subject': subject_of(r), 'rawStatus': gs(r, 'status')} for r in results]
        for r in rows:
            if r['rawStatus'] not in ('HASH_MATCH', 'HASH_MISMATCH', 'NOT_OBTAINED'):
                raise TwinError('NORMALIZE_UNKNOWN_ITEM_STATUS %s' % js_str(r['rawStatus']))
        bad = [r for r in rows if r['rawStatus'] != 'HASH_MATCH']
        f = [{'code': '%s_%s' % (kind, 'NOT_OBTAINED' if r['rawStatus'] == 'NOT_OBTAINED' else 'HASH_MISMATCH'), 'rawReason': r['rawStatus'],
              'subjectRefs': [r['subject']], 'missingRefs': []} for r in bad]
        rows.sort(key=lambda r: (u16(r['subject']), u16(r['rawStatus'])))
        return self.dim('FAIL' if bad else 'PASS', {'checked': len(rows), 'items': rows}), f

    def binding_of(self, raw, scope):
        b = gs(raw, 'binding')
        if b == 'MATCH':
            return self.dim('PASS', {'rawStatus': 'MATCH', 'scope': scope}), []
        if b == 'MISMATCH':
            return self.dim('FAIL', {'rawStatus': 'MISMATCH', 'scope': scope, 'reason': g(raw, 'reason')}), [{'code': 'BINDING_MISMATCH', 'rawReason': g(raw, 'reason')}]
        if b == 'NOT_ASSESSABLE':
            return self.dim('FAIL', {'rawStatus': 'NOT_ASSESSABLE', 'scope': scope, 'reason': g(raw, 'reason')}), [{'code': 'PACKAGE_INPUT_REJECTED', 'rawReason': g(raw, 'reason')}]
        raise TwinError('NORMALIZE_UNKNOWN_BINDING %s' % js_str(b))

    @staticmethod
    def upstream_of(binding, context):
        if binding != 'MATCH':
            return 'BINDING_FAILURE' if binding == 'MISMATCH' else 'INPUT_REJECTED'
        if context == 'UNSATISFIED':
            return 'CONTEXT_FAILURE'
        return None

    def t0(self, raw, presented):
        D, F = {}, []
        anchored = truthy(gs(raw, 'manifestAnchored'))
        D['binding'] = self.dim('PASS' if anchored else 'FAIL', {'rawStatus': 'ANCHORED' if anchored else 'NOT_ANCHORED', 'scope': 'MANIFEST_HASH_ANCHOR_ONLY'})
        if not anchored:
            F.append({'dimension': 'binding', 'code': 'MANIFEST_NOT_ANCHORED', 'rawReason': 'NOT_ANCHORED'})
        D['basisContext'] = self.ne()
        d, f = self.items(g(raw, 'materialResults'), 'MATERIAL', lambda r: self.blob_subject(gs(r, 'blobRef')))
        D['materialIntegrity'] = dict(d, scope='MANIFEST_SUPPLIED_FILES_VS_LEDGER_HASHES')
        F += [dict(x, dimension='materialIntegrity') for x in f]
        d, f = self.items(g(raw, 'toolResults'), 'TOOL', lambda r: self.proc_subject(gs(r, 'processRef')))
        D['toolIntegrity'] = dict(d, scope='MANIFEST_TOOLS_VS_LEDGER_EXECUTABLE_DIGESTS')
        F += [dict(x, dimension='toolIntegrity') for x in f]
        for k in self.OUTSIDE_T0:
            D[k] = self.ne()
        D['procedure'] = self.dim('NOT_RUN', {'note': self.NOT_RUN_NOTE})
        return D, F, []

    def t1(self, raw, presented):
        D, F = {}, []
        d, f = self.binding_of(raw, 'MANIFEST_DIRECTED_LIFECYCLE_BINDING')
        D['binding'] = d
        F += [dict(x, dimension='binding') for x in f]
        D['basisContext'] = self.ne('rawStatus %s' % js_str(g(raw, 'context')))
        d, f = self.items(g(raw, 'materialResults'), 'MATERIAL', lambda r: self.blob_subject(gs(r, 'blobRef')), self.upstream_of(g(raw, 'binding'), 'NOT_EVALUATED'))
        D['materialIntegrity'] = dict(d, scope='MANIFEST_DIRECTED_SUPPLIED_FILES')
        F += [dict(x, dimension='materialIntegrity') for x in f]
        D['toolIntegrity'] = self.dim('NOT_REPORTED', {'note': self.T1_TOOL_NOTE})
        for k in self.OUTSIDE_T0:
            D[k] = self.ne()
        D['procedure'] = self.dim('NOT_RUN', {'note': self.NOT_RUN_NOTE})
        return D, F, []

    def core_package(self, pkg, D, F):
        d, f = self.binding_of(pkg, 'REQUEST_VERSION_MANIFEST_CHRONOLOGY_BASIS')
        D['binding'] = d
        F += [dict(x, dimension='binding') for x in f]
        ctx = gs(pkg, 'context')
        upstream = self.upstream_of(g(pkg, 'binding'), ctx)
        if ctx == 'SATISFIED':
            D['basisContext'] = self.dim('PASS', {'rawStatus': 'SATISFIED', 'scope': 'LEDGER_DERIVED_BASIS_CONTEXT'})
        elif ctx == 'UNSATISFIED':
            cf = g(pkg, 'contextFailure')
            missing = sorted_unique(g(cf, 'missing') if truthy(g(cf, 'missing')) else [])
            D['basisContext'] = self.dim('FAIL', {'rawStatus': 'UNSATISFIED', 'reason': g(pkg, 'reason'), 'scope': 'LEDGER_DERIVED_BASIS_CONTEXT'})
            changed = g(cf, 'changed') if truthy(g(cf, 'changed')) else []
            unexpected = g(cf, 'unexpected') if truthy(g(cf, 'unexpected')) else []
            F.append({'dimension': 'basisContext', 'code': 'CONTEXT_UNSATISFIED', 'rawReason': g(pkg, 'reason'), 'missingRefs': missing,
                      'subjectRefs': sorted_unique(list(changed) + list(unexpected))})
        elif ctx == 'NOT_ASSESSABLE':
            D['basisContext'] = self.dim('NOT_ASSESSED', {'rawStatus': 'NOT_ASSESSABLE', 'reason': upstream})
        else:
            raise TwinError('NORMALIZE_UNKNOWN_CONTEXT %s' % js_str(ctx))
        d, f = self.items(g(pkg, 'materialResults'), 'MATERIAL', lambda r: self.blob_subject(gs(r, 'blobRef')), upstream)
        D['materialIntegrity'] = dict(d, scope='LEDGER_DERIVED_REQUIRED_BLOBS')
        F += [dict(x, dimension='materialIntegrity') for x in f]
        D['toolIntegrity'] = self.dim('NOT_REPORTED', {'note': self.CORE_TOOL_NOTE})

    def t2(self, raw, presented):
        D, F = {}, []
        self.core_package(raw, D, F)
        for k in self.OUTSIDE_T0:
            D[k] = self.ne()
        D['procedure'] = self.dim('NOT_RUN', {'note': self.NOT_RUN_NOTE})
        return D, F, []

    def advisory_subjects(self, d):
        arr = lambda v: v if truthy(v) else []
        post, lineage, prior = arr(g(d, 'postBasisIssues')), arr(g(d, 'predecessorIssues')), arr(g(d, 'priorReviews'))
        ids = lambda xs: sorted_unique([v for v in (g(g(x, 'issueRef'), 'recordID') for x in xs) if truthy(v)])
        unresolved = lambda x: g(x, 'issueType') == 'CHALLENGE' and g(x, 'statusAtKappa') in self.UNRESOLVED
        prior_issues = [i for r in prior for i in gs(r, 'issues') if unresolved(i)]
        return {
            'POST_BASIS_ISSUE_BEFORE_REQUEST': ids([x for x in post if g(x, 'timing') == 'AFTER_CHI_BEFORE_REQUEST']),
            'UNRESOLVED_CHALLENGE_EXCLUDED_BY_CHI': ids([x for x in post if g(x, 'timing') == 'AFTER_CHI_BEFORE_REQUEST' and unresolved(x)]),
            'POST_REQUEST_BASIS_ISSUE_UNLINKED': ids([x for x in post if g(x, 'timing') == 'AFTER_REQUEST_THROUGH_KAPPA' and not truthy(g(x, 'linkedToRequest'))]),
            'UNRESOLVED_PREDECESSOR_CHALLENGE': ids([x for x in lineage if truthy(g(x, 'unresolvedChallenge')) and truthy(g(x, 'explicitPredecessor')) and not truthy(g(x, 'inCurrentBasis'))]),
            'UNRESOLVED_EARLIER_VERSION_CHALLENGE': ids([x for x in lineage if truthy(g(x, 'unresolvedChallenge')) and not truthy(g(x, 'explicitPredecessor')) and not truthy(g(x, 'inCurrentBasis'))]),
            'UNRESOLVED_PRIOR_REVIEW_CHALLENGE': ids(prior_issues),
        }

    def t3(self, raw, presented):
        D, F, A = {}, [], []
        self.core_package(gs(raw, 'packageAssessment'), D, F)
        d, pd = gs(raw, 'disclosure'), gs(raw, 'presentedDisclosureCheck')
        cb = gs(d, 'creatorBinding')
        cbst = gs(cb, 'status')
        cb_map = {'BOUND': 'PASS', 'MISMATCH': 'FAIL', 'INCOMPLETE': 'FAIL', 'NOT_EVALUATED': 'NOT_ASSESSED'}
        if cbst not in cb_map:
            raise TwinError('NORMALIZE_UNKNOWN_CREATOR %s' % js_str(cbst))
        records = g(cb, 'records') if truthy(g(cb, 'records')) else []
        if cbst == 'NOT_EVALUATED':
            D['creatorIdentity'] = self.dim('NOT_ASSESSED', {'rawStatus': cbst, 'reason': g(cb, 'reason') if truthy(g(cb, 'reason')) else 'CREATOR_BINDING_NOT_EVALUATED',
                                                             'scope': 'DISCLOSURE_REQUIRED_RECORDS', 'checked': len(records)})
        else:
            D['creatorIdentity'] = self.dim(cb_map[cbst], {'rawStatus': cbst, 'scope': 'DISCLOSURE_REQUIRED_RECORDS', 'checked': len(records)})
        if cbst in ('MISMATCH', 'INCOMPLETE'):
            F.append({'dimension': 'creatorIdentity', 'code': 'CREATOR_MISMATCH' if cbst == 'MISMATCH' else 'CREATOR_BINDING_' + cbst, 'rawReason': cbst,
                      'subjectRefs': sorted_unique([g(r, 'recordID') for r in records if truthy(g(r, 'status')) and g(r, 'status') != 'BOUND'])})
        cov = gs(d, 'coverage')
        covst = gs(cov, 'status')
        D['disclosureCoverage'] = self.dim('PASS' if covst == 'SATISFIED' else 'FAIL', {'rawStatus': covst, 'scope': 'EXTERNAL_DISCLOSURE_V2_REQUIRED_RECORDS',
                                                                                         'checked': g(cov, 'requiredRecordCount')})
        if covst != 'SATISFIED':
            F.append({'dimension': 'disclosureCoverage', 'code': 'DISCLOSURE_COVERAGE_' + js_str(covst), 'rawReason': covst})
        arr = lambda v: v if truthy(v) else []
        if g(pd, 'status') == 'NOT_PRESENTED':
            D['presentedDisclosure'] = self.dim('NOT_PRESENTED', {'rawStatus': 'NOT_PRESENTED'})
            D['presentedRecordsIntegrity'] = self.dim('NOT_PRESENTED', {'rawStatus': 'NOT_PRESENTED'})
        elif g(pd, 'coverageStatus') in ('SATISFIED', 'UNSATISFIED'):
            ok = g(pd, 'coverageStatus') == 'SATISFIED'
            reason = js_join(arr(g(pd, 'reasonPaths')), '|')
            D['presentedDisclosure'] = self.dim('PASS' if ok else 'FAIL', {'rawStatus': g(pd, 'coverageStatus'), 'reason': reason, 'scope': 'PRESENTED_VS_RECOMPUTED_DISCLOSURE'})
            if not ok:
                F.append({'dimension': 'presentedDisclosure', 'code': 'PRESENTED_DISCLOSURE_INCOMPLETE', 'rawReason': reason,
                          'missingRefs': sorted_unique(arr(g(pd, 'missingRecordIDs'))),
                          'subjectRefs': sorted_unique([js_str(x) for x in arr(g(pd, 'unexpectedRecordIDs'))] + list(arr(g(pd, 'changedRecordIDs'))))})
            changed = arr(g(pd, 'changedRecordIDs'))
            D['presentedRecordsIntegrity'] = self.dim('FAIL' if changed else 'PASS', {'rawStatus': 'CHANGED' if changed else 'UNCHANGED', 'scope': 'PRESENTED_RECORDS_IN_RECOMPUTED_SET'})
            if changed:
                F.append({'dimension': 'presentedRecordsIntegrity', 'code': 'PRESENTED_RECORD_CHANGED', 'rawReason': 'changedRecordIDs', 'subjectRefs': sorted_unique(changed)})
        else:
            raise TwinError('NORMALIZE_UNKNOWN_PRESENTED')
        au = gs(d, 'authority')
        aust = gs(au, 'status')
        au_map = {'CONSISTENT': 'PASS', 'VIOLATIONS': 'FAIL', 'INCOMPLETE': 'FAIL', 'NOT_EVALUATED': 'NOT_ASSESSED'}
        if aust not in au_map:
            raise TwinError('NORMALIZE_UNKNOWN_AUTHORITY %s' % js_str(aust))
        if aust == 'NOT_EVALUATED':
            D['authority'] = self.dim('NOT_ASSESSED', {'rawStatus': aust, 'reason': g(au, 'roleEvidence') if truthy(g(au, 'roleEvidence')) else 'AUTHORITY_NOT_EVALUATED',
                                                       'scope': 'SCOPED_RECORDS', 'checked': g(au, 'checkedRecords')})
        else:
            D['authority'] = self.dim(au_map[aust], {'rawStatus': aust, 'scope': 'SCOPED_RECORDS', 'checked': g(au, 'checkedRecords')})
        if aust in ('VIOLATIONS', 'INCOMPLETE'):
            vs = list(arr(g(au, 'violations'))) + list(arr(g(au, 'incomplete')))
            ids = [g(v, 'recordID') if truthy(g(v, 'recordID')) else g(g(v, 'recordRef'), 'recordID') for v in vs]
            F.append({'dimension': 'authority', 'code': 'AUTHORITY_VIOLATION' if aust == 'VIOLATIONS' else 'AUTHORITY_' + aust, 'rawReason': aust,
                      'subjectRefs': sorted_unique([x for x in ids if truthy(x)])})
        D['procedure'] = self.dim('NOT_RUN', {'rawStatus': g(g(raw, 'procedure'), 'status')})
        if g(g(raw, 'procedure'), 'status') != 'NOT_RUN':
            raise TwinError('NORMALIZE_UNEXPECTED_PROCEDURE')
        subjects = self.advisory_subjects(d)
        flags = gs(d, 'flags')
        for flag in flags:
            if flag in self.RESTATE_FLAGS:
                k, st = self.RESTATE_FLAGS[flag]
                if D[k].get('rawStatus') != st:
                    raise TwinError('NORMALIZE_FLAG_STATUS_DISAGREE %s' % flag)
                continue
            if flag not in self.advisory:
                raise TwinError('NORMALIZE_UNKNOWN_FLAG %s' % js_str(flag))
            A.append({'code': flag, 'subjectRefs': subjects[flag]})
        for flag, (k, st) in self.RESTATE_FLAGS.items():
            if D[k].get('rawStatus') == st and flag not in flags:
                raise TwinError('NORMALIZE_FLAG_MISSING %s' % flag)
        recomputed = sorted((f for f in self.advisory if subjects[f]), key=u16)
        reported = sorted((f for f in flags if f in self.advisory), key=u16)
        if recomputed != reported:
            raise TwinError('NORMALIZE_ADVISORY_ATTRIBUTION_MISMATCH')
        return D, F, A

    def hb(self, raw, presented):
        D, F = {}, []
        if gs(raw, 'format') != 'HASH_COC_REFERENCE_1':
            raise TwinError('NORMALIZE_UNKNOWN_HB_FORMAT')
        inp, b, cb = g(raw, 'input'), g(raw, 'binding'), g(raw, 'creatorBinding')
        rejected_by = ('CREATOR_FAILURE' if cb == 'MISMATCH' else 'BINDING_FAILURE' if b == 'MISMATCH' else 'INPUT_REJECTED') if inp == 'REJECTED' else None
        if b == 'MATCH':
            D['binding'] = self.dim('PASS', {'rawStatus': 'MATCH', 'scope': 'REQUEST_VERSION_MANIFEST_CHRONOLOGY_BASIS_PRESENTED'})
        elif b == 'MISMATCH':
            D['binding'] = self.dim('FAIL', {'rawStatus': 'MISMATCH', 'reason': g(raw, 'reason')})
            F.append({'dimension': 'binding', 'code': 'BINDING_MISMATCH', 'rawReason': g(raw, 'reason')})
        elif b == 'NOT_ASSESSABLE':
            if rejected_by == 'CREATOR_FAILURE':
                D['binding'] = self.dim('NOT_ASSESSED', {'rawStatus': 'NOT_ASSESSABLE', 'reason': rejected_by})
            elif rejected_by == 'INPUT_REJECTED':
                D['binding'] = self.dim('FAIL', {'rawStatus': 'NOT_ASSESSABLE', 'reason': g(raw, 'reason')})
                F.append({'dimension': 'binding', 'code': 'PACKAGE_INPUT_REJECTED', 'rawReason': g(raw, 'reason')})
            else:
                raise TwinError('NORMALIZE_HB_BINDING_STATE')
        else:
            raise TwinError('NORMALIZE_UNKNOWN_BINDING %s' % js_str(b))
        ob = gs(raw, 'obligations')
        D['basisContext'] = self.ne('obligations.basisContextCompleteness %s' % js_str(gs(ob, 'basisContextCompleteness')))
        if cb == 'BOUND':
            D['creatorIdentity'] = self.dim('PASS', {'rawStatus': 'BOUND', 'scope': 'ALL_CASE_RECORDS_IN_SNAPSHOT', 'checked': len(gs(raw, 'registrationTrail'))})
        elif cb == 'MISMATCH':
            D['creatorIdentity'] = self.dim('FAIL', {'rawStatus': 'MISMATCH', 'reason': g(raw, 'reason'), 'scope': 'ALL_CASE_RECORDS_IN_SNAPSHOT'})
            F.append({'dimension': 'creatorIdentity', 'code': 'CREATOR_MISMATCH', 'rawReason': g(raw, 'reason')})
        else:
            D['creatorIdentity'] = self.dim('NOT_ASSESSED', {'rawStatus': cb, 'reason': rejected_by if truthy(rejected_by) else 'NOT_ASSESSABLE'})
        up = None if inp == 'VALID' else rejected_by
        d, f = self.items(g(raw, 'materialResults'), 'MATERIAL', lambda r: self.blob_subject(gs(r, 'blobRef')), up)
        D['materialIntegrity'] = dict(d, scope='MANIFEST_SUPPLIED_FILES_OF_SUPPLIED_MATERIALS')
        F += [dict(x, dimension='materialIntegrity') for x in f]
        d, f = self.items(g(raw, 'toolResults'), 'TOOL', lambda r: self.proc_subject(gs(r, 'processRef')), up)
        D['toolIntegrity'] = dict(d, scope='MANIFEST_TOOLS_BOUND_TO_CHECKPLAN')
        F += [dict(x, dimension='toolIntegrity') for x in f]
        D['disclosureCoverage'] = self.ne('obligations.presentedHistoryCompleteness %s' % js_str(gs(ob, 'presentedHistoryCompleteness')))
        D['presentedDisclosure'] = self.ne('HB tidak menilai kelengkapan disclosure')
        pri = g(raw, 'presentedRecordsIntegrity')
        if pri == 'MATCH':
            D['presentedRecordsIntegrity'] = self.dim('PASS', {'rawStatus': 'MATCH', 'scope': 'PRESENTED_RECORDS_COMMITMENT_AND_POSITION'})
        elif pri == 'NOT_PRESENTED' and not presented:
            D['presentedRecordsIntegrity'] = self.dim('NOT_PRESENTED', {'rawStatus': 'NOT_PRESENTED'})
        elif pri == 'NOT_PRESENTED' and truthy(rejected_by):
            D['presentedRecordsIntegrity'] = self.dim('NOT_ASSESSED', {'rawStatus': 'NOT_PRESENTED', 'reason': rejected_by})
        else:
            raise TwinError('NORMALIZE_HB_PRESENTED_STATE')
        D['authority'] = self.ne('obligations.scopedAuthority %s' % js_str(gs(ob, 'scopedAuthority')))
        D['procedure'] = self.dim('NOT_RUN', {'rawStatus': gs(ob, 'forensicProcedure')})
        return D, F, []

    def normalize(self, run_id, row_id, checker, checker_version, raw, error, raw_ref, raw_sha, presented):
        base = {'schema': 'LWFA_COMPARISON_2', 'runID': run_id, 'rowID': row_id, 'checker': checker, 'checkerVersion': checker_version}
        if truthy(error):
            return clean(dict(base, execution='OPERATIONAL_ERROR', error=error, dimensions={k: {'state': 'OPERATIONAL_ERROR'} for k in self.dimensions},
                              hardFindings=[], advisories=[], hardDetected=False, advisoryPresent=False, anyFinding=False, rawOutputRef=raw_ref, rawOutputSHA256=raw_sha))
        fn = {'T0': self.t0, 'T1': self.t1, 'HB': self.hb, 'T2': self.t2, 'T3': self.t3}.get(checker)
        if fn is None:
            raise TwinError('unknown checker %s' % checker)
        D, F, A = fn(raw, presented)
        dims = {}
        for k in self.dimensions:
            if k not in D or D[k].get('state') not in self.states:
                raise TwinError('NORMALIZE_DIMENSION %s %s' % (checker, k))
            dims[k] = D[k]
        hard = [{'dimension': f['dimension'], 'code': f['code'], 'rawReason': None if f.get('rawReason', UNDEF) in (None, UNDEF) else f['rawReason'],
                 'subjectRefs': f['subjectRefs'] if truthy(f.get('subjectRefs', UNDEF)) else [], 'missingRefs': f['missingRefs'] if truthy(f.get('missingRefs', UNDEF)) else [],
                 'sourcePath': raw_ref} for f in F]
        for f in hard:
            if dims[f['dimension']]['state'] != 'FAIL':
                raise TwinError('NORMALIZE_FINDING_WITHOUT_FAIL %s %s' % (checker, f['dimension']))
        for k, v in dims.items():
            if v['state'] == 'FAIL' and not any(f['dimension'] == k for f in hard):
                raise TwinError('NORMALIZE_FAIL_WITHOUT_FINDING %s %s' % (checker, k))
        adv = [{'code': a['code'], 'subjectRefs': a['subjectRefs'], 'sourcePath': raw_ref} for a in A]
        return clean(dict(base, execution='COMPLETED', dimensions=dims, hardFindings=hard, advisories=adv, hardDetected=len(hard) > 0,
                          advisoryPresent=len(adv) > 0, anyFinding=len(hard) + len(adv) > 0, rawOutputRef=raw_ref, rawOutputSHA256=raw_sha))


# ---- JSON Schema (the keywords config/schema_comparison_2.json uses; nothing else is accepted) ----------
SCHEMA_VALIDATION_KEYWORDS = {'type', 'const', 'enum', 'required', 'properties', 'patternProperties', 'additionalProperties', 'items',
                              '$ref', 'minimum', 'minLength', 'pattern'}
SCHEMA_ANNOTATIONS = {'$schema', '$id', '$defs', 'title', 'description'}


def schema_supported(schema):
    """List of unsupported keywords anywhere in the schema (must be empty)."""
    bad = []

    def walk(s, where):
        if not isinstance(s, dict):
            return
        for k in s:
            if k not in SCHEMA_VALIDATION_KEYWORDS and k not in SCHEMA_ANNOTATIONS and not k.startswith('x-'):
                bad.append('%s/%s' % (where, k))
        for k in ('properties', 'patternProperties', '$defs'):
            for name, sub in (s.get(k) or {}).items():
                walk(sub, '%s/%s/%s' % (where, k, name))
        for k in ('items', 'additionalProperties'):
            if isinstance(s.get(k), dict):
                walk(s[k], '%s/%s' % (where, k))
    walk(schema, '#')
    return bad


def _type_ok(v, t):
    if t == 'object':
        return isinstance(v, dict)
    if t == 'array':
        return isinstance(v, list)
    if t == 'string':
        return isinstance(v, str)
    if t == 'boolean':
        return isinstance(v, bool)
    if t == 'null':
        return v is None
    if t == 'integer':
        return (isinstance(v, int) and not isinstance(v, bool)) or (isinstance(v, float) and v.is_integer())
    if t == 'number':
        return isinstance(v, (int, float)) and not isinstance(v, bool)
    raise TwinError('schema type %s' % t)


def schema_errors(v, s, root, where='$'):
    if '$ref' in s:
        ref = s['$ref']
        if not ref.startswith('#/$defs/'):
            raise TwinError('schema $ref %s' % ref)
        return schema_errors(v, root['$defs'][ref[len('#/$defs/'):]], root, where)
    errs = []
    if 'type' in s:
        ts = s['type'] if isinstance(s['type'], list) else [s['type']]
        if not any(_type_ok(v, t) for t in ts):
            return ['%s: type %s, want %s' % (where, type(v).__name__, ts)]
    if 'const' in s and strict_json(v) != strict_json(s['const']):
        errs.append('%s: const' % where)
    if 'enum' in s and strict_json(v) not in {strict_json(e) for e in s['enum']}:
        errs.append('%s: enum %r' % (where, v))
    if isinstance(v, dict):
        for k in s.get('required', []):
            if k not in v:
                errs.append('%s: required %s' % (where, k))
        props, pats = s.get('properties', {}), s.get('patternProperties', {})
        for k, x in v.items():
            hit = False
            if k in props:
                hit = True
                errs += schema_errors(x, props[k], root, '%s.%s' % (where, k))
            for pat, sub in pats.items():
                if re.search(pat, k):
                    hit = True
                    errs += schema_errors(x, sub, root, '%s.%s' % (where, k))
            if not hit and 'additionalProperties' in s:
                ap = s['additionalProperties']
                if ap is False:
                    errs.append('%s: additional property %s' % (where, k))
                elif isinstance(ap, dict):
                    errs += schema_errors(x, ap, root, '%s.%s' % (where, k))
    if isinstance(v, list) and isinstance(s.get('items'), dict):
        for i, x in enumerate(v):
            errs += schema_errors(x, s['items'], root, '%s[%d]' % (where, i))
    if isinstance(v, str):
        if 'minLength' in s and len(v) < s['minLength']:
            errs.append('%s: minLength' % where)
        if 'pattern' in s and not re.search(s['pattern'], v):
            errs.append('%s: pattern' % where)
    if isinstance(v, (int, float)) and not isinstance(v, bool) and 'minimum' in s and v < s['minimum']:
        errs.append('%s: minimum %s' % (where, s['minimum']))
    return errs


# ---- assertions.js twin ---------------------------------------------------------------------------------
def _get(obj, dotted):
    o = obj
    for k in dotted.split('.'):
        o = UNDEF if o is None or o is UNDEF else g(o, k)
    return o


def _strict_eq(a, b):
    if isinstance(a, (dict, list)) or isinstance(b, (dict, list)):
        return False  # JavaScript compares objects by reference
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    return type(a) is type(b) and a == b


def eval_path(root, p):
    tokens = re.findall(r'[^.[\]]+|\[[^\]]*\]', p)
    cur, mapped = [root], False
    for t in tokens:
        if t == '[*]':
            cur = [x for v in cur for x in (v if isinstance(v, list) else [UNDEF])]
            mapped = True
            continue
        if t.startswith('['):
            parts = t[1:-1].split('=')
            k, want = parts[0], parts[1] if len(parts) > 1 else UNDEF
            nxt = []
            for arr in cur:
                hits = [x for x in (arr if isinstance(arr, list) else []) if js_str(_get(x, k)) == want]
                nxt.append(hits[0] if len(hits) == 1 else ('__selectError', len(hits)))
            err = next((x for x in nxt if isinstance(x, tuple) and x[:1] == ('__selectError',)), None)
            if err:
                return {'error': 'SELECT_%s_MATCHED_%d' % (t, err[1])}
            cur = nxt
            continue
        cur = [UNDEF if v is None or v is UNDEF else g(v, t) for v in cur]
    return {'value': cur if mapped else cur[0]}


def _check(raw, c, raw_by_row):
    p, op, expected = c
    if op == 'sameAsRow':
        other = raw_by_row.get(expected, UNDEF)
        return None if other is not UNDEF and canon(other) == canon(raw) else 'differs from %s' % expected
    r = eval_path(raw, p)
    if 'error' in r:
        return r['error']
    v = r['value']
    if op == 'eq':
        return None if _strict_eq(v, expected) else 'eq'
    if op == 'deepEqual':
        return None if canon(v) == canon(expected) else 'deepEqual'
    if op == 'includes':
        return None if isinstance(v, list) and any(_strict_eq(x, expected) for x in v) else 'includes'
    if op == 'excludes':
        return None if isinstance(v, list) and not any(_strict_eq(x, expected) for x in v) else 'excludes'
    if op == 'allEq':
        return None if isinstance(v, list) and len(v) > 0 and all(_strict_eq(x, expected) for x in v) else 'allEq'
    if op == 'lengthEq':
        return None if isinstance(v, list) and _strict_eq(len(v), expected) else 'lengthEq'
    if op == 'lengthGt':
        return None if isinstance(v, list) and len(v) > expected else 'lengthGt'
    return 'UNKNOWN_OP ' + str(op)


def evaluate_requirements(req_doc, raw_by_row):
    out = []
    for r in req_doc['requirements']:
        raw = raw_by_row.get(r['rowID'], UNDEF)
        if raw is UNDEF:
            out.append({'rowID': r['rowID'], 'checker': r['checker'], 'source': r['source'], 'status': 'FAIL', 'nFailures': 1, 'checks': 0})
            continue
        checks = (req_doc['macros'][r['macro']] if r.get('macro') else []) + r['checks']
        failures = [f for f in (_check(raw, c, raw_by_row) for c in checks) if f]
        out.append({'rowID': r['rowID'], 'checker': r['checker'], 'source': r['source'], 'macro': r.get('macro') or None, 'checks': len(checks),
                    'status': 'FAIL' if failures else 'PASS', 'nFailures': len(failures)})
    return out


# ---- capability.js table text ---------------------------------------------------------------------------
PROFILE_TABLE_COLUMNS = ['rowID', 'scenario', 'assessment', 'kind', 'defectClass', 'HB_hard', 'T2_hard', 'T3_hard', 'T3_advisory', 'T3_any',
                         'T0_hard', 'T1_hard', 'HB_findings', 'T2_findings', 'T3_findings', 'T0_findings', 'T1_findings', 'T3_advisories', 'operationalErrors']
DIMENSION_STATES_COLUMNS = ['rowID', 'checker', 'dimension', 'state', 'rawStatus', 'reason', 'scope', 'checked', 'note']


def finding_codes(rec):
    out = []
    for f in rec['hardFindings']:
        s = '%s:%s' % (f['dimension'], f['code'])
        if truthy(f['rawReason']):
            s += '(%s)' % js_str(f['rawReason'])
        if f['missingRefs']:
            s += '[missing %s]' % js_join(f['missingRefs'], '+')
        if f['subjectRefs']:
            s += '[%s]' % js_join(f['subjectRefs'], '+')
        out.append(s)
    return ' ; '.join(out)


def profile_table_row(reg_row, by, profiles):
    gt = lambda p: by[(reg_row['rowID'], p)]
    o = {'rowID': reg_row['rowID'], 'scenario': reg_row['scenario'], 'assessment': reg_row['assessment'], 'kind': reg_row['kind'], 'defectClass': reg_row['defectClass']}
    for p in ('HB', 'T2', 'T3'):
        o[p + '_hard'] = '1' if gt(p)['hardDetected'] else '0'
    o['T3_advisory'] = '1' if gt('T3')['advisoryPresent'] else '0'
    o['T3_any'] = '1' if gt('T3')['anyFinding'] else '0'
    for p in ('T0', 'T1'):
        o[p + '_hard'] = '1' if gt(p)['hardDetected'] else '0'
    for p in ('HB', 'T2', 'T3', 'T0', 'T1'):
        o[p + '_findings'] = finding_codes(gt(p))
    o['T3_advisories'] = ' ; '.join('%s[%s]' % (a['code'], js_join(a['subjectRefs'], '+')) for a in gt('T3')['advisories'])
    o['operationalErrors'] = '|'.join(p for p in profiles if gt(p)['execution'] != 'COMPLETED')
    return o


def dimension_state_cells(rec, dim_name):
    d = rec['dimensions'][dim_name]
    cell = lambda k: '' if d.get(k, UNDEF) in (None, UNDEF) else js_str(d[k])
    return {'rowID': rec['rowID'], 'checker': rec['checker'], 'dimension': dim_name, 'state': d['state'], 'rawStatus': cell('rawStatus'),
            'reason': cell('reason'), 'scope': cell('scope'), 'checked': cell('checked'), 'note': cell('note')}
