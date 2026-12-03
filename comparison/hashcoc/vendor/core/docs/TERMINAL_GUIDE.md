# Terminal guide

Primary entry point: `bash scripts/run-all.sh` from the extracted lwfa-v0.5.0 folder.
The complete one-copy extraction command is in README.md.

No edits to registerEnroll.sh, network.sh, existing chaincode folders, or baseline
case records are required. The network must already be running.

Stages: baseline archive audit; actual environment capture; source backup; pinned
native dependency install/test/SDK metadata in Node22; baseline journal capture;
parallel deployment; M2 runtime regression; M3 runtime smoke; baseline comparison;
archive/checksum creation.

Logs stop on a failing stage and preserve output. Resume the same entry point after
the failure is understood. Do not modify outbox/plan files merely to pass a check.

Acceptance file: results/runtime-acceptance.json. Expected two new cases: 17 M2
regression records and 32 M3 records. Failure/retry attempts and local history
comparison variants are not counted as additional valid business mutations.

The existing runtime image tag is resolved to its local image ID. A missing image
or failed registry access for npm installation must be resolved as an environment
issue; no registry/engine update is automatically performed.
