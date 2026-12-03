'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {m}=require('../client/io');const H=require('./m3-fixture.cjs');const I=H.idSchema;
for(const type of ['LIMITATION','GAP','CHALLENGE']) for(const actor of ['collector','investigator','oversight','reviewer'])
 test(`M3 ${actor} may register attributed ${type}`,async()=>{
  const x=await H.ready(),issue=await x.issue('issue',type,x.target.ref,actor);const head=await x.head(issue);
  assert.deepEqual(issue.actor,H.ACTORS[actor]);assert.equal(head.lastEventSeq,1);assert.equal(head.status,type==='CHALLENGE'?'OPEN':'RECORDED');
 });
for(const [name,edit,code] of [
 ['foreign target',b=>{b.targetRef.caseID='foreign';},'CASE_MISMATCH'],
 ['absent target',b=>{b.targetRef.objectID='absent';},'INVALID_REFERENCE'],
 ['wrong commitment',b=>{b.targetRef.commitment='0'.repeat(64);},'INVALID_REFERENCE'],
 ['invalid type',b=>{b.issueType='VERDICT';},'SCHEMA_ERROR'],
 ['empty rationale',b=>{b.rationale=' ';},'SCHEMA_ERROR'],
 ['scope reason on material',b=>{b.reasonCode='SCOPE_INADEQUATE';},'SCHEMA_ERROR'],
 ['foreign support',b=>{b.supportRefs=[{...b.targetRef,caseID:'other'}];},'CASE_MISMATCH'],
 ['absent support',b=>{b.supportRefs=[{...b.targetRef,objectID:'missing'}];},'INVALID_REFERENCE'],
 ['forged actor field',b=>{b.actor=H.ACTORS.reviewer;},'SCHEMA_ERROR']])
 test(`M3 rejects issue ${name} without writes`,async()=>{const x=await H.ready(),b=x.issueBody();edit(b);await H.reject(x,'RecordIssue',H.wrap('bad','issue',b),'reviewer',code);});
