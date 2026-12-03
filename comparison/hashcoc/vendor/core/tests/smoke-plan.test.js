'use strict';
// Offline orchestration test: model-backed in-memory adapter + native fixture
// process. No Fabric nodes, SDK identity validation, or Docker execution.
const test=require('node:test'),assert=require('node:assert/strict'),os=require('node:os');
const {spawnSync}=require('node:child_process');const {createRequire}=require('node:module');
const {fs,path,m,sha,same,readJson}=require('../client/io');const realRunner=require('../client/runner');
const ROOT=path.resolve(__dirname,'..');
test('offline full smoke orchestration supports two versions and a safe unchanged retry',async()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lwfa-plan-test-'));let executions=0;
  const records=new Map(),operations=new Map(),births=new Map(),attempts=new Set(),items=[];
  const mkError=msg=>Object.assign(new Error(msg),{fabricFailure:true});
  const roleOrgs={AcquisitionOperator:1,ForensicInvestigator:1,AssuranceReviewer:2,IndependentReviewer:3};
  const header=n=>sha(Buffer.from(`offline-header-${n}`));
  class MockClient {
    constructor(role,options={}){this.role=role;this.name=options.name||'lwfaContractV051';this.channel='forensic-channel';this.endpoint='OFFLINE_TEST_DOUBLE';this.actor={mspID:`Org${roleOrgs[role]}MSP`,clientID:`fixture-${role}`};}
    query(method,payload){
      if(this.name==='lwfaContract')return {caseID:'LWFA-SMOKE-001',headSequence:10,items:[]};
      try{
        if(method==='ListCaseJournal')return JSON.parse(JSON.stringify({caseID:payload.caseID,headSequence:items.length,items}));
        if(method==='GetMaterialVersion'){const r=[...records.values()].find(e=>e.kind==='MATERIAL_VERSION'&&e.body.objectID===payload.objectID&&e.body.version===payload.version);if(!r)throw new Error('NOT_FOUND');return r;}
        if(method==='AppendObservation') {
          if(this.role!=='IndependentReviewer')throw new Error('UNAUTHORIZED');
          const checked=m.validateObservationInput(payload),o=checked.observation,req=records.get(o.intendedRequestRef.recordID);
          m.validateObservationBinding(o,req.body,payload.caseID);
          for(const result of o.checkResults)if(result.status!=='NOT_RUN'){
            const check=req.body.checkPlan.find(c=>c.checkID===result.checkID);
            const proc=[...records.values()].find(e=>e.kind==='MATERIAL_VERSION'&&same(m.materialRef(e),check.processRef));
            m.bindExecution(result.execution,check,proc.body.data,payload.caseID);
          }
          if(attempts.has(o.attemptID))throw new Error('DUPLICATE_ATTEMPT');
          return {simulated:true};
        }
        throw new Error('UNSUPPORTED_MOCK_QUERY');
      }catch(e){e.fabricFailure=true;throw e;}
    }
    record(caseID,id){if(!records.has(id))throw mkError('NOT_FOUND');return records.get(id);}
    checkpoint(){return {channelID:this.channel,blockNumber:String(items.length),blockHeaderHash:header(items.length)};}
    submit(method,payload){
      const validators={InitializeCase:m.validateInitializeInput,RegisterMaterial:m.validateRegisterInput,OpenReview:m.validateReviewInput,RegisterPackage:m.validatePackageInput,AppendObservation:m.validateObservationInput};
      payload=validators[method](payload);
      if(operations.has(payload.operationID)){assert.ok(same(operations.get(payload.operationID).payload,payload),'retry changed payload');return operations.get(payload.operationID).record;}
      const field={InitializeCase:'config',RegisterMaterial:'material',OpenReview:'review',RegisterPackage:'package',AppendObservation:'observation'}[method];
      const kind={InitializeCase:'CASE_CONFIG',RegisterMaterial:'MATERIAL_VERSION',OpenReview:'REVIEW_REQUEST',RegisterPackage:'PACKAGE_RECORD',AppendObservation:'OBSERVATION'}[method];
      let body=payload[field];
      if(kind==='MATERIAL_VERSION'){
        const old=[...records.values()].filter(e=>e.kind==='MATERIAL_VERSION'&&e.body.objectID===body.objectID);
        body=m.validateMaterialBody({...body,version:old.length+1},payload.caseID);
        for(const ref of body.directDeps)assert.ok([...records.values()].some(e=>e.kind==='MATERIAL_VERSION'&&same(m.materialRef(e),ref)));
      }
      if(kind==='OBSERVATION'){this.query('AppendObservation',payload);attempts.add(body.attemptID);}
      const record=m.commitEnvelope({schemaVersion:'1.0',caseID:payload.caseID,recordID:payload.recordID,kind,actor:this.actor,admissionPolicyRef:m.getAdmissionProfile().ref,body});
      records.set(record.recordID,record);const sequence=items.length+1;
      births.set(record.recordID,{block:String(sequence),index:0,txID:`offline-${sequence}`});
      items.push({sequence,operationName:method,actor:this.actor,recordRef:m.recordRef(record)});
      operations.set(payload.operationID,{payload,record});
      // Mirror outbox persistence to exercise the retry path.
      const dir=path.join(temp,'outbox');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,`${payload.operationID}.payload.json`),m.canonicalJson(payload));
      return record;
    }
    snapshot(caseID,checkpoint){return {records:new Map([...records].filter(([id])=>BigInt(births.get(id).block)<=BigInt(checkpoint.blockNumber))),births,
      headers:Array.from({length:Number(checkpoint.blockNumber)+1},(_,i)=>({number:String(i),hash:header(i)}))};}
  }
  const env={imageID:'sha256:'+'a'.repeat(64),platform:'linux/amd64',nodeVersion:'v22.12.0',entrypoint:'/usr/local/bin/node',
    locale:'C',timezone:'UTC',network:'none',readOnlyRoot:true,memoryMiB:256,pidsLimit:64,cpus:1,timeoutMs:15000,maxOutputBytes:1048576};
  const exec=(environment,input,tool,work)=>{
    executions++;fs.mkdirSync(work,{recursive:true});const f=path.join(work,'test-input');fs.writeFileSync(f,input);
    const startedAt=new Date().toISOString();const result=spawnSync(process.execPath,[realRunner.TOOL,f]);assert.equal(result.status,0);
    fs.writeFileSync(path.join(work,'actual-output.json'),result.stdout);
    return {stdout:result.stdout,stderr:result.stderr,startedAt,finishedAt:new Date().toISOString(),exitCode:0,signal:null,errorCode:null};
  };
  const mockRunner={...realRunner,environment:()=>env,execute:exec,rerun:(...args)=>realRunner.rerun(...args,exec)};
  const filename=path.join(ROOT,'client/smoke.js'),req=createRequire(filename),mod={exports:{}};
  let source=fs.readFileSync(filename,'utf8').replace("const WORK=path.join(ROOT,'results/runtime-m2-regression-v0.5.1');",`const WORK=${JSON.stringify(temp)};`);
  const context={require:n=>n==='./fabric'?{FabricClient:MockClient}:n==='./runner'?mockRunner:req(n),module:mod,
    __dirname:path.dirname(filename),process,Buffer,TextDecoder,console:{log:()=>{},error:()=>{}}};
  try{
    const init=new Function('require','module','__dirname','process','Buffer','TextDecoder','console',source);
    init(context.require,mod,context.__dirname,process,Buffer,TextDecoder,context.console);await mod.exports.main();
    const summary=readJson(path.join(temp,'summary.json'));assert.equal(summary.result,'PASS');assert.equal(summary.headSequence,17);
    assert.deepEqual(summary.outcomes.map(o=>o.procedure),['EXECUTED_MATCH','EXECUTED_MISMATCH']);assert.equal(summary.negativeProposals.length,10);
    assert.equal(executions,3);await mod.exports.main();assert.equal(items.length,17);assert.equal(executions,3);
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
