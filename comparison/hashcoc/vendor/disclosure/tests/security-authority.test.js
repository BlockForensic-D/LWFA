'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), {spawnSync} = require('node:child_process');
const D = require('../lib/disclosure'), A = require('../lib/authority'), C = require('../lib/creators');
const F = require('./fixture.cjs'), core = require('../lib/core');
async function fixture(fn) {const x=await F.ready();try {await fn(x);}finally{x.cleanup();}}
async function fresh(x) {const request=await x.openReview('req-security',x.checkpoint());await x.packageAndVerify(request,'pkg-security');return request;}
test('DERIVED identity without mandatory certificate role is rejected, not justified by case roles',()=>fixture(async x=>{
 const request=await fresh(x), identities=x.honestIdentities();
 for(const id of identities.values())id.role=null;
 const result=D.assess({snapshot:x.snapshot(),request,historyCheckpoint:x.checkpoint(),identities});
 assert.equal(result.creatorBinding.status,'BOUND');
 assert.equal(result.authority.status,'VIOLATIONS');
 assert.equal(result.authority.roleEvidence,'CERTIFICATE_ATTRIBUTE_MISSING_OR_INVALID');
 assert.ok(result.authority.violations.every(v=>v.rule==='CERTIFICATE_ROLE_MISSING_OR_INVALID'));
 assert.ok(result.flags.includes('AUTHORITY_VIOLATION'));
}));
test('invalid certificate role is rejected even for an otherwise assigned exact actor',()=>fixture(async x=>{
 const request=await fresh(x), identities=x.honestIdentities();
 for(const id of identities.values())id.role='InventedRole';
 const r=D.assess({snapshot:x.snapshot(),request,historyCheckpoint:x.checkpoint(),identities});
 assert.equal(r.authority.status,'VIOLATIONS');
 assert.ok(r.authority.violations.every(v=>v.rule==='CERTIFICATE_ROLE_MISSING_OR_INVALID'));
}));
test('partially unavailable identity evidence produces INCOMPLETE, not CONSISTENT',()=>fixture(async x=>{
 const request=await fresh(x), identities=x.honestIdentities(), s=x.snapshot();
 identities.delete(s.births.get(request.recordID).txID);
 const r=D.assess({snapshot:s,request,historyCheckpoint:x.checkpoint(),identities});
 assert.equal(r.authority.status,'INCOMPLETE');assert.equal(r.creatorBinding.status,'INCOMPLETE');
 assert.equal(r.authority.incomplete.length,1);assert.ok(r.flags.includes('AUTHORITY_INCOMPLETE'));
}));
test('no identities is NOT_EVALUATED with no case-role fallback',()=>fixture(async x=>{
 const request=await fresh(x);
 const r=D.assess({snapshot:x.snapshot(),request,historyCheckpoint:x.checkpoint()});
 assert.equal(r.authority.status,'NOT_EVALUATED');assert.equal(r.authority.checkedRecords,0);
 assert.equal(r.authority.roleEvidence,'NO_CERTIFICATE_EVIDENCE');
}));
test('real parsed X509 certificate without lwfa.role cannot authorize a case-assigned role',()=>{
 assert.equal(C.shimAvailable(),true,'npm ci required: creator tests must not silently skip');
 const id=C.identityOf({mspid:'Org2MSP',idBytes:fs.readFileSync(path.join(__dirname,'fixtures/no-role.pem'))});
 assert.equal(id.status,'DERIVED');assert.equal(id.role,null);
 const state=core.req('chaincode/state'),dep=core.req('chaincode/profiles.json').deployment;
 assert.throws(()=>state.authenticate({clientIdentity:{getMSPID:()=>id.actor.mspID,getID:()=>id.actor.clientID,getAttributeValue:()=>null}},dep),/UNAUTHORIZED/);
 const cfg={kind:'CASE_CONFIG',recordID:'cfg',actor:id.actor,body:{members:[{actor:id.actor,roles:['AssuranceReviewer']}],reviewers:[]}};
 const r=A.authorityReplay({births:new Map([['cfg',{block:'0',index:0,txID:'tx'}]])},new Map([['tx',id]]),[cfg],new Map([['cfg',cfg]]));
 assert.equal(r.status,'VIOLATIONS');assert.equal(r.violations[0].rule,'CERTIFICATE_ROLE_MISSING_OR_INVALID');
});
test('shim import handling preserves an existing application listener',()=>{
 const sentinel=()=>{};process.on('unhandledRejection',sentinel);
 try {C.shimAvailable();assert.ok(process.listeners('unhandledRejection').includes(sentinel));}
 finally{process.removeListener('unhandledRejection',sentinel);}
});
test('a fresh CLI-style shim import does not swallow a later uncaught exception',()=>{
 const code=`require(${JSON.stringify(path.resolve(__dirname,'../lib/creators'))}).shimAvailable(); throw new Error('CONTROLLED_LWFA_ERROR');`;
 const run=spawnSync(process.execPath,['-e',code],{encoding:'utf8',env:process.env});
 assert.equal(run.status,1);assert.match(run.stderr,/CONTROLLED_LWFA_ERROR/);
});
