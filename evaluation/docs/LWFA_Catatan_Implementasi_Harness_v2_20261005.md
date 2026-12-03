# Catatan implementasi Harness v2 (Jalur A), 5 Oktober 2026 (diperbarui untuk v2.2)

Dokumen ini menjelaskan bagaimana panduan peneliti `LWFA_Panduan_Perbaikan_PCC_HashCoC_20261005.docx` diterapkan di paket
ini, bug lain yang ikut diperbaiki, apa yang sengaja tidak dikerjakan, dan batas klaim yang aman. Bagian 10 mencatat patch
v2.1 atas audit peneliti `LWFA_Audit_Harness_v2_20261005.docx`, dan bagian 11 patch v2.2 atas audit peneliti
`LWFA_Audit_Harness_v2_1_20261005.docx`. Cara menjalankan ada di `README.md`.

## 1. Ringkasan

- Sumber dikunci sebelum evaluasi berjalan. Kunci itu mencakup paket ini (SHA256SUMS), 190 file rilis kit beserta versi
  dependensinya, 130 file HashCoC v010, kesetaraan byte vendor HashCoC dengan kit (86 file), dan versi Node.
  Input kampanye (20.894 file, digest 38db36d8…) dikunci sebelum dan sesudah run. Ketidakcocokan apa pun menghentikan run
  (FIX-02).
- Run punya receipt atomik dengan dua status terpisah: runStatus (operasional) dan scientificMatch (kecocokan ilmiah).
  Setiap tahap menulis stage manifest. Gate Python independen memeriksa kontrak run, exact key set, dan ekspektasi beku
  (FIX-01).
- Satu registry 37 baris memuat kelas eksplisit dan referensi request/package record yang dibekukan. Satu config profil
  menetapkan lima entrypoint. Normalisasi memakai format LWFA_COMPARISON_2 dengan 10 dimensi; reason, scope, subject,
  dan missing ref dipertahankan; hard finding dan advisory dipisah (FIX-03, FIX-04).
- Diagnostik D01 (identitas di luar D) dan D02 (tool hilang) dijalankan pada salinan lokal, di luar denominator 37 (FIX-05).
- Benchmark memvalidasi signature semantik setiap panggilan warmup dan terukur di luar timer. Raw disimpan dalam
  nanodetik integer, sample set dicek persis, dan statistik dihitung dengan definisi panduan §9.1 (FIX-06, FIX-07).
- FIX-08A ditangani lewat dokumentasi dan status. T1–T3 pada v0.8.1 diberi toolIntegrity NOT_REPORTED, tidak pernah PASS.

Verifikasi di cloud untuk v2.0 (untuk v2.1 lihat bagian 10 dan dokumen tinjauan di zip pengiriman):
- Run lengkap (kapabilitas, diagnostik, benchmark 30 repetisi/3 warmup, cadence Figure 1) berakhir COMPLETE dengan
  scientificMatch PASS pada Node v22.22.0/Python 3.11.
- Run dengan Node v20.20.0/Python 3.10 juga PASS.
- 26 uji penerimaan lulus (v2.1: 38 uji).

Hasil dan angkanya ada di folder `hasil_referensi_cloud` di dalam zip.

## 2. Pemetaan FIX → file → uji

