'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const D = require('../lib/disclosure');
const F = require('./fixture.cjs');

async function withFixture(fn) { const x = await F.ready(); try { await fn(x); } finally { x.cleanup(); } }
const flags = r => r.flags;

test('control: fresh chi puts a prior challenge inside the package; no post-basis flags', () => withFixture(async x => {
  const ch = await x.challenge('ch-before', x.exam.ref);
  const request = await x.openReview('req-fresh', x.checkpoint());
  const { ctx, result } = await x.packageAndVerify(request, 'pkg-fresh');
  assert.equal(result.context, 'SATISFIED');
  assert.ok(ctx.issues.some(i => i.recordID === ch.recordID));
  const r = D.assess({ snapshot: x.snapshot(), request, historyCheckpoint: x.checkpoint(), identities: x.honestIdentities() });
  assert.deepEqual(r.postBasisIssues, []);
  assert.deepEqual(flags(r), []);
  assert.equal(r.creatorBinding.status, 'BOUND');
  assert.equal(r.authority.status, 'CONSISTENT');
}));

test('SR-13 basis lag: core stays SATISFIED; disclosure reports the challenge excluded by chi', () => withFixture(async x => {
  const chiOld = x.checkpoint();
  const ch = await x.challenge('ch-late', x.exam.ref);
  const request = await x.openReview('req-lag', chiOld);
  const { ctx, result } = await x.packageAndVerify(request, 'pkg-lag');
  assert.equal(result.context, 'SATISFIED', 'documents unchanged core behaviour');
  assert.ok(!ctx.issues.some(i => i.recordID === ch.recordID));
  assert.ok(!result.reviewHistory.entries.some(e => e.record.recordID === ch.recordID));
  const r = D.assess({ snapshot: x.snapshot(), request, historyCheckpoint: x.checkpoint(), identities: x.honestIdentities() });
  assert.deepEqual(flags(r), ['POST_BASIS_ISSUE_BEFORE_REQUEST', 'UNRESOLVED_CHALLENGE_EXCLUDED_BY_CHI']);
  assert.equal(r.postBasisIssues[0].issueRef.recordID, ch.recordID);
  assert.equal(r.postBasisIssues[0].timing, 'AFTER_CHI_BEFORE_REQUEST');
  assert.equal(r.basisLag.caseRecordsBetweenChiAndRequest, 1);
  assert.equal(r.authority.status, 'CONSISTENT');
}));

test('post-request basis issue: unlinked is flagged, linked is listed without the flag', () => withFixture(async x => {
  const request = await x.openReview('req-now', x.checkpoint());
  await x.packageAndVerify(request, 'pkg-now');
  await x.challenge('ch-unlinked', x.exam.ref);
  let r = D.assess({ snapshot: x.snapshot(), request, historyCheckpoint: x.checkpoint(), identities: x.honestIdentities() });
  assert.deepEqual(flags(r), ['POST_REQUEST_BASIS_ISSUE_UNLINKED']);
  await x.challenge('ch-linked', x.exam.ref, x.m.recordRef(request));
  r = D.assess({ snapshot: x.snapshot(), request, historyCheckpoint: x.checkpoint(), identities: x.honestIdentities() });
  const linked = r.postBasisIssues.find(i => i.issueRef.recordID === 'ch-linked');
  assert.equal(linked.linkedToRequest, true);
  assert.deepEqual(flags(r), ['POST_REQUEST_BASIS_ISSUE_UNLINKED'], 'only the unlinked issue drives the flag');
}));

async function reviseFinding(x) {
  const v1Ref = x.snapshot().records.get('req').body.targetRef;
  const v1 = x.snapshot().records.get(`record-${v1Ref.objectID}`);
  const rev = x.H.finding(x.exam.ref, v1Ref.objectID);
  rev.operationID = 'register-finding-v2'; rev.recordID = 'record-finding-v2';
  rev.material.predecessorRef = v1Ref; rev.material.data = JSON.parse(JSON.stringify(v1.body.data));
  return { v1Ref, v2: await x.H.add(x.ledger, rev) };
}

test('SR-14 revision laundering: open challenge on v1 disclosed when unchanged v2 is reviewed', () => withFixture(async x => {
  const v1Ref = x.snapshot().records.get('req').body.targetRef;
  const ch = await x.challenge('ch-v1', v1Ref);
  const { v2 } = await reviseFinding(x);
  const request = await x.openReview('req-v2', x.checkpoint(), v2.ref);
  const { result } = await x.packageAndVerify(request, 'pkg-v2');
  assert.equal(result.context, 'SATISFIED', 'documents unchanged core behaviour');
  const r = D.assess({ snapshot: x.snapshot(), request, historyCheckpoint: x.checkpoint(), identities: x.honestIdentities() });
  assert.deepEqual(flags(r), ['UNRESOLVED_PREDECESSOR_CHALLENGE']);
  assert.equal(r.predecessorIssues[0].issueRef.recordID, ch.recordID);
  assert.equal(r.predecessorIssues[0].statusAtKappa, 'OPEN');
}));

