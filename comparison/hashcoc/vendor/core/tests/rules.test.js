'use strict';

// F0 exercises byte commitments and local shape invariants only. Acceptance here
// does not establish that a reference exists in a committed Fabric ledger.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LIMITS, LWFAError, parseJson, canonicalJson, hashBytes, hashJson,
  assertActorRef, assertMaterialRef, assertRecordRef, assertProfileRef,
  assertBlobDescriptor, assertBlobRef, assertCheckpoint, assertKnowledge,
  assertInputBinding, sortMaterialRefs, deriveDirectDeps, assertDirectDeps,
  commitEnvelope, verifyEnvelopeCommitment,
} = require('../chaincode/model');

const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);
const CASE = 'case-001';
const clone = (value) => JSON.parse(JSON.stringify(value));
const material = (objectID = 'artifact-1', overrides = {}) => ({
  caseID: CASE, objectID, version: 1, commitment: DIGEST_A, ...overrides,
});
const record = (overrides = {}) => ({
  caseID: CASE, recordID: 'request-1', kind: 'REVIEW_REQUEST',
  commitment: DIGEST_A, ...overrides,
});
const actor = () => ({ mspID: 'Org1MSP', clientID: 'x509::CN=Peneliti::CN=CA' });
const profile = () => ({
  profileKind: 'ADMISSION', profileID: 'alpha0', version: 1, sha256: DIGEST_A,
});
const checkpoint = () => ({
  channelID: 'forensic-channel', blockNumber: '100', blockHeaderHash: DIGEST_A,
});
const blob = () => ({
  slotID: 'output-1', sha256: DIGEST_A, byteLength: 128, mediaType: 'application/json',
});
const blobBinding = (inputID = 'input-1', sourceRef = material(), slotID = 'output-1') => ({
  inputType: 'BLOB', inputID, sourceRef, slotID, sha256: DIGEST_A,
});
const envelope = () => ({
  schemaVersion: '1.0', caseID: CASE, recordID: 'material-1', kind: 'MATERIAL_VERSION',
  actor: actor(), admissionPolicyRef: profile(),
  body: { objectID: 'artifact-1', note: 'Pemeriksaan awal', inputs: ['a', 'b'] },
});

function rejects(fn, message) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof LWFAError, `Expected LWFAError; received ${error}`);
    assert.equal(typeof error.code, 'string');
    assert.ok(error.code.length > 0);
    return true;
  }, message);
}

test('canonical JSON sorts object keys recursively while preserving array order', () => {
  const input = { z: [{ b: 2, a: 1 }, 'second'], a: 'first' };
  const before = JSON.stringify(input);
  assert.equal(canonicalJson(input), '{"a":"first","z":[{"a":1,"b":2},"second"]}');
  assert.equal(JSON.stringify(input), before);
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
  assert.equal(canonicalJson({ '2': 'two', '10': 'ten' }), '{"10":"ten","2":"two"}');
});

test('canonical JSON key ordering follows UTF-16 rather than locale sorting', () => {
  const input = { '\ufb33': 1, '\ud83d\ude00': 2, '\u20ac': 3, '\u00f6': 4, '\u0080': 5, '1': 6, '\r': 7 };
  assert.equal(canonicalJson(input), '{"\\r":7,"1":6,"\u0080":5,"ö":4,"€":3,"😀":2,"דּ":1}');
});

test('Unicode content remains exact and is not silently normalized', () => {
  const composed = 'é';
  const decomposed = 'e\u0301';
  assert.notEqual(canonicalJson(composed), canonicalJson(decomposed));
  assert.equal(parseJson('{"é":"e\\u0301"}')['é'], decomposed);
  assert.equal(parseJson('"\\ud83d\\ude00"'), '😀');
});

