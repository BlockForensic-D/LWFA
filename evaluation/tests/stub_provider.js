'use strict';
// TEST-ONLY benchmark provider (acceptance tests B01, B02, B05). It exposes the same interface as
// scripts/lib/bench_provider_real.js but never touches the kit: two synthetic rows on one synthetic
// snapshot. bench_env.json records provider.kind = 'STUB'; the gate never accepts a STUB run as a
// scientific result (check B00.bench-provider-real).
// LWFA_STUB_MODE:
//   ok                       every call returns the same content as in preflight
//   change-after-preflight   one checker returns different content on its 3rd timed call (B01)
//   replay-content-change    replay returns the same number of records but one record differs, after preflight (B02)
//   replay-wrong-at-preflight replay content already differs from the capability replay reference at preflight (B02)
//   slow-warmup              warmup calls busy-wait 3 ms, measured calls do not (B05: warmup must not enter the statistics)
const C = require('../scripts/lib/common');

function setup() {
  const mode = process.env.LWFA_STUB_MODE || 'ok';
  const profiles = ['T0', 'T1', 'HB', 'T2', 'T3'];
  const units = [{rowID: 'STUB-A/a1', snapshotKey: 'STUB/s1'}, {rowID: 'STUB-B/b1', snapshotKey: 'STUB/s1'}];
  const nPre = units.length * profiles.length;
  // Each repetition holds exactly units x profiles checker calls, so the first nPre*WARMUP timed calls are warmup calls.
  const wi = process.argv.indexOf('--warmup'), warmupCalls = nPre * (wi > 0 ? Number(process.argv[wi + 1]) : 0);
  let calls = 0, replays = 0;
  const replayGood = () => ({records: [{id: 'r1', v: 'a'}, {id: 'r2', v: 'b'}]});
  const replayBad = () => ({records: [{id: 'r1', v: 'a'}, {id: 'r2', v: 'B'}]});
  const busy = ms => { const end = process.hrtime.bigint() + BigInt(ms) * 1000000n; while (process.hrtime.bigint() < end); };
  return {
    kind: 'STUB',
    timedRegion: 'STUB: constant synthetic objects (tests only)',
    units, profiles, snapshots: ['STUB/s1'], locks: null,
    call(rowID, P) {
      calls++;
      const timed = calls - nPre;                       // 1-based index of the timed call, <= 0 during preflight
      if (mode === 'slow-warmup' && timed > 0 && timed <= warmupCalls) busy(3);
      const value = mode === 'change-after-preflight' && P === 'T2' && rowID === 'STUB-A/a1' && timed > 0 && ++this._t2 >= 3 ? 2 : 1;
      return {rowID, P, value};
    },
    _t2: 0,
    replay() {
      replays++;
      if (mode === 'replay-wrong-at-preflight') return replayBad();
      if (mode === 'replay-content-change' && replays > 1) return replayBad();
      return replayGood();
    },
    signature: (P, r) => C.canonSha(r),
    replaySignature: r => C.canonSha(r),
    replayReference: () => C.canonSha(replayGood()),
    checkExpected: () => null
  };
}
module.exports = {setup};
