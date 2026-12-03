'use strict';

// Local contract integration only. This harness does NOT start peers/orderers,
// validate endorsements/certificates, or establish any live Fabric/PCC result.
// In particular, GetState reads a committed snapshot, never pending PutState.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const LWFAContract = require('../chaincode/LWFAContract');
const model = require('../chaincode/model');

const clone = value => JSON.parse(JSON.stringify(value));
const CASE = 'case-p1';
const VALUE = value => ({ status: 'VALUE', value });
const UNKNOWN = reason => ({ status: 'UNKNOWN', reason });
const NA = reason => ({ status: 'NOT_APPLICABLE', reason });
const TIME = '2026-09-14T09:00:00.000Z';
const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);
const ACTORS = {
  oversight: { mspID: 'Org2MSP', clientID: 'x509::CN=Oversight::CN=Org2CA' },
  lead: { mspID: 'Org1MSP', clientID: 'x509::CN=Lead::CN=Org1CA' },
  investigator: { mspID: 'Org1MSP', clientID: 'x509::CN=Investigator::CN=Org1CA' },
  other: { mspID: 'Org1MSP', clientID: 'x509::CN=OtherFI::CN=Org1CA' },
  collector: { mspID: 'Org1MSP', clientID: 'x509::CN=Collector::CN=Org1CA' },
  reviewer: { mspID: 'Org3MSP', clientID: 'x509::CN=Reviewer::CN=Org3CA' },
  outsider: { mspID: 'Org1MSP', clientID: 'x509::CN=Outsider::CN=Org1CA' },
};
const ROLES = { oversight: 'AssuranceReviewer', lead: 'ForensicInvestigator',
  investigator: 'ForensicInvestigator', other: 'ForensicInvestigator',
  collector: 'AcquisitionOperator', reviewer: 'IndependentReviewer', outsider: 'ForensicInvestigator' };
const DEPLOYMENT = { roleAttribute: 'lwfa.role', roleMSPs: {
  AcquisitionOperator: ['Org1MSP'], ForensicInvestigator: ['Org1MSP'],
  AssuranceReviewer: ['Org2MSP'], IndependentReviewer: ['Org3MSP'],
} };

class LocalLedger {
  constructor(contract = new LWFAContract({ deployment: clone(DEPLOYMENT) })) {
    this.contract = contract;
    this.values = new Map();
    this.versions = new Map();
    this.nextTx = 0;
    this.committedTransactions = 0;
  }

  begin(identity = 'lead', role = ROLES[identity]) {
    const actor = typeof identity === 'string' ? ACTORS[identity] : identity;
    const snapshot = new Map([...this.values].map(([key, bytes]) => [key, Buffer.from(bytes)]));
    const versions = new Map(this.versions);
    const transaction = { txID: `local-tx-${++this.nextTx}`, reads: new Map(), writes: new Map(), status: 'SIMULATING' };
    transaction.ctx = {
      clientIdentity: {
        getMSPID: () => actor.mspID,
        getID: () => actor.clientID,
        getAttributeValue: name => name === 'lwfa.role' ? role : null,
      },
      stub: {
        createCompositeKey: (type, attributes) => {
          for (const piece of [type, ...attributes]) {
            assert.equal(typeof piece, 'string');
            assert.ok(!/[\u0000\u{10ffff}]/u.test(piece));
          }
          return `\u0000${[type, ...attributes].join('\u0000')}\u0000`;
        },
        getState: async key => {
          transaction.reads.set(key, versions.get(key) || 0);
          return Buffer.from(snapshot.get(key) || Buffer.alloc(0));
        },
        putState: async (key, value) => {
          assert.ok(Buffer.isBuffer(value), 'state values must be bytes');
          transaction.writes.set(key, Buffer.from(value));
        },
        getTxID: () => transaction.txID,
        getChannelID: () => 'forensic-channel',
      },
    };
    return transaction;
  }

  async simulate(operation, payload, identity = 'lead', role = ROLES[identity]) {
    const tx = this.begin(identity, role);
    try {
      const returned = await this.contract[operation](tx.ctx,
        typeof payload === 'string' ? payload : JSON.stringify(payload));
      assert.equal(typeof returned, 'string', 'public methods return JSON text');
      tx.result = JSON.parse(returned);
      tx.status = 'SIMULATED';
      return tx;
    } catch (error) {
      tx.status = 'SIMULATION_REJECTED';
      throw error;
    }
  }

  commit(tx) {
    assert.equal(tx.status, 'SIMULATED');
    // All read versions are validated before any pending write is applied.
    for (const [key, version] of tx.reads) {
      if ((this.versions.get(key) || 0) !== version) {
        tx.status = 'MVCC_READ_CONFLICT';
        return false;
      }
    }
    const version = ++this.committedTransactions;
    for (const [key, value] of tx.writes) {
      this.values.set(key, Buffer.from(value));
      this.versions.set(key, version);
    }
    tx.status = 'VALID';
    return true;
  }

  async submit(operation, payload, identity = 'lead', role = ROLES[identity]) {
    const tx = await this.simulate(operation, payload, identity, role);
    assert.equal(this.commit(tx), true, `Unexpected conflict for ${operation}`);
    return tx.result;
  }

  async query(operation, payload, identity = 'reviewer', role = ROLES[identity]) {
    const tx = await this.simulate(operation, payload, identity, role);
    assert.equal(tx.writes.size, 0, `${operation} must be read-only`);
    return tx.result;
  }

  snapshot() {
    return [...this.values].map(([key, bytes]) => [key, bytes.toString('hex')]).sort();
  }
}

function initialization(caseID = CASE, operationID = 'initialize') {
  return { schemaVersion: '1.0', caseID, operationID, recordID: 'case-config', config: {
    title: 'P1 local lifecycle fixture',
    members: Object.entries(ACTORS).filter(([name]) => name !== 'outsider')
      .map(([name, actor]) => ({ actor, roles: [ROLES[name]] })),
    leadInvestigator: ACTORS.lead, reviewers: [ACTORS.reviewer],
    profileRefs: [model.getAdmissionProfile().ref],
  } };
}

function registration(objectID, materialType, data, directDeps = [], extras = {}) {
  return { schemaVersion: '1.0', caseID: CASE, operationID: `register-${objectID}`,
    recordID: `record-${objectID}`, material: { objectID, materialType,
      predecessorRef: null, formationContext: { purpose: `Document ${objectID}`,
        declaredRecordedTime: VALUE(TIME) }, directDeps: clone(directDeps), data: clone(data), ...extras } };
}

function incident(objectID = 'incident') {
  return registration(objectID, 'CONTEXT', {
    subtype: 'INCIDENT', reportedSource: 'SOC alert', incidentSummary: 'Unexpected PLC access',
    affectedAssets: ['PLC-01'], initialScope: 'One collected authentication log',
    claimedEventTime: UNKNOWN('Device clock offset was not measured'),
    declaredRecordedTime: VALUE(TIME), gaps: ['Collection starts after the first alert'],
  });
}

function artifact(sourceRef, objectID = 'artifact') {
  return registration(objectID, 'ARTIFACT', {
    incidentRef: sourceRef, acquisitionMethod: 'Read-only export', sourceDescription: 'Gateway authentication log',
    collectionBoundary: 'Export supplied for the declared incident period',
    claimedPerformer: VALUE('Human operator named by the submitter'),
    blobDescriptor: { slotID: 'log', sha256: DIGEST_A, byteLength: 128, mediaType: 'text/plain' },
    limitations: ['Source authenticity before registration is not established'],
  }, [sourceRef]);
}

function tool(sourceRef, objectID = 'examination') {
  return registration(objectID, 'PROCESS', {
    phase: 'EXAMINATION', inputBindings: [{ inputType: 'BLOB', inputID: 'log-input',
      sourceRef, slotID: 'log', sha256: DIGEST_A }],
    methodSpec: { mode: 'TOOL', name: 'fixture-parser', version: VALUE('1.0'), executableDigest: VALUE(DIGEST_B) },
    parameters: VALUE({ limit: 10 }), environment: VALUE({ runtime: 'fixture-only' }),
    outputs: [{ slotID: 'parsed', sha256: DIGEST_B, byteLength: 64, mediaType: 'application/json' }], gaps: [],
  }, [sourceRef]);
}

function manual(sourceRef, objectID = 'analysis', recordInput = false) {
  return registration(objectID, 'PROCESS', {
    phase: 'ANALYSIS', inputBindings: [{ inputType: recordInput ? 'RECORD' : 'BLOB', inputID: 'analysis-input',
      sourceRef, ...(recordInput ? {} : { slotID: 'parsed', sha256: DIGEST_B }) }],
    methodSpec: { mode: 'MANUAL', name: 'Timeline interpretation', rationale: 'Compare the declared events' },
    parameters: NA('No executable parameters for this manual interpretation'),
    environment: UNKNOWN('The reviewer workstation was not recorded'), outputs: [], gaps: [],
    resultSummary: 'The source reports a successful access after failed attempts; earlier access remains unknown.',
  }, [sourceRef]);
}