test('finite fractions and negative zero have explicit canonical encodings', () => {
  assert.equal(canonicalJson({ zero: -0, fraction: 0.125, tiny: 1e-7 }),
    '{"fraction":0.125,"tiny":1e-7,"zero":0}');
  assert.equal(canonicalJson(Number.MAX_SAFE_INTEGER), '9007199254740991');
  for (const value of [NaN, Infinity, -Infinity, 9007199254740992]) {
    rejects(() => canonicalJson(value));
  }
});

test('strict JSON parsing rejects duplicate keys after decoding escapes', () => {
  for (const text of [
    '{"a":1,"a":2}',
    '{"a":1,"\\u0061":2}',
    '{"nested":{"x":1,"x":2}}',
    '[{"id":1,"\\u0069d":2}]',
  ]) rejects(() => parseJson(text));
  assert.deepEqual(parseJson('{"a":1,"A":2}'), { a: 1, A: 2 });
});

test('strict JSON parsing rejects malformed grammar, unsafe integers and nonfinite values', () => {
  for (const text of [
    '', '{', '[1,]', '{"x":1,}', '01', '+1', '.1', '1.',
    'undefined', 'NaN', 'Infinity', '1e309', '9007199254740993',
    '{} trailing', 'true false', '"raw\nnewline"',
  ]) rejects(() => parseJson(text));
  assert.deepEqual(parseJson(' \r\n { "value": [true, false, null, 0.5] }\t'),
    { value: [true, false, null, 0.5] });
  rejects(() => parseJson({ value: 1 }));
});

test('strict parsing preserves prototype-like keys as data without changing the object prototype', () => {
  const value = parseJson('{"__proto__":{"polluted":true},"constructor":"evidence"}');
  assert.equal(Object.getPrototypeOf(value), Object.prototype);
  assert.equal(Object.hasOwn(value, '__proto__'), true);
  assert.deepEqual(value.__proto__, { polluted: true });
  assert.equal({}.polluted, undefined);
  assert.equal(canonicalJson(value), '{"__proto__":{"polluted":true},"constructor":"evidence"}');
});

test('nonzero numeric text cannot silently underflow to zero', () => {
  rejects(() => parseJson('1e-400'));
  rejects(() => parseJson('-1e-400'));
  assert.equal(parseJson('0e-400'), 0);
  assert.equal(canonicalJson(parseJson('-0e-400')), '0');
});

test('JSON complexity limits reject oversized bytes, excessive nesting and excessive nodes', () => {
  const tooLarge = 'é'.repeat(524288);
  rejects(() => parseJson(JSON.stringify(tooLarge)));
  rejects(() => canonicalJson(tooLarge));
  const tooDeepText = '['.repeat(65) + '0' + ']'.repeat(65);
  rejects(() => parseJson(tooDeepText));
  let tooDeepValue = 0;
  for (let i = 0; i < 65; i++) tooDeepValue = [tooDeepValue];
  rejects(() => canonicalJson(tooDeepValue));
  const tooManyNodes = Array(50000).fill(null);
  rejects(() => parseJson(JSON.stringify(tooManyNodes)));
  rejects(() => canonicalJson(tooManyNodes));
});

test('lone surrogate code units are rejected in parsed strings, keys and JS values', () => {
  for (const text of ['"\\ud800"', '"\\udfff"', '{"\\ud800":1}', '"\ud800"']) {
    rejects(() => parseJson(text));
  }
  for (const value of ['\ud800', '\udfff', { ['\ud800']: 1 }]) {
    rejects(() => canonicalJson(value));
  }
});

test('unsupported JS values, cycles and array holes cannot be committed', () => {
  const cycle = {};
  cycle.self = cycle;
  const sparse = [1, , 3];
  for (const value of [
    undefined, 1n, Symbol('x'), () => 1, new Date(0), Buffer.from('x'),
    { value: undefined }, { value: () => 1 }, [undefined], sparse, cycle,
  ]) rejects(() => canonicalJson(value));
});

test('canonical serialization rejects accessors without executing them', () => {
  let reads = 0;
  const value = Object.defineProperty({}, 'secret', {
    enumerable: true, get() { reads += 1; return 'value'; },
  });
  rejects(() => canonicalJson(value));
  assert.equal(reads, 0);
});

