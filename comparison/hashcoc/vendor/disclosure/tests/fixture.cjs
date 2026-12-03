'use strict';
// In-memory fixture built on the unchanged core test harness (LocalLedger, v0.4 fixture).
const os = require('node:os');
const core = require('../lib/core');
const { fs, path, m, sha } = core.req('client/io');
const P = core.req('client/package'), I = core.req('client/issues');
const H = core.req('tests/helpers.cjs'), V = core.req('tests/v04-fixture.cjs');
const ROLE_BY_CLIENT = {
  'x509::CN=Oversight::CN=Org2CA': 'AssuranceReviewer', 'x509::CN=Lead::CN=Org1CA': 'ForensicInvestigator',
  'x509::CN=Investigator::CN=Org1CA': 'ForensicInvestigator', 'x509::CN=OtherFI::CN=Org1CA': 'ForensicInvestigator',
  'x509::CN=Collector::CN=Org1CA': 'AcquisitionOperator', 'x509::CN=Reviewer::CN=Org3CA': 'IndependentReviewer',
  'x509::CN=Outsider::CN=Org1CA': 'ForensicInvestigator' };
const JOURNAL = '\u0000lwfa.journal\u0000';

async function ready() {
  const x = await V.ready(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwfa-disclosure-'));
  const wrap = (id, field, body) => ({ schemaVersion: '1.0', caseID: H.CASE, recordID: id, operationID: id, [field]: body });
  const get = id => x.ledger.query('GetRecord', { caseID: H.CASE, selector: { type: 'RECORD', recordID: id } });
  async function put(method, id, field, body, actor = 'reviewer') {
    const r = await x.ledger.submit(method, wrap(id, field, body), actor); return get(r.resultRef.recordID);
  }
  function journal() {
    return [...x.ledger.values].filter(([k]) => k.startsWith(JOURNAL)).map(([, v]) => m.parseJson(v.toString()));
  }
  function snapshot() {
    const records = new Map(), births = new Map(); let n = 0;
    for (const [key, bytes] of x.ledger.values) {
      const e = m.parseJson(bytes.toString());
      if (key.startsWith('\u0000lwfa.record\u0000')) records.set(e.recordID, e);
      if (key.startsWith(JOURNAL)) { n = Math.max(n, e.sequence); births.set(e.recordRef.recordID, { block: String(e.sequence), index: 0, txID: e.txID }); }
    }
    return { records, births, headers: Array.from({ length: n + 1 }, (_, i) => ({ number: String(i), hash: sha(Buffer.from(`d-block-${i}`)) })) };
  }
  const checkpoint = () => { const h = snapshot().headers.at(-1); return { channelID: 'forensic-channel', blockNumber: h.number, blockHeaderHash: h.hash }; };
  // Honest creator map: the transaction creator is the actor the contract authenticated.
  const honestIdentities = () => new Map(journal().map(j => [j.txID, { status: 'DERIVED', actor: j.actor, role: ROLE_BY_CLIENT[j.actor.clientID] }]));
  const challenge = (id, targetRef, linked = null) => put('RecordIssue', id, 'issue', { issueType: 'CHALLENGE', targetRef,
    reasonCode: 'DECLARED_CONCERN', rationale: 'Registered concern for disclosure test', supportRefs: [], associatedRequestRef: linked });
  async function openReview(id, checkpointBasis, targetRef) {
    const old = snapshot().records.get('req');
    return put('OpenReview', id, 'review', { ...old.body, checkpointBasis, ...(targetRef ? { targetRef } : {}) }, 'oversight');
  }
  // Builds a package exactly as the core exporter does and runs the unchanged core verifier.
  async function packageAndVerify(request, pkgID) {
    const s = snapshot(), materials = P.closure(I.at(s, request.body.checkpointBasis), request.body), ctx = I.basisContext(s, request, materials);
    const files = new Map(), tools = new Map();
    for (const [name, bytes] of [['input', V.input], ['expected', V.expected], ['tool', V.tool]]) fs.writeFileSync(path.join(dir, name), bytes);
    for (const item of P.blobItems(materials)) files.set(P.blobKey(item.blobRef), path.join(dir, item.descriptor.slotID === 'log' ? 'input' : 'expected'));
    tools.set(P.rkey(x.exam.ref), path.join(dir, 'tool'));
    const pkgDir = path.join(dir, pkgID); P.buildPackage(pkgDir, request, s.records.get('case-config'), materials, files, tools, ctx);
    const pkg = await put('RegisterPackage', pkgID, 'package', { requestRef: m.recordRef(request),
      manifestHash: sha(fs.readFileSync(path.join(pkgDir, 'manifest.json'))), formatVersion: 'LWFA_PACKAGE_2', declaredExporter: H.VALUE('test') }, 'investigator');
    return { pkg, ctx, result: P.verifyPackage(pkgDir, request, pkg, snapshot(), checkpoint()) };
  }
  // Simulates colluding endorsers: a committed record that never passed LWFAContract checks.
  function inject(kind, recordID, actor, body, txID) {
    const env = m.commitEnvelope({ schemaVersion: '1.0', caseID: H.CASE, recordID, kind, actor, admissionPolicyRef: m.getAdmissionProfile().ref, body });
    const seq = Math.max(...journal().map(j => j.sequence)) + 1;
    x.ledger.values.set(`\u0000lwfa.record\u0000${H.CASE}\u0000${recordID}\u0000`, Buffer.from(m.canonicalJson(env)));
    x.ledger.values.set(`${JOURNAL}${H.CASE}\u0000${String(seq).padStart(10, '0')}\u0000`, Buffer.from(m.canonicalJson({ caseID: H.CASE, sequence: seq,
      actor, operationID: recordID, operationName: 'Forged', recordRef: m.recordRef(env), txID })));
    return env;
  }
  return { ...x, H, m, I, P, put, get, snapshot, checkpoint, honestIdentities, challenge, openReview, packageAndVerify, inject,
    cleanup: () => { x.cleanup(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
module.exports = { ready };