function finding(sourceRef, objectID = 'finding') {
  return registration(objectID, 'FINDING', {
    statement: 'The supplied log reports successful access', claimType: 'INTERPRETATION',
    rationale: 'The analysis identifies a success event in the supplied source', assumptions: ['The event label is meaningful'],
    interpretationLimits: ['This does not establish the first compromise'],
    supportRefs: [sourceRef], supportStatus: 'SUPPORT_DECLARED',
  }, [sourceRef]);
}

function report(sourceRef, objectID = 'report') {
  return registration(objectID, 'REPORT', {
    documentDescriptor: { slotID: 'report-doc', sha256: DIGEST_A, byteLength: 512, mediaType: 'application/pdf' },
    claims: [{ claimID: 'claim-1', statement: 'Access was reported in the supplied log',
      findingRefs: [sourceRef], documentLocator: 'Section 2, paragraph 1' }],
  }, [sourceRef]);
}

async function setup() {
  const ledger = new LocalLedger();
  await ledger.submit('InitializeCase', initialization(), 'oversight');
  return ledger;
}

async function add(ledger, payload, identity = 'investigator') {
  const receipt = await ledger.submit('RegisterMaterial', payload, identity);
  const envelope = await ledger.query('GetRecord', { caseID: payload.caseID,
    selector: { type: 'RECORD', recordID: receipt.resultRef.recordID } });
  return { receipt, envelope, ref: { caseID: envelope.caseID, objectID: envelope.body.objectID,
    version: envelope.body.version, commitment: envelope.commitment } };
}

async function throughAnalysis(ledger) {
  const inc = await add(ledger, incident());
  const art = await add(ledger, artifact(inc.ref), 'collector');
  const exam = await add(ledger, tool(art.ref));
  const analysis = await add(ledger, manual(exam.ref));
  return { inc, art, exam, analysis };
}

async function rejectedWithoutChange(ledger, operation, payload, identity = 'lead', role = ROLES[identity]) {
  const before = ledger.snapshot();
  await assert.rejects(ledger.submit(operation, payload, identity, role), error => {
    assert.ok(error instanceof model.LWFAError, `Expected a domain rejection, received ${error.stack}`);
    return true;
  });
  assert.deepEqual(ledger.snapshot(), before, 'rejected simulation must leave committed bytes unchanged');
}

test('local harness reads committed state, buffers writes, and atomically rejects stale proposals', async () => {
  const ledger = new LocalLedger();
  const first = ledger.begin();
  await first.ctx.stub.putState('key', Buffer.from('pending'));
  assert.equal((await first.ctx.stub.getState('key')).length, 0);
  const concurrent = ledger.begin();
  assert.equal((await concurrent.ctx.stub.getState('key')).length, 0);
  await concurrent.ctx.stub.putState('key', Buffer.from('loser'));
  await concurrent.ctx.stub.putState('loser-only', Buffer.from('must not persist'));
  first.status = concurrent.status = 'SIMULATED';
  assert.equal(ledger.commit(first), true);
  assert.equal(ledger.commit(concurrent), false);
  assert.equal(ledger.values.get('key').toString(), 'pending');
  assert.equal(ledger.values.has('loser-only'), false);
});

test('incident to report lifecycle includes blob examination, manual analysis, and record consumption', async () => {
  const ledger = await setup();
  const { inc, art, exam, analysis } = await throughAnalysis(ledger);
  const synthesis = await add(ledger, manual(analysis.ref, 'synthesis', true));
  const conclusion = await add(ledger, finding(synthesis.ref));
  const publication = await add(ledger, report(conclusion.ref));
  for (const item of [inc, art, exam, analysis, synthesis, conclusion, publication]) {
    assert.equal(item.envelope.kind, 'MATERIAL_VERSION');
    assert.equal(item.envelope.body.version, 1);
    assert.equal(item.receipt.resultRef.commitment, item.envelope.commitment);
    assert.equal(item.receipt.resultRef.kind, 'MATERIAL_VERSION');
    assert.equal(item.receipt.resultRef.caseID, CASE);
    assert.equal(item.receipt.schemaVersion, '1.0');
    assert.equal(item.receipt.operationName, 'RegisterMaterial');
    assert.equal(item.receipt.inputHash.length, 64);
  }
  assert.deepEqual(art.envelope.actor, ACTORS.collector);
  assert.equal(art.envelope.body.data.claimedPerformer.value, 'Human operator named by the submitter');
  assert.deepEqual(publication.envelope.body.directDeps, [conclusion.ref]);
  assert.deepEqual(publication.envelope.body.data.claims[0].findingRefs, [conclusion.ref]);
  assert.equal(analysis.envelope.body.data.outputs.length, 0);
  assert.equal(synthesis.envelope.body.data.inputBindings[0].inputType, 'RECORD');
  const fetched = await ledger.query('GetMaterialVersion', { caseID: CASE, objectID: 'report', version: 1 });
  assert.deepEqual(fetched, publication.envelope);
  const journal = await ledger.query('ListCaseJournal', { caseID: CASE, afterSequence: 0, limit: 50 });
  assert.equal(journal.headSequence, 8);
  assert.equal(journal.items.length, 8);
  assert.equal(journal.hasMore, false);
});

test('case initialization requires oversight identity and valid member/role/profile configuration', async () => {
  const ledger = new LocalLedger();
  await rejectedWithoutChange(ledger, 'InitializeCase', initialization(), 'lead');
  await rejectedWithoutChange(ledger, 'InitializeCase', initialization(), 'oversight', null);
  const badMSP = { ...ACTORS.oversight, mspID: 'UntrustedMSP' };
  await rejectedWithoutChange(ledger, 'InitializeCase', initialization(), badMSP, 'AssuranceReviewer');
  const duplicate = initialization(); duplicate.config.members.push(clone(duplicate.config.members[0]));
  await rejectedWithoutChange(ledger, 'InitializeCase', duplicate, 'oversight');
  const badProfile = initialization(); badProfile.config.profileRefs[0].sha256 = DIGEST_A;
  await rejectedWithoutChange(ledger, 'InitializeCase', badProfile, 'oversight');
  await ledger.submit('InitializeCase', initialization(), 'oversight');
  const config = await ledger.query('GetCase', { caseID: CASE });
  assert.equal(config.kind, 'CASE_CONFIG');
  assert.deepEqual(config.actor, ACTORS.oversight);
  assert.deepEqual(config.body.leadInvestigator, ACTORS.lead);
  const changed = initialization(CASE, 'another-initialize'); changed.recordID = 'another-case-config';
  await rejectedWithoutChange(ledger, 'InitializeCase', changed, 'oversight');
});

test('membership, certificate role, and deployment MSP mapping all participate in authorization', async () => {
  const ledger = await setup();
  await rejectedWithoutChange(ledger, 'RegisterMaterial', incident(), 'outsider');
  await rejectedWithoutChange(ledger, 'RegisterMaterial', incident(), 'investigator', null);
  await rejectedWithoutChange(ledger, 'RegisterMaterial', incident(), 'investigator', 'IndependentReviewer');
  await rejectedWithoutChange(ledger, 'RegisterMaterial', incident(), 'reviewer');
  await rejectedWithoutChange(ledger, 'RegisterMaterial', incident(), 'oversight');
  const spoofed = incident(); spoofed.actor = ACTORS.lead;
  await rejectedWithoutChange(ledger, 'RegisterMaterial', spoofed, 'outsider');
  const inc = await add(ledger, incident());
  const art = await add(ledger, artifact(inc.ref), 'collector');
  await rejectedWithoutChange(ledger, 'RegisterMaterial', tool(art.ref), 'collector');
});

test('unlisted organizations are rejected even when case config declares a matching role', async () => {
  const ledger = new LocalLedger();
  const extra = { mspID: 'UnlistedMSP', clientID: 'x509::CN=FI::CN=UnlistedCA' };
  const payload = initialization();
  payload.config.members.push({ actor: extra, roles: ['ForensicInvestigator'] });
  await rejectedWithoutChange(ledger, 'InitializeCase', payload, 'oversight');
  assert.equal(ledger.values.size, 0);
});

test('references must resolve to already committed material in the same case with the exact digest', async () => {
  const ledger = await setup();
  const inc = await add(ledger, incident());
  for (const mutation of [ref => { ref.caseID = 'another-case'; }, ref => { ref.objectID = 'missing'; },
    ref => { ref.version = 2; }, ref => { ref.commitment = DIGEST_B; }]) {
    const ref = clone(inc.ref); mutation(ref);
    await rejectedWithoutChange(ledger, 'RegisterMaterial', artifact(ref), 'collector');
  }
  const uncommitted = await ledger.simulate('RegisterMaterial', incident('pending-incident'), 'investigator');
  const pendingRef = { caseID: CASE, objectID: 'pending-incident', version: 1,
    commitment: uncommitted.result.resultRef.commitment };
  await rejectedWithoutChange(ledger, 'RegisterMaterial', artifact(pendingRef), 'collector');
  assert.equal(ledger.commit(uncommitted), true);
  await add(ledger, artifact(pendingRef), 'collector');
});

