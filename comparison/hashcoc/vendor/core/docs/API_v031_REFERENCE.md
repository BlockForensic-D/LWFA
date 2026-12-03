# Referensi API LWFA v0.3.1

Kontrak `LWFAContract` menerima **satu argumen string JSON** per operasi. Field tambahan, field wajib yang hilang, dan duplicate JSON keys ditolak. Respons berupa string JSON kanonis. Empat query diberi metadata SDK `EVALUATE`; lima mutasi diberi metadata `SUBMIT`.

## 1. Sembilan operasi

Notasi `Config` dan `Material` dijelaskan di bawah; keduanya diganti objek, bukan string.

| Operasi | Payload tepat | Hasil |
|---|---|---|
| `InitializeCase` | `{schemaVersion:"1.0",caseID,operationID,recordID,config:Config}` | Receipt registrasi konfigurasi kasus. |
| `RegisterMaterial` | `{schemaVersion:"1.0",caseID,operationID,recordID,material:Material}` | Receipt material versi baru. |
| `OpenReview` | `{schemaVersion:"1.0",caseID,operationID,recordID,review:Review}` | Receipt REVIEW_REQUEST. |
| `RegisterPackage` | `{schemaVersion:"1.0",caseID,operationID,recordID,package:Package}` | Receipt PACKAGE_RECORD. |
| `AppendObservation` | `{schemaVersion:"1.0",caseID,operationID,recordID,observation:Observation}` | Receipt OBSERVATION. |
| `GetCase` | `{caseID}` | Envelope `CASE_CONFIG`. |
| `GetMaterialVersion` | `{caseID,objectID,version}` | Envelope `MATERIAL_VERSION` tertentu. |
| `GetRecord` | `{caseID,selector:{type:"RECORD",recordID}}` **atau** `{caseID,selector:{type:"RECEIPT",actor,operationID}}` | Envelope atau receipt yang dipilih. |
| `ListCaseJournal` | `{caseID,afterSequence,limit}` | `{caseID,headSequence,items,nextAfterSequence,hasMore}`. |

`afterSequence` dimulai dari `0`; `limit` antara `1–50`. Setiap item journal berisi `{caseID,sequence,actor,operationID,operationName,recordRef,txID}`. Journal adalah query state saat ini, belum merupakan bukti historis checkpoint χ/κ.

Mutasi menghasilkan receipt:

```text
{schemaVersion, caseID, actor, operationID, operationName,
 inputHash, resultRef, caseSeq, txID}
```

Respons simulasi belum membuktikan transaksi committed VALID. Sesudah memastikan commit, gunakan `resultRef.recordID` pada selector RECORD `GetRecord`. Cocokkan `caseID`, `kind`, dan `commitment` envelope dengan `resultRef`. Untuk material, `model.materialRef(envelope)` menghasilkan referensi versi yang dapat dipakai sebagai input berikutnya. Receipt tidak langsung berisi `MaterialRef`.

## 2. Identitas, konfigurasi, dan retry

Actor pelaksana **diambil dari `ctx.clientIdentity`**, bukan field client pada payload mutasi. `actor` dalam Config dan selector receipt merupakan referensi identitas, tidak memberikan kewenangan bertindak sebagai identitas tersebut.

```text
ActorRef = {mspID, clientID}
Config = {title, members:[{actor:ActorRef, roles:[Role]}],
          leadInvestigator:ActorRef, reviewers:[ActorRef], profileRefs:[ProfileRef]}
Role = AcquisitionOperator | ForensicInvestigator |
       AssuranceReviewer | IndependentReviewer
```

Anggota unik, maksimal 100; setiap anggota mempunyai role unik. Lead wajib anggota ForensicInvestigator; reviewer wajib anggota IndependentReviewer. Creator InitializeCase wajib AssuranceReviewer dan tercantum pada kasus. Kombinasi role/MSP juga harus diizinkan deployment. Setiap operasi/query memeriksa role sertifikat dan keanggotaan kasus.

CaseConfig wajib memuat `model.getAdmissionProfile().ref` (alpha0 v2). Referensi lain harus berasal dari `model.getSupportedProfiles()`. Review memerlukan pi0-m2 v2 dan nu0-m2 v2 pada allowlist kasus. Perbandingan memakai kind, ID, versi, dan digest secara utuh. Digest profil mengikat definisinya, bukan `deployment.roleMSPs`/`roleAttribute` atau konfigurasi jaringan.

