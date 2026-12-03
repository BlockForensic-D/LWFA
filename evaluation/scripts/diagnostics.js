'use strict';
// FIX-05 diagnostics, outside the 37-row denominator. Synthetic, local, in-memory or on copies in
// RUN_DIR; never a fresh live campaign and never a write to the campaign.
//   identity-scope       S (all case records) vs D (records whose creator T3 checks) vs P (package-presented),
//                        reported as occurrences AND unique records.
//   identity-outside-D   D01: SR-13/sr13-fresh-package-assessment; creator of report-v1 (in S\D) altered on a
//                        deep-cloned identities Map. Controls: unchanged identities; a record inside D.
//   missing-tool         D02: copy of the SR-00/normal package with manifest.tools[0] deleted; control copy.
// Usage: node diagnostics.js --kit KIT --hc HC --camp CAMPAIGN --out RUN_DIR --run-id RUN_ID
const fs = require('node:fs'), path = require('node:path');
const C = require('./lib/common'), kit = require('./lib/kit'), Prof = require('./lib/profiles');
const {normalize} = require('./lib/normalize');

const arg = (() => { const a = process.argv.slice(2), o = {}; for (let i = 0; i < a.length; i += 2) o[a[i].replace(/^--/, '')] = a[i + 1]; return o; })();
for (const k of ['kit', 'hc', 'camp', 'out', 'run-id']) if (!arg[k]) throw new Error('MISSING_ARG --' + k);
const KIT = path.resolve(arg.kit), HC = path.resolve(arg.hc), CAMP = path.resolve(arg.camp), OUT = path.resolve(arg.out), runID = arg['run-id'];
const CFG = path.join(C.HERE, 'config');
const reg = C.loadRegistry(path.join(CFG, 'rows.json'), C.readJson(path.join(CFG, 'profiles.json')));
const lock = C.readJson(path.join(OUT, 'source-lock.json'));
if (lock.runID !== runID || lock.status !== 'PASS') throw new Error('SOURCE_LOCK_NOT_PASSED_FOR_THIS_RUN');
const DG = path.join(OUT, 'diagnostics');
fs.mkdirSync(DG);
const K = kit.load(KIT, HC), net = kit.network(CAMP);
const snaps = new Map();
const snapOf = row => { const k = row.snapshotPath + '|' + row.requestRef.caseID; if (!snaps.has(k)) snaps.set(k, kit.readSnapshot(K, CAMP, net, row.snapshotPath, row.requestRef.caseID)); return snaps.get(k); };
const rowByID = new Map(reg.rows.map(r => [r.rowID, r]));
const WJ = (rel, v) => C.writeNew(path.join(DG, rel), JSON.stringify(v, null, 1) + '\n');

function saveRaw(rel, rowID, P, raw, error) {
  const env = {format: 'LWFA_RAW_OUTPUT_2', runID, rowID, checker: P, checkerVersion: 'diagnostic', synthetic: true,
    execution: error ? 'OPERATIONAL_ERROR' : 'COMPLETED', error: error || null, output: error ? null : C.canonValue(raw)};
  const bytes = JSON.stringify(env, null, 1) + '\n';
  C.writeNew(path.join(DG, rel), bytes);
  return C.sha(Buffer.from(bytes));
}
function run(callsObj, P) { try { return {raw: callsObj[P]()}; } catch (e) { return {error: {name: e.name, code: e.code || null, message: e.message}}; } }
function evalSet(dir, label, row, callsObj, profiles) {
  const out = {};
  for (const P of profiles) {
    const {raw, error} = run(callsObj, P), rel = `${dir}/raw/${label}/${P}.json`;
    const s = saveRaw(rel, row.rowID + '#' + label, P, raw, error);
    out[P] = {raw, error, rec: normalize({runID, rowID: row.rowID + '#' + label, checker: P, checkerVersion: 'diagnostic', raw, error, rawOutputRef: 'diagnostics/' + rel, rawOutputSHA256: s,
      presented: row.presentedDisclosurePath !== null})};
  }
  C.writeNew(path.join(DG, dir, 'normalized', label + '.jsonl'), Object.values(out).map(x => JSON.stringify(x.rec)).join('\n') + '\n');
  return out;
}
const results = {};

