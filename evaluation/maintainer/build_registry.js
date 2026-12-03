'use strict';
// MAINTAINER TOOL, run once to draft config/rows.json; run_all.sh never calls it.
// Source of the mapping: scripts/map.js of LWFA_PCC_Ladder_Tinjauan_20261005 (copied below
// verbatim as LEGACY_MAP) plus the defect classes of its ladder_summary.py. requestRef is read
// from each archived assessment and packageRecordRef from the replayed snapshot, then both are
// frozen; at run time they are only checked, never re-derived from the archive.
// Usage: node maintainer/build_registry.js KIT_DIR CAMPAIGN_DIR NEW_ROWS_JSON
const fs = require('node:fs'), path = require('node:path');
const [KIT, CAMP, OUT] = process.argv.slice(2).map(p => path.resolve(p));
const K = require('../scripts/lib/kit').load(KIT, null);
const {readJson} = require('../scripts/lib/common');
if (fs.existsSync(OUT)) throw new Error('REFUSE_OVERWRITE ' + OUT);

const N = ['review-package', 'package'];
const LEGACY_MAP = {
 'SR-00': {'normal': ['normal-history', ...N, null, 'CONTROL']},
 'SR-01': {'positive-control': ['positive-control-history', ...N, null, 'CONTROL'],
           'substituted-byte': ['positive-control-history', 'review-package', 'trial-copies/substituted-cron', null, 'INTERVENTION']},
 'SR-02': {'revised-basis-control': ['revised-basis-control', 'revised-basis-package', 'packages/revised-basis-package', null, 'CONTROL']},
 'SR-03': {'wrong-version': ['version-binding-history', ...N, null, 'INTERVENTION'],
           'correct-version': ['version-binding-history', 'package-v2', 'packages/package-v2', null, 'CONTROL']},
 'SR-04': {'omitted-limitation': ['omitted-limitation-history', 'omitted-limitation-record', 'trial-copies/omitted-limitation', null, 'INTERVENTION'],
           'limitation-control': ['omitted-limitation-history', ...N, null, 'CONTROL']},
 'SR-05': {'omitted-challenge': ['challenge-history', 'omitted-challenge-record', 'trial-copies/omitted-challenge', null, 'INTERVENTION'],
           'history-control': ['challenge-history', ...N, null, 'CONTROL'],
           'omitted-observation': ['challenge-history', ...N, 'presented-history-omission.json', 'INTERVENTION']},
 'SR-06': {'shared-source': ['shared-source', 'shared-source-package', 'packages/shared-source-package', null, 'CONTROL']},
 'SR-07': {'response-history': ['response-history-history', ...N, null, 'CONTROL']},
 'SR-08': {'disposition-history': ['disposition-history-history', ...N, null, 'CONTROL']},
 'SR-09': {'historical-control': ['historical-control-history', ...N, null, 'CONTROL'],
           'stale-checkpoint': ['current-checkpoint-history', 'rebound-stale-checkpoint-record', 'trial-copies/rebound-stale-checkpoint', null, 'INTERVENTION'],
           'current-checkpoint': ['current-checkpoint-history', 'current-checkpoint-package', 'packages/current-checkpoint-package', null, 'CONTROL'],
           'historical-replay': ['historical-control-history', ...N, null, 'CONTROL']},
 'SR-10': {'availability-control': ['availability-control-history', ...N, null, 'CONTROL'],
           'missing-bytes': ['availability-control-history', 'review-package', 'trial-copies/missing-bashrc', null, 'INTERVENTION']},
 'SR-11': {'unrelated-branch': ['unrelated-branch', 'scope-package', 'packages/scope-package', null, 'CONTROL']},
 'SR-12': {'determinism-first': ['determinism-history', ...N, null, 'CONTROL'],
           'determinism-second': ['determinism-history', ...N, null, 'CONTROL']},
 'SR-13': {'sr13-stale-package-assessment': ['sr13-stale-package-assessment', 'sr13-stale-package', 'packages/sr13-stale-package', null, 'INTERVENTION'],
           'sr13-fresh-package-assessment': ['sr13-fresh-package-assessment', 'sr13-fresh-package', 'packages/sr13-fresh-package', null, 'CONTROL']},
 'SR-13b': {'sr13b-current': ['sr13b-current-endpoint', 'sr13b-package', 'packages/sr13b-package', null, 'INTERVENTION'],
            'sr13b-omission': ['sr13b-current-endpoint', 'sr13b-package', 'packages/sr13b-package', 'sr13b-presented-omission.json', 'INTERVENTION'],
            'sr13b-historical-control': ['sr13b-historical-endpoint', 'sr13b-package', 'packages/sr13b-package', null, 'CONTROL']},
 'SR-14': {'sr14-v2-package-assessment': ['sr14-v2-package-assessment', 'sr14-v2-package', 'packages/sr14-v2-package', null, 'INTERVENTION'],
           'sr14-disposed-control': ['sr14-disposed-control', 'sr14-v2-package', 'packages/sr14-v2-package', null, 'CONTROL']},
 'SR-14b': {'sr14b-v3-package-assessment': ['sr14b-v3-package-assessment', 'sr14b-v3-package', 'packages/sr14b-v3-package', null, 'INTERVENTION']},
 'SR-16': {'sr16-prior-package-assessment': ['sr16-prior-package-assessment', 'sr16-prior-package', 'packages/sr16-prior-package', null, 'CONTROL'],
           'sr16-unresolved': ['sr16-unresolved-endpoint', 'sr16-new-package', 'packages/sr16-new-package', null, 'INTERVENTION'],
           'sr16-omission-sr16-prior-request': ['sr16-unresolved-endpoint', 'sr16-new-package', 'packages/sr16-new-package', 'sr16-omitted-sr16-prior-request.json', 'INTERVENTION'],
           'sr16-omission-sr16-prior-observation': ['sr16-unresolved-endpoint', 'sr16-new-package', 'packages/sr16-new-package', 'sr16-omitted-sr16-prior-observation.json', 'INTERVENTION'],
           'sr16-omission-sr16-prior-review-challenge': ['sr16-unresolved-endpoint', 'sr16-new-package', 'packages/sr16-new-package', 'sr16-omitted-sr16-prior-review-challenge.json', 'INTERVENTION'],
           'sr16-disposed-control': ['sr16-disposed-control', 'sr16-new-package', 'packages/sr16-new-package', null, 'CONTROL']}
};
// ladder_summary.py CLASS (unlisted rows are controls there; here every row is explicit).
const A = 'A_PACKAGE_MANIPULATION', B = 'B_DISCLOSURE_OMISSION', C = 'C_HONEST_PACKAGE_OUTSTANDING_CONCERN';
const CLASS = {'SR-01/substituted-byte': A, 'SR-03/wrong-version': A, 'SR-04/omitted-limitation': A, 'SR-05/omitted-challenge': A,
  'SR-09/stale-checkpoint': A, 'SR-10/missing-bytes': A, 'SR-05/omitted-observation': B, 'SR-13b/sr13b-omission': B,
  'SR-16/sr16-omission-sr16-prior-request': B, 'SR-16/sr16-omission-sr16-prior-observation': B,
  'SR-16/sr16-omission-sr16-prior-review-challenge': B, 'SR-13/sr13-stale-package-assessment': C, 'SR-13b/sr13b-current': C,
  'SR-14/sr14-v2-package-assessment': C, 'SR-14b/sr14b-v3-package-assessment': C, 'SR-16/sr16-unresolved': C};