| FIX | Implementasi | Uji penerimaan |
|---|---|---|
| FIX-01 gate kelengkapan dan exact row set | `scripts/gate.py` (validate/verify), `config/run_contract.json`, stage manifest dari `scripts/receipt.js`. File wajib berasal dari kontrak. Tahap opsional yang tidak diminta harus NOT_REQUESTED dan foldernya tidak boleh ada. Setiap pencocokan memakai key (rowID, checker). `replay_diffs.json` harus kosong dan reproduced 37/37. Kode keluar 0/2/1. | G00–G06 |
| FIX-02 source/input lock, OUT terisolasi, receipt | `scripts/preflight.js` (`guard-out`, `source-lock`, `input-lock`, `params`), `config/source-pins.json`, `scripts/receipt.js`, `run_all.sh`. OUT baru wajib, receipt FAILED pada error/Ctrl-C/SIGTERM. | L01–L04 |
| FIX-03 registry dan kontrak status | `config/rows.json` (LWFA_ROW_REGISTRY_2), validasi statis di `scripts/lib/common.js` `validateRegistry`, validasi referensi terhadap snapshot di `capability.js` sebelum checker mana pun berjalan, `config/schema_comparison_2.json` | R01 |
| FIX-04 tabel profil mandiri dan exact expected outcomes | `config/profiles.json`, `scripts/lib/profiles.js`, `scripts/lib/normalize.js`, `scripts/capability.js`, `config/expected_outcomes.json`, `config/obligation_matrix.csv` (sumber kode per sel), `config/requirements.json` (37 asersi penulis kit), ekspor kompatibilitas `capability/compat/` | R02–R06 |
| FIX-05 diagnostik identitas dan tool | `scripts/diagnostics.js` → `diagnostics/identity-scope`, `identity-outside-D` (D01), `missing-tool` (D02) | D01, D02 |
| FIX-06 benchmark tervalidasi | `scripts/bench.js`, `scripts/lib/bench_provider_real.js`, `scripts/lib/project.js` (proyeksi semantik; hanya `blobBytes`/`toolBytes` T1/T2 yang dikecualikan) | B01–B05, B07 |
| FIX-07 statistik | `scripts/bench_stats.py`: median/IQR per baris (Hyndman–Fan type 7), delta berpasangan T2−HB dan T3−HB, rasio jumlah median, rasio per baris, sebaran median lintas baris, dan estimasi gabungan replay+checker pada rep yang sama (tidak diamortisasi) | B06 |
| FIX-08A dokumentasi tool v0.8.1 | `config/profiles.json` (`fix08a`), `config/obligation_matrix.csv` (baris toolIntegrity), normalisasi NOT_REPORTED, witness D02, README §6 | D02, R04 |

Detail desain yang perlu diketahui saat membaca hasil:
- **Status dimensi.** PASS, FAIL, NOT_EVALUATED (di luar profil), NOT_ASSESSED (prasyarat gagal; reason wajib, misalnya
  BINDING_FAILURE, CONTEXT_FAILURE, NO_ITEMS_CHECKED), NOT_REPORTED (output versi ini tidak melaporkannya),
  NOT_PRESENTED, NOT_RUN, dan OPERATIONAL_ERROR. Daftar item yang kosong tidak pernah menjadi PASS (uji R03).
- **Advisory.** Advisory T3 dicocokkan ulang ke issue recordID di belakang setiap flag. Flag yang tidak dikenal
  menghentikan normalisasi.
- **Kunci exact outcome.** Kunci terdiri dari status 10 dimensi, hard finding (`dimensi|kode|rawReason|subjects|missing`),
  dan advisory (`kode|subjects`). Satu missing ID yang salah sudah cukup untuk membuat X01 FAIL (uji R06).
- **Batas timer.** Satu pemanggilan entrypoint profil diukur dengan `process.hrtime.bigint`. Replay diukur sebagai
  replay-plus-identity (Hist.replay + Creators.identities atas blok di memori). Signature replay juga harus sama dengan
  signature dari capability pada run yang sama (uji B02).
- **Jadwal panggilan.** Urutan diacak dengan mulberry32 dan Fisher–Yates per repetisi, termasuk warmup. Seed dan
  orderIndex disimpan. Sampel terukur: 37×5×30 = 5.550 verifier + 24×30 = 720 replay = 6.270.

## 3. Bug lain yang ditemukan dan diperbaiki

