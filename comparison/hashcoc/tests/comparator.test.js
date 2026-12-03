'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),os=require('node:os');
const {ROOT,io,A,H,CP}=require('../lib/core');
const {fs,path,readJson,same}=io;
const {createLoader}=require('../lib/campaign');
const {assessHashCoC}=require('../lib/baseline');
if(!process.env.LWFA_CAMPAIGN)throw new Error('Set LWFA_CAMPAIGN to the extracted v081 campaign directory. Tests read it without modifying it.');
const campaign=path.resolve(process.env.LWFA_CAMPAIGN),loader=createLoader(campaign);
const plan=readJson(path.join(ROOT,'comparison-plan.json'));
const get=id=>loader.load(plan.rows.find(r=>r.id===id));
function copied(options,fn) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hash-coc-test-'));
  try {fs.cpSync(options.packageDir,path.join(dir,'package'),{recursive:true});return fn({...options,packageDir:path.join(dir,'package')});}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
}
test('normal package: hashes, version binding and ledger creator binding are checked',()=>{
  const b=assessHashCoC(get('SR-00__normal'));
  assert.equal(b.binding,'MATCH');assert.equal(b.creatorBinding,'BOUND');assert.equal(b.materialResults.length,7);
  assert.ok(b.materialResults.every(x=>x.status==='HASH_MATCH'));assert.ok(b.registrationTrail.length>7);
});
test('existing byte substitution is detected by both checkers',()=>{
  const o=get('SR-01__substituted-byte'),b=assessHashCoC(o),p=A.assessResearchPackage(o);
  assert.equal(b.materialResults.filter(x=>x.status==='HASH_MISMATCH').length,1);
  assert.equal(p.packageAssessment.materialResults.filter(x=>x.status==='HASH_MISMATCH').length,1);
});
test('existing wrong version/package binding is rejected by both',()=>{
  const o=get('SR-03__wrong-version');assert.equal(assessHashCoC(o).binding,'MISMATCH');assert.equal(A.assessResearchPackage(o).packageAssessment.binding,'MISMATCH');
});
test('absence of bytes is NOT_OBTAINED, distinct from corruption, for both',()=>{
  const o=get('SR-10__missing-bytes');
  for(const rows of [assessHashCoC(o).materialResults,A.assessResearchPackage(o).packageAssessment.materialResults]) {
    assert.equal(rows.filter(x=>x.status==='NOT_OBTAINED').length,1);assert.ok(!rows.some(x=>x.status==='HASH_MISMATCH'));
  }
});
test('omitted limitation: baseline scope stays N/A; PCC identifies missing context without reading/backfilling bytes',()=>{
  const o=get('SR-04__omitted-limitation'),b=assessHashCoC(o),p=A.assessResearchPackage(o);
  assert.ok(b.materialResults.every(x=>x.status==='HASH_MATCH'));
  assert.equal(b.obligations.basisContextCompleteness,'NOT_EVALUATED');assert.equal(Object.hasOwn(b,'accepted'),false);
  assert.equal(p.packageAssessment.context,'UNSATISFIED');assert.deepEqual(p.packageAssessment.contextFailure.missing,['limit-acquisition']);
  assert.deepEqual(p.packageAssessment.materialResults,[]);
});
test('omitted normal observation is a history-coverage issue; intact presented records still match',()=>{
  const o=get('SR-05__omitted-observation'),b=assessHashCoC(o),p=A.assessResearchPackage(o);
  assert.equal(b.presentedRecordsIntegrity,'MATCH');assert.equal(b.obligations.presentedHistoryCompleteness,'NOT_EVALUATED');
  assert.deepEqual(p.presentedDisclosureCheck.missingRecordIDs,['review-observation']);
});
test('altered transaction-creator identity is detected, not replaced from declared actor',()=>{
  const o=get('SR-00__normal'),identities=new Map(o.identities),birth=o.snapshot.births.get(o.request.recordID),old=identities.get(birth.txID);
  identities.set(birth.txID,{...old,actor:{...old.actor,mspID:'WrongMSP'}});
  const b=assessHashCoC({...o,identities});assert.equal(b.creatorBinding,'MISMATCH');assert.equal(b.reason,'RECORD_ACTOR_CREATOR_MISMATCH');
});
test('wrong reviewer endpoint hash fails the common trust gate',()=>{
  const o=get('SR-00__normal');assert.throws(()=>CP.validateCheckpoint(o.snapshot,{...o.expectedCheckpoint,blockHeaderHash:'0'.repeat(64)},o.actualChannel),/EXPECTED_CHECKPOINT_HASH_MISMATCH/);
});
test('reordered raw blocks fail replay, independent of stored assessment JSON',()=>{
  const row=plan.rows[0],dir=path.join(campaign,'cases',row.family,row.snapshot);
  const blocks=[1,0].map(i=>fs.readFileSync(path.join(dir,'block-'+i+'.pb')));
  assert.throws(()=>H.replay(blocks,loader.channel,loader.namespace,get(row.id).request.caseID),/BLOCK_SEQUENCE_MISMATCH/);
});
test('modified manifest cannot reuse the old committed package hash',()=>copied(get('SR-00__normal'),o=>{
  fs.appendFileSync(path.join(o.packageDir,'manifest.json'),' ');const b=assessHashCoC(o);
  assert.equal(b.binding,'MISMATCH');assert.equal(b.reason,'MANIFEST_HASH_MISMATCH');
}));
test('symlinked blob is rejected before reading its bytes',()=>copied(get('SR-00__normal'),o=>{
  const f=readJson(path.join(o.packageDir,'manifest.json')).suppliedFiles[0].relativePath;
  const target=path.join(get('SR-00__normal').packageDir,f),dest=path.join(o.packageDir,f);
  fs.unlinkSync(dest);fs.symlinkSync(target,dest);const b=assessHashCoC(o);
  assert.equal(b.input,'REJECTED');assert.equal(b.reason,'PACKAGE_SYMLINK');
}));
test('unexpected unlisted file is rejected',()=>copied(get('SR-00__normal'),o=>{
  fs.writeFileSync(path.join(o.packageDir,'extra.bin'),'x');assert.equal(assessHashCoC(o).reason,'UNLISTED_PACKAGE_FILE');
}));
test('committed descriptor catches an independently altered declared tool file',()=>copied(get('SR-00__normal'),o=>{
  const f=readJson(path.join(o.packageDir,'manifest.json')).tools[0].relativePath;
  fs.appendFileSync(path.join(o.packageDir,f),'\n// altered');assert.ok(assessHashCoC(o).toolResults.some(x=>x.status==='HASH_MISMATCH'));
}));
test('all 24 recomputed PCC assessments match archived assessments exactly; no forensic rerun',()=>{
  for(const row of plan.rows){const o=loader.load(row),p=A.assessResearchPackage(o);assert.ok(same(p,o.storedAssessment),row.id);assert.equal(p.procedure.status,'NOT_RUN');}
});