Receipt dikunci oleh `(caseID, actor, operationID)`. Retry mempertahankan `operationID`, `recordID`, dan isi bisnis yang sama, termasuk predecessor. ID operasi yang sama dengan isi berbeda ditolak. Revisi merupakan operasi baru dengan ID operasi dan record baru. Nomor versi dialokasikan kontrak, tidak diberikan client. `txID` tidak menjadi input bisnis receipt.

## 3. Tipe bersama

```text
MaterialRef = {caseID, objectID, version, commitment}
RecordRef   = {caseID, recordID, kind, commitment}
ProfileRef  = {profileKind, profileID, version, sha256}
BlobDescriptor = {slotID, sha256, byteLength, mediaType}
Knowledge<T> = {status:"VALUE",value:T}
             | {status:"UNKNOWN",reason:string}
             | {status:"NOT_APPLICABLE",reason:string}
```

Digest adalah SHA-256 hex huruf kecil. ID mengikuti `[A-Za-z0-9][A-Za-z0-9._:-]{0,127}`; `clientID` mempertahankan identitas sertifikat lengkap. Versi integer `1–2147483647`; byteLength integer aman nonnegatif. String isi wajib tidak kosong dan dibatasi skema.

Waktu memakai `Knowledge<string>` dengan VALUE tepat `YYYY-MM-DDTHH:mm:ss.sssZ`, tanggal valid, atau UNKNOWN beralasan. NOT_APPLICABLE tidak diizinkan untuk waktu. Waktu yang dideklarasikan **bukan jam tepercaya** dan tidak menggantikan urutan commit.

## 4. Material dan data lifecycle

```text
Material = {objectID, materialType, predecessorRef:null|MaterialRef,
            formationContext:{purpose,declaredRecordedTime:Knowledge<time>},
            directDeps:[MaterialRef], data}
```

Envelope tersimpan menambahkan `version` pada body, lalu mengikat `{schemaVersion,caseID,recordID,kind,actor,admissionPolicyRef,body}` dengan `commitment`. `kind` material adalah `MATERIAL_VERSION`.

**CONTEXT** memakai data tepat:

```text
{subtype:"INCIDENT", reportedSource, incidentSummary, affectedAssets:[string],
 initialScope, claimedEventTime:Knowledge<time>,
 declaredRecordedTime:Knowledge<time>, gaps:[string]}
```

AffectedAssets minimal satu. DeclaredRecordedTime harus sama dengan formationContext. DirectDeps kosong.

**ARTIFACT** memakai:

```text
{incidentRef:MaterialRef, acquisitionMethod, sourceDescription,
 collectionBoundary, claimedPerformer:Knowledge<string>,
 blobDescriptor:BlobDescriptor, limitations:[string]}
```

Performer boleh UNKNOWN, tidak boleh NOT_APPLICABLE. IncidentRef harus menunjuk CONTEXT INCIDENT committed; directDeps tepat memuat referensi tersebut.

**PROCESS** memakai:

```text
{phase:"EXAMINATION"|"ANALYSIS", inputBindings:[Input], methodSpec,
 parameters:Knowledge<object>, environment:Knowledge<object>,
 outputs:[BlobDescriptor], gaps:[string]}
```

MANUAL menambahkan **field wajib** `resultSummary` tidak kosong, dengan `methodSpec={mode:"MANUAL",name,rationale}`. TOOL memakai `methodSpec={mode:"TOOL",name,version:Knowledge<string>,executableDigest:Knowledge<sha256>}`; field resultSummary tidak diterima untuk TOOL.

TOOL wajib minimal satu output; MANUAL boleh tanpa output. Slot output unik. Version/digest tool boleh UNKNOWN, tidak boleh NOT_APPLICABLE. Parameters VALUE boleh objek kosong; environment VALUE harus objek tidak kosong. Keduanya boleh UNKNOWN; NOT_APPLICABLE hanya untuk MANUAL, dengan alasan. Penerimaan metadata UNKNOWN tidak membuktikan kecukupan rerun.

```text
Input BLOB = {inputType:"BLOB",inputID,sourceRef:MaterialRef,slotID,sha256}
Input RECORD = {inputType:"RECORD",inputID,sourceRef:MaterialRef}
```