Dari tinjauan paket lama (dicatat 04:04Z):
1. `run_all.sh` lama menampilkan `OVERALL: PASS` pada folder output kosong karena file yang hilang dilewati. Sekarang
   file wajib berasal dari kontrak (G01, G02, G05).
2. Anchor hash hanya dicetak, dan diff vendor berakhir `|| true`. Sekarang ketidakcocokan menghentikan run (L01).
3. Loop benchmark membuang hasil (`const [, t] = ms(...)`). Sekarang setiap panggilan divalidasi (B01, B02).
4. Waktu dibulatkan ke 4 desimal ms, sehingga nilai positif bisa menjadi nol. Sekarang disimpan dalam nanodetik integer,
   dan waktu nol atau negatif ditolak (B03).
5. Angka "109" adalah kemunculan, bukan record. Sekarang dilaporkan 109 kemunculan, 82 pasangan snapshot–record unik,
   dan 52 record kasus unik.
6. Tool yang hilang tidak terlihat oleh T1–T3. Kode kit tidak diubah; masalah ini ditangani lewat FIX-08A dan
   NOT_REPORTED.

Ditemukan saat implementasi:
7. **Receipt saat run diputus.** Run yang diputus dengan Ctrl-C atau SIGTERM meninggalkan receipt RUNNING, karena `tee`
   ikut mati dan bash terbunuh oleh SIGPIPE sebelum trap berjalan. Sekarang `tee` mengabaikan INT/TERM dan receipt
   menjadi FAILED. SIGKILL tetap meninggalkan RUNNING, dan gate menolaknya (L04).
8. **File `__pycache__`.** File ini akan dibuat di `scripts/` bila gate dijalankan manual, lalu membuat source lock
   berikutnya gagal. Sekarang gate dan uji tidak menulis bytecode.
9. **expectedRowCount.** Registry lama boleh tanpa `expectedRowCount`. Sekarang field itu wajib (R01).
10. **Cek replay di benchmark.** Benchmark tidak memeriksa replay terhadap capability bila receipt replay tidak ada.
    Sekarang receipt replay wajib ada, wajib berasal dari run yang sama, dan wajib sama.
11. **Asersi SR-06.** Asersi penulis kit untuk SR-06 merujuk issue pada manifest paket, bukan output T3. Transkripsinya
    memakai field T3 yang setara: `predecessorIssues[challenge-runtime]`, `inCurrentBasis=false`, `unresolvedChallenge=true`,
    dan flag-nya. Asersi manifest tidak ditranskripsi; ini dicatat di `config/requirements.json`.
12. **D.assess dua kali.** T3 menjalankan D.assess dua kali pada 5 baris presented disclosure (panduan §9.2). Ini
    karakteristik implementasi v0.8.1 dan hanya didokumentasikan. Implementasi beku tidak diubah.

## 4. Yang tidak dikerjakan dan alasannya

Ketiganya berlabel P2 di panduan dan masuk Tahap 7, yaitu dikerjakan "jika dibutuhkan, sebagai cabang dengan sumber,
protokol, dan output sendiri".
- **FIX-08B (pelaporan tool di PCC versi baru).** Pekerjaan ini mengubah verifier yang sedang dievaluasi
  (`client/package.js`, whitelist `assurance.js`, dan mungkin `reference/verifier.js`). Hasilnya adalah versi PCC baru
  dengan format output baru, sehingga 37 output canonical v0.8.1 tidak lagi identik. Panduan melarang mencampurkan
  output verifier baru ke perbandingan v0.8.1. Apakah paper membutuhkannya adalah keputusan peneliti. Untuk perbandingan
  beku, FIX-08A sudah cukup.
- **FIX-09 (SR-11b dan mutasi semantik).** Pekerjaan ini membutuhkan protokol beku sebelum dijalankan: tabel
  traceability, definisi tiap mutan, prediksi original/mutant, aturan survivor, dan suite awal. Menjalankannya sekarang,
  setelah hasil pilot 17 mutan diketahui, membuatnya retrospektif. Prediksi bahwa SR-11b membunuh M07 masih berstatus
  hipotesis desain.