// ---- Identity scope ------------------------------------------------------------------------------
{
  const rows = [], detail = [];
  for (const row of reg.rows) {
    const S0 = snapOf(row), snap = S0.snapshot, a = Prof.calls(K, CAMP, row, S0).T3();
    const S = new Set(snap.records.keys());
    const D = new Set(a.disclosure.creatorBinding.records.map(r => r.recordID));
    const R = new Set(a.disclosure.requiredRecords.map(r => r.record.recordID));
    const man = C.readJson(path.join(CAMP, 'cases', row.scenario, row.packageRelativePath, 'manifest.json'));
    const P = new Set([row.packageRecordID, row.requestRef.recordID, man.caseConfig?.recordID, ...(man.materials || []).map(e => e.recordID),
      ...(man.issues || []).map(e => e.recordID), ...(man.issueEvents || []).map(e => e.recordID)].filter(Boolean));
    const PnotD = [...P].filter(x => !D.has(x)), SnotD = [...S].filter(x => !D.has(x));
    // kinds in snapshot order, as in the legacy identity_scope_check.js column
    const kinds = {}; for (const id of SnotD) { const k = snap.records.get(id).kind; kinds[k] = (kinds[k] || 0) + 1; }
    SnotD.sort();
    rows.push({scenario: row.scenario, assessment: row.assessment, kind: row.kind, S: S.size, D: D.size,
      D_equals_required: [...D].every(x => R.has(x)) && D.size === R.size ? 1 : 0, P: P.size, P_subset_D: PnotD.length ? 0 : 1,
      P_not_in_D: PnotD.join('|'), S_not_in_D: SnotD.length, S_not_in_D_kinds: Object.entries(kinds).map(([k, v]) => `${k}:${v}`).join('|'),
      T3_creatorBinding: a.disclosure.creatorBinding.status});
    detail.push({rowID: row.rowID, snapshotKey: row.snapshotKey, outsideD: SnotD.join('|')});
  }
  C.writeNew(path.join(DG, 'identity-scope', 'identity_scope.csv'), C.toCsv(rows));
  C.writeNew(path.join(DG, 'identity-scope', 'identity_scope_detail.csv'), C.toCsv(detail));
  const pairs = new Set(detail.flatMap(d => d.outsideD ? d.outsideD.split('|').map(id => d.snapshotKey + '|' + id) : []));
  const caseRecs = new Set(detail.flatMap(d => d.outsideD ? d.outsideD.split('|').map(id => d.rowID.split('/')[0] + '|' + id) : []));
  const legacy = C.parseCsv(fs.readFileSync(path.join(C.HERE, 'reference', 'legacy_ladder', 'identity_scope.csv'), 'utf8'));
  const key = r => r.scenario + '/' + r.assessment, L = new Map(legacy.map(r => [key(r), r]));
  const diffs = rows.flatMap(r => { const l = L.get(key(r)); return !l ? [key(r) + ': missing in legacy'] : Object.keys(l).filter(c => String(r[c]) !== l[c]).map(c => `${key(r)}.${c}: legacy=${l[c]} new=${r[c]}`); });
  if (L.size !== rows.length) diffs.push('row count differs from legacy');
  results.identityScope = {assessments: rows.length, P_subset_D: rows.filter(r => r.P_subset_D).length,
    D_equals_required: rows.filter(r => r.D_equals_required).length, T3_creatorBound: rows.filter(r => r.T3_creatorBinding === 'BOUND').length,
    withRecordsOutsideD: rows.filter(r => r.S_not_in_D > 0).length,
    occurrencesOutsideD: rows.reduce((s, r) => s + r.S_not_in_D, 0),
    uniqueSnapshotRecordPairsOutsideD: pairs.size, uniqueCaseRecordsOutsideD: caseRecs.size,
    note: 'occurrencesOutsideD menghitung kemunculan record per baris asesmen (baris yang berbagi snapshot dihitung ulang); bukan jumlah record unik.',
    legacyCompat: {status: diffs.length ? 'FAIL' : 'PASS', problems: diffs}};
  WJ('identity-scope/summary.json', {format: 'LWFA_IDENTITY_SCOPE_2', runID, ...results.identityScope});
}

