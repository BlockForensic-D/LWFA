'use strict';
// Test helper for tests/acceptance.py (V08/V09, audit A04). Not used by run_all.sh.
//   node tests/normalize_cli.js cases CASES.json
//       runs scripts/lib/normalize.js on each case {id, rowID, checker, raw, presented?} and prints
//       {id: {ok: true, record} | {ok: false, error}}
//   node tests/normalize_cli.js t3-no-identities KIT HC CAMP ROWID
//       one REAL kit v0.8.1 T3 call (assessResearchPackage) for a registry row with NO block-derived
//       creator identities, plus its normalisation; prints {presented, output, record | error}
const fs = require('node:fs'), path = require('node:path');
const C = require('../scripts/lib/common'), {normalize} = require('../scripts/lib/normalize');
const [cmd, ...a] = process.argv.slice(2);
const norm = (rowID, checker, raw, presented) => {
  const args = {runID: 'acceptance', rowID, checker, checkerVersion: 'acceptance', raw, error: null, rawOutputRef: 'capability/raw/acceptance/' + checker + '.json', rawOutputSHA256: '0'.repeat(64)};
  if (presented !== undefined) args.presented = presented;
  try { return {ok: true, record: normalize(args)}; } catch (e) { return {ok: false, error: e.message}; }
};
if (cmd === 'cases') {
  const out = {};
  for (const c of C.readJson(path.resolve(a[0]))) out[c.id] = norm(c.rowID, c.checker, c.raw, c.presented);
  process.stdout.write(JSON.stringify(out));
} else if (cmd === 't3-no-identities') {
  const [KIT, HC, CAMP, rowID] = a.map((x, i) => i < 3 ? path.resolve(x) : x);
  const kit = require('../scripts/lib/kit'), Prof = require('../scripts/lib/profiles');
  const reg = C.loadRegistry(path.join(C.HERE, 'config', 'rows.json'), C.readJson(path.join(C.HERE, 'config', 'profiles.json')));
  const row = reg.rows.find(r => r.rowID === rowID);
  if (!row) throw new Error('NO_ROW ' + rowID);
  const K = kit.load(KIT, HC), S = kit.readSnapshot(K, CAMP, kit.network(CAMP), row.snapshotPath, row.requestRef.caseID);
  const raw = Prof.calls(K, CAMP, row, {...S, identities: undefined}).T3();
  const presented = row.presentedDisclosurePath !== null;
  process.stdout.write(JSON.stringify({presented, output: C.canonValue(raw), ...norm(rowID, 'T3', raw, presented)}));
} else throw new Error('usage: cases FILE | t3-no-identities KIT HC CAMP ROWID');
