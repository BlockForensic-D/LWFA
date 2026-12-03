# v0.5.1 — koreksi audit 16 September 2026

Namespace baru lwfaContractV051, profil version 5. Perbaikan: actual-channel observation binding; rejected input terhadap bad chi; diagnosis metadata wajib; export descriptor tanpa byte yang tidak tersedia; strict package inventory dan batas ukuran; raw-byte manifest policy; driver runtime audit tersendiri. Tidak mengubah record atau hasil v0.5.0.

Validasi versi ini: lihat ../VALIDATION.md. Entri lama berikut merupakan riwayat rilis sebelumnya.

# 0.5.0 — M3 integrated source release

- Added RecordIssue, RespondIssue, DisposeIssue and GetIssueHead with exact
  case-bound references, target-derived authority and fresh disposition basis.
- Added immutable issue event chains and current/historical head projections.
- Added mandatory issue/event package context, separate bounded history summary,
  consistent omission localization and explicit no-backfill behavior.
- Added M3 schemas to the profile; alpha0/pi0-m2/nu0-m2 version 4; package format 2.
- Preserved state.js, index.js, runner.js and auth-count.js unchanged from v0.4.
- Added local contract, package, protobuf replay and end-to-end orchestration tests.
- Added parallel V05 deployment with prior-journal preservation and predeclared
  controlled smoke assertions. No network reset, key re-enrollment or migration.
- Native SDK/Docker/live Fabric outcomes are pending the lab script; local tests
  are explicitly SDK-isolated and not substituted for platform testing.

## Prior release history

# Changelog

## 0.4.0 — controlled rerun candidate

Derived from the supplied cumulative 0.3.1 archive; no legacy source is rewritten
by the provided deployment flow.

- `model.js`: executed procedure result/evidence schemas, cross-field consistency,
  comparison result coverage, UTC execution metadata, and exact requested basis checks.
- `LWFAContract.js`: executed observations resolve the sealed PROCESS and bind tool,
  parameters, environment, inputs, expected outputs, and comparator before staging.
- `state.js` and `index.js`: preserved; five mutations/four queries retained.
- All three assurance profiles advance to v3. Alpha changes too: observation admission
  now accepts new evidence-bearing outcomes. Material envelope format and hash domain remain v1.
- New client, peer historical reader, package verifier/exporter, runner, synthetic parser,
  complete terminal workflow, regression tests, and explicit test-boundary documentation.
- Existing role/MSP mapping matches the four enrolled identities. No CA/network provisioning.
- SDK versions remain fabric-contract-api 2.5.8 and fabric-shim 2.5.8.
- Host orchestration package requires Node >=20.19. Chaincode and native-SDK test stage require Node 22.
- Default installation is **parallel**, not an automatic upgrade of lwfaContract.
  New name lwfaContractV04/version 0.4.0/sequence 1; fresh LWFA-RERUN-001 case.

### Compatibility

Profile v2 requests are not silently promoted to v3. Old observations retain their
original NOT_RUN meaning. A same-name upgrade would require separate deployed-package,
legacy-read, governance/approval, and fresh-case checks; it is not executed by this package.

### Tests

The prior local test suite is retained, with the profile-version assertion updated
from v2 to v3. New tests cover evidence admission, canonical comparison, real local
fixture execution, errors, metadata omissions, file safety, binary block replay,
and offline orchestration/retry. Local test success is not a live network result.