// ---- D01 identity outside D ------------------------------------------------------------------------
{
  const row = rowByID.get('SR-13/sr13-fresh-package-assessment'), S0 = snapOf(row), snap = S0.snapshot;
  const TARGET = 'report-v1', IN_D = 'finding-v1', SYN = 'AuditSyntheticMismatchMSP';
  const base = Prof.calls(K, CAMP, row, S0);
  const t3base = base.T3(), D = new Set(t3base.disclosure.creatorBinding.records.map(r => r.recordID));
  const checks = [], ok = (id, cond, detail) => checks.push({id, status: cond ? 'PASS' : 'FAIL', detail});
  ok('TARGET_IN_S_NOT_D', snap.records.has(TARGET) && !D.has(TARGET), `${TARGET} in S=${snap.records.has(TARGET)} in D=${D.has(TARGET)}`);
  ok('IN_D_CONTROL_IN_D', D.has(IN_D), `${IN_D} in D=${D.has(IN_D)}`);
  const origIdentitiesSHA = C.canonSha(S0.identities);
  const altered = recordID => {
    const tx = snap.births.get(recordID).txID, sharers = [...snap.births].filter(([, b]) => b.txID === tx).map(([id]) => id);
    const clone = new Map([...S0.identities].map(([k, v]) => [k, structuredClone(v)]));
    const before = clone.get(tx).actor.mspID; clone.get(tx).actor.mspID = SYN;
    return {clone, tx, sharers, before};
  };
  const tr = altered(TARGET), pos = altered(IN_D);
  ok('TARGET_TX_NOT_SHARED_WITH_D', tr.sharers.every(id => !D.has(id)), `records born in ${tr.tx}: ${tr.sharers.join(',')}`);
  ok('ORIGINAL_IDENTITIES_UNCHANGED', C.canonSha(S0.identities) === origIdentitiesSHA, 'deep clone; original Map and objects untouched');
  const PR = ['HB', 'T3'];
  const control = evalSet('identity-outside-D', 'control-unchanged', row, base, PR);
  const treat = evalSet('identity-outside-D', 'treatment-outside-D', row, Prof.calls(K, CAMP, row, S0, {identities: tr.clone}), PR);
  const posi = evalSet('identity-outside-D', 'positive-inside-D', row, Prof.calls(K, CAMP, row, S0, {identities: pos.clone}), PR);
  const archived = K.m.canonicalJson(C.readJson(path.join(CAMP, row.archivedAssessmentPath)));
  ok('CONTROL_HB_BOUND', control.HB.raw?.creatorBinding === 'BOUND', control.HB.raw?.creatorBinding);
  ok('CONTROL_T3_EQUALS_ARCHIVE', !control.T3.error && K.m.canonicalJson(control.T3.raw) === archived, 'canonical T3 vs archived');
  ok('TREATMENT_HB_CREATOR_MISMATCH', treat.HB.raw?.creatorBinding === 'MISMATCH' && treat.HB.raw?.reason === 'RECORD_ACTOR_CREATOR_MISMATCH', `${treat.HB.raw?.creatorBinding} ${treat.HB.raw?.reason}`);
  ok('TREATMENT_T3_CANONICAL_UNCHANGED', !treat.T3.error && K.m.canonicalJson(treat.T3.raw) === K.m.canonicalJson(control.T3.raw), 'canonical T3 treatment vs control');
  ok('POSITIVE_T3_CREATOR_MISMATCH', posi.T3.raw?.disclosure?.creatorBinding?.status === 'MISMATCH' && posi.T3.raw.disclosure.flags.includes('ACTOR_CREATOR_MISMATCH'), String(posi.T3.raw?.disclosure?.creatorBinding?.status));
  ok('POSITIVE_HB_CREATOR_MISMATCH', posi.HB.raw?.creatorBinding === 'MISMATCH', String(posi.HB.raw?.creatorBinding));
  WJ('identity-outside-D/manifest.json', {format: 'LWFA_DIAGNOSTIC_1', id: 'D01', runID, synthetic: true, local: true, liveCampaign: false, inDenominator37: false,
    parentRowID: row.rowID, snapshotPath: row.snapshotPath,
    transformation: `deep clone of the identities Map (Map and value objects); actor.mspID of the creator of a record set to ${SYN} on the clone only`,
    treatment: {recordID: TARGET, birthTxID: tr.tx, field: 'actor.mspID', from: tr.before, to: SYN, recordsBornInTx: tr.sharers},
    positiveControl: {recordID: IN_D, birthTxID: pos.tx, field: 'actor.mspID', from: pos.before, to: SYN, recordsBornInTx: pos.sharers},
    identitiesCanonicalSHA256: {original: origIdentitiesSHA, originalAfterRun: C.canonSha(S0.identities), treatment: C.canonSha(tr.clone), positive: C.canonSha(pos.clone)},
    claim: 'Witness logis perbedaan cakupan fungsi: HB memeriksa identitas seluruh record kasus (S), T3 hanya record yang diwajibkan disclosure (D). Bukan demonstrasi serangan live-Fabric.'});
  results.D01 = {status: checks.every(c => c.status === 'PASS') ? 'PASS' : 'FAIL', checks};
  WJ('identity-outside-D/result.json', {format: 'LWFA_DIAGNOSTIC_RESULT_1', id: 'D01', runID, ...results.D01});
}

