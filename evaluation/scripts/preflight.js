'use strict';
// FIX-02 preflight: output guard, benchmark parameters, source lock, input lock, registry snapshot.
// Every subcommand exits nonzero on failure; nothing here writes outside the run directory.
//   guard-out   --out P --protect ROOT [--protect ROOT ...] [--allow-under DIR]
//   params      --reps N --warmup N --seed N
//   source-lock --kit K --hc HC --out FILE --run-id ID [--python VERSION] [--compare-to BEFORE_SOURCE_LOCK]
//   input-lock  --root DIR --out FILE --run-id ID [--pin campaign] [--reference INVENTORY_JSON] [--compare-to BEFORE_FILE]
//   registry    [--rows FILE] [--out FILE]   (validate; with --out also copy the locked registry)
const fs = require('node:fs'), path = require('node:path');
const C = require('./lib/common');

const argv = process.argv.slice(2), cmd = argv[0];
const multi = {}, single = {};
for (let i = 1; i < argv.length; i += 2) {
  const k = argv[i].replace(/^--/, ''), v = argv[i + 1];
  if (v === undefined) die('MISSING_VALUE --' + k);
  (multi[k] = multi[k] || []).push(v); single[k] = v;
}
function die(msg) { console.error('STOP: ' + msg); process.exit(1); }
const need = k => single[k] ?? die('MISSING_ARG --' + k);
const pins = C.readJson(path.join(C.HERE, 'config', 'source-pins.json'));

if (cmd === 'guard-out') guardOut();
else if (cmd === 'params') params();
else if (cmd === 'source-lock') sourceLock();
else if (cmd === 'input-lock') inputLock();
else if (cmd === 'registry') registry();
else die('UNKNOWN_COMMAND ' + cmd);

