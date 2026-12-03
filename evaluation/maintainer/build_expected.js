'use strict';
// MAINTAINER TOOL, run once to draft config/expected_outcomes.json from a reviewed capability run;
// run_all.sh never calls it. It refuses to draft unless the run reproduced all 37 archived T3
// assessments canonically, every transcribed author requirement passed, the legacy CSVs and the
// researcher's frozen 24-pair comparison agree, and the class counts equal the guide's §2.2 table.
// The draft is then read by a person and frozen. It is a reproduction target, not an independent oracle.
// Usage: node maintainer/build_expected.js RUN_DIR NEW_EXPECTED_JSON
const fs = require('node:fs'), path = require('node:path');
const C = require('../scripts/lib/common'), {outcomeOf} = require('../scripts/lib/normalize');
const [RUN, OUT] = process.argv.slice(2).map(p => path.resolve(p));
if (fs.existsSync(OUT)) throw new Error('REFUSE_OVERWRITE ' + OUT);
const cap = f => C.readJson(path.join(RUN, 'capability', f));
const GUIDE_2_2 = {
  A_PACKAGE_MANIPULATION: {n: 6, hard: {T0: 2, T1: 4, HB: 4, T2: 6, T3: 6}, anyT3: 6},
  B_DISCLOSURE_OMISSION: {n: 5, hard: {T0: 0, T1: 0, HB: 0, T2: 0, T3: 5}, anyT3: 5},
  C_HONEST_PACKAGE_OUTSTANDING_CONCERN: {n: 5, hard: {T0: 0, T1: 0, HB: 0, T2: 0, T3: 0}, anyT3: 5},
  CONTROL: {n: 21, hard: {T0: 0, T1: 0, HB: 0, T2: 0, T3: 0}, anyT3: 2}};
const stop = m => { console.error('REFUSE: ' + m); process.exit(1); };
const rr = cap('replay_receipt.json'); if (rr.reproduced !== 37 || cap('replay_diffs.json').length) stop('replay not 37/37');
const req = cap('requirements_check.json'); if (req.failed) stop('author requirements failed: ' + req.failed);
if (cap('compat/compat_check.json').checks.some(c => c.status !== 'PASS')) stop('legacy compat failed');
if (cap('hb_vs_frozen_comparison.json').status !== 'PASS') stop('frozen 24-pair comparison failed');
const cs = cap('class_summary.json').classes;
for (const [k, v] of Object.entries(GUIDE_2_2)) if (cs[k].n !== v.n || cs[k].any.T3 !== v.anyT3 || Object.entries(v.hard).some(([P, n]) => cs[k].hard[P] !== n)) stop('class counts differ from guide §2.2 for ' + k);
const recs = fs.readFileSync(path.join(RUN, 'capability', 'normalized.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
const outcomes = {};
for (const r of recs) { if (r.execution !== 'COMPLETED') stop('operational error ' + r.rowID + ' ' + r.checker); (outcomes[r.rowID] = outcomes[r.rowID] || {})[r.checker] = outcomeOf(r); }
fs.writeFileSync(OUT, JSON.stringify({format: 'LWFA_EXPECTED_OUTCOMES_2', status: 'FROZEN_AFTER_REVIEW',
  meaning: 'Exact expected outcome per row x profile for PCC v0.8.1 frozen inputs (Jalur A): dimension states, hard findings as dimension|code|rawReason|subjectRefs|missingRefs, advisories as code|subjectRefs. Reproduction target, cross-checked against the kit author assertions (requirements.json), the legacy ladder CSVs, the researcher\'s frozen HashCoC 24-pair comparison and guide §2.2. Not an independent oracle.',
  draftedFrom: {runID: rr.runID, normalizedSHA256: C.shaFile(path.join(RUN, 'capability', 'normalized.jsonl'))},
  classCounts: {source: 'Panduan Perbaikan §2.2 (definisi: jumlah baris dengan >=1 hard finding; T3 any = hard OR advisory)', classes: GUIDE_2_2},
  identityScope: {source: 'Audit cakupan identitas 5 Okt (paket ladder) dan identity_scope.csv lama; dihitung ulang tiap run oleh diagnostics.js',
    values: {assessments: 37, P_subset_D: 36, D_equals_required: 37, T3_creatorBound: 37, withRecordsOutsideD: 19, occurrencesOutsideD: 109,
      uniqueSnapshotRecordPairsOutsideD: 82, uniqueCaseRecordsOutsideD: 52}},
  controlAdvisories: {source: 'Panduan §2.2 dan R05', rows: {'SR-03/correct-version': ['UNRESOLVED_PREDECESSOR_CHALLENGE'], 'SR-06/shared-source': ['UNRESOLVED_PREDECESSOR_CHALLENGE']}},
  outcomes}, null, 1) + '\n', {flag: 'wx'});
console.log(`expected outcomes drafted: rows=${Object.keys(outcomes).length} records=${recs.length}`);