test('artifact, input-slot, record-input, finding-support, and report-target kinds are enforced', async () => {
  const ledger = await setup();
  const { inc, art, exam, analysis } = await throughAnalysis(ledger);
  await rejectedWithoutChange(ledger, 'RegisterMaterial', artifact(art.ref, 'bad-artifact'), 'collector');
  for (const mutate of [p => { p.material.data.inputBindings[0].slotID = 'absent'; },
    p => { p.material.data.inputBindings[0].sha256 = DIGEST_B; }]) {
    const candidate = tool(art.ref, 'bad-exam'); mutate(candidate);
    await rejectedWithoutChange(ledger, 'RegisterMaterial', candidate);
  }
  await rejectedWithoutChange(ledger, 'RegisterMaterial', manual(exam.ref, 'bad-record-source', true));
  await rejectedWithoutChange(ledger, 'RegisterMaterial', manual(analysis.ref, 'bad-blob-source'));
  await rejectedWithoutChange(ledger, 'RegisterMaterial', finding(inc.ref, 'bad-finding'));
  await rejectedWithoutChange(ledger, 'RegisterMaterial', report(exam.ref, 'bad-report'));
});

test('explained UNKNOWN metadata is admitted without asserting availability or rerun success', async () => {
  const ledger = await setup();
  const inc = await add(ledger, incident());
  const art = await add(ledger, artifact(inc.ref), 'collector');
  const candidate = tool(art.ref);
  candidate.material.data.methodSpec.version = UNKNOWN('Version was not recorded');
  candidate.material.data.methodSpec.executableDigest = UNKNOWN('Executable is unavailable');
  candidate.material.data.parameters = UNKNOWN('Parameter list is unavailable');
  candidate.material.data.environment = UNKNOWN('Runtime is unavailable');
  const result = await add(ledger, candidate);
  assert.equal(result.envelope.body.data.methodSpec.version.status, 'UNKNOWN');
  assert.equal(result.envelope.body.data.environment.status, 'UNKNOWN');
  assert.equal(Object.hasOwn(result.receipt, 'rerunSucceeded'), false);
  assert.equal(Object.hasOwn(result.receipt, 'verified'), false);
  const invalid = tool(art.ref, 'invalid-na'); invalid.material.data.parameters = NA('Unknown parameters');
  await rejectedWithoutChange(ledger, 'RegisterMaterial', invalid);
});

test('strict public inputs reject unknown fields, client versions, malformed numbers, and duplicate JSON names', async () => {
  const ledger = await setup();
  for (const mutation of [p => { p.extra = true; }, p => { p.schemaVersion = '2.0'; },
    p => { p.material.version = 1; }, p => { p.material.actor = ACTORS.lead; },
    p => { p.material.data.unplanned = 'field'; }, p => { p.material.formationContext.declaredRecordedTime = VALUE('2026-02-30T00:00:00.000Z'); }]) {
    const candidate = incident(); mutation(candidate);
    await rejectedWithoutChange(ledger, 'RegisterMaterial', candidate);
  }
  const duplicate = JSON.stringify(incident()).replace('"schemaVersion":"1.0"', '"schemaVersion":"1.0","schemaVersion":"1.0"');
  await rejectedWithoutChange(ledger, 'RegisterMaterial', duplicate);
  const inc = await add(ledger, incident());
  const fraction = artifact(inc.ref); fraction.material.data.blobDescriptor.byteLength = 0.5;
  await rejectedWithoutChange(ledger, 'RegisterMaterial', fraction, 'collector');
  for (const version of [0, -1, 1.5, '1']) {
    await assert.rejects(ledger.query('GetMaterialVersion', { caseID: CASE, objectID: 'incident', version }), model.LWFAError);
  }
});

test('dependency sets normalize order and duplicates while mismatched obligations are rejected', async () => {
  const ledger = await setup();
  const { art, analysis } = await throughAnalysis(ledger);
  const candidate = finding(analysis.ref);
  candidate.material.data.supportRefs = [analysis.ref, art.ref, analysis.ref];
  candidate.material.directDeps = [analysis.ref, art.ref, art.ref];
  const result = await add(ledger, candidate);
  const deps = result.envelope.body.directDeps;
  assert.equal(deps.length, 2);
  assert.deepEqual(deps.map(ref => ref.objectID).sort(), ['analysis', 'artifact']);
  const serialized = deps.map(ref => JSON.stringify(ref));
  assert.equal(new Set(serialized).size, 2);
  const normalizedRetry = clone(candidate);
  normalizedRetry.material.data.supportRefs = clone(deps).reverse();
  normalizedRetry.material.directDeps = clone(deps).reverse();
  const unchanged = ledger.snapshot();
  assert.deepEqual(await ledger.submit('RegisterMaterial', normalizedRetry, 'investigator'), result.receipt);
  assert.deepEqual(ledger.snapshot(), unchanged);
  const mismatch = finding(analysis.ref, 'mismatch'); mismatch.material.directDeps = [art.ref];
  await rejectedWithoutChange(ledger, 'RegisterMaterial', mismatch);
  const conflict = finding(analysis.ref, 'conflicting');
  conflict.material.directDeps.push({ ...analysis.ref, commitment: DIGEST_A });
  await rejectedWithoutChange(ledger, 'RegisterMaterial', conflict);
});

test('only the object owner or case lead may revise, with fresh role permission', async () => {
  const ledger = await setup();
  const inc = await add(ledger, incident());
  const second = incident(); second.operationID = 'incident-v2'; second.recordID = 'incident-v2';
  second.material.predecessorRef = inc.ref; second.material.data.incidentSummary = 'Clarified source scope';
  await rejectedWithoutChange(ledger, 'RegisterMaterial', second, 'other');
  await rejectedWithoutChange(ledger, 'RegisterMaterial', second, 'investigator', 'AcquisitionOperator');
  const v2 = await add(ledger, second, 'lead');
  assert.equal(v2.ref.version, 2);
  assert.deepEqual(v2.envelope.actor, ACTORS.lead);
  const third = clone(second); third.operationID = 'incident-v3'; third.recordID = 'incident-v3';
  third.material.predecessorRef = v2.ref;
  const v3 = await add(ledger, third, 'investigator');
  assert.equal(v3.ref.version, 3);
  assert.deepEqual(await ledger.query('GetMaterialVersion', { caseID: CASE, objectID: 'incident', version: 1 }), inc.envelope);
});

test('branching from an older predecessor allocates the next version and preserves old report binding', async () => {
  const ledger = await setup();
  const { analysis } = await throughAnalysis(ledger);
  const v1 = await add(ledger, finding(analysis.ref));
  const publication = await add(ledger, report(v1.ref));
  const revision = finding(analysis.ref); revision.operationID = 'finding-v2'; revision.recordID = 'finding-v2';
  revision.material.predecessorRef = v1.ref;
  revision.material.data.statement = 'Revised interpretation with the same declared basis';
  const v2 = await add(ledger, revision);
  const branch = clone(revision); branch.operationID = 'finding-branch'; branch.recordID = 'finding-branch';
  branch.material.data.statement = 'Alternative interpretation from the first version';
  const v3 = await add(ledger, branch);
  assert.equal(v2.ref.version, 2); assert.equal(v3.ref.version, 3);
  assert.deepEqual(v3.envelope.body.predecessorRef, v1.ref);
  const oldReport = await ledger.query('GetMaterialVersion', { caseID: CASE, objectID: 'report', version: 1 });
  assert.deepEqual(oldReport, publication.envelope);
  assert.deepEqual(oldReport.body.data.claims[0].findingRefs, [v1.ref]);
  const missingPredecessor = clone(revision); missingPredecessor.operationID = 'bad-revision';
  missingPredecessor.recordID = 'bad-revision'; missingPredecessor.material.predecessorRef = null;
  await rejectedWithoutChange(ledger, 'RegisterMaterial', missingPredecessor);
  const changedType = clone(branch); changedType.operationID = 'type-change'; changedType.recordID = 'type-change';
  changedType.material = { ...incident('finding').material, predecessorRef: v3.ref };
  await rejectedWithoutChange(ledger, 'RegisterMaterial', changedType);
});

test('idempotent retries return original receipt after later revisions without extra journal records', async () => {
  const ledger = await setup();
  const originalInput = incident();
  const original = await add(ledger, originalInput);
  const second = incident(); second.operationID = 'incident-revision'; second.recordID = 'incident-revision';
  second.material.predecessorRef = original.ref;
  await add(ledger, second);
  const before = ledger.snapshot();
  const retry = await ledger.submit('RegisterMaterial', originalInput, 'investigator');
  assert.deepEqual(retry, original.receipt);
  assert.deepEqual(ledger.snapshot(), before);
  const receipt = await ledger.query('GetRecord', { caseID: CASE,
    selector: { type: 'RECEIPT', actor: ACTORS.investigator, operationID: originalInput.operationID } });
  assert.deepEqual(receipt, original.receipt);
  const journal = await ledger.query('ListCaseJournal', { caseID: CASE, afterSequence: 0, limit: 50 });
  assert.equal(journal.items.length, 3);
  assert.equal(journal.headSequence, 3);
});