Input minimal satu dengan inputID unik. BLOB memilih slot dan digest tepat pada ARTIFACT atau output PROCESS. RECORD hanya menunjuk PROCESS MANUAL dengan resultSummary. DirectDeps adalah himpunan sourceRef unik; RECORD tidak berarti berkas rerun tersedia.

**FINDING** memakai:

```text
{statement, claimType:"OBSERVATION"|"INTERPRETATION"|"HYPOTHESIS",
 rationale, assumptions:[string], interpretationLimits:[string],
 supportRefs:[MaterialRef], supportStatus}
```

SUPPORT_DECLARED memerlukan minimal satu dukungan ARTIFACT/PROCESS. DECLARED_UNSUPPORTED hanya untuk HYPOTHESIS tanpa dukungan dan wajib menambahkan `unsupportedReason`. Pada SUPPORT_DECLARED, field tambahan tersebut ditolak. Kedua status tidak menyatakan kebenaran temuan. DirectDeps tepat sama dengan supportRefs unik.

**REPORT** memakai:

```text
{documentDescriptor:BlobDescriptor,
 claims:[{claimID,statement,findingRefs:[MaterialRef],documentLocator}]}
```

Claims minimal satu, claimID unik, setiap klaim minimal satu FINDING committed. DirectDeps merupakan gabungan findingRefs. Hash dokumen tidak otomatis membuktikan kesesuaian semua narasi bebas dengan klaim terstruktur.

## 5. Normalisasi, sumber, dan revisi

Referensi himpunan dinormalisasi menjadi unik dan terurut, termasuk directDeps, supportRefs, findingRefs, dan profileRefs. Referensi satu versi dengan commitment berbeda ditolak. Urutan klaim, input, dan array isi tetap dipertahankan. DirectDeps yang menyisakan referensi berlebih atau menghilangkan sumber wajib ditolak.

Semua sumber material harus sudah committed, satu kasus, dan cocok jenis/versi/commitment. Objek baru memakai predecessorRef null. Revisi memakai predecessor eksplisit dari keluarga yang sama; cabang dari versi lama diperbolehkan. Predecessor tidak otomatis menjadi dependency pembentukan.

Owner tetap actor pembuat objek. Revisi memerlukan owner atau lead investigator, dengan role dan izin jenis yang masih sesuai. AcquisitionOperator hanya membuat/revisi CONTEXT dan ARTIFACT; ForensicInvestigator dapat menangani seluruh jenis. Versi historis tidak ditimpa.

## 6. Contoh pembentukan payload

Contoh berikut hanya membentuk data, tidak mengirim transaksi. Identitas adalah **fixture ilustratif**, wajib diganti hasil identitas sertifikat aktual dan dicocokkan dengan deployment. Pelaksana InitializeCase adalah oversight; pelaksana incident adalah lead.

```js
const m = require('./chaincode/model');
const lead = {mspID:'FixtureInvestigationMSP',clientID:'fixture-lead'};
const oversight = {mspID:'FixtureOversightMSP',clientID:'fixture-oversight'};
const reviewer = {mspID:'FixtureReviewMSP',clientID:'fixture-reviewer'};
const init = {
  schemaVersion:'1.0',caseID:'case-001',operationID:'init-001',recordID:'config-001',
  config:{title:'Kasus demonstrasi',members:[
    {actor:lead,roles:['ForensicInvestigator']},
    {actor:oversight,roles:['AssuranceReviewer']},
    {actor:reviewer,roles:['IndependentReviewer']}
  ],leadInvestigator:lead,reviewers:[reviewer],
  profileRefs:m.getSupportedProfiles().map(profile => profile.ref)}
};
const unknown = {status:'UNKNOWN',reason:'Belum dikonfirmasi'};
const incident = {
  schemaVersion:'1.0',caseID:'case-001',operationID:'incident-001',recordID:'record-001',
  material:{objectID:'incident',materialType:'CONTEXT',predecessorRef:null,
    formationContext:{purpose:'Mencatat laporan awal',declaredRecordedTime:unknown},
    directDeps:[],data:{subtype:'INCIDENT',reportedSource:'Laporan SOC',
      incidentSummary:'Aktivitas masuk yang mencurigakan',affectedAssets:['host-01'],
      initialScope:'Log autentikasi host-01',claimedEventTime:unknown,
      declaredRecordedTime:unknown,gaps:['Cakupan kejadian masih diperiksa']}}
};
const initializeJson = m.canonicalJson(m.validateInitializeInput(init));
const registerJson = m.canonicalJson(m.validateRegisterInput(incident));
```

