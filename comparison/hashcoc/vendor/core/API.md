# Catatan API v0.5.1

Public transaction inventory tetap sama. Semua AppendObservation memeriksa actual transaction channel. Hanya mode CHECKS yang mensyaratkan kappa lebih baru daripada chi dan pada channel chi; REJECTED_INPUT dapat merujuk request dengan chi invalid melalui checkpoint reviewer yang benar. Kebenaran header/birth diverifikasi client dari trusted peer snapshot, tidak dibuktikan kontrak melalui parameter checkpoint.

Profil alpha0/pi0-m2/nu0-m2 menjadi version 5. Manifest LWFA_PACKAGE_2 tetap memakai SHA-256 raw UTF-8 bytes. Metadata yang hilang/tidak cocok menghasilkan UNSATISFIED; byte blob yang tidak diperoleh menghasilkan NOT_OBTAINED. Paket dibatasi oleh inventaris direktori serta batas ukuran pada client/io.js.

Detail admission/struktur dasar di bawah berasal dari versi sebelumnya dan tetap berlaku sepanjang tidak diganti oleh profil version 5.

# LWFA 0.5.0 public API

All public operations receive one strict JSON string and return JSON text.
Certificate `lwfa.role`, MSP mapping and exact case membership supply identity;
identity supplied in a business payload never authorizes an operation.

Previous operations retain their names: InitializeCase, RegisterMaterial, OpenReview,
RegisterPackage, AppendObservation, GetCase, GetMaterialVersion, GetRecord,
ListCaseJournal. Current profiles are version 4 and package format LWFA_PACKAGE_2.
Earlier profiles and packages are not promoted. Historical v0.3.1 schema details in
`docs/API_v031_REFERENCE.md` are reference material, not the new admission contract.

## RecordIssue

Caller: any authenticated, assigned case member.

```json
{
  "schemaVersion": "1.0",
  "caseID": "CASE-ID",
  "operationID": "issue-op",
  "recordID": "issue-1",
  "issue": {
    "issueType": "CHALLENGE",
    "targetRef": {"caseID":"CASE-ID","objectID":"analysis","version":1,"commitment":"<actual lowercase 64-character digest>"},
    "reasonCode": "DECLARED_CONCERN",
    "rationale": "Reason for the registered concern",
    "supportRefs": [],
    "associatedRequestRef": null
  }
}
```

This is a shape example, not an executable payload; refs must be derived from actual
committed records. Types: LIMITATION, GAP, CHALLENGE. Target is an exact MaterialRef
or a RecordRef of kind REVIEW_REQUEST. RecordID identifies the issue and its head.
SupportRefs are committed same-case MaterialRefs and are normalized as a unique set.
AssociatedRequestRef is null or an exact REVIEW_REQUEST ref. A request target may
only be associated with itself. SCOPE_INADEQUATE requires a CHALLENGE on a request;
same-case supporting materials outside that request's scope are permitted.

Initial head: lastEventSeq=1, lastEventRef=issue ref, latestDispositionRef=null.
CHALLENGE status is OPEN; LIMITATION/GAP status is RECORDED.

## RespondIssue

Wrapper field: `response`.

```json
{"issueRef":"<actual ISSUE RecordRef object>","statement":"Response rationale","supportRefs":[]}
```

The displayed ref placeholder must be an object, not a string. Material target:
creator of the exact version, object owner, or assigned case lead, with a current
collector/investigator role. Request target: its creator with AssuranceReviewer role.

The contract adds `issueSeq` and `previousEventRef`. Clients must not provide them.
The returned immutable record kind is ISSUE_RESPONSE. A challenge becomes ANSWERED
only when it has no disposition. Responses after disposition extend the sequence
without cancelling that decision.

## DisposeIssue

Wrapper field: `disposition`.

```json
{"issueRef":"<actual ISSUE RecordRef object>","expectedIssueSeq":2,"disposition":"DISAGREEMENT","rationale":"Decision basis","supportRefs":[]}
```

CHALLENGE only. WITHDRAWN: original issue submitter. ADDRESSED/DISAGREEMENT:
case-assigned IndependentReviewer, not the target creator/owner. A linked request
requires its specifically designated reviewer. A new decision must match the current
head lastEventSeq. The contract adds issueSeq and previousEventRef and records an
ISSUE_DISPOSITION. A later disposition is another append-only event, not erasure.

Receipts are checked before mutable sequence checks. An unchanged committed retry
returns the original receipt even when the issue sequence has subsequently advanced.
A changed payload/operation under the same operationID is IDEMPOTENCY_CONFLICT.

## GetIssueHead

Member-protected evaluate operation, input `{caseID,issueRef}`. Returns:

```
caseID, issueRef, lastEventSeq, lastEventRef, latestDispositionRef, status
```

This is a current-state projection. Historical review reconstructs the head from
immutable events at the declared cutoff instead of reusing this current projection.
ListCaseJournal retains its maximum page size of 50; the new scenario has 32 entries.

## Package and history

LWFA_PACKAGE_2 adds mandatory `issues` and `issueEvents` arrays to the v0.4 manifest.
`issues` contains relevant issues existing at chi; `issueEvents` contains their
response/disposition events through chi. Lists are ordered by recordID.

A package missing mandatory issue records may still have binding MATCH after its
new manifest hash is registered. `assessPackage` reports context UNSATISFIED with
missing IDs/reasonPaths; missing content is not restored from ledger data.
Malformed input or nonmatching package binding raises an error and is not turned
into a successful context result. The controlled smoke records context omissions
as CHECKS/NOT_RUN and a malformed package as REJECTED_INPUT.

LWFA_HISTORY_1 is a separate derived summary through kappa: request, all its
registered packages/observations, basis issues and request-targeted/linked issues,
and all related response/disposition events. It is not put inside the fixed manifest
of its own package registration. `verifyHistorySummary` compares it to the own-peer
history and returns SATISFIED/UNSATISFIED independently of package context/rerun.

## Important error classes

UNAUTHORIZED; SELF_REVIEW_FORBIDDEN; INVALID_REFERENCE; INVALID_ISSUE_TYPE;
STALE_ISSUE_BASIS; IDEMPOTENCY_CONFLICT; DUPLICATE_ID; ISSUE_HISTORY_MISMATCH;
STATE_CORRUPT. Local/package errors are separate from transaction-admission codes.