test('operation receipts bind normalized input and actor scope', async () => {
  const ledger = await setup();
  const payload = incident();
  await add(ledger, payload);
  const changed = clone(payload); changed.material.data.incidentSummary = 'Different content';
  await rejectedWithoutChange(ledger, 'RegisterMaterial', changed, 'investigator');
  const actorScoped = incident('other-incident'); actorScoped.operationID = payload.operationID;
  const other = await add(ledger, actorScoped, 'lead');
  assert.deepEqual(other.receipt.actor, ACTORS.lead);
  const initRetry = await ledger.submit('InitializeCase', initialization(), 'oversight');
  assert.equal(initRetry.operationName, 'InitializeCase');
  assert.equal(initRetry.caseSeq, 1);
});

test('operation-name collisions are rejected after valid authorization for both operations', async () => {
  const deployment = clone(DEPLOYMENT);
  deployment.roleMSPs.ForensicInvestigator.push('Org2MSP');
  const ledger = new LocalLedger(new LWFAContract({ deployment }));
  const config = initialization();
  config.config.members.find(member => member.actor.clientID === ACTORS.oversight.clientID)
    .roles.push('ForensicInvestigator');
  await ledger.submit('InitializeCase', config, 'oversight');
  const candidate = incident(); candidate.operationID = 'initialize';
  const before = ledger.snapshot();
  await assert.rejects(ledger.submit('RegisterMaterial', candidate, 'oversight', 'ForensicInvestigator'),
    error => error instanceof model.LWFAError && error.code === 'IDEMPOTENCY_CONFLICT');
  assert.deepEqual(ledger.snapshot(), before);
  candidate.operationID = 'new-operation';
  const admitted = await ledger.submit('RegisterMaterial', candidate, 'oversight', 'ForensicInvestigator');
  assert.equal(admitted.operationName, 'RegisterMaterial');
});

test('process metadata and declared input/output sets reject ambiguous or incomplete schemas', async () => {
  const ledger = await setup();
  const { art, exam } = await throughAnalysis(ledger);
  for (const mutate of [p => { p.material.data.inputBindings.push(clone(p.material.data.inputBindings[0])); },
    p => { p.material.data.outputs.push(clone(p.material.data.outputs[0])); },
    p => { p.material.data.outputs = []; }, p => { p.material.data.resultSummary = 'Tool output replaced by prose'; },
    p => { p.material.data.methodSpec.version = VALUE(''); },
    p => { p.material.data.methodSpec.executableDigest = VALUE('not-a-digest'); },
    p => { p.material.data.parameters = VALUE([]); }, p => { p.material.data.environment = VALUE({}); },
    p => { p.material.data.methodSpec.version = UNKNOWN(''); }]) {
    const candidate = tool(art.ref, 'bad-schema'); mutate(candidate);
    await rejectedWithoutChange(ledger, 'RegisterMaterial', candidate);
  }
  const candidate = manual(exam.ref, 'empty-manual'); candidate.material.data.resultSummary = '';
  await rejectedWithoutChange(ledger, 'RegisterMaterial', candidate);
});

test('report claim identifiers, mandatory bindings, and declared support status remain explicit', async () => {
  const ledger = await setup();
  const { analysis } = await throughAnalysis(ledger);
  const conclusion = await add(ledger, finding(analysis.ref));
  for (const mutate of [p => { p.material.data.claims.push(clone(p.material.data.claims[0])); },
    p => { p.material.data.claims[0].findingRefs = []; p.material.directDeps = []; },
    p => { p.material.data.claims[0].documentLocator = ''; }]) {
    const candidate = report(conclusion.ref); mutate(candidate);
    await rejectedWithoutChange(ledger, 'RegisterMaterial', candidate);
  }
  const falseSupport = finding(analysis.ref, 'false-support');
  falseSupport.material.data.supportStatus = 'VERIFIED';
  await rejectedWithoutChange(ledger, 'RegisterMaterial', falseSupport);
});

test('existing record identifiers cannot be overwritten by another operation', async () => {
  const ledger = await setup();
  const original = await add(ledger, incident());
  const candidate = incident('different-incident'); candidate.recordID = original.envelope.recordID;
  await rejectedWithoutChange(ledger, 'RegisterMaterial', candidate, 'lead');
  const caseRecord = incident('case-overwrite'); caseRecord.recordID = 'case-config';
  await rejectedWithoutChange(ledger, 'RegisterMaterial', caseRecord, 'lead');
});

test('unsupported findings require an explicit hypothesis and reason, while reports remain version-bound', async () => {
  const ledger = await setup();
  const unsupported = registration('hypothesis', 'FINDING', {
    statement: 'Another access route might exist', claimType: 'HYPOTHESIS', rationale: 'Guide further collection',
    assumptions: [], interpretationLimits: ['No supporting material has been registered'],
    supportRefs: [], supportStatus: 'DECLARED_UNSUPPORTED', unsupportedReason: 'Collection is incomplete',
  });
  const hypothesis = await add(ledger, unsupported);
  assert.equal(hypothesis.envelope.body.data.supportStatus, 'DECLARED_UNSUPPORTED');
  assert.equal(hypothesis.envelope.body.directDeps.length, 0);
  const bad = clone(unsupported); bad.operationID = 'unsupported-fact'; bad.recordID = 'unsupported-fact';
  bad.material.objectID = 'unsupported-fact'; bad.material.data.claimType = 'OBSERVATION';
  await rejectedWithoutChange(ledger, 'RegisterMaterial', bad);
  const noReason = clone(bad); noReason.material.data.claimType = 'HYPOTHESIS'; delete noReason.material.data.unsupportedReason;
  await rejectedWithoutChange(ledger, 'RegisterMaterial', noReason);
});

test('journal pagination is bounded, ordered, read-only, and protected by case membership', async () => {
  const ledger = await setup();
  await add(ledger, incident('first'));
  await add(ledger, incident('second'));
  await add(ledger, incident('third'));
  const first = await ledger.query('ListCaseJournal', { caseID: CASE, afterSequence: 0, limit: 2 });
  assert.equal(first.items.length, 2); assert.equal(first.hasMore, true);
  assert.equal(first.nextAfterSequence, 2); assert.equal(first.headSequence, 4);
  const second = await ledger.query('ListCaseJournal', { caseID: CASE, afterSequence: first.nextAfterSequence, limit: 2 });
  assert.equal(second.items.length, 2); assert.equal(second.hasMore, false);
  assert.equal(second.nextAfterSequence, 4);
  assert.equal(new Set([...first.items, ...second.items].map(item => JSON.stringify(item))).size, 4);
  for (const limit of [0, 51, 1.5, '2']) {
    await assert.rejects(ledger.query('ListCaseJournal', { caseID: CASE, afterSequence: 0, limit }), model.LWFAError);
  }
  for (const operation of ['GetCase', 'GetRecord', 'GetMaterialVersion', 'ListCaseJournal']) {
    const payload = operation === 'GetCase' ? { caseID: CASE } : operation === 'GetRecord' ?
      { caseID: CASE, selector: { type: 'RECORD', recordID: 'record-first' } } : operation === 'GetMaterialVersion' ?
        { caseID: CASE, objectID: 'first', version: 1 } : { caseID: CASE, afterSequence: 0, limit: 10 };
    await assert.rejects(ledger.query(operation, payload, 'outsider'), model.LWFAError);
  }
});

test('concurrent valid proposals permit only one commit and leave no loser record, receipt, or journal entry', async () => {
  const ledger = await setup();
  const a = incident('concurrent-a');
  const b = incident('concurrent-b');
  const txA = await ledger.simulate('RegisterMaterial', a, 'investigator');
  const txB = await ledger.simulate('RegisterMaterial', b, 'investigator');
  assert.equal(txA.result.caseSeq, 2); assert.equal(txB.result.caseSeq, 2);
  assert.ok(txA.reads.size > 0 && txB.reads.size > 0);
  assert.equal(ledger.commit(txA), true);
  const afterWinner = ledger.snapshot();
  assert.equal(ledger.commit(txB), false);
  assert.deepEqual(ledger.snapshot(), afterWinner);
  await assert.rejects(ledger.query('GetRecord', { caseID: CASE,
    selector: { type: 'RECORD', recordID: b.recordID } }), model.LWFAError);
  await assert.rejects(ledger.query('GetRecord', { caseID: CASE,
    selector: { type: 'RECEIPT', actor: ACTORS.investigator, operationID: b.operationID } }), model.LWFAError);
  const journal = await ledger.query('ListCaseJournal', { caseID: CASE, afterSequence: 0, limit: 50 });
  assert.equal(journal.headSequence, 2); assert.equal(journal.items.length, 2);
  // An explicit resubmission of unchanged input may succeed after re-simulation.
  const retried = await ledger.submit('RegisterMaterial', b, 'investigator');
  assert.equal(retried.caseSeq, 3);
  assert.notEqual(retried.txID, txB.result.txID);
});