## 7. Request review

```text
Review = {
  targetRef: MaterialRef,
  reviewerActorRef: ActorRef,
  scope: {purpose, extraRoots: [MaterialRef]},
  checkpointBasis: Checkpoint,
  policyRef: ProfileRef,
  verifierSpecRef: ProfileRef,
  checkPlan: [Check],
  predecessorRequestRef: null | RecordRef<REVIEW_REQUEST>
}
Checkpoint = {channelID, blockNumber, blockHeaderHash}
Check = {
  checkID,
  checkType: "RERUN_PROCESS",
  processRef: MaterialRef,
  inputBindings: [Input],
  expectedOutputs: [BlobDescriptor],
  comparator: "JSON_CANONICAL_EQUAL",
  requiredEnvironment: Knowledge<object>
}
```

Target harus FINDING atau REPORT yang committed. Request hanya dibuat AssuranceReviewer. Reviewer harus anggota dan ditugaskan sebagai IndependentReviewer; actor target tidak dapat menunjuk dirinya sebagai reviewer. Pemetaan role ke organisasi tetap ditentukan deployment.

ExtraRoots harus sah dan sudah committed. CheckPlan boleh kosong untuk pemeriksaan konteks tanpa rencana rerun, maksimum 100 check dengan checkID unik. ProcessRef harus menunjuk PROCESS TOOL. InputBindings, ExpectedOutputs, dan RequiredEnvironment harus sama dengan deklarasi pada versi proses; urutannya tidak diganti. Versi/script/parameter alat terikat melalui processRef.

UNKNOWN pada lingkungan yang memang UNKNOWN di proses tetap dapat dicatat; penerimaan request tidak menyatakan siap rerun. Comparator lain belum didukung. Predecessor request, jika ada, harus committed dan tepat jenis/commitment; isi request lama tidak diubah.

Nomor blok memakai string desimal uint64. Kontrak tidak membaca blok historis. Keaslian channel/header, posisi commit request, sumber yang tersedia pada chi, dan proses yang tercakup scope diperiksa oleh verifier historis pada increment berikutnya.

## 8. Metadata paket

```text
Package = {
  requestRef: RecordRef<REVIEW_REQUEST>,
  manifestHash: sha256,
  formatVersion: "LWFA_PACKAGE_1",
  declaredExporter: Knowledge<string>
}
```

Pendaftar harus ForensicInvestigator anggota kasus atau reviewer yang ditunjuk request. Request wajib memakai profil v2 yang diizinkan kasus. `declaredExporter` adalah klaim asal, bukan pengganti actor transaksi. Registrasi hanya menyegel manifestHash; isi file dan kelengkapan paket belum diperiksa oleh chaincode.

## 9. Observation

Field bersama:

```text
{
  intendedRequestRef: RecordRef<REVIEW_REQUEST>,
  attemptID,
  mode: "CHECKS" | "REJECTED_INPUT",
  checkpointHistory: Checkpoint,
  limitations: [string],
  ...field mode
}
```

Hanya reviewer yang ditugaskan dapat melakukan AppendObservation. CheckpointHistory harus satu channel dengan basis dan mempunyai nomor blok lebih besar. Ini validasi konsistensi deklarasi, bukan bukti bahwa cutoff memuat request/paket atau tersedia di peer.

### CHECKS

```text
{
  ...common,
  packageRef: RecordRef<PACKAGE_RECORD>,
  manifestHash: sha256,
  binding: "MATCH",
  context: "SATISFIED" | "UNSATISFIED" | "NOT_ASSESSABLE",
  materialResults: [{blobRef: BlobRef, status, reason}],
  checkResults: [{checkID, status: "NOT_RUN", reason}]
}
BlobRef = {ownerVersionRef: MaterialRef, slotID, sha256}
```

PackageRecord harus committed, memakai admission v2, serta menunjuk request dan manifest yang sama. Set checkID harus tepat sama dengan checkPlan, masing-masing satu. `checkResults: []` hanya sah untuk request tanpa check. NOT_RUN memerlukan alasan. MATCH, DIFFERENT, dan EXECUTION_FAILED untuk prosedur belum diterima.

