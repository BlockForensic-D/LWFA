'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const core = require('../lib/core');
const { m } = core.req('client/io');
const Hist = core.req('client/history');
const { b, i, block } = core.req('tests/proto-fixture.cjs');
const C = require('../lib/creators'), D = require('../lib/disclosure');

const join = (...a) => Buffer.concat(a.map(x => Buffer.from(x)));
const pem = name => fs.readFileSync(path.join(__dirname, 'fixtures', `${name}.pem`));
const CREATORS = { reviewer: { mspid: 'Org3MSP', pem: pem('reviewer1') }, investigator: { mspid: 'Org1MSP', pem: pem('investigator1') } };
const CASE = 'creator-case', NS = 'lwfaContractV051', CHANNEL = 'forensic-channel';

// Envelope with SignatureHeader{creator: SerializedIdentity{mspid, id_bytes}}, same nesting as proto-fixture.cjs.
function envelope(txID, writes, creator) {
  const kv = join(...writes.map(w => b(3, join(b(1, w.key), i(2, 0), b(3, w.value)))));
  const action = b(1, b(2, b(2, b(1, b(2, b(1, b(2, join(b(1, NS), b(2, kv)))))))));
  const channelHeader = join(i(1, 3), b(4, CHANNEL), b(5, txID));
  const signatureHeader = join(b(1, join(b(1, creator.mspid), b(2, creator.pem))), b(2, 'nonce'));
  return b(1, join(b(1, join(b(1, channelHeader), b(2, signatureHeader))), b(2, action)));
}
const ref = { profileKind: 'ADMISSION', profileID: 'alpha0', version: 5, sha256: 'a'.repeat(64) };
const record = (id, actor) => m.commitEnvelope({ schemaVersion: '1.0', caseID: CASE, recordID: id, kind: 'CASE_CONFIG', actor, admissionPolicyRef: ref, body: { fixture: id } });
const write = e => ({ key: `\u0000lwfa.record\u0000${CASE}\u0000${e.recordID}\u0000`, value: Buffer.from(m.canonicalJson(e)) });

test('creator identity is derived exactly as fabric-shim ClientIdentity and bound to record actors', { skip: !C.shimAvailable() && 'fabric-shim not installed (npm ci)' }, () => {
  const reviewer = C.identityOf({ mspid: 'Org3MSP', idBytes: CREATORS.reviewer.pem });
  assert.equal(reviewer.status, 'DERIVED');
  assert.equal(reviewer.role, 'IndependentReviewer');
  assert.match(reviewer.actor.clientID, /^x509::\/C=US\/ST=North Carolina\/O=Hyperledger\/OU=client\/CN=reviewer1::\/C=US\/.*CN=ca\.org3\.example\.com$/);

  const honest = record('honest', reviewer.actor);
  const forged = record('forged', reviewer.actor);            // claims the reviewer ...
  const rejected = record('rejected', reviewer.actor);
  const b0 = block(0, Buffer.alloc(0), [envelope('tx-honest', [write(honest)], CREATORS.reviewer)]);
  const b1 = block(1, Buffer.from(Hist.decodeBlock(b0, CHANNEL, NS).hash, 'hex'), [
    envelope('tx-forged', [write(forged)], CREATORS.investigator),        // ... but the investigator signed it
    envelope('tx-invalid', [write(rejected)], CREATORS.investigator)], Buffer.from([0, 11]));
  const blocks = [b0, b1];

  const snapshot = Hist.replay(blocks, CHANNEL, NS, CASE);
  assert.equal(snapshot.records.has('rejected'), false, 'invalid transactions contribute no records');
  const ids = C.identities(blocks, CHANNEL);
  assert.equal(ids.has('tx-invalid'), false, 'no creator taken from an invalid transaction');
  assert.equal(ids.get('tx-forged').role, 'ForensicInvestigator');

  const r = D.creatorBinding(snapshot, ids, [snapshot.records.get('honest'), snapshot.records.get('forged')]);
  assert.deepEqual(r.records.map(x => [x.recordID, x.status]), [['honest', 'BOUND'], ['forged', 'ACTOR_CREATOR_MISMATCH']]);
  assert.equal(r.status, 'MISMATCH');
});

test('changed envelope bytes are rejected before any creator is returned', () => {
  const raw = block(0, Buffer.alloc(0), [envelope('tx', [], CREATORS.reviewer)]);
  const changed = Buffer.from(raw); const at = changed.indexOf(Buffer.from('Org3MSP')); assert.ok(at >= 0); changed[at + 3] = 49; // Org3 -> Org1
  assert.throws(() => C.extractCreators([changed], CHANNEL), /DATA_HASH/);
});
