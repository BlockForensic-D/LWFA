'use strict';
// Atomic run receipt (FIX-02) and per-stage manifests (FIX-01: which files THIS run produced).
//   init     --out RUN_DIR --run-id ID --args JSON --bench 0|1 --reps N --warmup N --seed N --cadence 0|1
//   stage    --out RUN_DIR --stage NAME                 mark the stage now running
//   done     --out RUN_DIR --stage NAME                 write <stage>/stage-manifest.json, mark stage complete
//   fail     --out RUN_DIR --stage NAME --error TEXT    FAILED; overwrites COMPLETE only for --stage final-verify (v2.1)
//   complete --out RUN_DIR --gate-exit N                COMPLETE + scientificMatch from validation.json; N must be 0 for PASS, 2 for FAIL (v2.2)
//   final-verified --out RUN_DIR --verify-exit N        records that the read-only re-verification agreed (v2.1)
// A receipt that cannot be written is an error (nonzero exit), never a silent success.
const fs = require('node:fs'), path = require('node:path');
const C = require('./lib/common');
const a = process.argv.slice(2), cmd = a[0], o = {};
for (let i = 1; i < a.length; i += 2) o[a[i].replace(/^--/, '')] = a[i + 1];
const OUT = path.resolve(o.out), F = path.join(OUT, 'run-receipt.json');
const now = () => new Date().toISOString();
const read = () => C.readJson(F);
const save = r => C.writeJson(F, {...r, updatedAt: now()});

function listFiles(root, rel = '') {
  const out = [];
  for (const name of fs.readdirSync(path.join(root, rel)).sort()) {
    const r = rel ? rel + '/' + name : name, st = fs.lstatSync(path.join(root, r));
    if (st.isSymbolicLink()) throw new Error('SYMLINK_IN_OUTPUT ' + r);
    if (st.isDirectory()) out.push(...listFiles(root, r)); else out.push(r);
  }
  return out;
}

if (cmd === 'init') {
  if (fs.existsSync(F)) throw new Error('RECEIPT_EXISTS');
  const bench = o.bench === '1';
  C.writeJson(F, {format: 'LWFA_RUN_RECEIPT_2', harnessVersion: C.readJson(path.join(C.HERE, 'config', 'run_contract.json')).harnessVersion,
    runID: o['run-id'], createdAt: now(), updatedAt: now(),
    runStatus: 'RUNNING', scientificMatch: 'PENDING', stage: 'init', completedStages: [], error: null,
    requestedStages: {preflight: true, capability: true, diagnostics: true, bench, cadence: o.cadence === '1'},
    bench: bench ? {reps: Number(o.reps), warmup: Number(o.warmup), seed: Number(o.seed)} : null,
    args: JSON.parse(o.args || '{}'),
    meaning: 'runStatus = operasional (RUNNING/COMPLETE/FAILED); scientificMatch = kecocokan dengan expected outcomes (PASS/FAIL). Keduanya terpisah.'});
} else if (cmd === 'stage') {
  const r = read(); if (r.runStatus !== 'RUNNING') throw new Error('RECEIPT_NOT_RUNNING'); save({...r, stage: o.stage});
} else if (cmd === 'done') {
  const r = read(); if (r.runStatus !== 'RUNNING') throw new Error('RECEIPT_NOT_RUNNING');
  const dir = path.join(OUT, o.stage);
  const files = listFiles(dir).filter(f => f !== 'stage-manifest.json').map(f => ({path: f, bytes: fs.statSync(path.join(dir, f)).size, sha256: C.shaFile(path.join(dir, f))}));
  C.writeNewJson(path.join(dir, 'stage-manifest.json'), {format: 'LWFA_STAGE_MANIFEST_2', runID: r.runID, stage: o.stage, createdAt: now(), files});
  save({...r, completedStages: [...r.completedStages, o.stage]});
} else if (cmd === 'fail') {
  const r = read();
  if (r.runStatus === 'COMPLETE' && o.stage !== 'final-verify') process.exit(0);
  if (r.runStatus === 'COMPLETE') // the read-only re-verification of the finished run did not agree: the run is not a result
    save({...r, runStatus: 'FAILED', scientificMatch: 'NOT_EVALUATED', scientificMatchAtValidation: r.scientificMatch, stage: 'final-verify',
      finalVerify: {status: 'FAILED', at: now()}, error: 'FINAL_VERIFY_FAILED: ' + (o.error || 'unknown')});
  else save({...r, runStatus: 'FAILED', scientificMatch: r.scientificMatch === 'PENDING' ? 'NOT_EVALUATED' : r.scientificMatch, stage: o.stage || r.stage, error: o.error || 'unknown'});
} else if (cmd === 'complete') {
  const r = read(); if (r.runStatus !== 'RUNNING') throw new Error('RECEIPT_NOT_RUNNING');
  const v = C.readJson(path.join(OUT, 'validation.json'));
  if (v.runID !== r.runID || v.structural !== 'PASS') throw new Error('VALIDATION_NOT_STRUCTURAL_PASS');
  // v2.2 (R21-02): the recorded exit belongs to the recorded verdict, and the hashed root files come from the
  // run contract, the same list gate.py requires (config/run_contract.json receiptRootFiles).
  const exitOf = {PASS: '0', FAIL: '2'};
  if (exitOf[v.scientificMatch] === undefined || o['gate-exit'] !== exitOf[v.scientificMatch])
    throw new Error(`GATE_EXIT_DISAGREES_WITH_VALIDATION: --gate-exit ${o['gate-exit']} for scientificMatch ${v.scientificMatch}`);
  const rootFiles = C.readJson(path.join(C.HERE, 'config', 'run_contract.json')).receiptRootFiles
    .map(f => ({path: f, sha256: C.shaFile(path.join(OUT, f))}));
  const stageManifests = ['capability', 'diagnostics', 'bench', 'cadence'].filter(s => fs.existsSync(path.join(OUT, s, 'stage-manifest.json')))
    .map(s => ({stage: s, sha256: C.shaFile(path.join(OUT, s, 'stage-manifest.json'))}));
  save({...r, runStatus: 'COMPLETE', scientificMatch: v.scientificMatch, stage: 'complete', gateExit: Number(o['gate-exit']), rootFiles, stageManifests});
} else if (cmd === 'final-verified') {
  const r = read(); if (r.runStatus !== 'COMPLETE' || !/^[02]$/.test(o['verify-exit'] || '') || r.gateExit !== Number(o['verify-exit'])) throw new Error('RECEIPT_FINAL_VERIFY_DISAGREES');
  save({...r, finalVerify: {status: 'PASS', exit: Number(o['verify-exit']), at: now()}});
} else throw new Error('UNKNOWN_COMMAND ' + cmd);
