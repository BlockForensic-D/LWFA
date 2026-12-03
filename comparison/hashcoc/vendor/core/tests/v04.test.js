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
test('v04 native host tool produces real JSON and attributed EXECUTED_MATCH passes local admission',async()=>{
  const x=await ready();try {assert.equal(x.result.status,'EXECUTED_MATCH');const p=x.wrap('obs','observation',x.observation);
    const receipt=await x.ledger.submit('AppendObservation',p,'reviewer');assert.equal(receipt.resultRef.kind,'OBSERVATION');
    const before=x.ledger.snapshot();assert.deepEqual(await x.ledger.submit('AppendObservation',p,'reviewer'),receipt);assert.deepEqual(x.ledger.snapshot(),before);
  }finally{x.cleanup();}
});
test('v04 false expected output at registration is exposed by actual host rerun',async()=>{
  const x=await ready(Buffer.from('{"failedLoginCount":99,"successfulLoginCount":1}\n'));
  try {assert.equal(x.result.status,'EXECUTED_MISMATCH');assert.equal(x.result.execution.comparisons[0].equal,false);
    await x.ledger.submit('AppendObservation',x.wrap('obs','observation',x.observation),'reviewer');
  }finally{x.cleanup();}
});
const mutations=[
 ['missing evidence',o=>delete o.checkResults[0].execution],
 ['wrong tool',o=>o.checkResults[0].execution.toolDigest='0'.repeat(64)],
 ['wrong input digest',o=>o.checkResults[0].execution.inputBindings[0].sha256='0'.repeat(64)],
 ['wrong process',o=>o.checkResults[0].execution.processRef.objectID='foreign'],
 ['wrong environment',o=>o.checkResults[0].execution.environment.value.locale='changed'],
 ['wrong parameters',o=>o.checkResults[0].execution.parameters.value.adapter='different'],
 ['wrong expected output',o=>o.checkResults[0].execution.expectedOutputs[0].sha256='0'.repeat(64)],
 ['missing actual output',o=>o.checkResults[0].execution.actualOutputs=[]],
 ['wrong raw stdout',o=>o.checkResults[0].execution.stdoutSha256='0'.repeat(64)],
 ['contradictory result',o=>o.checkResults[0].status='EXECUTED_MISMATCH'],
 ['contradictory digest comparison',o=>o.checkResults[0].execution.comparisons[0].equal=false],
 ['unknown comparator',o=>o.checkResults[0].execution.comparator='ALWAYS_MATCH'],
 ['unknown comparator version',o=>o.checkResults[0].execution.comparatorVersion='2'],
 ['missing comparisons',o=>o.checkResults[0].execution.comparisons=[]],
 ['wrong runner',o=>o.checkResults[0].execution.runner.name='unknown'],
 ['unknown evidence field',o=>o.checkResults[0].execution.arbitrary=true],
 ['invalid start time',o=>o.checkResults[0].execution.startedAt='yesterday'],
 ['finish before start',o=>o.checkResults[0].execution.finishedAt='2000-01-01T00:00:00.000Z'],
 ['successful outcome with exit error',o=>o.checkResults[0].execution.exitCode=2],
 ['successful outcome with signal',o=>o.checkResults[0].execution.signal='SIGKILL'],
 ['foreign check',o=>o.checkResults[0].checkID='foreign'],
 ['missing check',o=>o.checkResults=[]],
 ['duplicate check',o=>o.checkResults.push(clone(o.checkResults[0]))],
 ['NOT_RUN with evidence',o=>o.checkResults[0].status='NOT_RUN'],
 ['unavailable executed environment',o=>o.checkResults[0].execution.environment={status:'UNKNOWN',reason:'Not captured'}],
 ['JSON comparator with non JSON output',o=>o.checkResults[0].execution.actualOutputs[0].mediaType='text/plain'],
];
for(const [name,mutate] of mutations)test(`v04 rejects ${name} without state change`,async()=>{
  const x=await ready();try {const o=clone(x.observation);mutate(o);const before=x.ledger.snapshot();
    await assert.rejects(x.ledger.submit('AppendObservation',x.wrap('bad','observation',o),'reviewer'));assert.deepEqual(x.ledger.snapshot(),before);
  }finally{x.cleanup();}
});
for(const [name,override] of [['nonzero',{exitCode:2,errorCode:'NONZERO_EXIT'}],['timeout',{exitCode:null,signal:'SIGKILL',errorCode:'TIMEOUT'}],
 ['invalid-json',{stdout:Buffer.from('not json')}]] )test(`v04 ${name} has EXECUTION_ERROR and no comparison verdict`,async()=>{
  const x=await ready();try {
    const res=r.rerun(x.exam.envelope,x.check,input,expected,tool,x.dir,()=>({stdout:Buffer.alloc(0),stderr:Buffer.from('test failure'),
      startedAt:'2026-09-15T00:00:00.000Z',finishedAt:'2026-09-15T00:00:01.000Z',exitCode:0,signal:null,errorCode:null,...override}));
    assert.equal(res.status,'EXECUTION_ERROR');assert.deepEqual(res.execution.comparisons,[]);
    x.observation.checkResults=[res];await x.ledger.submit('AppendObservation',x.wrap('err','observation',x.observation),'reviewer');
  }finally{x.cleanup();}
});
for(const [name,wrong] of [['input',Buffer.from('changed')],['expected',Buffer.from('{}')],['tool',Buffer.from('malicious')]])test(`v04 preflight ${name} mismatch does not execute`,async()=>{
  const x=await ready();try {let called=false;const result=r.rerun(x.exam.envelope,x.check,name==='input'?wrong:input,
    name==='expected'?wrong:expected,name==='tool'?wrong:tool,x.dir,()=>{called=true;throw new Error('unexpected');});
    assert.equal(called,false);assert.equal(result.status,'NOT_RUN');assert.ok(!result.execution);
  }finally{x.cleanup();}
});
test('v04 canonical JSON permits formatting/key order differences but preserves arrays and values',()=>{
  assert.equal(r.compareJson(Buffer.from('{"a":1,"b":2}'),Buffer.from('{ "b":2, "a":1 }\n')).equal,true);
  assert.equal(r.compareJson(Buffer.from('[1,2]'),Buffer.from('[2,1]')).equal,false);
  assert.equal(r.compareJson(Buffer.from('{"n":1}'),Buffer.from('{"n":2}')).equal,false);
  assert.throws(()=>r.compareJson(Buffer.from('{}'),Buffer.from('{"a":1,"a":2}')));
  assert.throws(()=>r.canonicalDigest(Buffer.from([0xff])));
});
test('v04 docker argument builder isolates tool/input without host credentials or shell interpolation',()=>{
  const args=r.dockerArgs(ENV,'/tmp/lwfa-known-fixture','test-container');
  for(const v of ['--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--network','none','--pids-limit','64'])assert.ok(args.includes(v));
  assert.ok(args.includes('type=bind,source=/tmp/lwfa-known-fixture,target=/work,readonly'));
  assert.ok(!args.join(' ').includes('docker.sock'));assert.ok(!args.includes('sh'));
  assert.deepEqual(args.slice(-3),[ENV.imageID,'/work/tool.js','/work/input.log']);
});