test('M3 rejects nonmember issue creator',async()=>{const x=await H.ready();await H.reject(x,'RecordIssue',H.wrap('bad','issue',x.issueBody()),'outsider','UNAUTHORIZED');});
test('M3 response changes OPEN to ANSWERED, not a disposition',async()=>{
 const x=await H.ready(),issue=await x.issue();await x.put('RespondIssue','response','response',x.response(m.recordRef(issue)),'investigator');
 const head=await x.head(issue);assert.equal(head.status,'ANSWERED');assert.equal(head.latestDispositionRef,null);assert.equal(head.lastEventSeq,2);
});
for(const actor of ['investigator','lead']) test(`M3 target creator or lead response accepted: ${actor}`,async()=>{
 const x=await H.ready(),issue=await x.issue();await x.put('RespondIssue','response','response',x.response(m.recordRef(issue)),actor);
});
for(const actor of ['other','collector','oversight','reviewer']) test(`M3 unauthorized material responder ${actor} rejected`,async()=>{
 const x=await H.ready(),issue=await x.issue();await H.reject(x,'RespondIssue',H.wrap('bad','response',x.response(m.recordRef(issue))),actor,'UNAUTHORIZED');
});
test('M3 request scope challenge permits committed support outside original scope',async()=>{
 const x=await H.ready(),outside=await H.add(x.ledger,H.incident('outside')),req=await x.request();
 const b={...x.issueBody('CHALLENGE',m.recordRef(req)),reasonCode:'SCOPE_INADEQUATE',supportRefs:[outside.ref]};
 const issue=await x.put('RecordIssue','scope','issue',b);await x.put('RespondIssue','scope-response','response',x.response(m.recordRef(issue)),'oversight');
 assert.equal((await x.head(issue)).status,'ANSWERED');
 await H.reject(x,'RespondIssue',H.wrap('wrong-response','response',x.response(m.recordRef(issue))),'lead','UNAUTHORIZED');
});
for(const type of ['LIMITATION','GAP']) test(`M3 ${type} cannot receive disposition`,async()=>{
 const x=await H.ready(),issue=await x.issue('issue',type);await H.reject(x,'DisposeIssue',H.wrap('bad','disposition',x.disposition(m.recordRef(issue))),'reviewer','INVALID_ISSUE_TYPE');
});
for(const d of ['ADDRESSED','DISAGREEMENT','WITHDRAWN']) test(`M3 authorized ${d} remains attributed record`,async()=>{
 const x=await H.ready(),issue=await x.issue();const event=await x.put('DisposeIssue','disposition','disposition',x.disposition(m.recordRef(issue),1,d));
 const head=await x.head(issue);assert.equal(head.status,d);assert.equal(head.lastEventSeq,2);assert.deepEqual(head.latestDispositionRef,m.recordRef(event));
});
test('M3 unauthorized withdrawal and investigator judgment rejected',async()=>{
 const x=await H.ready(),issue=await x.issue();
 for(const d of ['WITHDRAWN','ADDRESSED','DISAGREEMENT'])await H.reject(x,'DisposeIssue',H.wrap('bad-'+d,'disposition',x.disposition(m.recordRef(issue),1,d)),'investigator','UNAUTHORIZED');
});
test('M3 stale expectedIssueSeq rejected after response; fresh disposition accepted',async()=>{
 const x=await H.ready(),issue=await x.issue(),ref=m.recordRef(issue);
 await x.put('RespondIssue','response','response',x.response(ref),'investigator');
 await H.reject(x,'DisposeIssue',H.wrap('stale','disposition',x.disposition(ref,1)),'reviewer','STALE_ISSUE_BASIS');
 await x.put('DisposeIssue','fresh','disposition',x.disposition(ref,2));assert.equal((await x.head(issue)).status,'ADDRESSED');
});
test('M3 response after disposition preserves disposition and increments history',async()=>{
 const x=await H.ready(),issue=await x.issue(),ref=m.recordRef(issue);
 const disp=await x.put('DisposeIssue','disp','disposition',x.disposition(ref));
 await x.put('RespondIssue','response','response',x.response(ref),'investigator');
 const head=await x.head(issue);assert.equal(head.status,'ADDRESSED');assert.equal(head.lastEventSeq,3);assert.deepEqual(head.latestDispositionRef,m.recordRef(disp));
});
test('M3 retries use original receipts after the issue head advances',async()=>{
 const x=await H.ready(),issue=await x.issue(),ref=m.recordRef(issue);
 const b=x.disposition(ref),d=await x.put('DisposeIssue','disp','disposition',b);
 await x.put('RespondIssue','response','response',x.response(ref),'investigator');const before=x.ledger.snapshot();
 assert.deepEqual(await x.put('DisposeIssue','disp','disposition',b),d);assert.deepEqual(x.ledger.snapshot(),before);
 await H.reject(x,'DisposeIssue',H.wrap('disp','disposition',{...b,rationale:'Changed'}),'reviewer','IDEMPOTENCY_CONFLICT');
});
test('M3 query of issue head is read-only and member protected',async()=>{
 const x=await H.ready(),issue=await x.issue(),before=x.ledger.snapshot();await x.head(issue);assert.deepEqual(x.ledger.snapshot(),before);
 await assert.rejects(x.ledger.query('GetIssueHead',{caseID:H.CASE,issueRef:m.recordRef(issue)},'outsider'),/UNAUTHORIZED/);
});
test('M3 concurrent response invalidates stale disposition proposal without orphan state',async()=>{
 const x=await H.ready(),issue=await x.issue(),ref=m.recordRef(issue);
 const r=await x.ledger.simulate('RespondIssue',H.wrap('response','response',x.response(ref)),'investigator');
 const d=await x.ledger.simulate('DisposeIssue',H.wrap('disp','disposition',x.disposition(ref)),'reviewer');
 assert.equal(x.ledger.commit(r),true);const before=x.ledger.snapshot();assert.equal(x.ledger.commit(d),false);assert.deepEqual(x.ledger.snapshot(),before);
 assert.equal((await x.head(issue)).status,'ANSWERED');
 await assert.rejects(x.ledger.query('GetRecord',{caseID:H.CASE,selector:{type:'RECORD',recordID:'disp'}}),/NOT_FOUND/);
 await assert.rejects(x.ledger.query('GetRecord',{caseID:H.CASE,selector:{type:'RECEIPT',actor:H.ACTORS.reviewer,operationID:'disp'}}),/NOT_FOUND/);
});
test('M3 concurrent first registration admits only one head/record',async()=>{
 const x=await H.ready(),payload=H.wrap('issue','issue',x.issueBody());
 const a=await x.ledger.simulate('RecordIssue',payload,'reviewer'),b=await x.ledger.simulate('RecordIssue',payload,'reviewer');
 assert.equal(x.ledger.commit(a),true);const before=x.ledger.snapshot();assert.equal(x.ledger.commit(b),false);assert.deepEqual(x.ledger.snapshot(),before);
});
test('M3 projection detects missing or reordered event chain',async()=>{
 const x=await H.ready(),issue=await x.issue(),ref=m.recordRef(issue);
 const response=await x.put('RespondIssue','response','response',x.response(ref),'investigator');
 const disp=await x.put('DisposeIssue','disp','disposition',x.disposition(ref,2));
 assert.throws(()=>I.projectIssue(issue,[disp]),/ISSUE_HISTORY/);
 assert.deepEqual(I.projectIssue(issue,[disp,response]),await x.head(issue));
});
test('M3 refuses client-assigned issue sequence and disposition for wrong record kind',async()=>{
 const x=await H.ready(),issue=await x.issue();
 await H.reject(x,'RespondIssue',H.wrap('bad','response',{...x.response(m.recordRef(issue)),issueSeq:2}),'investigator','SCHEMA_ERROR');
 await H.reject(x,'DisposeIssue',H.wrap('bad2','disposition',x.disposition(m.recordRef(x.target.envelope))),'reviewer');
});
test('M3 self-review prohibition survives a deliberately overlapping role/MSP configuration',async()=>{
 const Contract=require('../chaincode/LWFAContract');
 const deployment={roleAttribute:'lwfa.role',roleMSPs:{AcquisitionOperator:['Org1MSP'],ForensicInvestigator:['Org1MSP'],AssuranceReviewer:['Org2MSP'],IndependentReviewer:['Org1MSP','Org3MSP']}};
 const ledger=new H.LocalLedger(new Contract({deployment})),init=H.initialization();init.config.profileRefs=m.getSupportedProfiles().map(p=>p.ref);
 init.config.members.find(v=>sameActor(v.actor,H.ACTORS.investigator)).roles.push('IndependentReviewer');init.config.reviewers.push(H.ACTORS.investigator);
 await ledger.submit('InitializeCase',init,'oversight');const chain=await H.throughAnalysis(ledger),target=await H.add(ledger,H.finding(chain.analysis.ref));
 const issue=await ledger.submit('RecordIssue',H.wrap('self-issue','issue',{issueType:'CHALLENGE',targetRef:target.ref,reasonCode:'CONCERN',rationale:'Fixture',supportRefs:[],associatedRequestRef:null}),'reviewer');
 const before=ledger.snapshot();await assert.rejects(ledger.submit('DisposeIssue',H.wrap('self-judgment','disposition',{issueRef:issue.resultRef,expectedIssueSeq:1,
 disposition:'ADDRESSED',rationale:'Must not judge own record',supportRefs:[]}),'investigator','IndependentReviewer'),/SELF_REVIEW_FORBIDDEN/);
 assert.deepEqual(ledger.snapshot(),before);
});
function sameActor(a,b){return m.canonicalJson(a)===m.canonicalJson(b);}
test('M3 assigned second reviewer cannot decide another reviewer linked request',async()=>{
 const ledger=new H.LocalLedger(),init=H.initialization(),second={mspID:'Org3MSP',clientID:'second-reviewer'};
 init.config.profileRefs=m.getSupportedProfiles().map(p=>p.ref);init.config.members.push({actor:second,roles:['IndependentReviewer']});init.config.reviewers.push(second);
 await ledger.submit('InitializeCase',init,'oversight');const chain=await H.throughAnalysis(ledger),target=await H.add(ledger,H.finding(chain.analysis.ref)),profiles=m.getReviewProfiles();
 const req=await ledger.submit('OpenReview',H.wrap('req','review',{targetRef:target.ref,reviewerActorRef:H.ACTORS.reviewer,scope:{purpose:'Test',extraRoots:[]},
 checkpointBasis:{channelID:'forensic-channel',blockNumber:'6',blockHeaderHash:'c'.repeat(64)},policyRef:profiles.policy.ref,verifierSpecRef:profiles.verifier.ref,checkPlan:[],predecessorRequestRef:null}),'oversight');
 const issue=await ledger.submit('RecordIssue',H.wrap('issue','issue',{issueType:'CHALLENGE',targetRef:req.resultRef,reasonCode:'SCOPE_INADEQUATE',rationale:'Scope concern',supportRefs:[],associatedRequestRef:null}),'reviewer');
 await assert.rejects(ledger.submit('DisposeIssue',H.wrap('disp','disposition',{issueRef:issue.resultRef,expectedIssueSeq:1,disposition:'ADDRESSED',rationale:'Wrong assigned reviewer',supportRefs:[]}),second,'IndependentReviewer'),/UNAUTHORIZED/);
});
test('M3 request association must not point to a different request',async()=>{
 const x=await H.ready(),req=await x.request('req'),other=await x.request('other');
 await H.reject(x,'RecordIssue',H.wrap('bad-link','issue',x.issueBody('CHALLENGE',m.recordRef(req),m.recordRef(other))),'reviewer','INVALID_REFERENCE');
});
test('M3 requester can withdraw its own challenge with ordinary case role',async()=>{
 const x=await H.ready(),issue=await x.issue('issue','CHALLENGE',x.target.ref,'collector');
 await x.put('DisposeIssue','withdraw','disposition',x.disposition(m.recordRef(issue),1,'WITHDRAWN'),'collector');assert.equal((await x.head(issue)).status,'WITHDRAWN');
});
