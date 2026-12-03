'use strict';
const H=require('./helpers.cjs');const {m,sha}=require('../client/io');
const idSchema=require('../chaincode/issues');
const wrap=(id,field,body)=>({schemaVersion:'1.0',caseID:H.CASE,operationID:id,recordID:id,[field]:body});
const clone=v=>m.parseJson(m.canonicalJson(v));
async function ready() {
  const ledger=new H.LocalLedger(),config=H.initialization();config.config.profileRefs=m.getSupportedProfiles().map(p=>p.ref);
  await ledger.submit('InitializeCase',config,'oversight');
  const chain=await H.throughAnalysis(ledger),target=await H.add(ledger,H.finding(chain.analysis.ref));
  async function put(method,id,field,body,actor='reviewer') {
    const result=await ledger.submit(method,wrap(id,field,body),actor);
    return ledger.query('GetRecord',{caseID:H.CASE,selector:{type:'RECORD',recordID:result.resultRef.recordID}});
  }
  function snapshot() {
    const records=new Map(),births=new Map();let head=0;
    for(const [key,value] of ledger.values) {
      const e=m.parseJson(value.toString());
      if(key.startsWith('\0lwfa.record\0')) records.set(e.recordID,e);
      if(key.startsWith('\0lwfa.journal\0')) {births.set(e.recordRef.recordID,{block:String(e.sequence),index:0,txID:e.txID});head=Math.max(head,e.sequence);}
    }
    const headers=Array.from({length:head+1},(_,n)=>({number:String(n),hash:sha(Buffer.from(`test-block-${n}`))}));
    return {records,births,headers};
  }
  function checkpoint() {const header=snapshot().headers.at(-1);return {channelID:'forensic-channel',blockNumber:header.number,blockHeaderHash:header.hash};}
  const issueBody=(type='CHALLENGE',targetRef=target.ref,linked=null)=>({issueType:type,targetRef,reasonCode:'DECLARED_CONCERN',
    rationale:'Controlled registered issue',supportRefs:[],associatedRequestRef:linked});
  const issue=async(id='issue',type='CHALLENGE',ref=target.ref,actor='reviewer',linked=null)=>put('RecordIssue',id,'issue',issueBody(type,ref,linked),actor);
  const response=(ref)=>({issueRef:ref,statement:'Recorded response; no automatic disposition',supportRefs:[]});
  const disposition=(ref,seq=1,value='ADDRESSED')=>({issueRef:ref,expectedIssueSeq:seq,disposition:value,rationale:'Attributed disposition',supportRefs:[]});
  const head=issue=>ledger.query('GetIssueHead',{caseID:H.CASE,issueRef:m.recordRef(issue)});
  async function request(id='req',material=target,extras=[]) {
    const profiles=m.getReviewProfiles();return put('OpenReview',id,'review',{targetRef:material.ref||m.materialRef(material),reviewerActorRef:H.ACTORS.reviewer,
      scope:{purpose:'Bounded review',extraRoots:extras},checkpointBasis:checkpoint(),policyRef:profiles.policy.ref,verifierSpecRef:profiles.verifier.ref,
      checkPlan:[],predecessorRequestRef:null},'oversight');
  }
  return {ledger,chain,target,put,snapshot,checkpoint,issue,issueBody,response,disposition,head,request};
}
async function reject(x,method,payload,actor,code) {
  const before=x.ledger.snapshot();const assert=require('node:assert/strict');
  await assert.rejects(x.ledger.submit(method,payload,actor),e=>e instanceof m.LWFAError && (!code || e.code===code));
  assert.deepEqual(x.ledger.snapshot(),before);
}
module.exports={...H,ready,wrap,clone,reject,idSchema};