// ---- D02 missing tool ------------------------------------------------------------------------------
{
  const row = rowByID.get('SR-00/normal'), S0 = snapOf(row);
  const src = path.join(CAMP, 'cases', row.scenario, row.packageRelativePath);
  const work = path.join(DG, 'missing-tool', 'work'), ctl = path.join(work, 'package-control'), trt = path.join(work, 'package-missing-tool');
  fs.cpSync(src, ctl, {recursive: true, errorOnExist: true, force: false});
  fs.cpSync(src, trt, {recursive: true, errorOnExist: true, force: false});
  const srcInvBefore = C.inventory(src);
  const man = C.readJson(path.join(trt, 'manifest.json')), tool = man.tools[0];
  const removed = {relativePath: tool.relativePath, processRef: tool.processRef, declaredSHA256: tool.sha256, fileSHA256: C.shaFile(path.join(trt, tool.relativePath))};
  fs.unlinkSync(path.join(trt, tool.relativePath));
  const checks = [], ok = (id, cond, detail) => checks.push({id, status: cond ? 'PASS' : 'FAIL', detail});
  ok('MANIFEST_UNCHANGED', C.shaFile(path.join(trt, 'manifest.json')) === C.shaFile(path.join(src, 'manifest.json')), 'manifest bytes identical to the original');
  const control = evalSet('missing-tool', 'control-copy', row, Prof.calls(K, CAMP, row, S0, {packageDir: ctl}), Prof.PROFILE_IDS);
  const treat = evalSet('missing-tool', 'treatment-missing-tool', row, Prof.calls(K, CAMP, row, S0, {packageDir: trt}), Prof.PROFILE_IDS);
  const srcInvAfter = C.inventory(src);
  ok('SOURCE_PACKAGE_UNCHANGED', srcInvBefore.sha256 === srcInvAfter.sha256 && fs.existsSync(path.join(src, tool.relativePath)), 'campaign package inventory before == after');
  ok('CONTROL_NO_FINDINGS', Prof.PROFILE_IDS.every(P => control[P].rec.execution === 'COMPLETED' && !control[P].rec.anyFinding), 'all five profiles clean on the control copy');
  const subj = `${tool.processRef.objectID}/v${tool.processRef.version}`;
  const hbTool = treat.HB.raw?.toolResults?.find(t => t.relativePath === tool.relativePath);
  ok('HB_TOOL_NOT_OBTAINED', treat.HB.raw?.input === 'VALID' && hbTool?.status === 'NOT_OBTAINED' && treat.HB.rec.dimensions.toolIntegrity.state === 'FAIL', `input=${treat.HB.raw?.input} tool=${hbTool?.status}`);
  ok('T0_TOOL_NOT_OBTAINED', treat.T0.rec.hardFindings.some(f => f.code === 'TOOL_NOT_OBTAINED' && f.subjectRefs.includes(subj)), 'T0 hash-only custody checks tools');
  for (const P of ['T1', 'T2', 'T3']) ok(`${P}_TOOL_NOT_REPORTED`, treat[P].rec.execution === 'COMPLETED' && treat[P].rec.dimensions.toolIntegrity.state === 'NOT_REPORTED' && !treat[P].rec.hardDetected, `hard=${treat[P].rec.hardDetected}`);
  const t3 = treat.T3.raw, pa = t3?.packageAssessment;
  ok('T3_V081_OBSERVATION', !!t3 && pa.binding === 'MATCH' && pa.context === 'SATISFIED' && pa.materialResults.length === 7 && pa.materialResults.every(m => m.status === 'HASH_MATCH') &&
    t3.disclosure.coverage.status === 'SATISFIED' && t3.disclosure.creatorBinding.status === 'BOUND' && t3.disclosure.authority.status === 'CONSISTENT' &&
    t3.disclosure.flags.length === 0 && t3.procedure.status === 'NOT_RUN', 'binding MATCH, context SATISFIED, 7 HASH_MATCH, coverage SATISFIED, BOUND, CONSISTENT, flags [], procedure NOT_RUN');
  WJ('missing-tool/manifest.json', {format: 'LWFA_DIAGNOSTIC_1', id: 'D02', runID, synthetic: true, local: true, liveCampaign: false, inDenominator37: false,
    parentRowID: row.rowID, sourcePackage: path.relative(CAMP, src), transformation: 'copy package; delete the file named by manifest.tools[0].relativePath on the copy; manifest, descriptors and ledger unchanged',
    removed, sourcePackageInventorySHA256: {before: srcInvBefore.sha256, after: srcInvAfter.sha256},
    copies: {control: C.inventory(ctl), treatment: C.inventory(trt)},
    claim: 'PCC v0.8.1 tidak melaporkan ketersediaan tool (NOT_REPORTED). Bukan klaim bahwa tool aman/benar atau prosedur dijalankan. Perubahan pelaporan tool = Jalur B (versi PCC baru).'});
  results.D02 = {status: checks.every(c => c.status === 'PASS') ? 'PASS' : 'FAIL', checks};
  WJ('missing-tool/result.json', {format: 'LWFA_DIAGNOSTIC_RESULT_1', id: 'D02', runID, ...results.D02});
}

WJ('summary.json', {format: 'LWFA_DIAGNOSTICS_SUMMARY_1', runID, D01: results.D01.status, D02: results.D02.status, identityScope: results.identityScope});
console.log(`diagnostics: D01=${results.D01.status} D02=${results.D02.status} identityScope=${JSON.stringify({...results.identityScope, note: undefined, legacyCompat: results.identityScope.legacyCompat.status})}`);
for (const c of [...results.D01.checks, ...results.D02.checks]) if (c.status !== 'PASS') console.log('  FAIL ' + c.id + ': ' + c.detail);