test('SR-14 control: a predecessor challenge disposed by the reviewer is listed but not flagged', () => withFixture(async x => {
  const v1Ref = x.snapshot().records.get('req').body.targetRef;
  const ch = await x.challenge('ch-v1', v1Ref, null);
  await x.put('RespondIssue', 'resp-v1', 'response', { issueRef: x.m.recordRef(ch), statement: 'Wording narrowed in v2', supportRefs: [] }, 'investigator');
  await x.put('DisposeIssue', 'disp-v1', 'disposition', { issueRef: x.m.recordRef(ch), expectedIssueSeq: 2, disposition: 'ADDRESSED',
    rationale: 'Addressed by revision', supportRefs: [] }, 'reviewer');
  const { v2 } = await reviseFinding(x);
  const request = await x.openReview('req-v2', x.checkpoint(), v2.ref);
  await x.packageAndVerify(request, 'pkg-v2');
  const r = D.assess({ snapshot: x.snapshot(), request, historyCheckpoint: x.checkpoint(), identities: x.honestIdentities() });
  assert.deepEqual(flags(r), []);
  assert.equal(r.predecessorIssues[0].statusAtKappa, 'ADDRESSED');
  assert.equal(r.authority.status, 'CONSISTENT');
}));

async function forgedScenario(x) {
  const ch = await x.challenge('ch-basis', x.exam.ref);
  const request = await x.openReview('req-f', x.checkpoint());
  await x.packageAndVerify(request, 'pkg-f');
  const body = { issueRef: x.m.recordRef(ch), expectedIssueSeq: 1, disposition: 'ADDRESSED', rationale: 'Forged closure',
    supportRefs: [], issueSeq: 2, previousEventRef: x.m.recordRef(ch) };
  return { ch, request, body };
}

test('SR-15a colluding endorsers: disposition claims the reviewer but was submitted by the investigator', () => withFixture(async x => {
  const { request, body } = await forgedScenario(x);
  x.inject('ISSUE_DISPOSITION', 'forged-disp', x.H.ACTORS.reviewer, body, 'forged-tx');
  const ids = x.honestIdentities();
  ids.set('forged-tx', { status: 'DERIVED', actor: x.H.ACTORS.investigator, role: 'ForensicInvestigator' });
  const r = D.assess({ snapshot: x.snapshot(), request, historyCheckpoint: x.checkpoint(), identities: ids });
  assert.equal(r.creatorBinding.status, 'MISMATCH');
  assert.equal(r.creatorBinding.records.find(v => v.recordID === 'forged-disp').status, 'ACTOR_CREATOR_MISMATCH');
  assert.ok(r.flags.includes('ACTOR_CREATOR_MISMATCH'));
  // The unchanged core history summary accepts the forged event as a valid disposition:
  const s = x.snapshot(), mats = x.P.closure(x.I.at(s, request.body.checkpointBasis), request.body);
  const h = x.I.historySummary(s, request, x.checkpoint(), mats);
  assert.equal(h.issueHeads.find(v => v.issueRef.recordID === 'ch-basis').status, 'ADDRESSED');
}));

test('SR-15b colluding endorsers: self-disposition by the target author is an authority violation', () => withFixture(async x => {
  const { request, body } = await forgedScenario(x);
  x.inject('ISSUE_DISPOSITION', 'forged-self', x.H.ACTORS.investigator, body, 'forged-tx');
  const ids = x.honestIdentities();
  ids.set('forged-tx', { status: 'DERIVED', actor: x.H.ACTORS.investigator, role: 'ForensicInvestigator' });
  const r = D.assess({ snapshot: x.snapshot(), request, historyCheckpoint: x.checkpoint(), identities: ids });
  assert.equal(r.creatorBinding.status, 'BOUND', 'actor honestly names the real submitter');
  const rules = r.authority.violations.filter(v => v.recordID === 'forged-self').map(v => v.rule).sort();
  assert.deepEqual(rules, ['DISPOSITION_REQUIRES_ASSIGNED_INDEPENDENT_REVIEWER', 'SELF_REVIEW_TARGET_AUTHOR', 'SELF_REVIEW_TARGET_OWNER']);
  assert.ok(r.flags.includes('AUTHORITY_VIOLATION'));
}));

test('without block identities: both identity and authority remain NOT_EVALUATED', () => withFixture(async x => {
  const request = await x.openReview('req-noid', x.checkpoint());
  await x.packageAndVerify(request, 'pkg-noid');
  const r = D.assess({ snapshot: x.snapshot(), request, historyCheckpoint: x.checkpoint() });
  assert.deepEqual(flags(r), ['AUTHORITY_NOT_EVALUATED', 'CREATOR_BINDING_NOT_EVALUATED']);
  assert.equal(r.authority.roleEvidence, 'NO_CERTIFICATE_EVIDENCE');
  assert.equal(r.authority.status, 'NOT_EVALUATED');
}));

test('disclosure output is deterministic for identical inputs', () => withFixture(async x => {
  const chiOld = x.checkpoint(); await x.challenge('ch-late', x.exam.ref);
  const request = await x.openReview('req-det', chiOld); await x.packageAndVerify(request, 'pkg-det');
  const run = () => JSON.stringify(D.assess({ snapshot: x.snapshot(), request, historyCheckpoint: x.checkpoint(), identities: x.honestIdentities() }));
  assert.equal(run(), run());
}));
