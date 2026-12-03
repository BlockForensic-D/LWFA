'use strict';
// FIX-06 verifier cost benchmark on identical inputs. Timed region = in-process wall time of ONE
// checker call (process.hrtime.bigint), or of one replay-plus-identity closure (Hist.replay +
// Creators.identities over blocks already in memory). Everything else (source/input locks, CSV,
// normalisation, signature comparison) runs outside the timer.
// Every warmup and measured call is validated: its semantic signature must equal the preflight
// signature, and the preflight output must equal the frozen expected outcome. Any exception,
// mismatch or non-positive time stops the run with bench_validation.json FAILED; partial raw data
// is kept only as bench_raw.partial.csv and never summarised.
// Usage: node bench.js --kit KIT --hc HC --camp CAMPAIGN --out RUN_DIR --run-id ID --reps N --warmup N --seed N [--python V]
// LWFA_BENCH_PROVIDER=/path/provider.js swaps the checkers for a test stub (acceptance tests B01-B05) when
// bench.js is called directly; run_all.sh refuses it (v2.1). bench_env.json records the provider's path,
// SHA-256 and whether it was overridden; the gate accepts only the locked scripts/lib/bench_provider_real.js.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const C = require('./lib/common');

const arg = (() => { const a = process.argv.slice(2), o = {}; for (let i = 0; i < a.length; i += 2) o[a[i].replace(/^--/, '')] = a[i + 1]; return o; })();
const die = m => { console.error('STOP: ' + m); process.exit(1); };
// B04: parameters are validated before anything is created or timed.
if (!/^[1-9][0-9]{0,5}$/.test(arg.reps || '')) die('BENCH_REPS must be an integer >= 1, got ' + JSON.stringify(arg.reps));
if (!/^(0|[1-9][0-9]{0,4})$/.test(arg.warmup || '')) die('BENCH_WARMUP must be an integer >= 0, got ' + JSON.stringify(arg.warmup));
if (!/^(0|[1-9][0-9]{0,9})$/.test(arg.seed || '') || Number(arg.seed) > 4294967295) die('BENCH_SEED must be an integer 0..4294967295, got ' + JSON.stringify(arg.seed));
for (const k of ['out', 'run-id']) if (!arg[k]) die('MISSING_ARG --' + k);
const REPS = Number(arg.reps), WARMUP = Number(arg.warmup), SEED = Number(arg.seed);
const OUT = path.resolve(arg.out), runID = arg['run-id'], BENCH = path.join(OUT, 'bench');

const providerFile = process.env.LWFA_BENCH_PROVIDER ? path.resolve(process.env.LWFA_BENCH_PROVIDER) : path.join(__dirname, 'lib', 'bench_provider_real.js');
const provider = require(providerFile).setup({KIT: arg.kit && path.resolve(arg.kit), HC: arg.hc && path.resolve(arg.hc), CAMP: arg.camp && path.resolve(arg.camp), OUT, runID});
fs.mkdirSync(BENCH);

const COLS = ['runID', 'phase', 'unit', 'rowID', 'snapshotKey', 'checker', 'rep', 'orderIndex', 'elapsedNs', 'elapsedMs', 'resultSignature', 'expectedSignature', 'validationStatus'];
const raw = [], fmtMs = ns => `${ns / 1000000n}.${String(ns % 1000000n).padStart(6, '0')}`;
const envStart = {loadavg: os.loadavg(), freeMemGiB: +(os.freemem() / 2 ** 30).toFixed(2), at: new Date().toISOString()};
function finish(status, detail) {
  const env = {format: 'LWFA_BENCH_ENV_2', runID, harnessVersion: C.readJson(path.join(C.HERE, 'config', 'run_contract.json')).harnessVersion,
    provider: {kind: provider.kind, file: path.relative(fs.realpathSync(C.HERE), fs.realpathSync(providerFile)), sha256: C.shaFile(providerFile), override: Boolean(process.env.LWFA_BENCH_PROVIDER)},
    node: process.version, v8: process.versions.v8, python: arg.python || null, platform: process.platform, arch: process.arch, osRelease: os.release(),
    cpu: os.cpus()[0]?.model || null, cpus: os.cpus().length, totalMemGiB: +(os.totalmem() / 2 ** 30).toFixed(2),
    start: envStart, end: {loadavg: os.loadavg(), freeMemGiB: +(os.freemem() / 2 ** 30).toFixed(2), at: new Date().toISOString()},
    process: {pid: process.pid, execPath: process.execPath, execArgv: process.execArgv},
    reps: REPS, warmup: WARMUP, seed: SEED,
    prng: 'mulberry32(seed >>> 0); Fisher-Yates shuffle of the full call list once per repetition (warmup reps included, in order -WARMUP..REPS-1)',
    timer: 'process.hrtime.bigint() around one call; elapsedNs integer; elapsedMs = elapsedNs/1e6 written exactly with 6 decimals',
    timedRegion: provider.timedRegion, excluded: 'source lock, input lock, file I/O of results, normalisation, projection and signature comparison (all outside the timer)',
    units: {rows: provider.units.map(u => ({rowID: u.rowID, snapshotKey: u.snapshotKey})), profiles: provider.profiles, snapshots: provider.snapshots},
    expectedSamples: {measuredVerifier: provider.units.length * provider.profiles.length * REPS, measuredReplay: provider.snapshots.length * REPS,
      warmupVerifier: provider.units.length * provider.profiles.length * WARMUP, warmupReplay: provider.snapshots.length * WARMUP},
    locks: provider.locks || null,
    note: 'Bukan benchmark transaksi tulis Fabric, jaringan, konsensus, atau eksekusi tool forensik. Cache filesystem dan JIT hangat setelah warmup. Kondisi mesin dicatat sederhana (loadavg awal/akhir); bukan jaminan mesin bebas gangguan.'};
  C.writeNewJson(path.join(BENCH, 'bench_env.json'), env);
  if (status === 'PASS') C.writeNew(path.join(BENCH, 'bench_raw.csv'), C.toCsv(raw, COLS));
  else if (raw.length) C.writeNew(path.join(BENCH, 'bench_raw.partial.csv'), C.toCsv(raw, COLS));
  C.writeNewJson(path.join(BENCH, 'bench_validation.json'), {format: 'LWFA_BENCH_VALIDATION_2', runID, status, ...detail});
  if (status !== 'PASS') die('benchmark FAILED: ' + JSON.stringify(detail.failure || detail));
}

