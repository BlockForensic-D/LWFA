'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const D=require('../lib/disclosure'),F=require('./fixture.cjs'),policy=require('../lib/policy');
const clone=x=>JSON.parse(JSON.stringify(x));
async function fixture(fn){const x=await F.ready();try{await fn(x);}finally{x.cleanup();}}
const input=(x,request)=>({snapshot:x.snapshot(),request,historyCheckpoint:x.checkpoint(),identities:x.honestIdentities()});
async function revise(x,v1Ref,id,changed=false){
  const rev=x.H.finding(x.exam.ref,v1Ref.objectID);rev.operationID=id;rev.recordID=id;
  rev.material.predecessorRef=v1Ref;
  if(changed)rev.material.data.statement='Revised narrower interpretation';
  return x.H.add(x.ledger,rev);
}
test('v3 skipping challenged v2 still requires the older sibling version and its issue',()=>fixture(async x=>{
  const v1=x.snapshot().records.get('req').body.targetRef;
  const v2=await revise(x,v1,'v2'),ch=await x.challenge('challenge-v2',v2.ref);
  const v3=await revise(x,v1,'v3');
  const request=await x.openReview('req-v3',x.checkpoint(),v3.ref);
  const old=await x.packageAndVerify(request,'pkg-v3'),r=D.assess(input(x,request));
  assert.equal(old.result.context,'SATISFIED');
  assert.ok(r.flags.includes('UNRESOLVED_EARLIER_VERSION_CHALLENGE'));
  assert.ok(r.earlierVersions.some(v=>v.earlierVersionRef.version===2&&v.explicitPredecessorOf.length===0));
  assert.ok(r.requiredRecords.some(e=>e.record.recordID===ch.recordID));
  assert.equal(r.coverage.status,'SATISFIED','unresolved issue is disclosed, not omitted');
}));
test('prior review and its challenge remain required without predecessorRequestRef',()=>fixture(async x=>{
  const old=await x.openReview('old-review',x.checkpoint());
  await x.packageAndVerify(old,'old-package');
  const ch=await x.challenge('challenge-old-review',x.m.recordRef(old));
  const req=await x.openReview('new-review',x.checkpoint());await x.packageAndVerify(req,'new-package');
  const r=D.assess(input(x,req)),prior=r.priorReviews.find(e=>e.requestRef.recordID===old.recordID);
  assert.equal(req.body.predecessorRequestRef,null);assert.ok(prior);
  assert.deepEqual(prior.scope,old.body.scope);assert.deepEqual(prior.checkpointBasis,old.body.checkpointBasis);
  assert.deepEqual(prior.policyRef,old.body.policyRef);assert.deepEqual(prior.checkPlan,old.body.checkPlan);
  assert.equal(prior.historyInterpretation,'NOT_REEVALUATED_HISTORY');
  assert.ok(r.flags.includes('UNRESOLVED_PRIOR_REVIEW_CHALLENGE'));
  assert.ok(r.requiredRecords.some(e=>e.record.recordID===ch.recordID));
  assert.ok(prior.packageRefs.some(e=>e.recordID==='old-package'));
}));
test('prior response, disposition and rejected observation retain their original records',()=>fixture(async x=>{
  const old=await x.openReview('old-review',x.checkpoint());await x.packageAndVerify(old,'old-package');
  const ch=await x.challenge('challenge-old',x.m.recordRef(old));
  await x.put('RespondIssue','old-response','response',{issueRef:x.m.recordRef(ch),statement:'Scope explanation',supportRefs:[]},'oversight');
  await x.put('DisposeIssue','old-disposition','disposition',{issueRef:x.m.recordRef(ch),expectedIssueSeq:2,disposition:'ADDRESSED',rationale:'Reviewed',supportRefs:[]},'reviewer');
  await x.put('AppendObservation','old-rejection','observation',{intendedRequestRef:x.m.recordRef(old),attemptID:'old-attempt',mode:'REJECTED_INPUT',
    checkpointHistory:x.checkpoint(),limitations:['Input malformed'],receivedDigest:'a'.repeat(64),digestKind:'RAW_INPUT',failureCodes:['INVALID_JSON'],declaredMetadata:{}});
  const req=await x.openReview('new-review',x.checkpoint());await x.packageAndVerify(req,'new-package');
  const r=D.assess(input(x,req)),ids=r.requiredRecords.map(e=>e.record.recordID);
  for(const id of ['old-response','old-disposition','old-rejection'])assert.ok(ids.includes(id));
  assert.ok(!r.flags.includes('UNRESOLVED_PRIOR_REVIEW_CHALLENGE'));
  assert.equal(r.priorReviews.find(e=>e.requestRef.recordID==='old-review').issues[0].statusAtKappa,'ADDRESSED');
}));
test('unrelated object history and different-target reviews do not enter the scope',()=>fixture(async x=>{
  const other=await x.H.add(x.ledger,x.H.finding(x.exam.ref,'other-finding'));
  await x.challenge('unrelated-challenge',other.ref);
  const otherReq=await x.openReview('other-review',x.checkpoint(),other.ref);
  const req=await x.openReview('target-review',x.checkpoint());await x.packageAndVerify(req,'target-package');
  const r=D.assess(input(x,req));
  assert.ok(!r.requiredRecords.some(e=>['unrelated-challenge',otherReq.recordID].includes(e.record.recordID)));
  assert.deepEqual(r.flags,[]);
}));
test('changed-content revision still discloses predecessor concern as advisory',()=>fixture(async x=>{
  const v1=x.snapshot().records.get('req').body.targetRef;await x.challenge('prior-concern',v1);
  const v2=await revise(x,v1,'v2',true),req=await x.openReview('review-v2',x.checkpoint(),v2.ref);
  await x.packageAndVerify(req,'package-v2');const r=D.assess(input(x,req));
  assert.ok(r.flags.includes('UNRESOLVED_PREDECESSOR_CHALLENGE'));
  assert.equal(r.earlierVersions[0].meaning,'EARLIER_VERSION_DISCLOSURE_ADVISORY');
  assert.equal(r.coverage.status,'SATISFIED');
}));
test('a version in the current basis is never downgraded to predecessor advisory',()=>fixture(async x=>{
  const v1=x.snapshot().records.get('req').body.targetRef;await x.challenge('basis-concern',v1);
  const v2=await revise(x,v1,'v2');const old=x.snapshot().records.get('req');
  const req=await x.put('OpenReview','review-both','review',{...old.body,targetRef:v2.ref,checkpointBasis:x.checkpoint(),
    scope:{...old.body.scope,extraRoots:[v1]}},'oversight');
  await x.packageAndVerify(req,'package-both');const r=D.assess(input(x,req));
  assert.equal(r.earlierVersions.find(v=>v.earlierVersionRef.version===1).meaning,'CURRENT_BASIS_REQUIRED');
  assert.ok(!r.flags.includes('UNRESOLVED_PREDECESSOR_CHALLENGE'));
}));
test('complete disclosure with open issue verifies; removing that issue fails coverage',()=>fixture(async x=>{
  const chi=x.checkpoint();await x.challenge('late-issue',x.exam.ref);
  const req=await x.openReview('req-late',chi);await x.packageAndVerify(req,'pkg-late');
  const trusted=input(x,req),r=D.assess(trusted);
  assert.equal(D.verifyPresentedDisclosure(r,trusted).coverageStatus,'SATISFIED');
  const omitted=clone(r);omitted.requiredRecords=omitted.requiredRecords.filter(e=>e.record.recordID!=='late-issue');
  const verified=D.verifyPresentedDisclosure(omitted,trusted);
  assert.equal(verified.coverageStatus,'UNSATISFIED');assert.deepEqual(verified.missingRecordIDs,['late-issue']);
}));
test('flags, prior-review inventory, positions, policy and unexpected fields are bound',()=>fixture(async x=>{
  const chi=x.checkpoint();await x.challenge('late-issue',x.exam.ref);
  const req=await x.openReview('req-late',chi);await x.packageAndVerify(req,'pkg-late');
  const trusted=input(x,req),r=D.assess(trusted);
  for(const mutate of [o=>{o.flags=[];},o=>{o.priorReviews=[];},o=>{o.requiredRecords[0].position.block='0';},
    o=>{o.policyRef.sha256='0'.repeat(64);},o=>{o.extra='untrusted';}]) {
    const o=clone(r);mutate(o);assert.equal(D.verifyPresentedDisclosure(o,trusted).coverageStatus,'UNSATISFIED');
  }
  assert.equal(D.verifyPresentedDisclosure(null,trusted).coverageStatus,'UNSATISFIED');
}));
test('newer snapshot cannot silently be evaluated using an older kappa',()=>fixture(async x=>{
  const r=await x.openReview('req-new',x.checkpoint());await x.packageAndVerify(r,'pkg-new');
  const old=x.checkpoint();await x.challenge('new-issue',x.exam.ref);
  assert.throws(()=>D.assess({...input(x,r),historyCheckpoint:old}),/CHECKPOINT_NOT_SNAPSHOT_ENDPOINT/);
}));
test('issue after pinned historical endpoint is outside a separate historical snapshot',()=>fixture(async x=>{
  const req=await x.openReview('req-historical',x.checkpoint());await x.packageAndVerify(req,'pkg-historical');
  const trusted=input(x,req);await x.challenge('future-issue',x.exam.ref);
  const historical=D.assess(trusted),current=D.assess(input(x,req));
  assert.ok(!historical.requiredRecords.some(e=>e.record.recordID==='future-issue'));
  assert.ok(current.flags.includes('POST_REQUEST_BASIS_ISSUE_UNLINKED'));
}));
test('protocol reference is deterministic and changing protocol meaning changes its hash',()=>{
  const first=policy.getPolicy(),second=policy.getPolicy();assert.deepEqual(first,second);
  assert.equal(first.ref.version,'2.0');assert.equal(first.ref.sha256.length,64);
  second.definition.currentIssues='changed';assert.notDeepEqual(first.definition,second.definition);
  assert.deepEqual(policy.getPolicy(),first,'returned definition mutation does not change policy');
});