test('record commitments include server-attributed actor and sealed full body', async () => {
  const ledger = await setup();
  const registered = await add(ledger, incident());
  const envelope = registered.envelope;
  const preimage = clone(envelope); delete preimage.commitment;
  const independentlyHashed = createHash('sha256').update('LWFA\0v1\0RECORD\0', 'utf8')
    .update(model.canonicalJson(preimage), 'utf8').digest('hex');
  assert.equal(independentlyHashed, envelope.commitment);
  const changed = clone(preimage); changed.actor = ACTORS.lead;
  assert.notEqual(createHash('sha256').update('LWFA\0v1\0RECORD\0', 'utf8')
    .update(model.canonicalJson(changed), 'utf8').digest('hex'), envelope.commitment);
  assert.deepEqual(model.materialRef(envelope), registered.ref);
});

test('an invalid duplicate proposal retains the receipt created by the winning attempt', async () => {
  const ledger = await setup();
  const input = incident('same-logical-operation');
  const first = await ledger.simulate('RegisterMaterial', input, 'investigator');
  const duplicate = await ledger.simulate('RegisterMaterial', input, 'investigator');
  assert.notEqual(first.result.txID, duplicate.result.txID);
  assert.equal(ledger.commit(first), true);
  const winnerState = ledger.snapshot();
  assert.equal(ledger.commit(duplicate), false);
  assert.deepEqual(ledger.snapshot(), winnerState);
  const retained = await ledger.query('GetRecord', { caseID: CASE,
    selector: { type: 'RECEIPT', actor: ACTORS.investigator, operationID: input.operationID } });
  assert.deepEqual(retained, first.result);
  const retry = await ledger.submit('RegisterMaterial', input, 'investigator');
  assert.deepEqual(retry, retained);
  assert.deepEqual(ledger.snapshot(), winnerState);
});

// M2 admission regressions. Checkpoint authenticity and execution are not tested here.
function m2Input(recordID, field, body) {
  return { schemaVersion: '1.0', caseID: CASE, operationID: recordID, recordID, [field]: clone(body) };
}
function m2Review(target, exam) {
  const profiles = model.getReviewProfiles();
  return {
    targetRef: target.ref, reviewerActorRef: ACTORS.reviewer,
    scope: { purpose: 'Review the finding basis', extraRoots: [] },
    checkpointBasis: { channelID: 'forensic-channel', blockNumber: '10', blockHeaderHash: 'c'.repeat(64) },
    policyRef: profiles.policy.ref, verifierSpecRef: profiles.verifier.ref,
    checkPlan: [{ checkID: 'rerun-1', checkType: 'RERUN_PROCESS', processRef: exam.ref,
      inputBindings: clone(exam.envelope.body.data.inputBindings),
      expectedOutputs: clone(exam.envelope.body.data.outputs), comparator: 'JSON_CANONICAL_EQUAL',
      requiredEnvironment: clone(exam.envelope.body.data.environment) }],
    predecessorRequestRef: null,
  };
}
async function m2Setup(withReviewProfiles = true) {
  const ledger = new LocalLedger();
  const initial = initialization();
  if (withReviewProfiles) initial.config.profileRefs = model.getSupportedProfiles().map(item => item.ref);
  await ledger.submit('InitializeCase', initial, 'oversight');
  const chain = await throughAnalysis(ledger);
  const target = await add(ledger, finding(chain.analysis.ref));
  return { ledger, chain, target, review: m2Review(target, chain.exam) };
}
async function m2Ready() {
  const state = await m2Setup();
  state.request = await state.ledger.submit('OpenReview', m2Input('review-1', 'review', state.review), 'oversight');
  state.packageInput = m2Input('package-1', 'package', {
    requestRef: state.request.resultRef, manifestHash: 'd'.repeat(64), formatVersion: 'LWFA_PACKAGE_2',
    declaredExporter: UNKNOWN('Source attribution was not provided'),
  });
  state.pkg = await state.ledger.submit('RegisterPackage', state.packageInput, 'investigator');
  state.observation = {
    intendedRequestRef: state.request.resultRef, attemptID: 'attempt-1', mode: 'CHECKS',
    checkpointHistory: { channelID: 'forensic-channel', blockNumber: '15', blockHeaderHash: 'f'.repeat(64) },
    limitations: [], packageRef: state.pkg.resultRef, manifestHash: 'd'.repeat(64), binding: 'MATCH',
    context: 'SATISFIED', materialResults: [],
    checkResults: [{ checkID: 'rerun-1', status: 'NOT_RUN', reason: 'Runner not implemented in this stage' }],
  };
  return state;
}
async function m2Reject(ledger, operation, payload, actor, code) {
  const before = ledger.snapshot();
  await assert.rejects(ledger.submit(operation, payload, actor), error => {
    assert.ok(error instanceof model.LWFAError);
    assert.equal(error.code, code);
    return true;
  });
  assert.deepEqual(ledger.snapshot(), before);
}
function rejectedObservation(requestRef, attemptID = 'attempt-1') {
  return {
    intendedRequestRef: requestRef, attemptID, mode: 'REJECTED_INPUT',
    checkpointHistory: { channelID: 'forensic-channel', blockNumber: '15', blockHeaderHash: 'f'.repeat(64) },
    limitations: [], receivedDigest: 'e'.repeat(64), digestKind: 'RAW_INPUT',
    failureCodes: ['PACKAGE_COMMITMENT_MISMATCH'], declaredMetadata: {},
  };
}

test('M2 accepts bundled alpha/pi/nu case profiles and binds the admission profile separately', async () => {
  const { ledger, request, review } = await m2Ready();
  const stored = await ledger.query('GetRecord', { caseID: CASE, selector: { type: 'RECORD', recordID: request.resultRef.recordID } });
  assert.deepEqual(stored.admissionPolicyRef, model.getAdmissionProfile().ref);
  assert.deepEqual(stored.body.policyRef, review.policyRef);
  assert.deepEqual(stored.body.verifierSpecRef, review.verifierSpecRef);
});

test('M2 does not grant review permissions to an alpha-only case', async () => {
  const { ledger, review } = await m2Setup(false);
  await m2Reject(ledger, 'OpenReview', m2Input('blocked-review', 'review', review), 'oversight', 'POLICY_NOT_ALLOWED');
});

for (const field of ['policyRef', 'verifierSpecRef']) {
  test(`M2 rejects a changed ${field} version with the original digest`, async () => {
    const { ledger, review } = await m2Setup(); review[field].version += 1;
    await m2Reject(ledger, 'OpenReview', m2Input('wrong-version', 'review', review), 'oversight', 'POLICY_NOT_ALLOWED');
  });
}
for (const [name, mutate, code] of [
  ['unregistered scope root', r => { r.scope.extraRoots = [{ ...r.targetRef, objectID: 'absent' }]; }, 'INVALID_REFERENCE'],
  ['unregistered process', r => { r.checkPlan[0].processRef.objectID = 'absent'; }, 'INVALID_REFERENCE'],
  ['finding used as process', r => { r.checkPlan[0].processRef = r.targetRef; }, 'INVALID_REFERENCE'],
  ['different process input', r => { r.checkPlan[0].inputBindings[0].sha256 = '0'.repeat(64); }, 'CHECK_PLAN_MISMATCH'],
  ['different process output', r => { r.checkPlan[0].expectedOutputs[0].sha256 = '0'.repeat(64); }, 'CHECK_PLAN_MISMATCH'],
  ['different environment', r => { r.checkPlan[0].requiredEnvironment = VALUE({ runtime: 'changed' }); }, 'CHECK_PLAN_MISMATCH'],
]) {
  test(`M2 rejects ${name}`, async () => {
    const { ledger, review } = await m2Setup(); mutate(review);
    await m2Reject(ledger, 'OpenReview', m2Input('bad-review', 'review', review), 'oversight', code);
  });
}

test('M2 rejects a MANUAL process as a TOOL rerun target', async () => {
  const { ledger, review, chain } = await m2Setup(); review.checkPlan[0].processRef = chain.analysis.ref;
  await m2Reject(ledger, 'OpenReview', m2Input('manual-rerun', 'review', review), 'oversight', 'INVALID_REFERENCE');
});

test('M2 rejects a wrong requester and an unassigned reviewer', async () => {
  const { ledger, review } = await m2Setup();
  await m2Reject(ledger, 'OpenReview', m2Input('wrong-author', 'review', review), 'investigator', 'UNAUTHORIZED');
  review.reviewerActorRef = ACTORS.outsider;
  await m2Reject(ledger, 'OpenReview', m2Input('wrong-reviewer', 'review', review), 'oversight', 'UNAUTHORIZED');
});

test('M2 review retry returns the original receipt without another journal entry', async () => {
  const { ledger, review } = await m2Setup(); const payload = m2Input('retry-review', 'review', review);
  const first = await ledger.submit('OpenReview', payload, 'oversight'); const before = ledger.snapshot();
  assert.deepEqual(await ledger.submit('OpenReview', payload, 'oversight'), first);
  assert.deepEqual(ledger.snapshot(), before);
});

test('M2 accepts a NOT_RUN observation with each requested check represented', async () => {
  const { ledger, observation } = await m2Ready();
  const result = await ledger.submit('AppendObservation', m2Input('obs-1', 'observation', observation), 'reviewer');
  assert.equal(result.resultRef.kind, 'OBSERVATION');
});

