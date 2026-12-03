'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const F=require('./fixture.cjs'), A=require('../lib/assurance');
const IO=require('../lib/core').req('client/io'),os=require('node:os');
const anchor=x=>({...x.checkpoint(),provenance:{source:'REVIEWER_SUPPLIED',reference:'Independent reviewer test fixture anchor; not a live acquisition'}});
async function fixture(fn){const x=await F.ready();try{return await fn(x);}finally{x.cleanup();}}
function options(x,request){return {snapshot:x.snapshot(),request,identities:x.honestIdentities(),
  expectedCheckpoint:anchor(x),actualChannel:'forensic-channel'};}
test('research entrypoint always discloses stale-chi issue and does not turn a snapshot into package verification',()=>fixture(async x=>{
  const chi=x.checkpoint();await x.challenge('wrapper-late',x.exam.ref);
  const request=await x.openReview('wrapper-review',chi);
  await x.packageAndVerify(request,'wrapper-pkg');
  const result=A.assessResearchPackage(options(x,request));
  assert.equal(result.packageAssessment.context,'NOT_EVALUATED');
  assert.equal(result.procedure.status,'NOT_RUN');
  assert.ok(result.disclosure.flags.includes('UNRESOLVED_CHALLENGE_EXCLUDED_BY_CHI'));
  assert.equal(result.checkpointTrust.provenance.source,'REVIEWER_SUPPLIED');
}));
test('research entrypoint rejects a missing trusted checkpoint and channel substitution',()=>fixture(async x=>{
  const request=await x.openReview('wrapper-review',x.checkpoint());
  const opts=options(x,request);
  assert.throws(()=>A.assessResearchPackage({...opts,expectedCheckpoint:undefined}),/CHECKPOINT_REQUIRED/);
  assert.throws(()=>A.assessResearchPackage({...opts,actualChannel:'different-channel'}),/CHANNEL_MISMATCH/);
  assert.throws(()=>A.assessResearchPackage({...opts,packageDir:'/missing'}),/PACKAGE_DIRECTORY_AND_RECORD/);
}));
test('valid sealed package cannot hide a late challenge through the mandatory research wrapper',()=>fixture(async x=>{
  const chi=x.checkpoint();await x.challenge('wrapper-hidden',x.exam.ref);
  const request=await x.openReview('wrapper-package-review',chi);
  const {pkg,result:legacy}=await x.packageAndVerify(request,'wrapper-package');
  const dir=IO.fs.mkdtempSync(IO.path.join(os.tmpdir(),'wrapper-presented-'));
  try{
    IO.fs.mkdirSync(IO.path.join(dir,'files'));
    IO.writeJson(IO.path.join(dir,'manifest.json'),legacy.manifest);
    for(const f of legacy.manifest.suppliedFiles)
      IO.fs.writeFileSync(IO.path.join(dir,f.relativePath),legacy.blobBytes.get(x.P.blobKey(f.blobRef)));
    for(const f of legacy.manifest.tools)
      IO.fs.writeFileSync(IO.path.join(dir,f.relativePath),legacy.toolBytes.get(x.P.rkey(f.processRef)));
    const opts={...options(x,request),packageDir:dir,packageRecord:pkg};
    const result=A.assessResearchPackage(opts);
    assert.equal(result.packageAssessment.context,'SATISFIED');
    assert.ok(result.disclosure.flags.includes('UNRESOLVED_CHALLENGE_EXCLUDED_BY_CHI'));
    assert.equal(result.disclosure.coverage.status,'SATISFIED');
    const omitted=JSON.parse(JSON.stringify(result.disclosure));omitted.flags=[];
    assert.equal(A.assessResearchPackage({...opts,presentedDisclosure:omitted}).presentedDisclosureCheck.coverageStatus,'UNSATISFIED');
  }finally{IO.fs.rmSync(dir,{recursive:true,force:true});}
}));
