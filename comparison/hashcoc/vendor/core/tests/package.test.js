'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),os=require('node:os');
const {fs,path,m,sha,same,writeJson,readJson}=require('../client/io');const p=require('../client/package');
const {ready,input,expected,tool}=require('./v04-fixture.cjs');
async function fixture() {
  const x=await ready();const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lwfa-pkg-test-'));const records=new Map();
  for(const [key,value] of x.ledger.values)if(key.startsWith('\0lwfa.record\0')) {const e=m.parseJson(value.toString());records.set(e.recordID,e);}
  const request=records.get('req'),config=records.get('case-config'),materials=p.closure(records,request.body);
  const files=new Map(),tools=new Map();fs.writeFileSync(path.join(dir,'input'),input);fs.writeFileSync(path.join(dir,'expected'),expected);fs.writeFileSync(path.join(dir,'tool'),tool);
  for(const item of p.blobItems(materials))files.set(p.blobKey(item.blobRef),item.descriptor.slotID==='log'?path.join(dir,'input'):path.join(dir,'expected'));
  tools.set(p.rkey(x.exam.ref),path.join(dir,'tool'));const packageDir=path.join(dir,'package');
  p.buildPackage(packageDir,request,config,materials,files,tools);
  const births=new Map([...records].map(([id])=>[id,{block:id==='req'?'11':id==='pkg'?'12':'1',index:0,txID:id}]));
  const headers=[{number:'10',hash:'c'.repeat(64)},{number:'12',hash:'f'.repeat(64)}];
  const snapshot={records,births,headers};const checkpoint={channelID:'forensic-channel',blockNumber:'12',blockHeaderHash:'f'.repeat(64)};
  let packageRecord;
  function rebind() {
    const current=records.get('pkg');packageRecord=m.commitEnvelope({...Object.fromEntries(Object.entries(current).filter(([k])=>k!=='commitment')),
      body:{...current.body,manifestHash:sha(fs.readFileSync(path.join(packageDir,'manifest.json')))}});records.set('pkg',packageRecord);
  }
  rebind();return {...x,dir,packageDir,records,request,config,materials,snapshot,checkpoint,rebind,
    files,tools,
    assess:()=>p.assessPackage(packageDir,request,packageRecord,snapshot,checkpoint),
    verify:()=>p.verifyPackage(packageDir,request,packageRecord,snapshot,checkpoint),
    edit:fn=>{const f=path.join(packageDir,'manifest.json');const o=readJson(f);fn(o);writeJson(f,o);rebind();},
    cleanup:()=>{x.cleanup();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('package exact independently derived metadata yields separate context and material results',async()=>{
 const x=await fixture();try{const v=x.verify();assert.equal(v.binding,'MATCH');assert.equal(v.context,'SATISFIED');assert.equal(v.materialResults.length,2);assert.ok(v.materialResults.every(v=>v.status==='HASH_MATCH'));}finally{x.cleanup();}
});
for(const [name,fn] of [['omitted material',o=>o.materials.pop()],['omitted case config',o=>delete o.caseConfig],
 ['omitted profile',o=>o.profiles.pop()],['changed check plan',o=>o.checkPlan[0].checkID='other'],
 ['wrong target',o=>o.targetRef.objectID='other'],['omitted descriptor',o=>o.suppliedFiles.pop()],
 ['duplicate descriptor',o=>o.suppliedFiles.push(o.suppliedFiles[0])],['traversal path',o=>o.suppliedFiles[0].relativePath='../input'],
 ['absolute path',o=>o.suppliedFiles[0].relativePath='/etc/passwd'],['unknown manifest field',o=>o.overallVerified=true]])
 test(`package ${name} rejected even when exporter rehashes altered manifest`,async()=>{
  const x=await fixture();try{x.edit(fn);assert.throws(()=>x.verify());}finally{x.cleanup();}
 });
test('package byte corruption remains HASH_MISMATCH rather than context success masking it',async()=>{
 const x=await fixture();try{const o=readJson(path.join(x.packageDir,'manifest.json'));fs.appendFileSync(path.join(x.packageDir,o.suppliedFiles[0].relativePath),'changed');
 const v=x.verify();assert.equal(v.context,'SATISFIED');assert.ok(v.materialResults.some(v=>v.status==='HASH_MISMATCH'));}finally{x.cleanup();}
});
test('package unavailable blob is NOT_OBTAINED and not fabricated by ledger backfill',async()=>{
 const x=await fixture();try{const o=readJson(path.join(x.packageDir,'manifest.json'));fs.unlinkSync(path.join(x.packageDir,o.suppliedFiles[0].relativePath));
 const v=x.verify();assert.ok(v.materialResults.some(v=>v.status==='NOT_OBTAINED'));}finally{x.cleanup();}
});
test('package rejects symlink escape',async()=>{
 const x=await fixture();try{const o=readJson(path.join(x.packageDir,'manifest.json')),f=path.join(x.packageDir,o.suppliedFiles[0].relativePath);fs.unlinkSync(f);fs.symlinkSync(path.join(x.dir,'input'),f);assert.throws(()=>x.verify(),/SYMLINK/);}finally{x.cleanup();}
});
test('package rejects basis born after review checkpoint',async()=>{
 const x=await fixture();try{x.snapshot.births.set(x.materials[0].recordID,{block:'11',index:0});assert.throws(()=>x.verify(),/BASIS/);}finally{x.cleanup();}
});
test('package rejects a request outside history and package before request',async()=>{
 const x=await fixture();try{x.snapshot.births.set('pkg',{block:'10',index:0});assert.throws(()=>x.verify(),/CHRONOLOGY/);}finally{x.cleanup();}
});

for(const [label,mutate] of [
 ['material',o=>o.materials.pop()],['case config',o=>o.caseConfig=null],
 ['profile',o=>o.profiles.pop()],['blob descriptor',o=>o.suppliedFiles.pop()],['tool descriptor',o=>o.tools=[]],
])test('v0.5.1 diagnoses omitted '+label+' without backfill or rerun',async()=>{
 const x=await fixture();try{x.edit(mutate);const result=x.assess();
 assert.equal(result.binding,'MATCH');assert.equal(result.context,'UNSATISFIED');assert.ok(result.contextFailure.reasonPaths.length);
 assert.equal(result.blobBytes,undefined);assert.equal(result.materials,undefined);
 }finally{x.cleanup();}
});
test('v0.5.1 distinguishes malformed input from operational failure',async()=>{
 const x=await fixture();try{x.edit(o=>delete o.caseConfig);assert.equal(x.assess().observationMode,'REJECTED_INPUT');
 // A missing trusted peer record is never converted into a package verdict.
 x.snapshot.records.delete(x.request.recordID);assert.throws(()=>x.assess(),/RECORD_ABSENT_FROM_PEER_HISTORY/);
 }finally{x.cleanup();}
});
for(const kind of ['blob','tool'])test('v0.5.1 exports initially unavailable '+kind+' with its committed descriptor',async()=>{
 const x=await fixture();try{const dir=path.join(x.dir,'missing-'+kind);
 p.buildPackage(dir,x.request,x.config,x.materials,kind==='blob'?new Map():x.files,kind==='tool'?new Map():x.tools);
 const manifest=readJson(path.join(dir,'manifest.json'));assert.equal(manifest.suppliedFiles.length,2);assert.equal(manifest.tools.length,1);
 const pkg=m.commitEnvelope({...Object.fromEntries(Object.entries(x.records.get('pkg')).filter(([k])=>k!=='commitment')),
 body:{...x.records.get('pkg').body,manifestHash:sha(fs.readFileSync(path.join(dir,'manifest.json')))}});
 x.records.set('pkg',pkg);const result=p.verifyPackage(dir,x.request,pkg,x.snapshot,x.checkpoint);
 assert.equal(result.context,'SATISFIED');
 if(kind==='blob')assert.ok(result.materialResults.every(v=>v.status==='NOT_OBTAINED'));
 else assert.equal(result.toolBytes.size,0);
 }finally{x.cleanup();}
});
for(const kind of ['regular','symlink','directory'])test('v0.5.1 rejects unlisted '+kind,async()=>{
 const x=await fixture();try{const extra=path.join(x.packageDir,'unlisted');
 if(kind==='regular')fs.writeFileSync(extra,'hidden');
 else if(kind==='symlink')fs.symlinkSync(path.join(x.dir,'input'),extra);
 else fs.mkdirSync(extra);
 const result=x.assess();assert.equal(result.observationMode,'REJECTED_INPUT');assert.notEqual(result.context,'SATISFIED');
 }finally{x.cleanup();}
});
test('v0.5.1 raw manifest commitment detects whitespace change without registration',async()=>{
 const x=await fixture();try{fs.appendFileSync(path.join(x.packageDir,'manifest.json'),'\n');
 assert.equal(x.assess().reason,'MANIFEST_HASH_MISMATCH');
 x.rebind();assert.equal(x.verify().context,'SATISFIED');
 }finally{x.cleanup();}
});
test('v0.5.1 rejection history includes the request independently of its bad chi',async()=>{
 const x=await fixture();try{const bad=m.commitEnvelope({...Object.fromEntries(Object.entries(x.request).filter(([k])=>k!=='commitment')),
 body:{...x.request.body,checkpointBasis:{...x.request.body.checkpointBasis,channelID:'bad',blockNumber:'999999'}}});
 x.records.set(bad.recordID,bad);
 const body=p.rejectionObservation(bad,x.snapshot,x.checkpoint,'forensic-channel','reject',Buffer.from('bad'),['BAD_BASIS']);
 assert.equal(body.mode,'REJECTED_INPUT');
 assert.throws(()=>p.rejectionObservation(bad,x.snapshot,x.checkpoint,'bad','reject',Buffer.from('bad'),['BAD_BASIS']),/ACTUAL_CHANNEL/);
 x.snapshot.births.set(bad.recordID,{block:'13',index:0});
 assert.throws(()=>p.rejectionObservation(bad,x.snapshot,x.checkpoint,'forensic-channel','reject',Buffer.from('bad'),['BAD_BASIS']),/OUTSIDE_HISTORY/);
 }finally{x.cleanup();}
});
test('v0.5.1 rejects malformed JSON as input, not an operational assessment crash',async()=>{
 const x=await fixture();try{fs.writeFileSync(path.join(x.packageDir,'manifest.json'),'{bad-json');x.rebind();
 const result=x.assess();assert.equal(result.observationMode,'REJECTED_INPUT');assert.equal(result.binding,'NOT_ASSESSABLE');assert.equal(result.reason,'MANIFEST_INVALID_JSON');
 }finally{x.cleanup();}
});
test('v0.5.1 inventory bounds aggregate bytes before payload loading',()=>{
 const {packageInventory}=require('../client/io'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'lwfa-inventory-'));
 try{
  fs.writeFileSync(path.join(dir,'manifest.json'),'{}');
  assert.throws(()=>packageInventory(dir,Array.from({length:512},(_,i)=>'blob-'+i)),/FILE_COUNT_LIMIT/);
  const names=Array.from({length:9},(_,i)=>'blob-'+i);
  for(const name of names){const fd=fs.openSync(path.join(dir,name),'w');fs.ftruncateSync(fd,16*1024*1024);fs.closeSync(fd);}
  assert.throws(()=>packageInventory(dir,names),/TOTAL_SIZE_LIMIT/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
for(const mode of ['future','foreign'])test('v0.5.1 assessment diagnoses a committed request with '+mode+' chi',async()=>{
 const x=await fixture();try{
  const basis={...x.request.body.checkpointBasis,...(mode==='future'?{blockNumber:'999999'}:{channelID:'foreign'})};
  const request=m.commitEnvelope({...Object.fromEntries(Object.entries(x.request).filter(([k])=>k!=='commitment')),body:{...x.request.body,checkpointBasis:basis}});
  x.records.set(request.recordID,request);const old=x.records.get('pkg');
  const pkg=m.commitEnvelope({...Object.fromEntries(Object.entries(old).filter(([k])=>k!=='commitment')),body:{...old.body,requestRef:m.recordRef(request)}});
  x.records.set(pkg.recordID,pkg);
  const result=p.assessPackage(x.packageDir,request,pkg,x.snapshot,x.checkpoint);
  assert.equal(result.observationMode,'REJECTED_INPUT');assert.match(result.reason,/BASIS_/);
 }finally{x.cleanup();}
});
