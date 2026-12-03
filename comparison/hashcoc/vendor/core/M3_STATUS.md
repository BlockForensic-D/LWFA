# M3 status at source delivery

Implemented: strict issue/response/disposition schemas; membership and authority;
sequence-bound decisions; atomic heads/records/receipts; historical issue relevance;
mandatory issue/event package coverage; request-bounded review history; omission
localization; parallel-deployment workflow and regression tests.

Build validation uses SDK isolation and an in-memory transaction harness with real
Node fixture execution. These are not live Fabric or Docker outcomes. Runtime smoke
is supplied for the existing lab and must succeed there before changing the research
status to runtime-tested. Actual build test counts are in results/VALIDATION.md.

Existing four application roles remain unchanged. No extra peer/orderer, enrollment,
network reset, migration, general-purpose forensic tool runner, or Caliper workload
is included.

Attribution and boundaries:
- A response does not close a challenge.
- A disposition does not establish substantive truth or legal admissibility.
- A full package can be context-SATISFIED with an OPEN challenge.
- Relevance uses exact version references and declared chi/kappa, not semantic
  similarity, all future issues, or the existence of every real-world action.
- A node/SDK version printed by this build is not the version of a peer in the lab.
- Local concurrency tests do not establish live MVCC/crash recovery results.

Remaining research work: lab execution of this release; expanded live negative and
recovery catalogue; dataset/adapter finalization; independently authored experiment
oracle; REF-LIFECYCLE; performance harness and Caliper; controlled repeated final
runs; analysis and manuscript claims reconciliation.
