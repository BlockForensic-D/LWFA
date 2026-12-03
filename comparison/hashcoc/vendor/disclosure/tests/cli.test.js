'use strict';
// End-to-end: in-memory LWFA ledger -> Fabric-shaped block files -> bin/disclose.js.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawnSync } = require('node:child_process');
const core = require('../lib/core');
const Hist = core.req('client/history');
const { b, i, block } = core.req('tests/proto-fixture.cjs');
const F = require('./fixture.cjs');
const join = (...a) => Buffer.concat(a.map(x => Buffer.from(x)));
const CERT = fs.readFileSync(path.join(__dirname, 'fixtures', 'reviewer1.pem'));

function envelope(txID, writes) {
  const kv = join(...writes.map(([k, v]) => b(3, join(b(1, k), i(2, 0), b(3, v)))));
  const action = b(1, b(2, b(2, b(1, b(2, b(1, b(2, join(b(1, 'lwfaContractV051'), b(2, kv)))))))));
  const sh = join(b(1, join(b(1, 'Org3MSP'), b(2, CERT))), b(2, 'n'));
  return b(1, join(b(1, join(b(1, join(i(1, 3), b(4, 'forensic-channel'), b(5, txID))), b(2, sh))), b(2, action)));
}
function buildBlocks(x) {
  const journal = [...x.ledger.values].filter(([k]) => k.startsWith('\u0000lwfa.journal\u0000')).map(([, v]) => x.m.parseJson(v.toString()))
    .sort((p, q) => p.sequence - q.sequence);
  const blocks = []; let prev = Buffer.alloc(0), hash = null;
  const emit = envs => { const raw = block(blocks.length, prev, envs); blocks.push(raw);
    hash = Hist.decodeBlock(raw, 'forensic-channel', 'lwfaContractV051').hash; prev = Buffer.from(hash, 'hex'); };
  emit([]);
  for (const j of journal) {
    const key = `\u0000lwfa.record\u0000${j.caseID}\u0000${j.recordRef.recordID}\u0000`;
    emit([envelope(j.txID, [[key, x.ledger.values.get(key)]])]);
  }
  return { blocks, checkpoint: { channelID: 'forensic-channel', blockNumber: String(blocks.length - 1), blockHeaderHash: hash } };
}

test('CLI reproduces SR-13 disclosure from block files', async () => {
  const x = await F.ready(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwfa-cli-'));
  try {
    const chiOld = buildBlocks(x).checkpoint;            // real header hash, as a live request would carry
    await x.challenge('ch-late', x.exam.ref);
    const request = await x.openReview('req-lag', chiOld);
    await x.put('RegisterPackage', 'pkg-lag', 'package', { requestRef: x.m.recordRef(request), manifestHash: 'e'.repeat(64),
      formatVersion: 'LWFA_PACKAGE_2', declaredExporter: x.H.VALUE('cli-test') }, 'investigator');
    const full=buildBlocks(x);
    full.blocks.forEach((raw,n)=>fs.writeFileSync(path.join(dir,`block-${n}.pb`),raw));
    const expected=path.join(dir,'reviewer-expected.json');
    fs.writeFileSync(expected,JSON.stringify({...full.checkpoint,provenance:{source:'REVIEWER_SUPPLIED',reference:'local-fixture-checkpoint'}}));
    const out = path.join(dir, 'disclosure.json');
    const r = spawnSync(process.execPath, ['--require', path.join(__dirname, 'isolation.cjs'), path.join(__dirname, '..', 'bin', 'disclose.js'),
      '--snapshot-dir', dir, '--expected-checkpoint', expected, '--case', x.H.CASE, '--request', 'req-lag', '--out', out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr); if (!fs.existsSync(out)) throw new Error('CLI output missing: ' + r.stdout.slice(0, 400) + ' | ' + r.stderr.slice(0, 400));
    const report=JSON.parse(fs.readFileSync(out,'utf8'));
    const d=report.disclosure;
    assert.equal(report.packageAssessment.binding,'NOT_EVALUATED');
    assert.ok(d.flags.includes('POST_BASIS_ISSUE_BEFORE_REQUEST'));
    assert.ok(d.flags.includes('UNRESOLVED_CHALLENGE_EXCLUDED_BY_CHI'));
    // Fixture actors are synthetic strings while every block is signed by one real certificate,
    // so binding must fail loudly rather than silently pass.
    if (require('../lib/creators').shimAvailable()) assert.equal(d.creatorBinding.status, 'MISMATCH');
  } finally { x.cleanup(); fs.rmSync(dir, { recursive: true, force: true }); }
});


test('CLI rejects a truncated prefix against reviewer-required cutoff even with valid prefix hashes',async()=>{
 const x=await F.ready(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'lwfa-prefix-'));
 try{
  const request=await x.openReview('req-prefix',buildBlocks(x).checkpoint);
  const prefix=buildBlocks(x);
  await x.challenge('late-concern',x.exam.ref);
  const full=buildBlocks(x);
  prefix.blocks.forEach((raw,n)=>fs.writeFileSync(path.join(dir,`block-${n}.pb`),raw));
  fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify({checkpoint:full.checkpoint}));
  const expected=path.join(dir,'expected.json');fs.writeFileSync(expected,JSON.stringify({...full.checkpoint,provenance:{source:'REVIEWER_SUPPLIED',reference:'review-scope-001'}}));
  const result=spawnSync(process.execPath,['--require',path.join(__dirname,'isolation.cjs'),path.join(__dirname,'../bin/disclose.js'),'--snapshot-dir',dir,'--expected-checkpoint',expected,'--case',x.H.CASE,'--request',request.recordID],{encoding:'utf8'});
  assert.equal(result.status,1);assert.match(result.stderr,/BLOCK_RANGE_MISMATCH/);
 }finally{x.cleanup();fs.rmSync(dir,{recursive:true,force:true});}
});
test('CLI requires reviewer checkpoint and does not infer it from local block files',()=>{
 const result=spawnSync(process.execPath,['--require',path.join(__dirname,'isolation.cjs'),path.join(__dirname,'../bin/disclose.js'),'--snapshot-dir','.', '--case','test','--request','req'],{encoding:'utf8'});
 assert.equal(result.status,1);assert.match(result.stderr,/MISSING_ARGUMENT:expectedCheckpoint/);
});
