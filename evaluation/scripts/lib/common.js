'use strict';
// Shared helpers for the Jalur A harness: hashing, canonical JSON, CSV, atomic writes,
// path guards, campaign inventory, and the locked row/profile registry.
// No PCC or baseline logic lives here.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');

const HERE = path.resolve(__dirname, '..', '..');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const shaFile = f => sha(fs.readFileSync(f));
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));

// Canonical JSON for harness-side digests. Object keys are sorted; arrays keep their order
// (callers sort set-like arrays explicitly). Maps become sorted entry lists, Buffers become
// {sha256,length} (bytes are never serialised), BigInt becomes a tagged string.
function canonValue(v) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('CANON_NON_FINITE_NUMBER'); return v; }
  if (typeof v === 'bigint') return {$bigint: v.toString()};
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return {$bytes: {sha256: sha(v), length: v.length}};
  if (v instanceof Map) {
    const entries = [...v.entries()].map(([k, x]) => [canonValue(k), canonValue(x)]);
    entries.sort((a, b) => cmp(JSON.stringify(a[0]), JSON.stringify(b[0])));
    return {$map: entries};
  }
  if (v instanceof Set) return {$set: [...v].map(canonValue).sort((a, b) => cmp(JSON.stringify(a), JSON.stringify(b)))};
  if (Array.isArray(v)) return v.map(x => x === undefined ? null : canonValue(x));
  if (typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) if (v[k] !== undefined && typeof v[k] !== 'function') out[k] = canonValue(v[k]);
    return out;
  }
  if (v === undefined) return null;
  throw new Error('CANON_UNSUPPORTED_TYPE ' + typeof v);
}
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const canon = v => JSON.stringify(canonValue(v));
const canonSha = v => sha(Buffer.from(canon(v)));

// Atomic write: write a sibling temp file, fsync, then rename over the target.
function writeAtomic(file, data) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  const fd = fs.openSync(tmp, 'wx');
  try { fs.writeSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
const writeJson = (file, v) => writeAtomic(file, JSON.stringify(v, null, 1) + '\n');
// New files only: refuse to overwrite anything inside a run directory.
function writeNew(file, data) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, data, {flag: 'wx'});
}
const writeNewJson = (file, v) => writeNew(file, JSON.stringify(v, null, 1) + '\n');

const csvCell = v => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function toCsv(rows, cols) {
  cols = cols || Object.keys(rows[0] || {});
  return [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\n') + '\n';
}
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

// Same algorithm as the researcher's HashCoC lib/campaign.js inventory(): sorted rows
// {path,bytes,sha256}; digest = SHA-256 of JSON.stringify(rows); symlinks and special files rejected.
function inventory(root) {
  const rows = [];
  (function walk(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const f = path.join(dir, name), s = fs.lstatSync(f);
      if (s.isSymbolicLink()) throw new Error('INPUT_SYMLINK_REJECTED: ' + f);
      if (s.isDirectory()) walk(f);
      else if (s.isFile()) rows.push({path: path.relative(root, f).split(path.sep).join('/'), bytes: s.size, sha256: shaFile(f)});
      else throw new Error('INPUT_NOT_REGULAR: ' + f);
    }
  })(root);
  return {digestEncoding: 'SHA256_UTF8_JSON_STRINGIFY_SORTED_FILE_ROWS', sha256: sha(Buffer.from(JSON.stringify(rows))), fileCount: rows.length, files: rows};
}

// Dependency tree digest (v2.1): like inventory() but symlinks are recorded (target text), not rejected,
// because npm trees contain .bin links. Used to show the runtime dependency tree did not change during a run.
function tree(root) {
  const rows = [];
  (function walk(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const f = path.join(dir, name), s = fs.lstatSync(f), rel = path.relative(root, f).split(path.sep).join('/');
      if (s.isSymbolicLink()) rows.push({path: rel, link: fs.readlinkSync(f)});
      else if (s.isDirectory()) walk(f);
      else if (s.isFile()) rows.push({path: rel, bytes: s.size, sha256: shaFile(f)});
      else throw new Error('TREE_NOT_REGULAR: ' + f);
    }
  })(root);
  return {digestEncoding: 'SHA256_UTF8_JSON_STRINGIFY_SORTED_TREE_ROWS (files {path,bytes,sha256}; symlinks {path,link})', sha256: sha(Buffer.from(JSON.stringify(rows))), entries: rows.length};
}