// Reject OUT that exists (file, dir or symlink), lies inside a protected root, or is an ancestor of one.
// Both the literal path and the path with existing symlinks resolved are tested. No write happens here.
function guardOut() {
  const out = path.resolve(need('out'));
  let st = null; try { st = fs.lstatSync(out); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (st) die(`OUT_EXISTS (${st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'directory' : 'file'}): ${out}`);
  const real = C.realish(out), allow = (multi['allow-under'] || []).map(p => C.realish(p));
  for (const root of multi.protect || []) {
    if (!fs.existsSync(root)) die('PROTECTED_ROOT_MISSING ' + root);
    const r = fs.realpathSync(root), lit = path.resolve(root);
    for (const [o, rr] of [[out, lit], [real, r], [out, r], [real, lit]]) {
      if (C.inside(rr, o)) die(`OUT_IS_ANCESTOR_OF_INPUT: ${out} contains ${root}`);
      if (C.inside(o, rr) && !allow.some(a => C.inside(real, a) && real !== a)) die(`OUT_INSIDE_INPUT: ${out} is inside ${root}`);
    }
  }
  console.log('OUT guard: OK ' + out);
}

function params() {
  const reps = need('reps'), warmup = need('warmup'), seed = need('seed');
  if (!/^[1-9][0-9]{0,5}$/.test(reps)) die('BENCH_REPS must be an integer 1..999999, got ' + JSON.stringify(reps));
  if (!/^(0|[1-9][0-9]{0,4})$/.test(warmup)) die('BENCH_WARMUP must be an integer >= 0, got ' + JSON.stringify(warmup));
  if (!/^(0|[1-9][0-9]{0,9})$/.test(seed) || Number(seed) > 4294967295) die('BENCH_SEED must be an integer 0..4294967295, got ' + JSON.stringify(seed));
  console.log(`bench params: OK reps=${reps} warmup=${warmup} seed=${seed}`);
}

function listFiles(root, rel = '') {
  const out = [];
  for (const name of fs.readdirSync(path.join(root, rel)).sort()) {
    const r = rel ? rel + '/' + name : name, st = fs.lstatSync(path.join(root, r));
    if (st.isDirectory()) out.push(...listFiles(root, r)); else out.push(r);
  }
  return out;
}

function sourceLock() {
  const KIT = path.resolve(need('kit')), HC = path.resolve(need('hc')), file = need('out'), runID = need('run-id');
  const problems = [], P = (code, detail) => problems.push(code + (detail ? ': ' + detail : ''));
  const shaOr = f => { try { return C.shaFile(f); } catch { return null; } };

  // 1. Harness: SHA256SUMS lists every shipped file; executed directories may not hold unlisted files.
  const sumsFile = path.join(C.HERE, 'SHA256SUMS');
  const sums = fs.existsSync(sumsFile) ? fs.readFileSync(sumsFile, 'utf8').trim().split('\n').map(l => { const m = l.match(/^([0-9a-f]{64}) [ *](.+)$/); if (!m) P('HARNESS_SUMS_LINE', l); return m ? {sha256: m[1], path: m[2]} : null; }).filter(Boolean) : (P('HARNESS_SHA256SUMS_MISSING'), []);
  const seen = []; // [scope, path, observed sha256] of every verified source file -> sourceInventoryDigest (v2.1)
  for (const s of sums) { const got = shaOr(path.join(C.HERE, s.path)); seen.push(['HARNESS', s.path, got]); if (got !== s.sha256) P('HARNESS_FILE_CHANGED', s.path); }
  const listed = new Set(sums.map(s => s.path));
  for (const dir of ['scripts', 'config', 'tests', 'reference']) if (fs.existsSync(path.join(C.HERE, dir)))
    for (const f of listFiles(C.HERE, dir)) if (!listed.has(f)) P('HARNESS_UNLISTED_FILE', f);
  for (const f of ['run_all.sh', 'README.md']) if (!listed.has(f)) P('HARNESS_FILE_NOT_LISTED', f);

  // 2. Kit release manifest contents, expectations, executed module directories, installed dependencies.
  const relFile = path.join(KIT, pins.kit.releaseManifest), relSha = shaOr(relFile);
  if (relSha !== pins.kit.releaseManifestSHA256) P('KIT_RELEASE_MANIFEST_SHA256', `${relSha} != ${pins.kit.releaseManifestSHA256}`);
  let kitFiles = 0;
  if (relSha) for (const [p, h] of Object.entries(C.readJson(relFile).files)) { kitFiles++; const got = shaOr(path.join(KIT, p)); seen.push(['KIT', p, got]); if (got !== h) P('KIT_FILE_CHANGED', p); }
  if (shaOr(path.join(KIT, 'expectations.json')) !== pins.kit.expectationsSHA256) P('KIT_EXPECTATIONS_SHA256');
  const kitListed = relSha ? new Set(Object.keys(C.readJson(relFile).files)) : new Set();
  for (const dir of pins.kit.moduleDirs) if (fs.existsSync(path.join(KIT, dir)))
    for (const f of listFiles(KIT, dir)) if (!f.includes('/node_modules/') && !kitListed.has(f)) P('KIT_UNLISTED_MODULE_FILE', f);
  const lockPath = path.join(KIT, pins.kit.dependencyLock), deps = {lockSHA256: shaOr(lockPath), packagesVerified: 0};
  if (deps.lockSHA256 !== pins.kit.dependencyLockSHA256) P('KIT_DEPENDENCY_LOCK_SHA256', `${deps.lockSHA256} != ${pins.kit.dependencyLockSHA256}`); // pinned in v2.2
  if (deps.lockSHA256 && kitListed.has(pins.kit.dependencyLock)) {
    const base = path.dirname(lockPath);
    for (const [p, info] of Object.entries(C.readJson(lockPath).packages || {})) {
      if (!p) continue;
      const pj = path.join(base, p, 'package.json');
      if (!fs.existsSync(pj)) { if (!info.optional && !info.dev) P('KIT_DEPENDENCY_MISSING', p); continue; }
      const v = C.readJson(pj).version;
      if (v !== info.version) P('KIT_DEPENDENCY_VERSION', `${p} ${v} != ${info.version}`); else deps.packagesVerified++;
    }
    deps.fabricShim = fs.existsSync(path.join(base, 'node_modules/fabric-shim/package.json')) ? C.readJson(path.join(base, 'node_modules/fabric-shim/package.json')).version : null;
    if (deps.fabricShim !== pins.kit.fabricShimVersion) P('KIT_FABRIC_SHIM_VERSION', String(deps.fabricShim));
    // Scope (v2.1, stated precisely): each locked package is checked by the version in its package.json,
    // not by file hashes. The whole runtime tree is hashed and must not change during the run (compared
    // with the before-run lock); it is recorded, not pinned, because npm installs differ between machines.
    deps.scope = 'versi package.json per paket terhadap package-lock.json; isi file node_modules tidak dipin, tetapi digest pohonnya dicatat dan harus sama sebelum dan sesudah run';
    try { const t = C.tree(path.join(base, 'node_modules')); deps.nodeModulesTree = {path: path.relative(KIT, path.join(base, 'node_modules')), sha256: t.sha256, entries: t.entries, digestEncoding: t.digestEncoding}; }
    catch (e) { P('KIT_NODE_MODULES_TREE', e.message); }
  } else P('KIT_DEPENDENCY_LOCK_UNVERIFIED', pins.kit.dependencyLock);

  // 3. Researcher's HashCoC v010 package: release-files.json contents, source origin, baseline.
  const hcRel = path.join(HC, pins.hashcoc.releaseFiles), hcRelSha = shaOr(hcRel);
  if (hcRelSha !== pins.hashcoc.releaseFilesSHA256) P('HASHCOC_RELEASE_FILES_SHA256', `${hcRelSha} != ${pins.hashcoc.releaseFilesSHA256}`);
  let hcFiles = 0; const hcListed = new Set();
  if (hcRelSha) for (const f of C.readJson(hcRel).files) { hcFiles++; hcListed.add(f.path); const got = shaOr(path.join(HC, f.path)); seen.push(['HASHCOC', f.path, got]); if (got !== f.sha256) P('HASHCOC_FILE_CHANGED', f.path); }
  if (shaOr(path.join(HC, 'source-origin.json')) !== pins.hashcoc.sourceOriginSHA256) P('HASHCOC_SOURCE_ORIGIN_SHA256');
  if (shaOr(path.join(HC, 'lib/baseline.js')) !== pins.hashcoc.baselineSHA256) P('HASHCOC_BASELINE_SHA256');
  if (shaOr(path.join(HC, pins.hashcoc.frozenComparison)) !== pins.hashcoc.frozenComparisonSHA256) P('HASHCOC_FROZEN_COMPARISON_SHA256');
  for (const dir of pins.hashcoc.moduleDirs) if (fs.existsSync(path.join(HC, dir)))
    for (const f of listFiles(HC, dir)) if (!f.includes('/node_modules/') && !hcListed.has(f)) P('HASHCOC_UNLISTED_MODULE_FILE', f);

  // 4. HC vendor copy must stay byte-identical to the kit files it was taken from (was `|| true` before).
  let vendorFiles = 0;
  if (fs.existsSync(path.join(HC, 'source-origin.json'))) for (const f of C.readJson(path.join(HC, 'source-origin.json')).files) {
    const map = pins.vendorEquivalence.find(v => f.path.startsWith(v.hc + '/'));
    if (!map) { P('VENDOR_UNMAPPED', f.path); continue; }
    const kitPath = path.join(KIT, map.kit, f.path.slice(map.hc.length + 1));
    vendorFiles++;
    if (shaOr(kitPath) !== f.sha256 || shaOr(path.join(HC, f.path)) !== f.sha256) P('VENDOR_DIFFERS_FROM_KIT', f.path);
  }

  // 5. Runtime.
  const [maj, min] = process.versions.node.split('.').map(Number), [pmaj, pmin] = pins.runtime.nodeMin.split('.').map(Number);
  if (maj < pmaj || (maj === pmaj && min < pmin)) P('NODE_TOO_OLD', process.version);

  const contract = C.readJson(path.join(C.HERE, 'config', 'run_contract.json'));
  seen.sort((a, b) => a.join('\u0000') < b.join('\u0000') ? -1 : 1);
  const body = {harness: {version: contract.harnessVersion, sha256sumsSHA256: shaOr(sumsFile), filesVerified: sums.length},
    kit: {root: KIT, releaseManifestSHA256: relSha, filesVerified: kitFiles, expectationsSHA256: shaOr(path.join(KIT, 'expectations.json')), dependencies: deps},
    hashcoc: {root: HC, releaseFilesSHA256: hcRelSha, filesVerified: hcFiles, sourceOriginSHA256: shaOr(path.join(HC, 'source-origin.json')), baselineSHA256: shaOr(path.join(HC, 'lib/baseline.js'))},
    vendorEquivalence: {filesCompared: vendorFiles},
    pins: {file: 'config/source-pins.json', sha256: C.shaFile(path.join(C.HERE, 'config', 'source-pins.json'))},
    runtime: {node: process.version, platform: process.platform, arch: process.arch, python: single.python || null}};
  const sourceInventoryDigest = C.canonSha(seen);
  const digest = C.canonSha({harness: body.harness.sha256sumsSHA256, kit: relSha, hashcoc: hcRelSha, deps: deps.lockSHA256, pins: body.pins.sha256});
  // v2.1 source-lock-after: the same checks again at the end of the run, outside every timer, plus
  // file-level equality with the before-run lock (inventory digest and runtime dependency tree).
  let comparedTo = null;
  if (single['compare-to']) {
    const before = C.readJson(single['compare-to']);
    comparedTo = {file: path.basename(single['compare-to']), sha256: C.shaFile(single['compare-to'])};
    if (before.runID !== runID) P('SOURCE_LOCK_BEFORE_OTHER_RUN', before.runID);
    if (before.digest !== digest) P('SOURCE_DIGEST_CHANGED_DURING_RUN', `${before.digest} -> ${digest}`);
    if (before.sourceInventoryDigest !== sourceInventoryDigest) P('SOURCE_FILES_CHANGED_DURING_RUN', `${before.sourceInventoryDigest} -> ${sourceInventoryDigest}`);
    if (before.kit?.dependencies?.nodeModulesTree?.sha256 !== deps.nodeModulesTree?.sha256) P('NODE_MODULES_CHANGED_DURING_RUN');
  }
  const lock = {format: 'LWFA_SOURCE_LOCK_2', runID, createdAt: new Date().toISOString(), status: problems.length ? 'FAIL' : 'PASS', problems, ...body,
    sourceInventory: {files: seen.length, encoding: 'canonSha of sorted [scope, path, observed sha256] for every verified harness, kit-release and HashCoC-release file'},
    sourceInventoryDigest, comparedTo, digest};
  C.writeNewJson(file, lock);
  if (problems.length) die(`source lock FAILED (${problems.length}):\n  ` + problems.slice(0, 40).join('\n  '));
  console.log(`source lock: PASS harness=${sums.length} kit=${kitFiles} hashcoc=${hcFiles} vendor=${vendorFiles} deps=${deps.packagesVerified} fabric-shim=${deps.fabricShim} node_modules=${deps.nodeModulesTree.entries} node=${process.version}${comparedTo ? ' (identical to before-run lock)' : ''}`);
}

function inputLock() {
  const root = path.resolve(need('root')), file = need('out'), runID = need('run-id');
  const inv = C.inventory(root), problems = [];
  const pin = single.pin ? pins[single.pin] : null;
  if (single.pin && !pin) die('UNKNOWN_PIN ' + single.pin);
  if (pin && (inv.sha256 !== pin.inventorySHA256 || inv.fileCount !== pin.fileCount)) {
    problems.push(`INPUT_DIGEST_MISMATCH: ${inv.sha256} (${inv.fileCount} files) != pinned ${pin.inventorySHA256} (${pin.fileCount} files)`);
    const refPath = single.reference || null;
    if (refPath && fs.existsSync(refPath)) {
      const ref = new Map(C.readJson(refPath).files.map(f => [f.path, f])), got = new Map(inv.files.map(f => [f.path, f]));
      for (const [p, f] of got) if (!ref.has(p)) problems.push('EXTRA ' + p); else if (ref.get(p).sha256 !== f.sha256) problems.push('CHANGED ' + p);
      for (const p of ref.keys()) if (!got.has(p)) problems.push('MISSING ' + p);
    }
  }
  if (single['compare-to']) {
    const before = C.readJson(single['compare-to']);
    if (before.sha256 !== inv.sha256 || before.fileCount !== inv.fileCount) problems.push(`INPUT_CHANGED_DURING_RUN: before ${before.sha256} after ${inv.sha256}`);
  }
  C.writeNewJson(file, {format: 'LWFA_INPUT_LOCK_2', runID, createdAt: new Date().toISOString(), root, pin: single.pin || null,
    policy: 'Setiap file di bawah root dihitung (path relatif, bytes, sha256); file tambahan, hilang, atau berubah mengubah digest. Symlink dan file khusus ditolak.',
    status: problems.length ? 'FAIL' : 'PASS', problems: problems.slice(0, 200), digestEncoding: inv.digestEncoding, sha256: inv.sha256, fileCount: inv.fileCount, files: inv.files});
  if (problems.length) die('input lock FAILED:\n  ' + problems.slice(0, 20).join('\n  '));
  console.log(`input lock: PASS ${inv.sha256} files=${inv.fileCount}${single['compare-to'] ? ' (identical to before-run lock)' : ''}`);
}

function registry() {
  const file = single.out, src = single.rows ? path.resolve(single.rows) : path.join(C.HERE, 'config', 'rows.json');
  const profiles = C.readJson(path.join(C.HERE, 'config', 'profiles.json'));
  try { C.loadRegistry(src, profiles); } catch (e) { die('registry invalid: ' + e.message); }
  if (file) fs.copyFileSync(src, file, fs.constants.COPYFILE_EXCL);
  console.log(`registry: PASS rows=${C.readJson(src).rows.length} sha256=${C.shaFile(src)}`);
}
