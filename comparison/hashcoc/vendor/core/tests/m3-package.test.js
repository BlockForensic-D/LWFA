'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),os=require('node:os');
const {fs,path,m,sha,readJson,writeJson,same}=require('../client/io');
const P=require('../client/package'),I=require('../client/issues'),H=require('./helpers.cjs'),V=require('./v04-fixture.cjs');
const clone=v=>m.parseJson(m.canonicalJson(v));
async function fixture() {
 const x=await V.ready(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'lwfa-m3-pkg-'));
 const wrap=(id,field,body)=>({schemaVersion:'1.0',caseID:H.CASE,recordID:id,operationID:id,[field]:body});
 async function put(method,id,field,body,actor='reviewer') {
   const receipt=await x.ledger.submit(method,wrap(id,field,body),actor);
   return x.ledger.query('GetRecord',{caseID:H.CASE,selector:{type:'RECORD',recordID:receipt.resultRef.recordID}});
 }
 function snapshot() {
   const records=new Map(),births=new Map();let n=0;
   for(const [key,bytes] of x.ledger.values) {
     const e=m.parseJson(bytes.toString());
     if(key.startsWith('\0lwfa.record\0'))records.set(e.recordID,e);
     if(key.startsWith('\0lwfa.journal\0')){n=Math.max(n,e.sequence);births.set(e.recordRef.recordID,{block:String(e.sequence),index:0,txID:e.txID});}
   }
   return {records,births,headers:Array.from({length:n+1},(_,i)=>({number:String(i),hash:sha(Buffer.from(`m3-block-${i}`))}))};
 }
 const checkpoint=()=>{const h=snapshot().headers.at(-1);return {channelID:'forensic-channel',blockNumber:h.number,blockHeaderHash:h.hash};};
 const artifact=snapshot().records.get('record-artifact'),finding=snapshot().records.get('record-finding');
 const issueBody=(type,targetRef,linked=null)=>({issueType:type,targetRef,reasonCode:'DECLARED_CONCERN',rationale:'Bounded fixture',supportRefs:[],associatedRequestRef:linked});
 const gap=await put('RecordIssue','gap','issue',issueBody('GAP',m.materialRef(artifact)));
 const challenge=await put('RecordIssue','challenge','issue',issueBody('CHALLENGE',x.exam.ref));
 const response=await put('RespondIssue','response','response',{issueRef:m.recordRef(challenge),statement:'Response before chi',supportRefs:[]},'investigator');
 const outside=await H.add(x.ledger,H.incident('outside'));
 await put('RecordIssue','unrelated','issue',issueBody('LIMITATION',outside.ref));
 const old=snapshot().records.get('req');const review={...old.body,checkpointBasis:checkpoint()};
 const request=await put('OpenReview','req-m3','review',review,'oversight');
 const s=snapshot(),materials=P.closure(I.at(s,review.checkpointBasis),review),ctx=I.basisContext(s,request,materials);
 const files=new Map(),tools=new Map();
 for(const [name,bytes] of [['input',V.input],['expected',V.expected],['tool',V.tool]])fs.writeFileSync(path.join(dir,name),bytes);
 for(const item of P.blobItems(materials))files.set(P.blobKey(item.blobRef),path.join(dir,item.descriptor.slotID==='log'?'input':'expected'));
 tools.set(P.rkey(x.exam.ref),path.join(dir,'tool'));
 const packageDir=path.join(dir,'package');P.buildPackage(packageDir,request,s.records.get('case-config'),materials,files,tools,ctx);
 let packageRecord=await put('RegisterPackage','pkg-m3','package',{requestRef:m.recordRef(request),manifestHash:sha(fs.readFileSync(path.join(packageDir,'manifest.json'))),formatVersion:'LWFA_PACKAGE_2',declaredExporter:H.VALUE('test')},'investigator');
 let n=0;
 async function edit(fn) {
   const f=path.join(packageDir,'manifest.json'),o=readJson(f);fn(o);writeJson(f,o);
   packageRecord=await put('RegisterPackage',`pkg-m3-${++n}`,'package',{...packageRecord.body,manifestHash:sha(fs.readFileSync(f))},'investigator');
 }
 const verify=()=>P.verifyPackage(packageDir,request,packageRecord,snapshot(),checkpoint());
 const assess=()=>P.assessPackage(packageDir,request,packageRecord,snapshot(),checkpoint());
 return {...x,dir,packageDir,put,wrap,snapshot,checkpoint,request,materials,ctx,gap,challenge,response,artifact,finding,outside,issueBody,edit,verify,assess,
   cleanup:()=>{x.cleanup();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('M3 complete package stays SATISFIED with GAP and ANSWERED challenge',async()=>{
 const x=await fixture();try{const v=x.verify();assert.equal(v.context,'SATISFIED');assert.equal(v.binding,'MATCH');
 assert.deepEqual(x.ctx.issues.map(e=>e.recordID),['challenge','gap']);assert.deepEqual(x.ctx.issueEvents.map(e=>e.recordID),['response']);
 assert.equal(v.reviewHistory.issueHeads.find(h=>h.issueRef.recordID==='challenge').status,'ANSWERED');}finally{x.cleanup();}
});
for(const [name,fn,id] of [
 ['omitted issue',o=>{o.issues=o.issues.filter(i=>i.recordID!=='gap');},'gap'],
 ['omitted issue response',o=>{o.issueEvents=[];},'response'],
 ['rehashed issue body',o=>{o.issues[0].body.rationale='Changed';o.issues[0]=m.commitEnvelope(Object.fromEntries(Object.entries(o.issues[0]).filter(([k])=>k!=='commitment')));},'challenge']])
 test(`M3 registered ${name} has binding MATCH and context UNSATISFIED`,async()=>{
 const x=await fixture();try{await x.edit(fn);const result=x.assess();assert.equal(result.binding,'MATCH');assert.equal(result.context,'UNSATISFIED');
 assert.ok(result.contextFailure.reasonPaths.some(p=>p.endsWith(':'+id)));assert.deepEqual(result.materialResults,[]);}finally{x.cleanup();}
});
test('M3 omission observation is admitted as UNSATISFIED and NOT_RUN rather than invented success',async()=>{
 const x=await fixture();try{
 await x.edit(o=>{o.issues=o.issues.filter(e=>e.recordID!=='gap');});const result=x.assess();assert.equal(result.context,'UNSATISFIED');
 const snap=x.snapshot(),packages=[...snap.records.values()].filter(e=>e.kind==='PACKAGE_RECORD'&&e.body.requestRef.recordID===x.request.recordID),pkg=packages.at(-1);
 const ob=await x.put('AppendObservation','obs-omission','observation',{intendedRequestRef:m.recordRef(x.request),attemptID:'omit',mode:'CHECKS',checkpointHistory:x.checkpoint(),
 limitations:result.contextFailure.reasonPaths,packageRef:m.recordRef(pkg),manifestHash:pkg.body.manifestHash,binding:result.binding,context:result.context,materialResults:[],
 checkResults:x.request.body.checkPlan.map(c=>({checkID:c.checkID,status:'NOT_RUN',reason:'Missing mandatory issue context'}))});
 assert.equal(ob.body.context,'UNSATISFIED');assert.equal(ob.body.checkResults[0].status,'NOT_RUN');
 }finally{x.cleanup();}
});
test('M3 complete metadata with unavailable blob preserves context and NOT_OBTAINED independently',async()=>{
 const x=await fixture();try{const o=readJson(path.join(x.packageDir,'manifest.json'));fs.unlinkSync(path.join(x.packageDir,o.suppliedFiles[0].relativePath));
 const v=x.verify();assert.equal(v.context,'SATISFIED');assert.ok(v.materialResults.some(i=>i.status==='NOT_OBTAINED'));}finally{x.cleanup();}
});
test('M3 shared ancestors do not duplicate issue obligations; unrelated branch excluded',async()=>{
 const x=await fixture();try{
 const review={...x.request.body,scope:{...x.request.body.scope,extraRoots:[m.materialRef(x.artifact),x.exam.ref]}};
 const material=P.closure(I.at(x.snapshot(),review.checkpointBasis),review),context=I.basisContext(x.snapshot(),{...x.request,body:review},material);
 assert.deepEqual(context.issues.map(e=>e.recordID),['challenge','gap']);
 }finally{x.cleanup();}
});
test('M3 post-chi unlinked material issue does not retroactively enter historical scope',async()=>{
 const x=await fixture();try{await x.put('RecordIssue','late','issue',x.issueBody('GAP',m.materialRef(x.artifact)));
 assert.deepEqual(I.basisContext(x.snapshot(),x.request,x.materials).issues.map(e=>e.recordID),['challenge','gap']);
 const history=I.historySummary(x.snapshot(),x.request,x.checkpoint(),x.materials);
 assert.ok(!history.entries.some(e=>e.record.recordID==='late'));assert.equal(x.verify().context,'SATISFIED');}finally{x.cleanup();}
});
test('M3 request-linked post-chi issue enters review history without expanding basis material',async()=>{
 const x=await fixture();try{await x.put('RecordIssue','linked','issue',x.issueBody('CHALLENGE',x.outside.ref,m.recordRef(x.request)));
 const history=I.historySummary(x.snapshot(),x.request,x.checkpoint(),x.materials);
 assert.ok(history.entries.some(e=>e.record.recordID==='linked'));assert.ok(!x.materials.some(e=>e.recordID===x.outside.envelope.recordID));}finally{x.cleanup();}
});
test('M3 scope challenge and request-author response remain in history',async()=>{
 const x=await fixture();try{
 const issue=await x.put('RecordIssue','scope','issue',{...x.issueBody('CHALLENGE',m.recordRef(x.request)),reasonCode:'SCOPE_INADEQUATE',supportRefs:[x.outside.ref]});
 await x.put('RespondIssue','scope-response','response',{issueRef:m.recordRef(issue),statement:'Scope rationale',supportRefs:[]},'oversight');
 const v=x.verify();assert.ok(v.history.some(e=>e.recordID==='scope-response'));assert.ok(v.reviewHistory.issueHeads.some(h=>h.issueRef.recordID==='scope'&&h.status==='ANSWERED'));}finally{x.cleanup();}
});
test('M3 history omission catches registered REJECTED_INPUT; no package reference required',async()=>{
 const x=await fixture();try{
 await x.put('AppendObservation','rejected-attempt','observation',{intendedRequestRef:m.recordRef(x.request),attemptID:'rejected',mode:'REJECTED_INPUT',
 checkpointHistory:x.checkpoint(),limitations:['Test'],receivedDigest:'f'.repeat(64),digestKind:'RAW_INPUT',failureCodes:['TEST_REJECTED'],declaredMetadata:{}});
 const snap=x.snapshot(),cp=x.checkpoint(),full=I.historySummary(snap,x.request,cp,x.materials);
 assert.equal(I.verifyHistorySummary(full,snap,x.request,cp,x.materials).historyStatus,'SATISFIED');
 const shown=clone(full);shown.entries=shown.entries.filter(e=>e.record.recordID!=='rejected-attempt');
 const checked=I.verifyHistorySummary(shown,snap,x.request,cp,x.materials);assert.equal(checked.historyStatus,'UNSATISFIED');assert.deepEqual(checked.missing,['rejected-attempt']);
 }finally{x.cleanup();}
});
test('M3 history omission detects event and projected status laundering',async()=>{
 const x=await fixture();try{const snap=x.snapshot(),cp=x.checkpoint(),full=I.historySummary(snap,x.request,cp,x.materials);
 const shown=clone(full);shown.entries=shown.entries.filter(e=>e.record.recordID!=='response');shown.issueHeads.find(h=>h.issueRef.recordID==='challenge').status='ADDRESSED';
 const v=I.verifyHistorySummary(shown,snap,x.request,cp,x.materials);assert.equal(v.historyStatus,'UNSATISFIED');assert.ok(v.missing.includes('response'));assert.ok(v.reasonPaths.includes('history.issueHeads'));
 }finally{x.cleanup();}
});
test('M3 historical cutoff is stable after a new response is committed',async()=>{
 const x=await fixture();try{const oldCheckpoint=x.checkpoint(),old=I.historySummary(x.snapshot(),x.request,oldCheckpoint,x.materials);
 await x.put('RespondIssue','later-response','response',{issueRef:m.recordRef(x.challenge),statement:'Later statement',supportRefs:[]},'investigator');
 assert.deepEqual(I.historySummary(x.snapshot(),x.request,oldCheckpoint,x.materials),old);
 assert.ok(I.historySummary(x.snapshot(),x.request,x.checkpoint(),x.materials).entries.some(e=>e.record.recordID==='later-response'));}finally{x.cleanup();}
});
test('M3 revision drops version-specific issue but retains shared source issue',async()=>{
 const x=await fixture();try{
 const e=clone(x.exam.envelope.body);delete e.version;e.predecessorRef=x.exam.ref;
 const exam2=await x.put('RegisterMaterial','exam-v2','material',e,'investigator');
 const fi=H.finding(m.materialRef(exam2),'new-finding');const f=await x.put('RegisterMaterial','new-find','material',fi.material,'investigator');
 const body={...x.request.body,targetRef:m.materialRef(f),checkpointBasis:x.checkpoint(),checkPlan:[]};
 const req=await x.put('OpenReview','req-v2','review',body,'oversight');
 const materials=P.closure(I.at(x.snapshot(),body.checkpointBasis),body),ctx=I.basisContext(x.snapshot(),req,materials);
 assert.deepEqual(ctx.issues.map(i=>i.recordID),['gap']);assert.deepEqual(ctx.issueEvents,[]);
 }finally{x.cleanup();}
});
test('M3 duplicate issue entries and foreign history are not silently ignored',async()=>{
 const x=await fixture();try{await x.edit(o=>o.issues.push(o.issues[0]));assert.equal(x.assess().context,'UNSATISFIED');
 const snap=x.snapshot(),cp=x.checkpoint(),summary=I.historySummary(snap,x.request,cp,x.materials);summary.checkpointHistory.blockNumber='0';
 assert.throws(()=>I.verifyHistorySummary(summary,snap,x.request,cp,x.materials),/HISTORY_BINDING/);}finally{x.cleanup();}
});
test('M3 history verifier rejects wrong channel and caller-supplied incomplete basis',async()=>{
 const x=await fixture();try{
 assert.throws(()=>I.historySummary(x.snapshot(),x.request,{...x.checkpoint(),channelID:'other-channel'},x.materials),/HISTORY_CHANNEL/);
 assert.throws(()=>I.historySummary(x.snapshot(),x.request,x.checkpoint(),[]),/BASIS_ARGUMENT/);
 }finally{x.cleanup();}
});
