# LWFA: lifecycle-wide forensic assurance

Research implementation and evaluation artifacts for LWFA on Hyperledger Fabric.
The repository includes chaincode, verifiers, the Hash-CoC reference comparator,
the original evaluation harness, and the Storm-0558 extension.

| Directory | Contents |
|---|---|
| `chaincode/` | LWFA contract, record model, authorization policy, and dependency locks |
| `verifier/` | Package and disclosure verification modules |
| `comparison/hashcoc/` | Frozen Hash-CoC reference implementation |
| `evaluation/` | Original harness, registry, expected outcomes, and required helper modules |
| `evaluation/storm0558/` | Frozen Storm-0558 protocol and runtime matching the recorded Fabric run |
| `evaluation/reporting/` | Report audit, scope-separated comparison, statistics, and plot scripts |
| `results/` | Recorded results, raw profile reports, timing samples, plot inputs, and Storm evidence export |
| `reproducibility/` | Source inventory, external input references, and packaging verification |
| `docs/reproducibility.md` | Commands, requirements, and evidence boundaries |

## Reproduction

The [reproducibility guide](docs/reproducibility.md) distinguishes three operations:
regenerating summaries from recorded data, executing offline checks, and executing
new Fabric transactions. Report regeneration does not require a running network.

The original study uses 18 scenario families and 37 assessments. Storm-0558 adds
74 expected-outcome checks based on a public incident reconstruction. These are
controlled conformance evaluations with authored scenarios and expectations;
they are not 37 or 74 independently observed incidents. Cross-checking the same
expectations with a second implementation is not independent scenario validation.

Package-context omissions and disclosure omissions are reported separately.
HB and T2 are marked N/E for disclosure checks outside their evaluated scope.
Recorded raw outputs are retained unchanged.

Verifier execution times are not end-to-end deployment latency or throughput.
The tested deployment uses logical roles on one host. Byzantine-failure injection
was not performed. Identity, endorsement metadata, and the reference peer remain
within the stated trust assumptions.

## Artifact status

The Storm export supports report and commitment auditing. It does not contain
the original snapshot block files or package blobs needed for full native replay
of the recorded Fabric run. Local runtime checks are available separately.
Large historical replay inputs are referenced in `reproducibility/external-inputs.json`.

This snapshot is prepared from commit
`344ff9ed26269a461f615381ab7afc54cb165925` and verified source archives.
The final uploaded commit and archival release must be pinned in the manuscript
after publication of the repository update. No release tag is asserted here.