for (const [name, mutate, code] of [
  ['unrequested checkID', o => { o.checkResults[0].checkID = 'alien'; }, 'CHECK_PLAN_MISMATCH'],
  ['missing requested check', o => { o.checkResults = []; }, 'CHECK_PLAN_MISMATCH'],
  ['claimed procedure MATCH', o => { o.checkResults[0].status = 'MATCH'; }, 'SCHEMA_ERROR'],
  ['mismatching manifest', o => { o.manifestHash = '0'.repeat(64); }, 'INVALID_REFERENCE'],
]) {
  test(`M2 rejects ${name} in observation`, async () => {
    const { ledger, observation } = await m2Ready(); mutate(observation);
    await m2Reject(ledger, 'AppendObservation', m2Input('bad-observation', 'observation', observation), 'reviewer', code);
  });
}

test('M2 rejects a nonexistent material reference in a HASH_MATCH assertion', async () => {
  const { ledger, observation, chain } = await m2Ready();
  observation.materialResults = [{ blobRef: { ownerVersionRef: { ...chain.art.ref, objectID: 'absent' }, slotID: 'log', sha256: DIGEST_A }, status: 'HASH_MATCH', reason: 'Attributed check' }];
  await m2Reject(ledger, 'AppendObservation', m2Input('bad-blob', 'observation', observation), 'reviewer', 'INVALID_REFERENCE');
});

test('M2 rejects a blob slot or digest differing from the registered owner', async () => {
  const { ledger, observation, chain } = await m2Ready();
  observation.materialResults = [{ blobRef: { ownerVersionRef: chain.art.ref, slotID: 'wrong-slot', sha256: DIGEST_A }, status: 'HASH_MATCH', reason: 'Attributed check' }];
  await m2Reject(ledger, 'AppendObservation', m2Input('bad-slot', 'observation', observation), 'reviewer', 'SLOT_MISMATCH');
});

test('M2 accepts declared unavailable material without converting it to an execution result', async () => {
  const { ledger, observation, chain } = await m2Ready();
  observation.materialResults = [{ blobRef: { ownerVersionRef: chain.art.ref, slotID: 'log', sha256: DIGEST_A }, status: 'NOT_OBTAINED', reason: 'Material not supplied' }];
  await ledger.submit('AppendObservation', m2Input('unavailable-input', 'observation', observation), 'reviewer');
});

test('M2 enforces attempt uniqueness across different record and operation identifiers', async () => {
  const { ledger, observation } = await m2Ready();
  await ledger.submit('AppendObservation', m2Input('first-attempt', 'observation', observation), 'reviewer');
  await m2Reject(ledger, 'AppendObservation', m2Input('duplicate-attempt', 'observation', observation), 'reviewer', 'DUPLICATE_ATTEMPT');
});

test('M2 observation retry is idempotent despite the existing attempt index', async () => {
  const { ledger, observation } = await m2Ready(); const payload = m2Input('retry-observation', 'observation', observation);
  const first = await ledger.submit('AppendObservation', payload, 'reviewer'); const before = ledger.snapshot();
  assert.deepEqual(await ledger.submit('AppendObservation', payload, 'reviewer'), first);
  assert.deepEqual(ledger.snapshot(), before);
  payload.observation.limitations = ['Changed claim'];
  await m2Reject(ledger, 'AppendObservation', payload, 'reviewer', 'IDEMPOTENCY_CONFLICT');
});

test('M2 records rejected input against the intended request without a package reference', async () => {
  const { ledger, request } = await m2Ready();
  const ob = rejectedObservation(request.resultRef);
  const result = await ledger.submit('AppendObservation', m2Input('rejected-input', 'observation', ob), 'reviewer');
  const stored = await ledger.query('GetRecord', { caseID: CASE, selector: { type: 'RECORD', recordID: result.resultRef.recordID } });
  assert.deepEqual(stored.body.intendedRequestRef, request.resultRef);
  assert.equal(stored.body.mode, 'REJECTED_INPUT');
  assert.equal(Object.hasOwn(stored.body, 'checkResults'), false);
});

test('M2 attempt identity is shared by CHECKS and REJECTED_INPUT modes', async () => {
  const { ledger, request, observation } = await m2Ready();
  await ledger.submit('AppendObservation', m2Input('checked', 'observation', observation), 'reviewer');
  await m2Reject(ledger, 'AppendObservation', m2Input('rejected-again', 'observation', rejectedObservation(request.resultRef)), 'reviewer', 'DUPLICATE_ATTEMPT');
});

test('M2 allows the same attempt label in a distinct request', async () => {
  const { ledger, request, review } = await m2Ready();
  const next = await ledger.submit('OpenReview', m2Input('review-2', 'review', review), 'oversight');
  await ledger.submit('AppendObservation', m2Input('reject-first', 'observation', rejectedObservation(request.resultRef)), 'reviewer');
  await ledger.submit('AppendObservation', m2Input('reject-second', 'observation', rejectedObservation(next.resultRef)), 'reviewer');
});

test('M2 accepts an empty check plan without implying a completed rerun', async () => {
  const { ledger, review } = await m2Setup(); review.checkPlan = [];
  const req = await ledger.submit('OpenReview', m2Input('context-only', 'review', review), 'oversight');
  const pkg = await ledger.submit('RegisterPackage', m2Input('context-package', 'package', {
    requestRef: req.resultRef, manifestHash: 'd'.repeat(64), formatVersion: 'LWFA_PACKAGE_2', declaredExporter: UNKNOWN('Not declared'),
  }), 'investigator');
  const ob = { intendedRequestRef: req.resultRef, attemptID: 'context-only-attempt', mode: 'CHECKS',
    checkpointHistory: { channelID: 'forensic-channel', blockNumber: '15', blockHeaderHash: 'f'.repeat(64) },
    limitations: [], packageRef: pkg.resultRef, manifestHash: 'd'.repeat(64), binding: 'MATCH',
    context: 'UNSATISFIED', materialResults: [], checkResults: [] };
  await ledger.submit('AppendObservation', m2Input('context-only-observation', 'observation', ob), 'reviewer');
});

test('M2 rejects an observation submitted by an investigator', async () => {
  const { ledger, observation } = await m2Ready();
  await m2Reject(ledger, 'AppendObservation', m2Input('wrong-actor-observation', 'observation', observation), 'investigator', 'UNAUTHORIZED');
});

test('M2 concurrent registrations of one attempt cannot both update local state', async () => {
  const { ledger, observation } = await m2Ready();
  const first = await ledger.simulate('AppendObservation', m2Input('race-first', 'observation', observation), 'reviewer');
  const second = await ledger.simulate('AppendObservation', m2Input('race-second', 'observation', observation), 'reviewer');
  assert.equal(ledger.commit(first), true);
  assert.equal(ledger.commit(second), false);
  await m2Reject(ledger, 'AppendObservation', m2Input('race-second', 'observation', observation), 'reviewer', 'DUPLICATE_ATTEMPT');
});

// Release 0.3.1: profile, reference, chronology, and recovery regressions.
for (const [name, mutate] of [
  ['missing admission', input => { input.config.profileRefs = model.getSupportedProfiles().slice(1).map(p => p.ref); }],
  ['altered profile digest', input => { input.config.profileRefs[1].sha256 = '0'.repeat(64); }],
  ['unsupported profile version', input => { input.config.profileRefs[1].version = 99; }],
  ['unbundled profile', input => { input.config.profileRefs.push({ profileKind: 'POLICY', profileID: 'other', version: 1, sha256: DIGEST_A }); }],
]) {
  test(`M2 rejects case configuration with ${name}`, async () => {
    const ledger = new LocalLedger(); const input = initialization();
    input.config.profileRefs = model.getSupportedProfiles().map(p => p.ref); mutate(input);
    await m2Reject(ledger, 'InitializeCase', input, 'oversight', 'POLICY_NOT_ALLOWED');
  });
}

test('M2 profile definitions and hashes agree with the packaged configuration', () => {
  const definitions = require('../chaincode/profiles.json');
  const profiles = model.getSupportedProfiles();
  for (const [index, key] of ['admission', 'reviewPolicy', 'verifierSpec'].entries()) {
    assert.equal(profiles[index].ref.version, 5);
    assert.deepEqual(profiles[index].definition, definitions[key]);
    const independentHash = createHash('sha256').update(model.canonicalJson(definitions[key]), 'utf8').digest('hex');
    assert.equal(profiles[index].ref.sha256, independentHash);
  }
});

test('M2 accepts explicit registered scope roots and preserves source versions', async () => {
  const { ledger, review, chain } = await m2Setup();
  review.scope.extraRoots = [chain.art.ref, chain.inc.ref, chain.art.ref];
  const receipt = await ledger.submit('OpenReview', m2Input('extra-context', 'review', review), 'oversight');
  const stored = await ledger.query('GetRecord', { caseID: CASE, selector: { type: 'RECORD', recordID: receipt.resultRef.recordID } });
  assert.deepEqual(stored.body.scope.extraRoots, model.sortMaterialRefs([chain.art.ref, chain.inc.ref], CASE));
});