- **FIX-10 (E3b).** Pekerjaan ini membutuhkan generator salinan kasus yang membangun ulang semua komitmen, karena
  `secrespond.js` mengunci sha256 dan ukuran sumber. Bebannya lebih berat dari perkiraan, dan sebelumnya sudah
  direkomendasikan untuk ditunda sampai lewat tenggat. Panduan juga menyatakan E3b tidak membuktikan generalisasi.

Hal lain yang juga tidak dikerjakan:
- Tidak ada run Fabric baru.
- Figure 1/2 tidak diulang.
- Data LOCKED tidak diubah.
- Implementasi beku kit dan HashCoC tidak dioptimalkan.

## 5. Rumusan klaim (panduan §14.2) dan sumber angkanya

Kapabilitas, yang sudah didukung oleh `capability/class_summary.json` dan `profile_table.csv` setiap run:
> "Pada replay offline 37 asesmen yang direkam, baseline hash dan jejak registrasi menghasilkan temuan pada empat dari
> enam manipulasi paket; PCC core menghasilkan temuan pada keenamnya. Full PCC juga mengidentifikasi lima penghilangan
> disclosure dan memberikan advisory pada lima asesmen dengan concern terbuka. Dua kontrol memiliki advisory yang
> diharapkan. Hasil ini menggambarkan kewajiban yang diperiksa pada kasus terkendali, bukan estimasi akurasi populasi."

Sumber setiap angka:
- HB 4/6 dan T2 6/6 pada kelas A.
- T3 hard 5/5 pada kelas B.
- T3 advisory 5/5 pada kelas C (hard 0/5).
- Advisory UNRESOLVED_PREDECESSOR_CHALLENGE pada dua kontrol, SR-03/correct-version dan SR-06/shared-source; hard
  finding pada kontrol 0.

Biaya: isi hanya dari run `RUN_BENCH=1` di server lab yang lulus gate. Struktur kalimatnya ada di panduan §14.2. Sumber
angkanya `bench/bench_summary.json` (median/IQR per baris, delta berpasangan, rasio jumlah median). Angka cloud tidak
dipakai.

Keterbatasan (wajib):
> "Baseline tidak memeriksa kelengkapan konteks dan tidak mengimplementasikan seluruh protokol serah-terima custody.
> PCC v0.8.1 memiliki cakupan identitas sesuai kebutuhan disclosure dan belum melaporkan ketersediaan tool secara
> eksplisit pada output assurance. Karena perbedaan ini, profil tidak ditafsirkan sebagai ladder kewajiban yang selalu
> bertingkat."

Bukti untuk kalimat keterbatasan tersebut:
- D01: HB mismatch, sedangkan T3 sama dengan kontrol. Kontrol positif di D membuat T3 mismatch.
- D02: HB NOT_OBTAINED; T1–T3 NOT_REPORTED; T0 (hash-only) juga menangkap tool hilang.
- Klaim "file tidak tersedia terdeteksi" dibatasi pada bytes bahan (SR-10), bukan file tool.

## 6. Status expected outcomes

`config/expected_outcomes.json` dibuat sekali dengan `maintainer/build_expected.js` dari run capability yang sudah
ditinjau. Alat itu menolak membuat draf kecuali lima syarat terpenuhi:
- replay T3 canonical 37/37;
- 37 asersi penulis kit lulus;
- CSV ladder lama identik;
- HB cocok dengan perbandingan beku 24 pasangan milik peneliti;
- jumlah per kelas sama dengan panduan §2.2.

Jadi file ini adalah target reproduksi untuk mendeteksi perubahan perilaku, bukan oracle independen. Metodologi oracle
PCC tetap OPEN DECISION peneliti. Bila normalisasi diubah, ekspektasi harus dibuat ulang dan ditinjau lagi; run_all
tidak pernah menulisnya.

