'use strict';
const test=require('node:test'),assert=require('node:assert/strict');const h=require('../client/history');const {m,sha}=require('../client/io');
function varint(v) {let n=BigInt(v),a=[];do {let b=Number(n&127n);n>>=7n;if(n)b|=128;a.push(b);}while(n);return Buffer.from(a);}
function b(n,data) {data=Buffer.from(data);return Buffer.concat([varint(n*8+2),varint(data.length),data]);}
const i=(n,v)=>Buffer.concat([varint(n*8),varint(v)]),join=(...a)=>Buffer.concat(a);
function envelope(txID,writes=[],ns='test-cc',channel='forensic-channel',type=3) {
  const kv=join(...writes.map(w=>b(3,join(b(1,w.key),i(2,w.deleted?1:0),b(3,w.value||Buffer.alloc(0))))));
  const rw=b(2,join(b(1,ns),b(2,kv)));
  const action=b(1,b(2,b(2,b(1,b(2,b(1,rw))))));
  const header=join(i(1,type),b(4,channel),b(5,txID));
  return b(1,join(b(1,b(1,header)),b(2,type===3?action:Buffer.alloc(0))));
}
function block(n,prev,envelopes,flags=Buffer.alloc(envelopes.length)) {
  const header=join(i(1,n),b(2,prev),b(3,Buffer.from(sha(join(...envelopes)),'hex')));
  return join(b(1,header),b(2,join(...envelopes.map(e=>b(1,e)))),b(3,join(b(1,''),b(1,''),b(1,flags))));
}
const ref={profileKind:'ADMISSION',profileID:'alpha0',version:3,sha256:'a'.repeat(64)};
const rec=(id,kind='CASE_CONFIG')=>m.commitEnvelope({schemaVersion:'1.0',caseID:'history-case',recordID:id,kind,
  actor:{mspID:'Org1MSP',clientID:'test-actor'},admissionPolicyRef:ref,body:{test:'decoder fixture'}});
const write=e=>({key:`\0lwfa.record\0history-case\0${e.recordID}\0`,value:Buffer.from(m.canonicalJson(e))});
test('history ASN.1 header hash matches the previously captured block 13 vector',()=>{
  assert.equal(h.headerHash(13n,Buffer.from('7ec6b4f5789b6471f7a0bdd43bcb3dd4dbba66ab189a86ea43a0e7b328b95a3d','hex'),
    Buffer.from('510ae3f063a14524eb369bbedaa5ae3869687e65b806726fe7a05e693bb255fc','hex')),
    'dfb70697dd9afb5ff837a31466557cd57ca3821f847099097c4e70e50ae47936');
});
test('history replays only VALID writes from the selected namespace',()=>{
  const good=rec('good'),bad=rec('invalid'),other=rec('other');
  const raw=block(0,[],[envelope('1',[write(good)]),envelope('2',[write(bad)]),envelope('3',[write(other)],'other-cc')],Buffer.from([0,11,0]));
  const s=h.replay([raw],'forensic-channel','test-cc','history-case');
  assert.deepEqual([...s.records.keys()],['good']);assert.equal(s.transactions.has('2'),false);
});
test('history verifies full sequential header links',()=>{
  const a=block(0,[],[envelope('1',[write(rec('first'))])]);const hash=h.decodeBlock(a,'forensic-channel','test-cc').hash;
  const b1=block(1,Buffer.from(hash,'hex'),[envelope('2',[write(rec('second'))])]);
  assert.equal(h.replay([a,b1],'forensic-channel','test-cc','history-case').records.size,2);
  assert.throws(()=>h.replay([a,block(1,Buffer.alloc(32),[envelope('3')])],'forensic-channel','test-cc','history-case'),/HASH_CHAIN/);
});
test('history does not infer validity from txid text embedded in another value',()=>{
  const e=rec('first');e.body.embeddedTxID='not-a-transaction';e.commitment=m.hashJson('RECORD',Object.fromEntries(Object.entries(e).filter(([k])=>k!=='commitment')));
  const raw=block(0,[],[envelope('actual-tx',[write(e)])]);const s=h.replay([raw],'forensic-channel','test-cc','history-case');
  assert.equal(s.transactions.has('not-a-transaction'),false);assert.equal(s.transactions.has('actual-tx'),true);
});
test('history rejects absent peer transaction flags',()=>{
  assert.throws(()=>h.decodeBlock(block(0,[],[envelope('1')],Buffer.alloc(0)),'forensic-channel','test-cc'),/VALIDATION_METADATA/);
});
test('history rejects changed envelope bytes without corresponding data hash',()=>{
  const raw=block(0,[],[envelope('some-tx',[write(rec('first'))])]);
  const changed=Buffer.from(raw);const pos=changed.indexOf(Buffer.from('some-tx'));assert.ok(pos>=0);changed[pos]=88;
  assert.throws(()=>h.decodeBlock(changed,'forensic-channel','test-cc'),/DATA_HASH/);
});
test('history rejects wrong channel even for otherwise well formed valid blocks',()=>{
  assert.throws(()=>h.decodeBlock(block(0,[],[envelope('tx',[],'test-cc','wrong')]),'forensic-channel','test-cc'),/CHANNEL/);
});
test('history rejects record deletions and unknown record kinds',()=>{
  assert.throws(()=>h.replay([block(0,[],[envelope('1',[{...write(rec('x')),deleted:true}])])],'forensic-channel','test-cc','history-case'),/DELETE/);
  assert.throws(()=>h.replay([block(0,[],[envelope('1',[write(rec('x','UNKNOWN_KIND'))])])],'forensic-channel','test-cc','history-case'),/RECORD_KIND/);
});
test('history rejects duplicate valid txid and record overwrites',()=>{
  const raw=block(0,[],[envelope('same'),envelope('same')]);assert.throws(()=>h.replay([raw],'forensic-channel','test-cc','history-case'),/DUPLICATE_VALID/);
  const first=rec('x'),second=m.commitEnvelope({...Object.fromEntries(Object.entries(first).filter(([k])=>k!=='commitment')),body:{changed:true}});
  assert.throws(()=>h.replay([block(0,[],[envelope('a',[write(first)]),envelope('b',[write(second)])])],'forensic-channel','test-cc','history-case'),/OVERWRITE/);
});
test('history protobuf parser rejects truncation and preserves uint64 values',()=>{
  assert.throws(()=>h.fields(Buffer.from([10,2,1])),/TRUNCATED/);
  assert.throws(()=>h.fields(Buffer.from([8,...Array(10).fill(255)])),/OVERFLOW/);
  const max=18446744073709551615n;assert.equal(h.one(h.fields(i(1,max)),1,0),max);
  assert.throws(()=>h.one(h.fields(join(i(1,1),i(1,2))),1,0),/DUPLICATE/);
  assert.throws(()=>h.fields(Buffer.from([0])),/PROTO_FIELD/);
});