// Resolve the real path of p, following symlinks on the longest existing prefix.
function realish(p) {
  p = path.resolve(p);
  const rest = [];
  while (!fs.existsSync(p)) { rest.unshift(path.basename(p)); const up = path.dirname(p); if (up === p) break; p = up; }
  return path.join(fs.realpathSync(p), ...rest);
}
const inside = (child, parent) => { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

// ---- Registry -------------------------------------------------------------------------------
const CLASSES = ['A_PACKAGE_MANIPULATION', 'B_DISCLOSURE_OMISSION', 'C_HONEST_PACKAGE_OUTSTANDING_CONCERN', 'CONTROL'];
const KINDS = ['INTERVENTION', 'CONTROL'];
const ROW_FIELDS = ['rowID', 'scenario', 'assessment', 'kind', 'defectClass', 'snapshotKey', 'snapshotPath', 'requestRef',
  'packageRecordID', 'packageRecordRef', 'packageRelativePath', 'presentedDisclosurePath', 'archivedAssessmentPath'];
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const rowKey = rowID => rowID.replace('/', '__');

// Static validation only (no campaign access). Throws REGISTRY_* with the offending row.
function validateRegistry(reg, profiles) {
  const fail = (code, detail) => { const e = new Error(code + (detail ? ': ' + detail : '')); e.code = code; throw e; };
  if (!reg || reg.format !== 'LWFA_ROW_REGISTRY_2') fail('REGISTRY_FORMAT');
  if (!Array.isArray(reg.rows) || reg.rows.length === 0) fail('REGISTRY_ROWS_REQUIRED');
  const ids = new Set();
  for (const r of reg.rows) {
    const keys = Object.keys(r).sort();
    if (keys.join() !== [...ROW_FIELDS].sort().join()) fail('REGISTRY_ROW_FIELDS', `${r.rowID}: ${keys.join(',')}`);
    if (typeof r.rowID !== 'string' || r.rowID !== r.scenario + '/' + r.assessment) fail('REGISTRY_ROWID', r.rowID);
    if (ids.has(r.rowID)) fail('REGISTRY_DUPLICATE_ROWID', r.rowID);
    ids.add(r.rowID);
    for (const seg of [r.scenario, r.assessment]) if (!SAFE_SEGMENT.test(seg)) fail('REGISTRY_UNSAFE_ID', r.rowID);
    if (!KINDS.includes(r.kind)) fail('REGISTRY_UNKNOWN_KIND', `${r.rowID}: ${r.kind}`);
    if (!CLASSES.includes(r.defectClass)) fail('REGISTRY_UNKNOWN_CLASS', `${r.rowID}: ${r.defectClass}`);
    if ((r.kind === 'CONTROL') !== (r.defectClass === 'CONTROL')) fail('REGISTRY_KIND_CLASS_CONFLICT', r.rowID);
    for (const f of ['snapshotPath', 'packageRelativePath', 'archivedAssessmentPath', ...(r.presentedDisclosurePath ? ['presentedDisclosurePath'] : [])]) {
      const p = r[f];
      if (typeof p !== 'string' || path.isAbsolute(p) || p.split('/').some(s => s === '..' || s === '' || s === '.')) fail('REGISTRY_UNSAFE_PATH', `${r.rowID}.${f}`);
    }
    if (r.presentedDisclosurePath !== null && typeof r.presentedDisclosurePath !== 'string') fail('REGISTRY_PRESENTED_PATH', r.rowID);
    if (r.snapshotKey !== r.scenario + '/' + r.snapshotPath.split('/').at(-1) || !r.snapshotPath.startsWith(`cases/${r.scenario}/snapshots/`)) fail('REGISTRY_SNAPSHOT_KEY', r.rowID);
    if (r.archivedAssessmentPath !== `cases/${r.scenario}/assessments/${r.assessment}.json`) fail('REGISTRY_ASSESSMENT_PATH', r.rowID);
    for (const [f, kind] of [['requestRef', 'REVIEW_REQUEST'], ['packageRecordRef', 'PACKAGE_RECORD']]) {
      const ref = r[f];
      if (!ref || Object.keys(ref).sort().join() !== 'caseID,commitment,kind,recordID' || ref.kind !== kind || !/^[0-9a-f]{64}$/.test(ref.commitment)) fail('REGISTRY_BAD_REF', `${r.rowID}.${f}`);
    }
    if (r.packageRecordRef.recordID !== r.packageRecordID) fail('REGISTRY_BAD_REF', `${r.rowID}.packageRecordID`);
    if (r.packageRecordRef.caseID !== r.requestRef.caseID) fail('REGISTRY_CASE_MISMATCH', r.rowID);
  }
  if (!Number.isInteger(reg.expectedRowCount) || reg.expectedRowCount !== reg.rows.length) fail('REGISTRY_ROW_COUNT', `${reg.rows.length} != ${reg.expectedRowCount}`);
  if (profiles) {
    if (!profiles || profiles.format !== 'LWFA_PROFILES_2' || !Array.isArray(profiles.profiles)) fail('PROFILES_FORMAT');
    const names = profiles.profiles.map(p => p.id);
    if (new Set(names).size !== names.length) fail('PROFILES_DUPLICATE');
  }
  return reg;
}
function loadRegistry(file, profiles) { return validateRegistry(readJson(file), profiles); }

module.exports = {HERE, sha, shaFile, readJson, canon, canonValue, canonSha, writeAtomic, writeJson, writeNew, writeNewJson,
  toCsv, parseCsv, inventory, tree, realish, inside, CLASSES, KINDS, validateRegistry, loadRegistry, rowKey};
