'use strict';

// Local contract integration only. This harness does NOT start peers/orderers,
// validate endorsements/certificates, or establish any live Fabric/PCC result.
// In particular, GetState reads a committed snapshot, never pending PutState.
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

module.exports = { LocalLedger, initialization, incident, artifact, tool, registration, throughAnalysis, add, finding, ACTORS, CASE, VALUE, UNKNOWN, DIGEST_A, DIGEST_B };