for (const [name, mutate, code] of [
  ['wrong output size', r => { r.checkPlan[0].expectedOutputs[0].byteLength += 1; }, 'CHECK_PLAN_MISMATCH'],
  ['wrong output media type', r => { r.checkPlan[0].expectedOutputs[0].mediaType = 'text/plain'; }, 'CHECK_PLAN_MISMATCH'],
  ['wrong output slot', r => { r.checkPlan[0].expectedOutputs[0].slotID = 'other'; }, 'CHECK_PLAN_MISMATCH'],
  ['wrong process commitment', r => { r.checkPlan[0].processRef.commitment = '0'.repeat(64); }, 'INVALID_REFERENCE'],
  ['wrong extra-root commitment', r => { r.scope.extraRoots = [{ ...r.targetRef, commitment: '0'.repeat(64) }]; }, 'INVALID_REFERENCE'],
  ['duplicate check identifier', r => { r.checkPlan.push(clone(r.checkPlan[0])); }, 'DUPLICATE_ID'],
  ['foreign case process', r => { r.checkPlan[0].processRef.caseID = 'other-case'; }, 'CASE_MISMATCH'],
  ['foreign case check input', r => { r.checkPlan[0].inputBindings[0].sourceRef.caseID = 'other-case'; }, 'CASE_MISMATCH'],
  ['unknown comparator', r => { r.checkPlan[0].comparator = 'ALWAYS_MATCH'; }, 'SCHEMA_ERROR'],
]) {
  test(`M2 rejects request with ${name}`, async () => {
    const { ledger, review } = await m2Setup(); mutate(review);
    await m2Reject(ledger, 'OpenReview', m2Input('bad-ref-request', 'review', review), 'oversight', code);
  });
}

test('M2 rejects artifact targets and non-request predecessors', async () => {
  const { ledger, review, chain } = await m2Setup();
  review.targetRef = chain.art.ref;
  await m2Reject(ledger, 'OpenReview', m2Input('bad-target', 'review', review), 'oversight', 'INVALID_REFERENCE');
  review.targetRef = (await add(ledger, finding(chain.analysis.ref, 'another-finding'))).ref;
  review.predecessorRequestRef = model.recordRef(chain.exam.envelope);
  await m2Reject(ledger, 'OpenReview', m2Input('bad-predecessor', 'review', review), 'oversight', 'SCHEMA_ERROR');
});

test('M2 accepts a request revision only through a committed predecessor reference', async () => {
  const { ledger, request, review } = await m2Ready();
  review.predecessorRequestRef = request.resultRef;
  const result = await ledger.submit('OpenReview', m2Input('review-revision', 'review', review), 'oversight');
  const stored = await ledger.query('GetRecord', { caseID: CASE, selector: { type: 'RECORD', recordID: result.resultRef.recordID } });
  assert.deepEqual(stored.body.predecessorRequestRef, request.resultRef);
  review.predecessorRequestRef = { ...request.resultRef, recordID: 'missing' };
  await m2Reject(ledger, 'OpenReview', m2Input('bad-predecessor', 'review', review), 'oversight', 'INVALID_REFERENCE');
});

test('M2 accepts declared unknown TOOL environment without asserting rerun readiness', async () => {
  const { ledger, chain, target } = await m2Setup();
  const payload = tool(chain.art.ref, 'uncertain-tool');
  payload.material.data.environment = UNKNOWN('Execution environment was not recorded');
  payload.material.data.methodSpec.executableDigest = UNKNOWN('Binary not supplied');
  const process = await add(ledger, payload);
  const review = m2Review(target, process);
  review.scope.extraRoots = [process.ref];
  const request = await ledger.submit('OpenReview', m2Input('uncertain-review', 'review', review), 'oversight');
  assert.equal(request.resultRef.kind, 'REVIEW_REQUEST');
});

test('M2 package registration retry returns one receipt and does not add history', async () => {
  const { ledger, pkg, packageInput } = await m2Ready(); const before = ledger.snapshot();
  assert.deepEqual(await ledger.submit('RegisterPackage', packageInput, 'investigator'), pkg);
  assert.deepEqual(ledger.snapshot(), before);
  packageInput.package.manifestHash = '0'.repeat(64);
  await m2Reject(ledger, 'RegisterPackage', packageInput, 'investigator', 'IDEMPOTENCY_CONFLICT');
});

test('M2 designated reviewer may register a package without claiming exporter identity', async () => {
  const { ledger, request } = await m2Ready();
  const receipt = await ledger.submit('RegisterPackage', m2Input('reviewer-package', 'package', {
    requestRef: request.resultRef, manifestHash: DIGEST_A, formatVersion: 'LWFA_PACKAGE_2',
    declaredExporter: VALUE('Unverified external source'),
  }), 'reviewer');
  const stored = await ledger.query('GetRecord', { caseID: CASE, selector: { type: 'RECORD', recordID: receipt.resultRef.recordID } });
  assert.deepEqual(stored.actor, ACTORS.reviewer);
  assert.equal(stored.body.declaredExporter.value, 'Unverified external source');
});

test('M2 rejects package records registered by acquisition or oversight roles', async () => {
  const { ledger, packageInput } = await m2Ready();
  for (const actor of ['collector', 'oversight']) {
    await m2Reject(ledger, 'RegisterPackage', { ...packageInput, operationID: `wrong-${actor}`, recordID: `wrong-${actor}` }, actor, 'UNAUTHORIZED');
  }
});

test('M2 rejects a package bound to a different request even with the same manifest digest', async () => {
  const { ledger, review, observation } = await m2Ready();
  const second = await ledger.submit('OpenReview', m2Input('other-review', 'review', review), 'oversight');
  observation.intendedRequestRef = second.resultRef;
  await m2Reject(ledger, 'AppendObservation', m2Input('cross-review-observation', 'observation', observation), 'reviewer', 'INVALID_REFERENCE');
});

for (const [name, mutate] of [
  ['another channel', o => { o.checkpointHistory.channelID = 'other-channel'; }],
  ['basis block itself', o => { o.checkpointHistory.blockNumber = '10'; }],
  ['a block before basis', o => { o.checkpointHistory.blockNumber = '9'; }],
]) {
  test(`M2 rejects observation history at ${name}`, async () => {
    const { ledger, observation } = await m2Ready(); mutate(observation);
    await m2Reject(ledger, 'AppendObservation', m2Input('invalid-history', 'observation', observation), 'reviewer', 'CHECKPOINT_MISMATCH');
  });
}

test('Rejected input still requires the actual transaction channel', async () => {
  const { ledger, request } = await m2Ready(); const observed = rejectedObservation(request.resultRef);
  observed.checkpointHistory.channelID = 'wrong-channel';
  await m2Reject(ledger, 'AppendObservation', m2Input('rejected-wrong-history', 'observation', observed), 'reviewer', 'CHECKPOINT_MISMATCH');
});

for (const [label,mutate] of [
  ['future basis', r=>{r.checkpointBasis.blockNumber='999999';}],
  ['foreign basis channel', r=>{r.checkpointBasis.channelID='foreign-channel';}],
]) test('v0.5.1 records rejection of committed request with '+label, async()=>{
  const {ledger,review}=await m2Setup();mutate(review);
  const req=await ledger.submit('OpenReview',m2Input('bad-request','review',review),'oversight');
  const ob=rejectedObservation(req.resultRef);
  const receipt=await ledger.submit('AppendObservation',m2Input('bad-request-rejection','observation',ob),'reviewer');
  const stored=await ledger.query('GetRecord',{caseID:CASE,selector:{type:'RECORD',recordID:receipt.resultRef.recordID}});
  assert.equal(stored.body.mode,'REJECTED_INPUT');
  await m2Reject(ledger,'AppendObservation',m2Input('outsider-rejection','observation',{...ob,attemptID:'other'}),'investigator','UNAUTHORIZED');
  const checks={...ob,mode:'CHECKS',packageRef:{caseID:CASE,recordID:'unused',kind:'PACKAGE_RECORD',commitment:DIGEST_A},
    manifestHash:DIGEST_A,binding:'MATCH',context:'NOT_ASSESSABLE',materialResults:[],
    checkResults:[{checkID:'rerun-1',status:'NOT_RUN',reason:'Bad basis'}]};
  for(const key of ['receivedDigest','digestKind','failureCodes','declaredMetadata'])delete checks[key];
  assert.throws(()=>model.validateObservationBinding(checks,review,CASE),e=>e.code==='CHECKPOINT_MISMATCH');
});

