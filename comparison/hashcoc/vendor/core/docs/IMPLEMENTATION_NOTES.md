# M3 implementation notes

## Transaction order

Authenticate certificate/MSP role; validate shape and case membership; compute the
normalized operation hash; recover exact receipt; validate current profile and
referenced committed records; enforce target-specific authority; read issue head;
check expectedIssueSeq for disposition; allocate event sequence; stage immutable
record, projection, case journal and receipt; flush. Commit validity remains a
separate Fabric check. Existing UnitOfWork establishes MVCC reads on written keys.

## Role boundaries

Any current case member may raise an issue. Response authority is derived from
ledger target authorship/ownership or the case lead, never from a claimed role field.
Request responses belong to the request creator. Disposition requires the issue
submitter for withdrawal, or an assigned independent reviewer for adjudicative
labels; target creator/owner self-judgment is prohibited. Linked requests restrict
that reviewer to the designated actor. Actor and role are not synonyms for physical
institutional independence.

## Chi and kappa

Material obligations are the exact dependency closure of target and declared extra
roots at chi. Relevant material issues and their events at chi are mandatory package
metadata. Shared ancestors are deduplicated. An issue scoped only to Analysis:v1
is not automatically relevant to Analysis:v2, although an issue on a reused source
remains relevant.

Review-history summary at kappa includes the intended request, every registered
package and observation for it, the basis issues, issues targeting/linking that
request, and the selected issues' events through kappa. Unlinked material issues
created after chi do not silently expand the historical request. A successor request
can deliberately include a later state or expanded scope. Support for a scope
challenge may lie outside the challenged scope, within the same case.

## Projection versus records

IssueHead is mutable; ISSUE, ISSUE_RESPONSE and ISSUE_DISPOSITION are immutable.
Each event binds the prior event and the allocated issue sequence. A response can
change OPEN to ANSWERED only without a disposition. A response after disposition
extends history but retains its status. Another authorized fresh disposition can
be appended; neither the previous decision nor its rationale is deleted.

## Verification bounds

The history reader trusts transaction-validation metadata from the TLS-authenticated
Org3 peer. Data/header hash checking is not independent authentication of that
metadata or independent consensus revalidation. Rerun evidence and disposition are
attributed assertions; the ledger does not prove original execution or truth.

The current runner remains allowlisted and bounded. M3 does not relax executable,
input, output, comparator or environment binding from v0.4. JSON mismatch is not
collapsed with execution failure, missing materials or missing issue context.

## Testing

Contract tests use real LWFA methods over an explicit in-memory read-version/write
harness. Race tests are local MVCC simulations. The orchestration test runs a native
Node child process for the fixture, not a Docker container. Live run-all.sh uses
SDK identities, peers, own-peer QSCC and Docker. All test modes are separated in
validation-status metadata and documentation.

Live smoke covers sequential stale-basis rejection and exact committed retries.
Forced live concurrent proposals and crash injection are not implemented by this
smoke. They remain TC10 integration work, not inferred from local races.
