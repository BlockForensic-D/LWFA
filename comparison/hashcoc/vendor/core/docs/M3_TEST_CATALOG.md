# M3 acceptance catalogue

Status at source delivery: code and local regression available. All live claims
remain pending lab run-all output. `M3_ACCEPTANCE.json` is a manually specified
smoke oracle fixed before that run, not the final independent research oracle.

| Requirement | Local test group | Live smoke |
|---|---|---|
| Member-attributed issue types; exact committed refs | m3-contract | Valid issue types; absent target and duplicate ID rejection |
| Response authority and no automatic closure | m3-contract | Scope request creator responds; wrong responder rejected |
| Disposition authority and no self judgment | m3-contract | Unauthorized judgment/withdrawal and nonchallenge rejected |
| Fresh expectedIssueSeq | m3-contract | Stale sequence rejected after a second response |
| Retry after head advance | m3-contract, m3-orchestration | Recover disposition receipt after later response |
| Atomic concurrent events | m3-contract | Not claimed: live controlled race test remains separate |
| Relevant issues at chi, shared ancestor and exact version | m3-package | Shared source retained; Analysis:v1 issue excluded from v2 |
| Scope challenge using outside-scope same-case support | m3-contract, m3-package | Scope challenge and explicit successor request |
| Complete context with open challenge | m3-package | SATISFIED plus actual rerun MATCH |
| Consistent omission after new package registration | m3-package | MATCH binding, UNSATISFIED context, missing ID, NOT_RUN |
| Missing bytes distinct from missing metadata | m3-package | Covered locally; separate byte-loss runtime variation remains |
| Full selected history including rejected input | m3-package | Registered malformed-input attempt included |
| Missing registered attempts/events | m3-package | Three separate summary omissions localized |
| Current projection versus historical projection | m3-package, m3-contract | Reconstructed issue head equals ledger head at matching cutoff |
| Valid-transaction-only M3 replay | m3-history | Existing own-peer replay used; deliberately INVALID raw block injection remains separate |
| Orchestration and stable retry | m3-orchestration | Entry point supports rerunning identical plan/outbox |

Seven live negative controls are proposal evaluations only and are not broadcast.
Three history-omission controls run in the verifier, not as new ledger mutations.
A new valid PACKAGE_RECORD for an incomplete manifest is intentionally permitted;
the subsequent context check must expose the omission.

The M2 regression remains separate: one synthetic scenario, two controlled output
versions, 17 business records, MATCH/MISMATCH and ten negative proposals.

TC04/TC07/TC08/TC09 gain M3 evidence from this release. TC10 local race tests do not
complete live fault-injection/recovery evaluation. Final dataset, REF-LIFECYCLE,
Caliper, repeated measurement and manuscript-level assertions remain pending.
