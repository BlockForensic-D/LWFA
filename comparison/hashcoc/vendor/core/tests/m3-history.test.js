'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{m}=require('../client/io'),h=require('../client/history'),I=require('../chaincode/issues');
const {block,envelope}=require('./proto-fixture.cjs');
const caseID='history-case',actor={mspID:'Org3MSP',clientID:'reviewer'};
const make=(id,kind,body)=>m.commitEnvelope({schemaVersion:'1.0',caseID,recordID:id,kind,actor,admissionPolicyRef:m.getAdmissionProfile().ref,body});
const w=e=>({key:`\0lwfa.record\0${caseID}\0${e.recordID}\0`,value:Buffer.from(m.canonicalJson(e))});
function fixture(){
 const issue=make('issue','ISSUE',{issueType:'CHALLENGE',targetRef:{caseID,objectID:'artifact',version:1,commitment:'a'.repeat(64)},reasonCode:'CONCERN',rationale:'Fixture',supportRefs:[],associatedRequestRef:null});
 const response=make('response','ISSUE_RESPONSE',{issueRef:m.recordRef(issue),statement:'Response',supportRefs:[],issueSeq:2,previousEventRef:m.recordRef(issue)});
 const disp=make('disp','ISSUE_DISPOSITION',{issueRef:m.recordRef(issue),expectedIssueSeq:2,disposition:'DISAGREEMENT',rationale:'Recorded disagreement',supportRefs:[],issueSeq:3,previousEventRef:m.recordRef(response)});
 return {issue,response,disp};
}
test('M3 protobuf replay retains ISSUE, response and disposition only on VALID transactions',()=>{
 const {issue,response,disp}=fixture(),blocks=[];let prev=Buffer.alloc(0);
 for(const [i,e] of [issue,response,disp].entries()){const raw=block(i,prev,[envelope('tx-'+i,[w(e)])]);blocks.push(raw);prev=Buffer.from(h.decodeBlock(raw,'forensic-channel','test-cc').hash,'hex');}
 const snap=h.replay(blocks,'forensic-channel','test-cc',caseID);assert.deepEqual([...snap.records.keys()],['issue','response','disp']);
 assert.equal(I.projectIssue(snap.records.get('issue'),[snap.records.get('response'),snap.records.get('disp')]).status,'DISAGREEMENT');
});
test('M3 invalid Fabric transaction contributes no issue event',()=>{
 const {issue,response}=fixture(),raw=block(0,[],[envelope('issue-tx',[w(issue)]),envelope('invalid-response',[w(response)])],Buffer.from([0,11]));
 const s=h.replay([raw],'forensic-channel','test-cc',caseID);assert.deepEqual([...s.records.keys()],['issue']);assert.equal(s.transactions.has('invalid-response'),false);
});
test('M3 replay rejects unsupported issue schemas even if bytes were rehashed',()=>{
 const {issue}=fixture(),bad=make('bad','ISSUE',{...issue.body,issueType:'TRUTH_VERDICT'});
 assert.throws(()=>h.replay([block(0,[],[envelope('bad-tx',[w(bad)])])],'forensic-channel','test-cc',caseID),/SCHEMA_ERROR/);
});
