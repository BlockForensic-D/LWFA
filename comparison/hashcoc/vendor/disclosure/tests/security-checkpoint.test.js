'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateCheckpoint,validateSummary}=require('../lib/checkpoint');
const snapshot={headers:[{number:'0',hash:'0'.repeat(64)},{number:'1',hash:'1'.repeat(64)},{number:'2',hash:'2'.repeat(64)}]};
const expected={channelID:'forensic-channel',blockNumber:'2',blockHeaderHash:'2'.repeat(64),provenance:{source:'REVIEWER_SUPPLIED',reference:'independent-review-request-001'}};
test('exact reviewer-supplied cutoff is accepted and retains provenance',()=>{
 const r=validateCheckpoint(snapshot,expected,'forensic-channel');assert.equal(r.checkpoint.blockNumber,'2');assert.deepEqual(r.provenance,expected.provenance);
});
test('a valid prefix cannot substitute a smaller history checkpoint',()=>{
 assert.throws(()=>validateCheckpoint({headers:snapshot.headers.slice(0,-1)},expected,'forensic-channel'),/BLOCK_RANGE_MISMATCH/);
});
test('extra blocks cannot silently enlarge the required scope',()=>{
 assert.throws(()=>validateCheckpoint({headers:[...snapshot.headers,{number:'3',hash:'3'.repeat(64)}]},expected,'forensic-channel'),/BLOCK_RANGE_MISMATCH/);
});
test('hash and channel mismatch fail independently',()=>{
 assert.throws(()=>validateCheckpoint(snapshot,{...expected,blockHeaderHash:'a'.repeat(64)},'forensic-channel'),/HASH_MISMATCH/);
 assert.throws(()=>validateCheckpoint(snapshot,expected,'another-channel'),/CHANNEL_MISMATCH/);
});
test('missing provenance and mismatching acquisition summary fail',()=>{
 assert.throws(()=>validateCheckpoint(snapshot,{...expected,provenance:null},'forensic-channel'),/PROVENANCE_REQUIRED/);
 assert.throws(()=>validateSummary({checkpoint:{...expected,blockNumber:'1'}},expected),/SUMMARY_CHECKPOINT_MISMATCH/);
 validateSummary({checkpoint:{channelID:expected.channelID,blockNumber:expected.blockNumber,blockHeaderHash:expected.blockHeaderHash}},expected);
});
