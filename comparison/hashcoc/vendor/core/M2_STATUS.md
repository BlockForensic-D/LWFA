# M2 preservation in 0.5.0

The v0.4 runner and auth-count fixture are unchanged. The new parallel namespace
uses current version-4 profiles and LWFA_PACKAGE_2 manifests, including empty issue
arrays for the issue-free M2 regression. The separate M2 runtime regression retains
17 business mutations and MATCH/MISMATCH outcomes under two controlled versions.

Original lwfaContract/LWFA-SMOKE-001 and lwfaContractV04/LWFA-RERUN-001 are read-only
baseline comparisons in run-all.sh and are not upgraded or migrated. The baseline
journal sizes are checked as 10 and 17, and exact before/after journals are compared.

No v0.5 native SDK, Docker or live Fabric execution is claimed at source delivery.