test('M2 uses exact uint64 decimal chronology without losing precision', () => {
  const request = m2Review({ ref: { caseID: CASE, objectID: 'f', version: 1, commitment: DIGEST_A } },
    { ref: { caseID: CASE, objectID: 'e', version: 1, commitment: DIGEST_B }, envelope: { body: { data: {
      inputBindings: [{ inputType: 'BLOB', inputID: 'in', sourceRef: { caseID: CASE, objectID: 'a', version: 1, commitment: DIGEST_A }, slotID: 'log', sha256: DIGEST_A }],
      outputs: [{ slotID: 'out', sha256: DIGEST_B, byteLength: 1, mediaType: 'application/json' }], environment: VALUE({ runtime: 'test' }),
    } } } });
  request.checkpointBasis.blockNumber = '9007199254740992';
  const observed = rejectedObservation({ caseID: CASE, recordID: 'req', kind: 'REVIEW_REQUEST', commitment: DIGEST_A });
  observed.checkpointHistory.blockNumber = '9007199254740993';
  assert.equal(model.validateObservationBinding(observed, request, CASE).checkpointHistory.blockNumber, '9007199254740993');
});

for (const status of ['HASH_MATCH', 'HASH_MISMATCH', 'NOT_OBTAINED', 'NOT_CHECKED']) {
  test(`M2 accepts ${status} only as an attributed result for a registered descriptor`, async () => {
    const { ledger, observation, chain } = await m2Ready();
    observation.materialResults = [{ blobRef: { ownerVersionRef: chain.art.ref, slotID: 'log', sha256: DIGEST_A },
      status, reason: 'Outcome declared by reviewer; no byte verification in chaincode' }];
    const result = await ledger.submit('AppendObservation', m2Input('material-status', 'observation', observation), 'reviewer');
    assert.equal(result.resultRef.kind, 'OBSERVATION');
  });
}

test('M2 accepts blob references to committed process outputs and report documents', async () => {
  const { ledger, observation, chain, target } = await m2Ready();
  const rep = await add(ledger, report(target.ref));
  observation.materialResults = [
    { blobRef: { ownerVersionRef: chain.exam.ref, slotID: 'parsed', sha256: DIGEST_B }, status: 'NOT_CHECKED', reason: 'Deferred' },
    { blobRef: { ownerVersionRef: rep.ref, slotID: 'report-doc', sha256: DIGEST_A }, status: 'NOT_OBTAINED', reason: 'Not supplied' },
  ];
  await ledger.submit('AppendObservation', m2Input('output-descriptors', 'observation', observation), 'reviewer');
});

test('M2 rejects a different digest even if the requested result is HASH_MISMATCH', async () => {
  const { ledger, observation, chain } = await m2Ready();
  observation.materialResults = [{ blobRef: { ownerVersionRef: chain.art.ref, slotID: 'log', sha256: DIGEST_B },
    status: 'HASH_MISMATCH', reason: 'BlobRef must identify the original commitment, not replacement bytes' }];
  await m2Reject(ledger, 'AppendObservation', m2Input('wrong-descriptor', 'observation', observation), 'reviewer', 'SLOT_MISMATCH');
});

test('M2 rejection does not reserve attempt, operation, or observation identifiers', async () => {
  const { ledger, observation } = await m2Ready();
  const payload = m2Input('repairable', 'observation', observation);
  payload.observation.checkResults = [];
  await m2Reject(ledger, 'AppendObservation', payload, 'reviewer', 'CHECK_PLAN_MISMATCH');
  payload.observation.checkResults = clone(observation.checkResults);
  const receipt = await ledger.submit('AppendObservation', payload, 'reviewer');
  assert.equal(receipt.resultRef.recordID, 'repairable');
});

test('M2 canonical check result order is independent of request check order', async () => {
  const { ledger, review } = await m2Setup();
  review.checkPlan.push({ ...clone(review.checkPlan[0]), checkID: 'rerun-0' });
  const request = await ledger.submit('OpenReview', m2Input('two-checks', 'review', review), 'oversight');
  const pkg = await ledger.submit('RegisterPackage', m2Input('two-check-package', 'package', {
    requestRef: request.resultRef, manifestHash: DIGEST_B, formatVersion: 'LWFA_PACKAGE_2', declaredExporter: UNKNOWN('Not declared'),
  }), 'investigator');
  const observed = { intendedRequestRef: request.resultRef, attemptID: 'two-check-attempt', mode: 'CHECKS',
    checkpointHistory: { channelID: 'forensic-channel', blockNumber: '15', blockHeaderHash: DIGEST_A },
    limitations: [], packageRef: pkg.resultRef, manifestHash: DIGEST_B, binding: 'MATCH', context: 'UNSATISFIED',
    materialResults: [], checkResults: [
      { checkID: 'rerun-1', status: 'NOT_RUN', reason: 'Deferred' },
      { checkID: 'rerun-0', status: 'NOT_RUN', reason: 'Deferred' },
    ] };
  const receipt = await ledger.submit('AppendObservation', m2Input('two-check-observation', 'observation', observed), 'reviewer');
  const record = await ledger.query('GetRecord', { caseID: CASE, selector: { type: 'RECORD', recordID: receipt.resultRef.recordID } });
  assert.deepEqual(record.body.checkResults.map(c => c.checkID), ['rerun-0', 'rerun-1']);
});

test('M2 rejected input remains linked to the intended request, not declared metadata', async () => {
  const { ledger, request } = await m2Ready();
  const observed = rejectedObservation(request.resultRef);
  observed.declaredMetadata = { requestRef: { caseID: 'untrusted-case', recordID: 'untrusted-record' } };
  const receipt = await ledger.submit('AppendObservation', m2Input('wrong-package', 'observation', observed), 'reviewer');
  const record = await ledger.query('GetRecord', { caseID: CASE, selector: { type: 'RECORD', recordID: receipt.resultRef.recordID } });
  assert.deepEqual(record.body.intendedRequestRef, request.resultRef);
  const journal = await ledger.query('ListCaseJournal', { caseID: CASE, afterSequence: receipt.caseSeq - 1, limit: 1 });
  assert.deepEqual(journal.items[0].recordRef, receipt.resultRef);
});

test('M2 receipt recovery is read-only and preserves the original transaction identity', async () => {
  const { ledger, observation } = await m2Ready();
  const payload = m2Input('recover-observation', 'observation', observation);
  const receipt = await ledger.submit('AppendObservation', payload, 'reviewer');
  const snapshot = ledger.snapshot();
  assert.deepEqual(await ledger.query('GetRecord', { caseID: CASE, selector: {
    type: 'RECEIPT', actor: ACTORS.reviewer, operationID: payload.operationID,
  } }), receipt);
  assert.deepEqual(ledger.snapshot(), snapshot);
});

test('M2 second assigned reviewer cannot submit for another reviewer request', async () => {
  const ledger = new LocalLedger(); const initial = initialization();
  const alternate = { mspID: 'Org3MSP', clientID: 'x509::CN=SecondReviewer::CN=Org3CA' };
  initial.config.members.push({ actor: alternate, roles: ['IndependentReviewer'] });
  initial.config.reviewers.push(alternate);
  initial.config.profileRefs = model.getSupportedProfiles().map(p => p.ref);
  await ledger.submit('InitializeCase', initial, 'oversight');
  const chain = await throughAnalysis(ledger); const target = await add(ledger, finding(chain.analysis.ref));
  const req = await ledger.submit('OpenReview', m2Input('assigned-one', 'review', m2Review(target, chain.exam)), 'oversight');
  const before = ledger.snapshot();
  await assert.rejects(ledger.submit('RegisterPackage', m2Input('other-registrar', 'package', {
    requestRef: req.resultRef, manifestHash: DIGEST_A, formatVersion: 'LWFA_PACKAGE_2', declaredExporter: UNKNOWN('Unknown'),
  }), alternate, 'IndependentReviewer'), e => e.code === 'UNAUTHORIZED');
  await assert.rejects(ledger.submit('AppendObservation', m2Input('other-observer', 'observation', rejectedObservation(req.resultRef)),
    alternate, 'IndependentReviewer'), e => e.code === 'UNAUTHORIZED');
  assert.deepEqual(ledger.snapshot(), before);
});

test('M2 does not promote legacy case policy references or mutate old state on rejection', async () => {
  const ledger = new LocalLedger(); const cfg = model.validateInitializeInput(initialization()).config;
  const legacy = { profileKind: 'ADMISSION', profileID: 'alpha0', version: 1,
    sha256: 'd9c959e5966a80997f35cebe8b0435482bf797f1e652eb9c3c35beb6aba132ee' };
  cfg.profileRefs = [legacy];
  const envelope = model.commitEnvelope({ schemaVersion: '1.0', caseID: CASE, recordID: 'case-config',
    kind: 'CASE_CONFIG', actor: ACTORS.oversight, admissionPolicyRef: legacy, body: cfg });
  const ctx = ledger.begin().ctx;
  for (const [type, args] of [['case', [CASE]], ['record', [CASE, 'case-config']]]) {
    ledger.values.set(ctx.stub.createCompositeKey(`lwfa.${type}`, args), Buffer.from(model.canonicalJson(envelope)));
  }
  const before = ledger.snapshot();
  assert.deepEqual(await ledger.query('GetCase', { caseID: CASE }), envelope);
  await m2Reject(ledger, 'RegisterMaterial', incident('legacy-write'), 'investigator', 'POLICY_NOT_ALLOWED');
  assert.deepEqual(ledger.snapshot(), before);
});