## 7. Status pekerjaan sebelumnya

- **Paket `LWFA_PCC_Ladder_Tinjauan_20261005`.** Rekomendasi ladder L0–L4 sudah ditarik. Dua CSV lamanya direproduksi
  identik di `capability/compat/` hanya sebagai bukti kompatibilitas. Tabel utama sekarang memakai profil mandiri
  HB/T2/T3.
- **Pilot biaya lama (~23 ms vs ~99 ms).** Pilot ini tidak sah karena loop membuang hasil, jadi jangan dipakai. Angka
  biaya baru hanya diambil dari run lab yang lulus gate. Run cloud di zip berstatus operasional dan bukan angka paper.
- **E1 ablation, pilot 17 mutan E2, dan sweep 455 varian E3** (paket `LWFA_PCC_Perbandingan_20261005`). Statusnya tetap
  eksploratif/retrospektif. E1 kini tergantikan oleh tabel capability. E2/E3 menjadi bahan FIX-09/10 bila peneliti
  memutuskan melanjutkan.

## 8. Daftar cek gate (membaca baris `FAIL`)

| Prefix | Isi |
|---|---|
| S01 | receipt; versi harness run = versi gate; mode verify: catatan verifikasi akhir PASS (v2.1) dengan kode keluar integer (v2.2); verdict receipt = validation.json = hitung ulang, gateExit 0/2 (v2.2) |
| S02 | file root; source lock utuh (format, status, jumlah, digest dihitung ulang dari komponennya, v2.2) dan identitasnya = pin (v2.2: semua file terpin); paket gate = harness yang dikunci run (v2.1); source-lock-after utuh dan sama dengan lock awal kecuali createdAt/comparedTo (v2.2); input lock sebelum/sesudah utuh, digest dihitung ulang dari baris filenya, baris sesudah = baris sebelum (v2.2); registry snapshot; receipt rootFiles persis daftar kontrak dan stageManifests tanpa duplikat (v2.2) |
| S03–S05 | folder tahap, stage manifest, hash, file wajib, hanya file kontrak (v2.1), isi setiap file wajib dapat di-parse dan tidak kosong (v2.1), validasi reprodusibel (mode verify) |
| C01–C02 | set raw dan salinan arsip persis; amplop raw terikat ke path, run, dan versi checker; normalized: parse, skema penuh, unik, key set, raw ref persis, versi checker, diturunkan ulang dari raw oleh twin Python |
| C03–C07 | profile_table setiap sel; dimension_states; class summary lengkap; cumulative union; obligation matrix (semua dihitung ulang dari normalized) |
| C08–C12 | replay receipt terikat ke raw T3 dan ke file arsip terkunci; asersi penulis dievaluasi ulang; CSV lama konsisten; 24 pasangan HB dihitung ulang dari raw dengan salinan acuan terpin; diagnostik diturunkan ulang dari raw; identity scope dihitung ulang |
| X01–X12 | exact expected outcomes, jumlah per kelas, advisory kontrol, asersi penulis, replay 37, kompatibilitas legacy, HB 24 pasangan, tanpa operational error, identity scope, D01, D02, kewajiban T3 benar-benar dinilai (X12, v2.1) |
| B00–B06 | file bench, parameter sesuai permintaan, provider REAL dan file provider terkunci, unit = registry, lock sama, jumlah sampel, key set preflight, preflight = raw capability, setiap sampel = signature preflight, ringkasan dihitung ulang identik dengan kebijakan numerik eksak |
| K01 | cadence Figure 1 dihitung ulang dari CSV-nya dan input lock Figure 1 utuh dan tidak berubah (v2.2: aturan lock yang sama dengan S02) |

Cek S, C, D, dan B selain B00.bench-provider-real bersifat structural (exit 1). Cek X dan B00.bench-provider-real
bersifat scientific (exit 2 bila hanya cek ini yang gagal).