// Preflight: every checker once per row against the frozen expected outcome; every replay once.
const expectedSig = new Map(), preflight = [];
for (const u of provider.units) for (const P of provider.profiles) {
  let r; try { r = provider.call(u.rowID, P); } catch (e) { finish('FAILED', {stage: 'preflight', failure: {rowID: u.rowID, checker: P, error: e.message}}); }
  const problem = provider.checkExpected(u.rowID, P, r);
  if (problem) finish('FAILED', {stage: 'preflight', failure: {rowID: u.rowID, checker: P, expectedOutcome: problem}});
  const sig = provider.signature(P, r);
  expectedSig.set(u.rowID + '|' + P, sig); preflight.push({rowID: u.rowID, checker: P, signature: sig, expectedOutcome: 'MATCH'});
}
for (const s of provider.snapshots) {
  let r; try { r = provider.replay(s); } catch (e) { finish('FAILED', {stage: 'preflight', failure: {snapshotKey: s, error: e.message}}); }
  const sig = provider.replaySignature(r), ref = provider.replayReference(s);
  if (!ref || ref !== sig) finish('FAILED', {stage: 'preflight', failure: {snapshotKey: s, replaySignature: sig, capabilityReplaySignature: ref || 'MISSING'}});
  expectedSig.set(s + '|REPLAY', sig); preflight.push({snapshotKey: s, checker: 'REPLAY', signature: sig, capabilityReplayMatch: true});
}

// Timed loop.
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rand = rng(SEED);
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const plan = [...provider.units.flatMap(u => provider.profiles.map(P => ({rowID: u.rowID, snapshotKey: u.snapshotKey, P}))), ...provider.snapshots.map(s => ({snapshotKey: s, P: 'REPLAY'}))];
for (let rep = -WARMUP; rep < REPS; rep++) {
  const order = shuffle([...plan]);
  for (let i = 0; i < order.length; i++) {
    const o = order[i], isReplay = o.P === 'REPLAY';
    let result, t0, t1;
    try {
      if (isReplay) { t0 = process.hrtime.bigint(); result = provider.replay(o.snapshotKey); t1 = process.hrtime.bigint(); }
      else { t0 = process.hrtime.bigint(); result = provider.call(o.rowID, o.P); t1 = process.hrtime.bigint(); }
    } catch (e) { finish('FAILED', {stage: 'timed', failure: {rep, orderIndex: i, rowID: o.rowID || null, snapshotKey: o.snapshotKey, checker: o.P, error: e.message}}); }
    // ---- outside the timer ----
    const ns = t1 - t0, sig = isReplay ? provider.replaySignature(result) : provider.signature(o.P, result);
    const exp = expectedSig.get((isReplay ? o.snapshotKey : o.rowID) + '|' + o.P);
    const status = ns <= 0n ? 'INVALID_TIME' : sig !== exp ? 'SIGNATURE_MISMATCH' : 'VALID';
    raw.push({runID, phase: rep < 0 ? 'WARMUP' : 'MEASURED', unit: isReplay ? 'REPLAY' : 'ASSESSMENT', rowID: isReplay ? '' : o.rowID, snapshotKey: o.snapshotKey,
      checker: o.P, rep, orderIndex: i, elapsedNs: ns.toString(), elapsedMs: ns > 0n ? fmtMs(ns) : '', resultSignature: sig, expectedSignature: exp, validationStatus: status});
    if (status !== 'VALID') finish('FAILED', {stage: 'timed', failure: raw.at(-1)});
  }
}
finish('PASS', {stage: 'complete', preflight, samples: {measured: raw.filter(r => r.phase === 'MEASURED').length, warmup: raw.filter(r => r.phase === 'WARMUP').length},
  allCallsValidated: raw.length});
console.log(`bench: PASS provider=${provider.kind} measured=${raw.filter(r => r.phase === 'MEASURED').length} warmup=${raw.filter(r => r.phase === 'WARMUP').length} reps=${REPS} seed=${SEED}`);