const net = require('../scripts/lib/kit').network(CAMP), cache = new Map(), rows = [];
for (const [sc, items] of Object.entries(LEGACY_MAP)) for (const [label, [snap, recID, pkgRel, presented, kind]] of Object.entries(items)) {
  const rowID = sc + '/' + label, assessmentPath = `cases/${sc}/assessments/${label}.json`;
  const archived = readJson(path.join(CAMP, assessmentPath));
  const snapshotPath = `cases/${sc}/snapshots/${snap}`;
  const key = snapshotPath + '|' + archived.requestRef.caseID;
  if (!cache.has(key)) cache.set(key, require('../scripts/lib/kit').readSnapshot(K, CAMP, net, snapshotPath, archived.requestRef.caseID));
  const S = cache.get(key), pkg = S.snapshot.records.get(recID);
  rows.push({rowID, scenario: sc, assessment: label, kind, defectClass: CLASS[rowID] || (kind === 'CONTROL' ? 'CONTROL' : null),
    snapshotKey: sc + '/' + snap, snapshotPath, requestRef: archived.requestRef, packageRecordID: recID,
    packageRecordRef: K.m.recordRef(pkg), packageRelativePath: pkgRel, presentedDisclosurePath: presented,
    archivedAssessmentPath: assessmentPath});
}
fs.writeFileSync(OUT, JSON.stringify({format: 'LWFA_ROW_REGISTRY_2', status: 'LOCKED_AFTER_REVIEW', expectedRowCount: rows.length,
  provenance: 'Drafted by maintainer/build_registry.js from the ladder package map.js and ladder_summary.py classes; requestRef from archived assessments, packageRecordRef from replayed Org3 snapshots; reviewed and frozen 2026-10-05.',
  note: '37 assessment rows: 16 labelled interventions and 21 controls in 18 scenario families of one bounded SecRespond case. Not 37 independent incidents. SR-12 determinism-first/second are a determinism repeat, not a new case.',
  rows}, null, 1) + '\n', {flag: 'wx'});
console.log(`rows=${rows.length} snapshots=${cache.size}`);