## 9. Keputusan yang tetap di tangan peneliti

- Metodologi oracle PCC (OPEN DECISION).
- Apakah FIX-08B, FIX-09, atau FIX-10 dibutuhkan untuk paper, dan kapan protokolnya dibekukan.
- Apakah run biaya lab dilakukan satu sesi (cukup menurut panduan §8.4 bila valid) atau lebih.

## 10. Patch v2.1 atas audit `LWFA_Audit_Harness_v2_20261005.docx`

Patch terbatas pada harness. Kit, perilaku PCC v0.8.1, registry, expected outcomes, dan 37 output T3 tidak berubah; 185
record ternormalisasi identik dengan run referensi v2.0 kecuali `runID`, `checkerVersion`, dan `rawOutputSHA256`.
Tinjauan lengkap per temuan (bukti sebelum dan sesudah, alternatif yang ditolak) ada di dokumen tinjauan di luar paket
(`LWFA_Tinjauan_Audit_Harness_v2_20261005.md` di zip pengiriman).

| Temuan | File | Isi perubahan |
|---|---|---|
| A01 | `scripts/gate.py`, `scripts/gate_twin.py`, `config/schema_comparison_2.json`, `config/run_contract.json` | Gate mem-parse setiap raw dan mengikat amplopnya; skema penuh (diperketat: dimensi, item, error, kode advisory, pola raw ref); twin Python independen dari normalize.js, asersi, dan tabel turunan; setiap tabel turunan dibandingkan sel per sel; salinan acuan HB beku diikat ke pin |
| A02 | `scripts/bench_stats.py`, `scripts/bench.js`, `scripts/gate.py`, `run_all.sh` | Key set preflight persis; setiap sampel = signature preflight kuncinya; signature preflight = raw capability atau replay receipt; provider dicatat sebagai file + sha256 + override dan harus file terkunci; run_all menolak `LWFA_BENCH_PROVIDER` |
| A03 | `scripts/bench_stats.py` | Statistik eksak `fractions.Fraction`, satu pembulatan half-even 6 desimal (`LWFA_EXACT_RATIONAL_HALF_EVEN_6DP_1`, format `LWFA_BENCH_SUMMARY_3`). Dibandingkan dengan ringkasan float v2.0, perbedaan hanya digit terakhir pada nilai yang jatuh tepat di .5 ns |
| A04 | `scripts/lib/normalize.js`, `scripts/gate_twin.py`, `scripts/gate.py` | creator/authority NOT_EVALUATED menjadi NOT_ASSESSED dengan alasan, tanpa hard finding; X12 menandai evaluasi T3 tidak lengkap |
| Bagian 8 | `scripts/preflight.js`, `scripts/lib/common.js`, `scripts/receipt.js`, `run_all.sh`, `scripts/gate.py` | source-lock-after file per file (inventaris sumber dan digest pohon node_modules); receipt menjadi FAILED (FINAL_VERIFY_FAILED) bila verifikasi akhir gagal; mode `final-verify` untuk run_all dan `verify` menuntut catatan verifikasi akhir |

Ditemukan saat implementasi dan ikut diperbaiki:
- Flag T3 yang menyatakan ulang status (misalnya ACTOR_CREATOR_MISMATCH) sekarang dicek dua arah terhadap status
  dimensinya; v2.0 hanya mengecek satu arah.
- HB meninggalkan `presentedRecordsIntegrity = NOT_PRESENTED` saat menolak input sebelum membaca disclosure yang
  diserahkan. Normalisasi sekarang memakai konteks pemanggilan (`presented`), sehingga "tidak diserahkan" dan "diserahkan
  tetapi tidak dinilai" tidak tercampur.
