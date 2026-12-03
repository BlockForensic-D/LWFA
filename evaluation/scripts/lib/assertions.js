'use strict';
// Evaluates config/requirements.json (author assertions transcribed from the kit suite) on raw output.
// Path syntax: dotted keys; "[*]" maps over an array; "[a.b=value]" selects the single element whose
// dotted field a.b equals value (exactly one must match).
const {canon} = require('./common');

function get(obj, dotted) { return dotted.split('.').reduce((o, k) => o == null ? undefined : o[k], obj); }
function evalPath(root, p) {
  const tokens = p.match(/[^.[\]]+|\[[^\]]*\]/g) || [];
  let cur = [root], mapped = false;
  for (const t of tokens) {
    if (t === '[*]') { cur = cur.flatMap(v => Array.isArray(v) ? v : [undefined]); mapped = true; continue; }
    if (t.startsWith('[')) {
      const [k, v] = t.slice(1, -1).split('=');
      cur = cur.map(arr => { const hits = (Array.isArray(arr) ? arr : []).filter(x => String(get(x, k)) === v); return hits.length === 1 ? hits[0] : {__selectError: hits.length}; });
      if (cur.some(x => x && x.__selectError !== undefined)) return {error: `SELECT_${t}_MATCHED_${cur.find(x => x && x.__selectError !== undefined).__selectError}`};
      continue;
    }
    cur = cur.map(v => v == null ? undefined : v[t]);
  }
  return {value: mapped ? cur : cur[0]};
}

function check(raw, [p, op, expected], ctx) {
  if (op === 'sameAsRow') {
    const other = ctx.rawByRow.get(expected);
    return other !== undefined && canon(other) === canon(raw) ? null : `canonical output differs from ${expected}`;
  }
  const r = evalPath(raw, p);
  if (r.error) return r.error;
  const v = r.value;
  switch (op) {
    case 'eq': return v === expected ? null : `${p}=${JSON.stringify(v)}`;
    case 'deepEqual': return canon(v) === canon(expected) ? null : `${p}=${JSON.stringify(v)}`;
    case 'includes': return Array.isArray(v) && v.includes(expected) ? null : `${p} lacks ${JSON.stringify(expected)}`;
    case 'excludes': return Array.isArray(v) && !v.includes(expected) ? null : `${p} contains ${JSON.stringify(expected)}`;
    case 'allEq': return Array.isArray(v) && v.length > 0 && v.every(x => x === expected) ? null : `${p} not all ${expected}`;
    case 'lengthEq': return Array.isArray(v) && v.length === expected ? null : `${p}.length=${v?.length}`;
    case 'lengthGt': return Array.isArray(v) && v.length > expected ? null : `${p}.length=${v?.length}`;
    default: return 'UNKNOWN_OP ' + op;
  }
}

// Returns one result per requirement entry: {rowID, checker, source, status PASS|FAIL, failures[]}.
function evaluate(reqDoc, rawByRow) {
  const out = [];
  for (const r of reqDoc.requirements) {
    const raw = rawByRow.get(r.rowID);
    if (raw === undefined) { out.push({rowID: r.rowID, checker: r.checker, source: r.source, status: 'FAIL', failures: ['NO_RAW_OUTPUT'], checks: 0}); continue; }
    const checks = [...(r.macro ? reqDoc.macros[r.macro] : []), ...r.checks];
    const failures = checks.map(c => check(raw, c, {rawByRow})).filter(Boolean);
    out.push({rowID: r.rowID, checker: r.checker, source: r.source, macro: r.macro || null, checks: checks.length, status: failures.length ? 'FAIL' : 'PASS', failures});
  }
  return out;
}

module.exports = {evalPath, evaluate};
