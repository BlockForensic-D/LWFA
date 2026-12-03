'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {fs,path,m,sha,writeJson}=require('../client/io');const r=require('../client/runner');
const H=require('./helpers.cjs');
const clone=v=>JSON.parse(JSON.stringify(v));
const input=Buffer.from('result=denied\nresult=success\n');
const expected=Buffer.from('{"failedLoginCount":1,"successfulLoginCount":1}\n');
const tool=fs.readFileSync(r.TOOL);
const ENV={imageID:'sha256:'+'a'.repeat(64),platform:'linux/amd64',nodeVersion:'v22.12.0',entrypoint:'/usr/local/bin/node',
  locale:'C',timezone:'UTC',network:'none',readOnlyRoot:true,memoryMiB:256,pidsLimit:64,cpus:1,timeoutMs:15000,maxOutputBytes:1048576};
async function ready(bytes=expected) {
  const ledger=new H.LocalLedger();const init=H.initialization();init.config.profileRefs=m.getSupportedProfiles().map(p=>p.ref);
  await ledger.submit('InitializeCase',init,'oversight');
  const inc=await H.add(ledger,H.incident());const artInput=H.artifact(inc.ref);artInput.material.data.blobDescriptor.sha256=sha(input);artInput.material.data.blobDescriptor.byteLength=input.length;
  const art=await H.add(ledger,artInput);const examInput=H.tool(art.ref);Object.assign(examInput.material.data,{
    parameters:H.VALUE(r.PARAMETERS),environment:H.VALUE(ENV),outputs:[{slotID:'parsed',sha256:sha(bytes),byteLength:bytes.length,mediaType:'application/json'}]});
  examInput.material.data.methodSpec.executableDigest=H.VALUE(sha(tool));examInput.material.data.inputBindings[0].sha256=sha(input);
  const exam=await H.add(ledger,examInput);const target=await H.add(ledger,H.finding(exam.ref));const profiles=m.getReviewProfiles();
  const check={checkID:'rerun-1',checkType:'RERUN_PROCESS',processRef:exam.ref,inputBindings:exam.envelope.body.data.inputBindings,
    expectedOutputs:exam.envelope.body.data.outputs,comparator:'JSON_CANONICAL_EQUAL',requiredEnvironment:exam.envelope.body.data.environment};
  const review={targetRef:target.ref,reviewerActorRef:H.ACTORS.reviewer,scope:{purpose:'Controlled rerun',extraRoots:[]},
    checkpointBasis:{channelID:'forensic-channel',blockNumber:'10',blockHeaderHash:'c'.repeat(64)},policyRef:profiles.policy.ref,
    verifierSpecRef:profiles.verifier.ref,checkPlan:[check],predecessorRequestRef:null};
  const wrap=(id,field,body)=>({schemaVersion:'1.0',caseID:H.CASE,operationID:id,recordID:id,[field]:body});
  const request=await ledger.submit('OpenReview',wrap('req','review',review),'oversight');
  const packageRecord=await ledger.submit('RegisterPackage',wrap('pkg','package',{requestRef:request.resultRef,manifestHash:'d'.repeat(64),
    formatVersion:'LWFA_PACKAGE_2',declaredExporter:H.UNKNOWN('fixture')}),'investigator');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lwfa-v04-test-'));
  const execution=(env,inp,t,out)=>{
    const inputPath=path.join(dir,'input');fs.writeFileSync(inputPath,inp);
    const startedAt=new Date().toISOString();const result=spawnSync(process.execPath,[r.TOOL,inputPath]);
    assert.equal(result.status,0);
    return {stdout:result.stdout,stderr:result.stderr,startedAt,finishedAt:new Date().toISOString(),exitCode:0,signal:null,errorCode:null};
  };
  const result=r.rerun(exam.envelope,check,input,bytes,tool,dir,execution);
  const observation={intendedRequestRef:request.resultRef,attemptID:'attempt',mode:'CHECKS',
    checkpointHistory:{channelID:'forensic-channel',blockNumber:'12',blockHeaderHash:'f'.repeat(64)},limitations:['Local test'],
    packageRef:packageRecord.resultRef,manifestHash:'d'.repeat(64),binding:'MATCH',context:'NOT_ASSESSABLE',materialResults:[],checkResults:[result]};
  return {ledger,wrap,exam,check,result,observation,dir,execution,cleanup:()=>fs.rmSync(dir,{recursive:true,force:true})};
}

module.exports={ready,input,expected,tool,ENV};
