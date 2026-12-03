# LWFA PCC Harness v2.2 (Jalur A), 5 Oktober 2026

Paket ini menggantikan `LWFA_PCC_Harness_v2_1_20261005` (v2.1) dan `LWFA_PCC_Harness_v2_20261005` (v2.0). Isinya tetap FIX-01 sampai FIX-07 dan FIX-08A dari dokumen
peneliti `LWFA_Panduan_Perbaikan_PCC_HashCoC_20261005.docx`, ditambah patch terbatas atas temuan audit peneliti
`LWFA_Audit_Harness_v2_20261005.docx` (A01–A04 dan Bagian 8). Patch hanya menyentuh harness: kit PCC v0.8.1, perilaku
PCC, registry 37 baris, dan expected outcomes tidak berubah, dan 185 record ternormalisasi identik dengan v2.0 kecuali
`runID`, `checkerVersion`, dan `rawOutputSHA256`. Rincian per temuan ada di bagian 8 dan di
`docs/LWFA_Catatan_Implementasi_Harness_v2_20261005.md` bagian 10.

v2.2 adalah patch gate terbatas atas audit peneliti terhadap v2.1 (`LWFA_Audit_Harness_v2_1_20261005.docx`, R21-01 dan
R21-02): lock akhir dan receipt kini diperiksa utuh, bukan hanya digest atau kode keluarnya. Raw PCC, normalisasi,
expected outcomes, dan statistik benchmark tidak berubah dari v2.1. Rinciannya ada di bagian 9 dan di catatan
implementasi bagian 11.

FIX-08B, FIX-09, dan FIX-10 tetap sengaja tidak dikerjakan (alasannya di catatan implementasi, bagian 4).

Paket hanya membaca kit PCC v0.8.1, kampanye beku `pcc-full-pc20261002T014736`, dan paket HashCoC v010 milik peneliti.
Semua tulisan masuk ke satu folder output baru. Kit, kampanye, paket HashCoC, arsip Figure 1, dan referensi ladder lama
tidak diubah. Hal itu diperiksa oleh source lock (sebelum dan sesudah run) dan input lock di setiap run.

## 1. Yang dihasilkan

| Profil | Peran | Entrypoint |
|---|---|---|
| HB | utama | `HASHCOC_DIR/lib/baseline.js` `assessHashCoC` (HASH_COC_REFERENCE_1) |
| T2 | utama | `KIT/adapter/vendor/lwfa-v0.5.1/client/package.js` `assessPackage` |
| T3 | utama | `KIT/disclosure/lib/assurance.js` `assessResearchPackage` |
| T0, T1 | ablation | `scripts/lib/profiles.js` `t0`; `KIT/adapter/reference/verifier.js` `assessPackage` |

