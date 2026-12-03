'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),os=require('node:os');
const I=require('../client/io'),P=require('../client/package'),{fixture}=require('./parser-fixture.cjs');
const {fs,path,m}=I;
const cases=[
 ['syntax','{bad-json','MANIFEST_INVALID_JSON'],
 ['duplicate','{"a":1,"a":2}','MANIFEST_DUPLICATE_KEY'],
 ['escaped duplicate','{"a":1,"\\u0061":2}','MANIFEST_DUPLICATE_KEY'],
 ['high surrogate','{"a":"\\uD800"}','MANIFEST_INVALID_UNICODE'],
 ['low surrogate','{"a":"\\uDC00"}','MANIFEST_INVALID_UNICODE'],
 ['unsafe integer','{"a":9007199254740993}','MANIFEST_INVALID_NUMBER'],
 ['overflow','{"a":1e999}','MANIFEST_INVALID_NUMBER'],
 ['underflow','{"a":1e-999}','MANIFEST_INVALID_NUMBER'],
 ['depth','['.repeat(65)+'0'+']'.repeat(65),'MANIFEST_LIMIT_EXCEEDED'],
 ['nodes','['+Array(50000).fill('0').join(',')+']','MANIFEST_LIMIT_EXCEEDED'],
 ['UTF8',Buffer.from([0x22,0xff,0x22]),'MANIFEST_INVALID_UTF8'],
 ['BOM',Buffer.from('\uFEFF{}'),'MANIFEST_INVALID_JSON'],
 ['oversize',' '.repeat(1048577),'FILE_TYPE_OR_SIZE'],
 ['schema','{}','MANIFEST_SCHEMA_ERROR']
];
test('registered malformed raw manifests have stable rejection diagnoses, never tamper verdicts',async()=>{
 const x=await fixture();try{
  assert.equal(x.assess().context,'SATISFIED');
  for(const [label,raw,code]of cases){fs.writeFileSync(path.join(x.packageDir,'manifest.json'),raw);x.rebind();const a=x.assess();
   assert.equal(a.observationMode,'REJECTED_INPUT',label);assert.equal(a.binding,'NOT_ASSESSABLE',label);
   assert.equal(a.context,'NOT_ASSESSABLE',label);assert.equal(a.reason,code,label);
   assert.deepEqual(a.failureCodes,['PACKAGE_INPUT_REJECTED',code],label);assert.deepEqual(a.materialResults,[]);
   assert.equal(a.blobBytes,undefined);assert.equal(a.toolBytes,undefined);
  }
 }finally{x.cleanup();}
});
test('raw hash mismatch retains precedence over malformed JSON diagnosis',async()=>{
 const x=await fixture();try{fs.writeFileSync(path.join(x.packageDir,'manifest.json'),'{bad');const a=x.assess();
  assert.equal(a.binding,'MISMATCH');assert.equal(a.reason,'MANIFEST_HASH_MISMATCH');
 }finally{x.cleanup();}
});
test('trusted-record, checkpoint and parser-like trusted failures remain operational',async()=>{
 const x=await fixture();try{
  assert.throws(()=>P.assessPackage(x.packageDir,x.request,x.packageRecord(),x.snapshot,{...x.checkpoint,blockNumber:12}),e=>e.code==='SCHEMA_ERROR'&&!e.inputFailure);
  const saved=x.records.get(x.request.recordID);x.records.delete(x.request.recordID);
  assert.throws(()=>x.assess(),/RECORD_ABSENT_FROM_PEER_HISTORY/);x.records.set(x.request.recordID,saved);
  x.records.set(x.request.recordID,{...saved,extra:9007199254740992});
  assert.throws(()=>x.assess(),e=>e.code==='INVALID_NUMBER'&&!e.inputFailure);
  let nested=0;for(let i=0;i<65;i++)nested=[nested];
  x.records.set(x.request.recordID,{...saved,extra:nested});
  assert.throws(()=>x.assess(),e=>e.code==='LIMIT_EXCEEDED'&&!e.inputFailure);
  x.records.set(x.request.recordID,saved);
  const read=fs.readFileSync,error=Object.assign(new Error('controlled read failure'),{code:'EIO'});
  try{fs.readFileSync=(...args)=>{if(typeof args[0]==='number')throw error;return read(...args);};
   assert.throws(()=>x.assess(),e=>e===error&&!e.inputFailure);
  }finally{fs.readFileSync=read;}
  fs.unlinkSync(path.join(x.packageDir,'manifest.json'));
  assert.throws(()=>x.assess(),e=>e.code==='ENOENT'&&!e.inputFailure);
 }finally{x.cleanup();}
});
test('unexpected parser failures are not converted by a code-shaped message or property',()=>{
 const Decoder=globalThis.TextDecoder;
 try{for(const error of [new TypeError('decoder bug'),Object.assign(new Error('DUPLICATE_KEY'),{code:'DUPLICATE_KEY'})]){
  globalThis.TextDecoder=class{decode(){throw error;}};
  assert.throws(()=>P.parseManifestBytes(Buffer.from('{}')),e=>e===error);
 }}finally{globalThis.TextDecoder=Decoder;}
});
test('parser boundaries accept exact limits and reject only excess',()=>{
 assert.equal(P.parseManifestBytes(Buffer.from(' '.repeat(1048574)+'{}')).constructor,Object);
 assert.equal(P.parseManifestBytes(Buffer.from('['.repeat(64)+'0'+']'.repeat(64))).length,1);
 assert.equal(P.parseManifestBytes(Buffer.from('['+Array(49999).fill('0').join(',')+']')).length,49999);
 assert.equal(P.parseManifestBytes(Buffer.from('9007199254740991')),9007199254740991);
 assert.equal(P.parseManifestBytes(Buffer.from('"\\uD83D\\uDE00"')),'😀');
});
test('oversize rejection digest is exact, bounded and does not follow symlinks',async()=>{
 const x=await fixture();try{
  const file=path.join(x.packageDir,'manifest.json'),bytes=Buffer.alloc(1048577,32);fs.writeFileSync(file,bytes);x.rebind();
  const a=x.assess(),body=P.rejectionObservationFromFile(x.request,x.snapshot,x.checkpoint,'forensic-channel','oversize',file,a.failureCodes);
  assert.equal(body.mode,'REJECTED_INPUT');assert.equal(body.digestKind,'RAW_INPUT');assert.equal(body.receivedDigest,I.sha(bytes));
  assert.ok(body.failureCodes.includes('FILE_TYPE_OR_SIZE'));
  assert.throws(()=>I.rejectedFileDigest(file,1024),e=>e.code==='REJECTION_DIGEST_SIZE_LIMIT');
  assert.throws(()=>I.rejectedFileDigest(file,Infinity),e=>e.code==='REJECTION_DIGEST_LIMIT_INVALID');
  const link=path.join(x.dir,'digest-link');fs.symlinkSync(file,link);assert.throws(()=>I.rejectedFileDigest(link),e=>e.code==='ELOOP');
  const fd=fs.openSync(file,'w');fs.ftruncateSync(fd,I.PACKAGE_LIMITS.totalBytes+1);fs.closeSync(fd);
  assert.throws(()=>I.rejectedFileDigest(file),e=>e.code==='REJECTION_DIGEST_SIZE_LIMIT');
 }finally{x.cleanup();}
});
