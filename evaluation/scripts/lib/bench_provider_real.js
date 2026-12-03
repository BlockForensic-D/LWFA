'use strict';
// The real benchmark provider: the same registry, adapters (profiles.js) and normalisation as the
// capability run, the frozen expected outcomes, and the capability run's replay signatures.
const fs = require('node:fs'), path = require('node:path');
const C = require('./common'), kit = require('./kit'), Prof = require('./profiles');
const {normalize, outcomeOf} = require('./normalize'), {signature} = require('./project');

function setup({KIT, HC, CAMP, OUT, runID}) {
  if (!KIT || !HC || !CAMP) throw new Error('REAL_PROVIDER_NEEDS --kit --hc --camp');
  const CFG = path.join(C.HERE, 'config');
  const reg = C.loadRegistry(path.join(CFG, 'rows.json'), C.readJson(path.join(CFG, 'profiles.json')));
  const expected = C.readJson(path.join(CFG, 'expected_outcomes.json'));
  const lock = C.readJson(path.join(OUT, 'source-lock.json')), inputLock = C.readJson(path.join(OUT, 'input-lock-before.json'));
  if (lock.runID !== runID || lock.status !== 'PASS' || inputLock.runID !== runID || inputLock.status !== 'PASS') throw new Error('LOCKS_NOT_PASSED_FOR_THIS_RUN');
  const capReplay = path.join(OUT, 'capability', 'replay_receipt.json');
  if (!fs.existsSync(capReplay)) throw new Error('CAPABILITY_REPLAY_RECEIPT_MISSING: the benchmark replay check needs capability/replay_receipt.json of this run');
  const capR = C.readJson(capReplay);
  if (capR.runID !== runID) throw new Error('CAPABILITY_REPLAY_RECEIPT_OTHER_RUN');
  const replayRef = new Map(capR.snapshots.map(s => [s.snapshotPath + '|' + s.caseID, s.replaySignature]));
  const K = kit.load(KIT, HC), net = kit.network(CAMP);
  const snaps = new Map(), keyOf = row => row.snapshotPath + '|' + row.requestRef.caseID, calls = new Map(), snapKeyOf = new Map();
  for (const row of reg.rows) {
    if (!snaps.has(keyOf(row))) snaps.set(keyOf(row), kit.readSnapshot(K, CAMP, net, row.snapshotPath, row.requestRef.caseID));
    calls.set(row.rowID, Prof.calls(K, CAMP, row, snaps.get(keyOf(row))));
    snapKeyOf.set(row.snapshotKey, keyOf(row));
  }
  const snapshots = [...new Set(reg.rows.map(r => r.snapshotKey))], rowByID = new Map(reg.rows.map(r => [r.rowID, r]));
  return {
    kind: 'REAL',
    timedRegion: 'Verifier: one call of the profile entrypoint on preloaded snapshot/identities (includes the checker\'s own package file reads). Replay: Hist.replay + Creators.identities over block buffers already in memory ("replay-plus-identity"; excludes reading blocks from disk; not total blockchain retrieval cost).',
    units: reg.rows.map(r => ({rowID: r.rowID, snapshotKey: r.snapshotKey})),
    profiles: Prof.PROFILE_IDS,
    snapshots,
    locks: {sourceLockDigest: lock.digest, inputLockSHA256: inputLock.sha256, registrySHA256: C.shaFile(path.join(CFG, 'rows.json')),
      expectedOutcomesSHA256: C.shaFile(path.join(CFG, 'expected_outcomes.json'))},
    call: (rowID, P) => calls.get(rowID)[P](),
    replay: s => snaps.get(snapKeyOf.get(s)).replay(),
    signature: (P, r) => signature(r, P),
    replaySignature: r => C.canonSha(kit.projectReplay(K, r)),
    replayReference: s => replayRef.get(snapKeyOf.get(s)) || null,
    checkExpected(rowID, P, r) {
      const got = outcomeOf(normalize({runID, rowID, checker: P, checkerVersion: '', raw: r, error: null, rawOutputRef: '', rawOutputSHA256: '',
        presented: rowByID.get(rowID).presentedDisclosurePath !== null}));
      const want = expected.outcomes[rowID]?.[P];
      return want && C.canon(got) === C.canon(want) ? null : `outcome ${JSON.stringify(got)} != expected ${JSON.stringify(want)}`;
    }
  };
}
module.exports = {setup};