- **capability/**: raw output setiap profil untuk 37 baris × 5 profil, `normalized.jsonl` (format LWFA_COMPARISON_2,
  10 dimensi, hard finding dan advisory dipisah), `profile_table.csv`, `dimension_states.csv`, `class_summary.json`,
  `obligation_matrix.csv`, bukti replay 37/37 beserta salinan byte 37 asesmen arsip (`archived/`), 37 asersi penulis kit,
  ekspor kompatibilitas CSV lama, dan cek 24 pasangan HB beku beserta salinan acuannya (`hb_frozen_reference.csv`).
  `cumulative_union.json` hanya diagnostik dan tidak dihitung sebagai profil.
- **diagnostics/**: cakupan identitas S/D/P (kemunculan dan record unik), D01 identitas di luar D, dan D02 tool hilang.
  Keduanya memakai salinan lokal dan berada di luar denominator 37.
- **bench/** (hanya dengan `RUN_BENCH=1`): raw timing per panggilan; setiap sampel terikat ke signature preflight
  kuncinya. Ringkasan per baris, pasangan T2−HB dan T3−HB, dan estimasi gabungan replay+checker dihitung eksak
  (format `LWFA_BENCH_SUMMARY_3`, satu-satunya pembulatan half-to-even ke 6 desimal), sehingga identik byte-per-byte di
  setiap Python ≥ 3.8.
- **cadence/** (hanya dengan `FIGURE1_DIR`): cadence blok Figure 1 v0.7.1, read-only, dengan input lock sebelum dan sesudah.
- **source-lock.json** dan **source-lock-after.json**: kunci sumber sebelum dan sesudah run (harus identik file per file,
  termasuk digest pohon `disclosure/node_modules`; gate v2.2 juga mencocokkan setiap identitas di dalamnya dengan pin dan
  menghitung ulang digest tingkat atasnya).
- **run-receipt.json** (runStatus operasional; `finalVerify` mencatat bahwa verifikasi read-only terakhir setuju; v2.2:
  `scientificMatch` dan `gateExit` harus sama dengan validation.json dan hasil hitung ulang, dan `rootFiles` harus memuat
  persis enam file di `config/run_contract.json` `receiptRootFiles`) dan **validation.json** (hasil gate: structural dan
  scientificMatch).

## 2. Kebutuhan

- Node.js ≥ 20.19.0. Diuji pada v20.20.0 dan v22.22.0; server lab memakai v20.19.3.
- Python ≥ 3.8 tanpa paket tambahan. Diuji pada 3.10, 3.11, 3.12, dan 3.13 (ringkasan benchmark dan gate verify identik).
- bash, coreutils, dan `od`.
- Kit PCC v0.8.1 yang sudah terpasang, termasuk `disclosure/node_modules` sesuai `disclosure/package-lock.json`.
  `RELEASE_SHA256.json` harus 45ce4ed4…; kampanye beku ada di `results/pcc-full-pc20261002T014736`.
- Folder hasil ekstrak `LWFA_HashCoC_Comparison_v010`. `release-files.json` harus 5135cc4e…; `lib/baseline.js` harus
  d7bf408d…; `results/offline-20261005/comparison.csv` harus 22034365….

## 3. Cara menjalankan di server lab

```bash
cd /home/labnuc/2labforensic
unzip LWFA_PCC_Harness_v2_2_20261005.zip
cd LWFA_PCC_Harness_v2_2_20261005
KIT=/home/labnuc/2labforensic/LWFA_PCC_Evaluation_v081
HC=/path/ke/LWFA_HashCoC_Comparison_v010          # sesuaikan

# (1) Kapabilitas + diagnostik (sekitar 25 detik)
bash run_all.sh "$KIT" "$HC"
#     Harapan baris terakhir: RESULT: runStatus=COMPLETE scientificMatch=PASS (exit 0)

# (2) Uji regresi: 26 uji panduan + 12 uji audit v2.0 + 4 uji audit v2.1 (sekitar 4-7 menit; salinan di out/acceptance-...)
bash tests/run_acceptance.sh "$KIT" "$HC"
#     Harapan: ACCEPTANCE: 42/42 PASS -> PASS

# (3) Benchmark biaya verifier untuk paper (sekitar 6-7 menit; mesin dibiarkan idle; OUT baru otomatis)
RUN_BENCH=1 bash run_all.sh "$KIT" "$HC"

# (opsional) cadence Figure 1, read-only
FIGURE1_DIR=/path/ke/figure1-final25-v071-20260927T114750307896Z bash run_all.sh "$KIT" "$HC"

# Audit ulang run yang sudah selesai kapan saja (tidak menulis apa pun); boleh dengan Python lain
python3 scripts/gate.py verify out/run-YYYYMMDDTHHMMSSZ-a1
```

Bentuk CLI lama tetap dipakai: `bash run_all.sh KIT_DIR HASHCOC_DIR [CAMPAIGN_DIR] [OUT_DIR]`.
- Variabel lingkungan: `RUN_BENCH` (0/1), `BENCH_REPS` (30), `BENCH_WARMUP` (3), `BENCH_SEED` (20261005), `FIGURE1_DIR`,
  `NODE` (node), dan `PYTHON` (python3). `LWFA_BENCH_PROVIDER` hanya untuk uji (`tests/stub_provider.js`) dan ditolak
  oleh run_all.sh.
- `OUT_DIR` bawaan adalah `$PWD/out/run-<UTC>-aN` dan tidak pernah dipakai ulang.
- OUT yang sudah ada ditolak, begitu juga OUT di dalam kit, kampanye, HashCoC, Figure 1, atau paket ini (kecuali `out/`),
  OUT yang menjadi ancestor salah satunya, dan symlink. Penolakan terjadi sebelum ada file yang dibuat.
- Run v2.0 dan v2.1 hanya bisa diverifikasi dengan paketnya sendiri (gate memeriksa versi harness dan SHA256SUMS paket
  yang dikunci run).

Kode keluar run_all.sh:
- **0**: runStatus COMPLETE dan scientificMatch PASS, dan verifikasi read-only terakhir setuju (`finalVerify` PASS).
- **2**: run lengkap, tetapi hasil berbeda dari `config/expected_outcomes.json`. Angkanya jangan dilaporkan sebelum
  perbedaannya dipahami.
- **1**: run gagal (lock, guard, error program, output tidak lengkap, sumber berubah selama run, atau verifikasi akhir
  tidak setuju). Receipt bertanda FAILED, atau RUNNING bila proses dibunuh paksa, dan gate menolaknya.

## 4. Hasil yang diharapkan (dari config/expected_outcomes.json, sesuai panduan §2.2; tidak berubah dari v2.0)

Jumlah baris dengan ≥1 hard finding:

| Kelas | n | T0 | T1 | HB | T2 | T3 hard | T3 hard atau advisory |
|---|---|---|---|---|---|---|---|
| A manipulasi paket | 6 | 2 | 4 | 4 | 6 | 6 | 6 |
| B penghilangan disclosure | 5 | 0 | 0 | 0 | 0 | 5 | 5 |
| C paket jujur, concern terbuka | 5 | 0 | 0 | 0 | 0 | 0 | 5 |
| Kontrol | 21 | 0 | 0 | 0 | 0 | 0 | 2 (advisory yang diharapkan) |

Harapan lain:
- Replay T3 sama secara canonical 37/37, dengan sisi arsip terikat ke file kampanye yang dikunci.
- Asersi penulis kit 37/37.
- CSV lama identik.
- HB cocok dengan perbandingan beku 24 pasangan.
- D01: HB menghasilkan mismatch, sedangkan T3 sama dengan kontrol.
- D02: HB menghasilkan NOT_OBTAINED, sedangkan toolIntegrity T1–T3 berstatus NOT_REPORTED.
- Cakupan identitas: 109 kemunculan, 82 pasangan snapshot–record unik, 52 record kasus unik, dan 19 asesmen dengan record di luar D.

Expected outcomes adalah target reproduksi, bukan oracle independen (lihat catatan implementasi, bagian 6).

## 5. Pemecahan masalah

| Pesan | Arti | Tindakan |
|---|---|---|
| `STOP: OUT_EXISTS` / `OUT_INSIDE_INPUT` / `OUT_IS_ANCESTOR_OF_INPUT` | OUT tidak aman | Hilangkan argumen OUT (pakai bawaan) atau pilih path baru di luar input |
| `HARNESS_FILE_CHANGED` / `HARNESS_UNLISTED_FILE` | Paket ini berubah atau ada file tambahan di `scripts/`, `config/`, `tests/`, `reference/` (misalnya `__pycache__`) | Ekstrak ulang zip; jangan mengedit paket |
| `KIT_FILE_CHANGED` / `KIT_UNLISTED_MODULE_FILE` / `KIT_DEPENDENCY_*` | Kit bukan v0.8.1 murni atau dependensi berbeda dari `disclosure/package-lock.json` | Gunakan folder kit asli yang cocok dengan `RELEASE_SHA256.json` |
| `HASHCOC_*` / `VENDOR_DIFFERS_FROM_KIT` | Paket HashCoC berubah atau bukan v010 | Ekstrak ulang `LWFA_HashCoC_Comparison_v010.zip` |
| `SOURCE_FILES_CHANGED_DURING_RUN` / `NODE_MODULES_CHANGED_DURING_RUN` (stage source-lock-after) | Ada file sumber atau dependensi yang berubah selama run berjalan | Jangan menjalankan instalasi, sinkronisasi, atau edit selama run; ulangi run |
| `FINAL_VERIFY_FAILED` di receipt | Gate read-only terakhir tidak setuju dengan validasi run | Run bukan hasil; kirim `run_all.log` dan `validation.json` |
| `FAIL S01.receipt.harness-version` / `S02.harness-lock` | Run diverifikasi dengan paket lain (misalnya run v2.1 dengan paket v2.2) | Verifikasi dengan paket yang membuat run itu |
| `FAIL S02.source-lock` / `S02.source-lock.pins` / `S02.source-lock-after` | Isi lock sumber tidak konsisten: digest tidak sama dengan komponennya, identitas file tidak sama dengan pin, atau lock akhir berbeda dari lock awal | Run bukan hasil; ulangi run dengan paket yang baru diekstrak dan kirim kedua lock |
| `FAIL S02.input-lock-before` / `S02.input-lock-after` | Baris file lock kampanye tidak menghasilkan digest yang dinyatakan, atau lock akhir berbeda dari lock awal | Run bukan hasil; periksa kampanye terhadap arsip pcc-full |
| `FAIL S01.receipt.verdict` / `S02.receipt.rootFiles` / `S02.receipt.stageManifests` | Receipt tidak sesuai validation.json atau tidak mencakup daftar file kontrak | Receipt diubah atau ditulis alat lain; ulangi run |
| `GATE_EXIT_DISAGREES_WITH_VALIDATION` | `receipt.js complete` dipanggil dengan kode keluar yang bukan milik verdict validation.json | Hanya terjadi bila run_all.sh diubah; ekstrak ulang paket |
| `FAIL S01.receipt.final-verify` | Receipt COMPLETE tetapi run berhenti sebelum verifikasi akhir tercatat | Ulangi run |
| `NODE_TOO_OLD` | Node < 20.19.0 | `NODE=/path/node bash run_all.sh ...` |
| `input lock FAILED: INPUT_DIGEST_MISMATCH` diikuti `CHANGED`/`EXTRA`/`MISSING` | Isi kampanye berbeda dari yang dikunci (38db36d8…, 20.894 file) | Pulihkan kampanye dari arsip pcc-full (sha ccc6b1b5…) |
| exit 2, baris `FAIL X..` | Run lengkap, tetapi ada hasil yang berbeda dari ekspektasi | Jangan laporkan angkanya; kirim `validation.json` dan `run_all.log` |
| `benchmark FAILED: SIGNATURE_MISMATCH` | Hasil checker atau replay berubah antar-panggilan | Bukan masalah timing; kirim `bench/bench_validation.json` |
| `LWFA_BENCH_PROVIDER is a test-only override` | Variabel uji masih ter-set di shell | `unset LWFA_BENCH_PROVIDER` |
| `Python >= 3.8 required` | Python terlalu lama | `PYTHON=/path/python3 bash run_all.sh ...` |

## 6. Batasan yang perlu dibawa ke tulisan

- Ini replay offline atas 37 asesmen yang sudah direkam, bukan run Fabric baru. Labelnya retrospektif. Kelas A/B/C/kontrol
  mengikuti registry `config/rows.json` (panduan §2.2), bukan estimasi akurasi populasi.
- Profil tidak bertingkat. HB memeriksa identitas pembuat seluruh record kasus (S), sedangkan T3 hanya record yang
  diwajibkan disclosure (D) (bukti: D01). PCC v0.8.1 tidak melaporkan ketersediaan tool (bukti: D02, FIX-08A). Karena itu
  tidak ada klaim ladder atau superset; tabel OR hanya `cumulative_union` diagnostik.
- NOT_EVALUATED, NOT_REPORTED, dan NOT_ASSESSED tidak pernah dihitung sebagai lolos. T3 tanpa identitas blok (creator
  atau authority NOT_EVALUATED) dinormalisasi menjadi NOT_ASSESSED dengan alasannya, dan gate menandai evaluasi itu
  tidak lengkap (X12). Pada 37 asesmen beku kondisi ini tidak muncul.
- Benchmark mengukur wall time satu pemanggilan verifier di dalam proses pada input yang sama. Replay dilaporkan terpisah
  sebagai replay-plus-identity atas blok yang sudah di memori. Ini bukan biaya transaksi Fabric, jaringan, konsensus,
  atau eksekusi tool forensik. Angka dari cloud (folder `hasil_referensi_cloud` di zip) hanya cek operasional, bukan
  angka paper; angka paper diambil dari run `RUN_BENCH=1` di server lab.
- Biaya T3 adalah biaya implementasi v0.8.1. Pada 5 baris presented disclosure, D.assess dijalankan dua kali. Itu bukan
  batas bawah teoretis kewajiban PCC.
- Cakupan cek dependensi: versi setiap paket di `disclosure/node_modules` dicocokkan dengan `package-lock.json`; isi file
  node_modules tidak dipin ke hash rilis, tetapi digest pohonnya dicatat dan harus sama sebelum dan sesudah run.
- Arti PASS pada lock sumber di gate: gate offline memeriksa metadata lock (identitas terhadap pin, jumlah file, digest
  tingkat atas dihitung ulang, lock akhir sama dengan lock awal). `sourceInventoryDigest` adalah ringkasan 358 baris
  (scope, path, sha256) yang tidak disimpan di lock, jadi gate hanya memeriksa bentuk dan kesamaannya sebelum/sesudah run.
  Pemeriksaan ulang byte sumber dilakukan oleh `preflight.js source-lock` di awal dan akhir setiap run, bukan oleh gate.

## 7. Isi paket

```
run_all.sh                      orkestrasi; receipt; gate validate lalu final-verify; kode keluar 0/2/1
scripts/preflight.js            guard OUT, parameter bench, source lock (sebelum/sesudah), input lock, registry
scripts/capability.js           37 x 5 profil, raw, normalisasi, tabel, replay + salinan arsip, asersi, kompatibilitas
scripts/diagnostics.js          identity scope, D01, D02
scripts/bench.js, bench_stats.py  benchmark terikat preflight dan statistik eksak (Hyndman-Fan type 7)
scripts/receipt.js              receipt atomik, stage manifest, catatan verifikasi akhir (rootFiles dari run_contract.json)
scripts/gate.py                 gate independen (validate / verify / final-verify)
scripts/gate_twin.py            twin Python independen dari normalize.js, skema, asersi, dan tabel turunan (dipakai gate)
scripts/figure1_block_cadence.py  tidak berubah dari paket ladder
scripts/lib/                    common, kit, profiles, normalize, assertions, project, bench_provider_real
config/                         rows.json, profiles.json, schema_comparison_2.json, expected_outcomes.json,
                                requirements.json, obligation_matrix.csv, source-pins.json, run_contract.json
reference/legacy_ladder/        CSV paket ladder lama (hanya untuk cek kompatibilitas, tidak ditulis ulang)
tests/                          run_acceptance.sh, acceptance.py, stub_provider.js, normalize_cli.js
maintainer/                     alat pembuat registry/ekspektasi/SHA256SUMS (tidak dijalankan oleh run_all)
docs/                           catatan implementasi
SHA256SUMS                      hash semua file paket; diverifikasi oleh source lock dan oleh gate
```

## 8. Perubahan v2.1 terhadap v2.0 (ringkas)

| Temuan audit | Perubahan | Uji |
|---|---|---|
| A01 gate hanya memeriksa hash/flag | Setiap raw di-parse dan diikat ke path, versi checker, dan run; setiap record normalized divalidasi skema penuh dan diturunkan ulang dari raw oleh twin Python; tabel profil, dimension_states, class summary, union, asersi, CSV lama, 24 pasangan HB, dan identity scope dihitung ulang | V01, V02, V12 |
| A02 sampel bench tidak terikat preflight; provider hanya label | Setiap sampel harus sama dengan signature preflight kuncinya; preflight harus sama dengan raw capability; provider harus file terkunci; run_all menolak override provider | V03, V04 |
| A03 FAIL palsu di Python 3.12+ | Statistik eksak (pecahan rasional) dan satu pembulatan half-even | V05 |
| A04 T3 NOT_EVALUATED membuat normalisasi crash | NOT_ASSESSED dengan alasan, tanpa hard finding; gate X12 menandai evaluasi tidak lengkap | V06 |
| Bagian 8 sumber tidak dicek ulang; COMPLETE sebelum verifikasi akhir | source-lock-after file per file; receipt FAILED bila verifikasi akhir gagal; verify menuntut catatan verifikasi akhir | V08, V09, V10 |
| Tambahan dari implementasi | Flag T3 dicek dua arah; status HB NOT_PRESENTED memakai konteks presented; urutan item total; sisi arsip replay diikat ke kampanye terkunci | V07, G06 |

## 9. Perubahan v2.2 terhadap v2.1 (audit `LWFA_Audit_Harness_v2_1_20261005.docx`)

| Temuan audit | Perubahan | Uji |
|---|---|---|
| R21-01 input-lock-after hanya dibandingkan digest tingkat atasnya | Lock kampanye sebelum dan sesudah run: format, key set, status PASS dengan problems kosong, pin `campaign`, digest dihitung ulang dari baris filenya, sama dengan pin, dan baris sesudah run harus sama persis dengan baris sebelum run. Aturan yang sama dipakai untuk lock Figure 1 di stage cadence (K01) | V13 |
| R21-01 source-lock-after hanya membandingkan beberapa digest | Kedua lock sumber: format, key set, status, jumlah file (`sourceInventory.files` = harness + kit + HashCoC), identitas setiap file terpin (manifest dan expectations kit, `package-lock.json`, release files, source origin, dan baseline HashCoC, file pin, SHA256SUMS paket ini), digest tingkat atas dihitung ulang dari komponennya; lock akhir harus sama dengan lock awal kecuali `createdAt` dan `comparedTo` (yang harus menunjuk source-lock.json). Pin baru `kit.dependencyLockSHA256` (nilainya sama dengan entri di `RELEASE_SHA256.json` kit) | V14 |
| R21-02 receipt belum terikat ke verdict | `S01.receipt.verdict`: `scientificMatch` receipt = validation.json = hasil hitung ulang; `gateExit` integer 0 untuk PASS dan 2 untuk FAIL; `finalVerify` persis `{status, exit, at}` dengan `exit` integer yang sama. `receipt.js complete` menolak kode keluar yang bukan milik verdict validation.json | V15 |
| R21-02 rootFiles hanya diperiksa entri yang ada | `S02.receipt.rootFiles`: daftar persis enam file `receiptRootFiles` di `config/run_contract.json` (satu definisi untuk receipt.js dan gate), tanpa duplikat atau tambahan, hash tiap file sama. `stageManifests` juga tanpa duplikat | V16 |
| Tambahan dari implementasi | S04 juga memeriksa `overall` di validation.json konsisten dengan structural dan scientificMatch-nya | V15 |