MaterialResult dapat menggunakan HASH_MATCH, HASH_MISMATCH, NOT_OBTAINED, atau NOT_CHECKED. BlobRef menunjuk descriptor asli pada ARTIFACT, output PROCESS, atau dokumen REPORT. Status HASH_MISMATCH tidak mengizinkan penggantian digest referensi dengan digest byte yang salah. Duplikat owner/version/slot ditolak.

MaterialResults boleh tidak mencakup seluruh bahan. Syarat konteks dan kelengkapan hasil pemeriksaan bukan dibuktikan oleh jumlah item array. Admission mengikat pernyataan reviewer; tidak menghitung hash file atau Expected. Konteks SATISFIED tidak otomatis memberi status rerun berhasil atau finding benar.

### REJECTED_INPUT

```text
{
  ...common,
  receivedDigest: sha256,
  digestKind: "CANONICAL_MANIFEST" | "RAW_INPUT",
  failureCodes: [identifier],
  declaredMetadata: object
}
```

Mode ini tidak memuat packageRef, hasil check, atau penilaian yang mengesahkan paket. `intendedRequestRef` selalu menunjuk request sah; metadata dari paket keliru hanya masuk `declaredMetadata`. Bila paket tidak mempunyai canonical manifest yang valid, receivedDigest dapat mengikat input mentah.

Mode ini tetap memerlukan request committed dan reviewer yang benar. Bukan saluran pelaporan untuk kasus atau request yang belum ada.

### Keunikan dan retry

Attempt key adalah `(caseID, requestID, reviewer.mspID, reviewer.clientID, attemptID)` dan digunakan kedua mode. Percobaan baru memakai attemptID, operationID, serta recordID baru. AttemptID boleh dipakai lagi untuk request berbeda.

Receipt dicari setelah autentikasi dan keanggotaan, sebelum validasi bisnis/attempt baru. OperationID dan input yang sama mengembalikan receipt lama tanpa journal baru. OperationID sama dengan input berbeda menghasilkan IDEMPOTENCY_CONFLICT. OperationID berbeda dengan attempt yang sudah terdaftar menghasilkan DUPLICATE_ATTEMPT. Rejected simulation tidak meninggalkan indeks, record, atau receipt.

## 10. Kode kesalahan utama

| Kode | Kondisi |
|---|---|
| UNAUTHORIZED | Role, MSP, keanggotaan, penugasan, atau pemilik revisi tidak sesuai. |
| SCHEMA_ERROR | Bentuk field atau nilai tidak didukung. |
| INVALID_REFERENCE | Record, jenis, versi, atau commitment referensi tidak sesuai. |
| POLICY_NOT_ALLOWED | Profil tidak dibundel atau tidak diizinkan kasus. |
| UNSUPPORTED_PROFILE | Definisi runtime berbeda dari implementasi atau request/paket memakai admission lama. |
| CHECK_PLAN_MISMATCH | Deklarasi check berbeda dari proses atau set hasil check tidak tepat. |
| CHECKPOINT_MISMATCH | Channel atau urutan checkpoint observation bertentangan dengan basis. |
| SLOT_MISMATCH | Slot/digest tidak cocok dengan descriptor owner. |
| DUPLICATE_ID | Identifier record, slot, atau check duplikat. |
| DUPLICATE_ATTEMPT | Attempt sudah tercatat pada request/reviewer yang sama. |
| IDEMPOTENCY_CONFLICT | Identitas operasi dipakai dengan input/operasi berbeda. |
| STATE_CORRUPT | State tersimpan tidak konsisten dengan schema, key, atau commitment. |

Error kontrak mempunyai `code`, `path`, dan message. Konflik commit, timeout, atau gangguan layanan adalah kegagalan transport/validasi Fabric yang terpisah; tidak diperlakukan sebagai keberhasilan admission.

## 11. Batas rilis dan kompatibilitas

Rilis ini tidak menyediakan RecordIssue, RespondIssue, DisposeIssue, GetIssueHead, verifier penuh, reader historis, runner, atau Caliper workload. Tidak ada method kosong yang mengembalikan keberhasilan untuk fitur yang belum tersedia.

Case lama dibaca tanpa mengubah record. Mutasi baru membutuhkan profil admission v2; request/paket v1 tidak dipromosikan. Kasus uji baru dengan ketiga profil v2 menjadi jalur validasi rilis. SchemaVersion tetap 1.0 karena bentuk envelope/material tidak diganti.