- Urutan item dalam dimensi sekarang total (subject lalu rawStatus).
- X05 (replay 37/37) di v2.0 mempercayai hash arsip yang ditulis produsen. Sekarang 37 asesmen arsip disalin byte per
  byte ke `capability/archived/`, dicocokkan dengan baris input lock, dan hash canonical-nya dihitung ulang oleh gate;
  digest input lock juga dihitung ulang dari baris filenya. Kolom `T3_reproduces_archive` di CSV lama dicocokkan dengan
  replay receipt.
- `gate.py verify` pada run yang terhenti di antara `receipt complete` dan pencatatan verifikasi akhir tidak lagi lulus.

Uji: 26 uji panduan tetap ada (G06, R06, dan B07 disesuaikan karena cek isi baru menangkap fixture lebih awal, dan
masing-masing ditambah varian yang tetap menguji jalur scientificMatch FAIL), ditambah V01–V12 untuk audit. Probe audit
(`audit_regression_probe.py`, di zip pengiriman) dijalankan pada v2.0 dan v2.1 dengan fixture yang sama.

## 11. Patch v2.2 atas audit `LWFA_Audit_Harness_v2_1_20261005.docx`

Patch gate terbatas (P2 menurut audit). Raw PCC, normalisasi, tabel, expected outcomes, dan statistik benchmark tidak
berubah dari v2.1. Kedua temuan dibuktikan dulu pada v2.1 dengan fixture yang sama seperti di audit, ditambah variasi
kelas cacat yang sama; tinjauan lengkapnya ada di `LWFA_Tinjauan_Audit_Harness_v2_1_20261005.md` di zip pengiriman.

| Temuan | File | Isi perubahan |
|---|---|---|
| R21-01 input lock | `scripts/gate.py` (`input_lock_problems`) | Lock kampanye sebelum dan sesudah run serta lock Figure 1: key set dan format, status PASS dengan problems kosong, pin, digest dihitung ulang dari baris file, sama dengan pin kampanye, baris sesudah run = baris sebelum run |
| R21-01 source lock | `scripts/gate.py` (`source_lock_problems`), `config/source-pins.json`, `scripts/preflight.js` | Key set dan format, status, jumlah file, identitas setiap file terpin dan SHA256SUMS paket, digest tingkat atas dihitung ulang dari komponennya, lock akhir = lock awal kecuali createdAt dan comparedTo; pin baru `kit.dependencyLockSHA256` (juga dicek preflight) |
| R21-02 verdict | `scripts/gate.py` (`receipt_verdict_problems`, `S01.receipt.final-verify`), `scripts/receipt.js` | Verdict receipt = validation.json = hitung ulang; gateExit integer 0/2 sesuai verdict; finalVerify persis {status, exit, at}; `receipt.js complete` menolak kode keluar yang bukan milik verdict |
| R21-02 cakupan | `config/run_contract.json` (`receiptRootFiles`), `scripts/receipt.js`, `scripts/gate.py` | Satu daftar root file untuk receipt dan gate; gate menuntut daftar persis, tanpa duplikat atau tambahan; stageManifests tanpa duplikat |

Batas yang dinyatakan apa adanya:
- `sourceInventoryDigest` tidak dapat dihitung ulang oleh gate offline karena lock tidak menyimpan 358 baris sumbernya.
  Gate memeriksa bentuk dan kesamaannya sebelum/sesudah run. Pemeriksaan ulang byte sumber dilakukan oleh
  `preflight.js source-lock` di awal dan akhir run (V09 membuktikan perubahan sumber di tengah run tertangkap).
- Fixture audit meniru kesalahan produsen sebelum receipt menutup run. Pada run referensi v2.1, semua lock dan receipt
  konsisten; temuan ini tidak membatalkan hasil v2.1.
- Uji: V13–V16 ditambahkan (total 42). Probe penutupan (`r21_closure_probe.py`, di zip pengiriman) dijalankan pada v2.1 dan
  v2.2 dengan fixture yang sama.
