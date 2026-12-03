'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),os=require('node:os'),{spawnSync}=require('node:child_process');
const {fs,path,m,sha,same,readJson,writeJson}=require('../client/io'),H=require('./helpers.cjs'),{ENV}=require('./v04-fixture.cjs');
const workflow=require('../client/m3-smoke'),runner=require('../client/runner');
test('M3 full orchestration uses actual contract and native tool; unchanged retry preserves 32 business writes',async()=>{
 const ledger=new H.LocalLedger(),work=fs.mkdtempSync(path.join(os.tmpdir(),'lwfa-m3-orchestration-'));let executions=0;
 const roles={AcquisitionOperator:'collector',ForensicInvestigator:'investigator',AssuranceReviewer:'oversight',IndependentReviewer:'reviewer'};
 function completeSnapshot() {
  const records=new Map(),births=new Map();let head=0;
  for(const [key,bytes] of ledger.values) {
    const e=m.parseJson(bytes.toString());
    if(key.startsWith('\0lwfa.record\0'))records.set(e.recordID,e);
    if(key.startsWith('\0lwfa.journal\0')){head=Math.max(head,e.sequence);births.set(e.recordRef.recordID,{block:String(e.sequence),index:0,txID:e.txID});}
  }
  return {records,births,headers:Array.from({length:head+1},(_,n)=>({number:String(n),hash:sha(Buffer.from('test-header-'+n))}))};
 }
 class Client {
  constructor(role){this.role=role;this.actor=H.ACTORS[roles[role]];this.name='lwfaContractV051';}
  async query(method,payload) {
   try {
    if(['RecordIssue','RespondIssue','DisposeIssue','AppendObservation'].includes(method))return (await ledger.simulate(method,payload,roles[this.role])).result;
    return await ledger.query(method,payload,roles[this.role]);
   }catch(e){e.fabricFailure=true;throw e;}
  }
  async record(caseID,recordID){return this.query('GetRecord',{caseID,selector:{type:'RECORD',recordID}});}
  async submit(method,payload,dir) {
   payload=workflow.normalisers[method](payload);const f=path.join(dir,payload.operationID+'.payload.json');
   if(fs.existsSync(f))assert.ok(same(readJson(f),payload));else writeJson(f,payload);
   let receipt;
   try{receipt=await this.query('GetRecord',{caseID:payload.caseID,selector:{type:'RECEIPT',actor:this.actor,operationID:payload.operationID}});}catch(e){if(!e.message.includes('NOT_FOUND'))throw e;}
   if(!receipt)receipt=await ledger.submit(method,payload,roles[this.role]);
   return this.record(payload.caseID,receipt.resultRef.recordID);
  }
  checkpoint(){const h=completeSnapshot().headers.at(-1);return {channelID:'forensic-channel',blockNumber:h.number,blockHeaderHash:h.hash};}
  snapshot(caseID,cp){const s=completeSnapshot(),end=BigInt(cp.blockNumber);s.records=new Map([...s.records].filter(([id])=>BigInt(s.births.get(id).block)<=end));s.headers=s.headers.filter(h=>BigInt(h.number)<=end);return s;}
 }
 const clients=Object.fromEntries(Object.keys(roles).map(role=>[role,new Client(role)]));
 function execute(env,input,tool,dir) {
   executions++;fs.mkdirSync(dir,{recursive:true});const f=path.join(dir,'input');fs.writeFileSync(f,input);
   const start=new Date().toISOString(),r=spawnSync(process.execPath,[runner.TOOL,f]);assert.equal(r.status,0);
   fs.writeFileSync(path.join(dir,'actual-output.json'),r.stdout);fs.writeFileSync(path.join(dir,'stderr.log'),r.stderr);
   return {stdout:r.stdout,stderr:r.stderr,startedAt:start,finishedAt:new Date().toISOString(),exitCode:0,signal:null,errorCode:null};
 }
 try {
   const first=await workflow.main({clients,work,environment:()=>ENV,execute,log:()=>{}});
   assert.equal(first.result,'PASS');assert.equal(first.headSequence,32);assert.equal(first.historyChecks.length,3);assert.equal(first.negativeProposals.length,7);assert.equal(executions,3);
   const before=ledger.snapshot();const second=await workflow.main({clients,work,environment:()=>ENV,execute,log:()=>{}});
   assert.deepEqual(ledger.snapshot(),before);assert.equal(executions,3);assert.deepEqual(second,first);
 }finally{fs.rmSync(work,{recursive:true,force:true});}
});