test('SHA-256 byte hashing uses exact bytes and accepts Uint8Array views', () => {
  assert.equal(hashBytes(Buffer.from('abc', 'utf8')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const backing = Uint8Array.from([0, 97, 98, 99, 255]);
  assert.equal(hashBytes(backing.subarray(1, 4)), hashBytes(Buffer.from('abc')));
  assert.equal(hashBytes(Buffer.alloc(0)),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  rejects(() => hashBytes('abc'));
});

test('JSON commitments have a fixed independently computed domain-separated vector', () => {
  // Independently calculated with Python hashlib over the explicit UTF-8 bytes
  // b'LWFA\x00v1\x00RECORD\x00' + '{"a":1,"b":"é"}'.encode('utf-8').
  const expected = 'ee1933ffc0652559b1ebeeadc2d6fe0d9acbc345c4c369d0e839aeb6f2108987';
  assert.equal(hashJson('RECORD', { b: 'é', a: 1 }), expected);
  assert.equal(hashJson('RECORD', { a: 1, b: 'é' }), expected);
  assert.notEqual(hashJson('MATERIAL', { a: 1, b: 'é' }), expected);
  assert.notEqual(hashJson('RECORD', { a: 1, b: 'e\u0301' }), expected);
  for (const domain of ['', 'record', 'RECORD\0', 'A'.repeat(33), 'WITH-DASH']) {
    rejects(() => hashJson(domain, {}));
  }
});

test('actor references bind MSP and full client identity without ASCII-only client restrictions', () => {
  const value = { mspID: 'Org3MSP', clientID: 'x509::CN=Pemeriksa 日本::CN=CA' };
  assert.equal(assertActorRef(value), value);
  for (const invalid of [
    { ...value, mspID: '' }, { ...value, clientID: '' },
    { ...value, clientID: 'name\nforged' },
    { ...value, clientID: 'a'.repeat(4097) }, { ...value, role: 'Judge' },
  ]) rejects(() => assertActorRef(invalid));
});

test('material references require exact fields, identifier syntax and lowercase digest', () => {
  const value = material();
  assert.equal(assertMaterialRef(value, CASE), value);
  for (const invalid of [
    { ...value, version: 0 }, { ...value, version: 1.5 },
    { ...value, version: 2147483648 }, { ...value, version: '1' },
    { ...value, objectID: 'bad/id' }, { ...value, objectID: '_leading' },
    { ...value, objectID: 'a'.repeat(129) },
    { ...value, commitment: DIGEST_A.toUpperCase() },
    { ...value, commitment: DIGEST_A.slice(1) }, { ...value, materialType: 'ARTIFACT' },
  ]) rejects(() => assertMaterialRef(invalid));
  const missing = { ...value };
  delete missing.commitment;
  rejects(() => assertMaterialRef(missing));
  rejects(() => assertMaterialRef(value, 'other-case'));
});

test('reference shape acceptance does not pretend to check ledger existence or material kind', () => {
  const nonexistent = material('not-registered-anywhere');
  assert.equal(assertMaterialRef(nonexistent, CASE), nonexistent);
  const syntacticallyValidFutureKind = record({ kind: 'FUTURE_RECORD_KIND' });
  assert.equal(assertRecordRef(syntacticallyValidFutureKind, CASE), syntacticallyValidFutureKind);
});

test('record and profile references retain separate case-scoped and global schemas', () => {
  const value = record();
  assert.equal(assertRecordRef(value, CASE), value);
  rejects(() => assertRecordRef(value, 'case-002'));
  rejects(() => assertRecordRef({ ...value, version: 1 }));
  const globalProfile = profile();
  assert.equal(assertProfileRef(globalProfile), globalProfile);
  rejects(() => assertProfileRef({ ...globalProfile, caseID: CASE }));
  rejects(() => assertProfileRef({ ...globalProfile, version: 0 }));
  rejects(() => assertProfileRef({ ...globalProfile, sha256: 'not-a-digest' }));
});

test('blob descriptors bind one slot to byte length, media type and content digest', () => {
  const value = blob();
  assert.equal(assertBlobDescriptor(value), value);
  assert.equal(assertBlobDescriptor({ ...value, byteLength: 0 }).byteLength, 0);
  for (const invalid of [
    { ...value, byteLength: -1 }, { ...value, byteLength: 1.5 },
    { ...value, byteLength: Number.MAX_SAFE_INTEGER + 1 },
    { ...value, byteLength: '128' }, { ...value, mediaType: '' },
    { ...value, mediaType: 'application/json\n' }, { ...value, mediaType: 'text plain' },
    { ...value, url: 'https://storage.invalid/file' },
  ]) rejects(() => assertBlobDescriptor(invalid));
});

test('blob references require an exact owner version and slot, not only a file hash', () => {
  const value = { ownerVersionRef: material(), slotID: 'output-1', sha256: DIGEST_A };
  assert.equal(assertBlobRef(value, CASE), value);
  rejects(() => assertBlobRef({ ...value, ownerVersionRef: record() }, CASE));
  rejects(() => assertBlobRef(value, 'case-002'));
  rejects(() => assertBlobRef({ ownerVersionRef: material(), sha256: DIGEST_A }));
});

test('checkpoint block numbers are canonical unsigned 64-bit decimal strings', () => {
  for (const blockNumber of ['0', '1', '18446744073709551615']) {
    const value = { ...checkpoint(), blockNumber };
    assert.equal(assertCheckpoint(value), value);
  }
  for (const blockNumber of [0, 1, '-1', '+1', '00', '01', '1.0', '1e2', '18446744073709551616']) {
    rejects(() => assertCheckpoint({ ...checkpoint(), blockNumber }));
  }
  rejects(() => assertCheckpoint({ ...checkpoint(), transactionIndex: 0 }));
});

test('knowledge distinguishes supplied values from explained unknown or inapplicable fields', () => {
  for (const value of [false, 0, '', [], {}, { nested: null }]) {
    const knowledge = { status: 'VALUE', value };
    assert.equal(assertKnowledge(knowledge), knowledge);
  }
  for (const status of ['UNKNOWN', 'NOT_APPLICABLE']) {
    const knowledge = { status, reason: 'Lingkungan eksekusi tidak tersedia.' };
    assert.equal(assertKnowledge(knowledge), knowledge);
    rejects(() => assertKnowledge({ status, reason: '' }));
    rejects(() => assertKnowledge({ ...knowledge, value: 'extra' }));
  }
  rejects(() => assertKnowledge({ status: 'VALUE', value: null }));
  rejects(() => assertKnowledge({ status: 'VALUE' }));
  rejects(() => assertKnowledge({ status: 'VALUE', value: 1, reason: 'extra' }));
  rejects(() => assertKnowledge({ status: 'UNAVAILABLE', reason: 'offline' }));
});

test('input bindings distinguish record dependencies from exact producer output bytes', () => {
  const binary = blobBinding();
  const logical = { inputType: 'RECORD', inputID: 'input-2', sourceRef: material('finding-1') };
  assert.equal(assertInputBinding(binary, CASE), binary);
  assert.equal(assertInputBinding(logical, CASE), logical);
  const missingSlot = { ...binary };
  delete missingSlot.slotID;
  rejects(() => assertInputBinding(missingSlot, CASE));
  rejects(() => assertInputBinding({ ...logical, sha256: DIGEST_A }, CASE));
  rejects(() => assertInputBinding({ ...binary, inputType: 'URL' }, CASE));
  rejects(() => assertInputBinding(binary, 'other-case'));
});

test('dependency normalization deduplicates exact references and does not mutate input', () => {
  const a = material('a');
  const b = material('b');
  const values = [b, a, clone(a)];
  const before = clone(values);
  assert.deepEqual(sortMaterialRefs(values, CASE), [a, b]);
  assert.deepEqual(values, before);
  assert.deepEqual(sortMaterialRefs([], CASE), []);
});

test('dependency normalization rejects conflicting commitments for the same version', () => {
  const a = material('a');
  rejects(() => sortMaterialRefs([a, { ...a, commitment: DIGEST_B }], CASE));
  rejects(() => sortMaterialRefs([a, material('b', { caseID: 'other-case' })], CASE));
  // A new version has a distinct identity; it is not an alias for the old one.
  assert.equal(sortMaterialRefs([a, { ...a, version: 2, commitment: DIGEST_B }], CASE).length, 2);
});

test('incident context and artifact dependencies are derived without invented support', () => {
  assert.deepEqual(deriveDirectDeps('CONTEXT', { subtype: 'INCIDENT' }, CASE), []);
  const incident = material('incident-1');
  assert.deepEqual(deriveDirectDeps('ARTIFACT', { incidentRef: incident }, CASE), [incident]);
  rejects(() => deriveDirectDeps('ARTIFACT', {}, CASE));
  rejects(() => deriveDirectDeps('UNSUPPORTED', {}, CASE));
});

test('process dependencies deduplicate the producer while preserving distinct input slots', () => {
  const producer = material('producer-1');
  const data = { inputBindings: [
    blobBinding('input-1', producer, 'output-a'),
    blobBinding('input-2', producer, 'output-b'),
  ] };
  const before = clone(data);
  assert.deepEqual(deriveDirectDeps('PROCESS', data, CASE), [producer]);
  assert.deepEqual(data, before);
  rejects(() => deriveDirectDeps('PROCESS', { inputBindings: [] }, CASE));
  const duplicateID = clone(data);
  duplicateID.inputBindings[1].inputID = 'input-1';
  rejects(() => deriveDirectDeps('PROCESS', duplicateID, CASE));
});

test('finding support produces an exact version-bound dependency set', () => {
  const analysisA = material('analysis-a');
  const analysisB = material('analysis-b');
  const data = { supportRefs: [analysisB, analysisA, clone(analysisA)] };
  assert.deepEqual(deriveDirectDeps('FINDING', data, CASE), [analysisA, analysisB]);
  rejects(() => deriveDirectDeps('FINDING', { supportRefs: [material('x', { caseID: 'elsewhere' })] }, CASE));
});

test('report dependencies are the union of finding references across unique claims', () => {
  const a = material('finding-a');
  const b = material('finding-b');
  const data = { claims: [
    { claimID: 'claim-1', statement: 'Klaim pertama.', findingRefs: [b, a], documentLocator: 'p1' },
    { claimID: 'claim-2', statement: 'Klaim kedua.', findingRefs: [a], documentLocator: 'p2' },
  ] };
  assert.deepEqual(deriveDirectDeps('REPORT', data, CASE), [a, b]);
  const duplicateID = clone(data);
  duplicateID.claims[1].claimID = 'claim-1';
  rejects(() => deriveDirectDeps('REPORT', duplicateID, CASE));
  const emptySupport = clone(data);
  emptySupport.claims[0].findingRefs = [];
  rejects(() => deriveDirectDeps('REPORT', emptySupport, CASE));
  rejects(() => deriveDirectDeps('REPORT', { claims: [] }, CASE));
});

test('explicit directDeps must exactly match the sorted unique declared support', () => {
  const a = material('a');
  const b = material('b');
  const expected = [a, b];
  const data = { supportRefs: [b, a] };
  assert.equal(assertDirectDeps('FINDING', data, expected, CASE), expected);
  for (const wrong of [[b, a], [a], [a, b, clone(a)], [a, b, material('unrelated')]]) {
    rejects(() => assertDirectDeps('FINDING', data, wrong, CASE));
  }
  rejects(() => assertDirectDeps('FINDING', data, [a, { ...b, version: 2 }], CASE));
});

test('envelope commitment seals semantic contents and returns an independent copy', () => {
  const input = envelope();
  const before = clone(input);
  const sealed = commitEnvelope(input);
  assert.deepEqual(input, before);
  assert.notEqual(sealed, input);
  assert.notEqual(sealed.body, input.body);
  assert.match(sealed.commitment, /^[0-9a-f]{64}$/);
  assert.equal(verifyEnvelopeCommitment(sealed), sealed);
  input.body.note = 'Changed after commit';
  assert.equal(sealed.body.note, before.body.note);
});

test('reordered object fields commit identically but changed contents do not', () => {
  const original = envelope();
  const reversed = Object.fromEntries(Object.entries(original).reverse());
  reversed.body = Object.fromEntries(Object.entries(original.body).reverse());
  assert.equal(commitEnvelope(original).commitment, commitEnvelope(reversed).commitment);
  const changed = clone(original);
  changed.body.inputs.reverse();
  assert.notEqual(commitEnvelope(original).commitment, commitEnvelope(changed).commitment);
});

test('verification detects mutations to content, identity, case, kind and admission policy', () => {
  const sealed = commitEnvelope(envelope());
  const mutations = [
    (v) => { v.body.note = 'Substituted'; },
    (v) => { v.actor.clientID = 'x509::CN=Other::CN=CA'; },
    (v) => { v.caseID = 'other-case'; },
    (v) => { v.recordID = 'other-record'; },
    (v) => { v.kind = 'OTHER_KIND'; },
    (v) => { v.admissionPolicyRef.version = 2; },
    (v) => { v.commitment = DIGEST_B; },
  ];
  for (const mutate of mutations) {
    const changed = clone(sealed);
    mutate(changed);
    rejects(() => verifyEnvelopeCommitment(changed));
  }
});

test('transport metadata cannot enter the semantic commitment envelope', () => {
  const input = envelope();
  for (const extra of [{ txID: 'tx-1' }, { blockNumber: '101' }, { commitment: DIGEST_A }, { extra: true }]) {
    rejects(() => commitEnvelope({ ...input, ...extra }));
  }
  const sealed = commitEnvelope(input);
  rejects(() => verifyEnvelopeCommitment({ ...sealed, txID: 'tx-2' }));
  rejects(() => verifyEnvelopeCommitment({ envelope: sealed, txID: 'tx-1' }));
});

test('envelope validation enforces version and body shape without inventing business admission', () => {
  const input = envelope();
  rejects(() => commitEnvelope({ ...input, schemaVersion: '2.0' }));
  rejects(() => commitEnvelope({ ...input, body: [] }));
  rejects(() => commitEnvelope({ ...input, body: null }));
  // F0 allows an identifier-valued kind and a JSON body. Its digest is not a
  // proof of valid business fields, authorization, ledger existence or PCC.
  const unvalidatedBusinessRecord = commitEnvelope({ ...input, kind: 'FUTURE_KIND', body: {} });
  assert.equal(verifyEnvelopeCommitment(unvalidatedBusinessRecord), unvalidatedBusinessRecord);
});

test('commitment builders enforce the total envelope size including the digest field', () => {
  const value = envelope();
  value.body = { text: '' };
  const overhead = Buffer.byteLength(canonicalJson(value), 'utf8');
  // Adding ,"commitment":"<64 hex>" consumes exactly 80 ASCII bytes.
  const commitmentBytes = 80;
  value.body.text = 'a'.repeat(LIMITS.jsonBytes - overhead - commitmentBytes);
  const sealed = commitEnvelope(value);
  assert.equal(Buffer.byteLength(canonicalJson(sealed), 'utf8'), LIMITS.jsonBytes);
  assert.equal(verifyEnvelopeCommitment(sealed), sealed);
  value.body.text += 'a';
  assert.throws(() => commitEnvelope(value), { code: 'LIMIT_EXCEEDED' });
});
