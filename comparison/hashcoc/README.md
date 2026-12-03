# Pembanding hash-CoC — LWFA/PCC

Versi 0.1.0, 5 Oktober 2026.

Paket ini menyediakan **hash-CoC reference baseline**, runner perbandingan berpasangan, 14 uji validasi, dan hasil pemeriksaan offline terhadap 24 pasangan input dari 10 keluarga skenario PCC v0.8.1 existing. Mulai membaca dari `RINGKASAN_HASIL.md`.

Tujuan evaluasi: **ketika integritas file dan keterikatan versi sudah diperiksa, informasi tambahan apa yang diberikan kewajiban konteks dan disclosure PCC?**

## Keputusan metodologi

Baseline dibuat khusus sebagai pembanding dengan kewajiban pemeriksaan yang dikurangi. Kedua pemeriksa memakai representasi LWFA, blok Fabric, checkpoint reviewer, request, versi, paket, dan presented disclosure yang sama pada setiap baris perbandingan. Baseline bukan salinan implementasi paper lain dan bukan sistem CoC independen. Desain ini paling tepat disebut **paired reference-checker comparison / obligation ablation**.

Catatan yang tersedia memungkinkan pemeriksaan jejak registrasi: record apa, versi berapa, aktor siapa, transaction ID, dan posisi bloknya. Data ini tidak memodelkan semua peristiwa serah-terima penguasaan barang bukti. Karena itu, judul yang defensibel untuk paper adalah **“Comparison with a hash-and-registration-trace reference baseline”**, dengan istilah singkat hash-CoC reference baseline setelah definisinya dijelaskan.

Sebagai latar konsep, B-CoC membahas integritas dan penelusuran pemegang bukti: [Bonomi, Casini & Ciccotelli, B-CoC](https://drops.dagstuhl.de/entities/document/10.4230/OASIcs.Tokenomics.2019.12). Paket ini **tidak mereproduksi atau mengukur implementasi B-CoC**.

## Apa yang dibandingkan

| Dimensi | Hash-CoC reference baseline | LWFA/PCC existing |
|---|---|---|
| Blok, checkpoint, commitment record | Dicek melalui loader bersama | Dicek melalui loader bersama |
| Identitas aktor vs creator transaksi | Dicek | Dicek oleh disclosure/creator binding |
| Request, paket, target versi, basis, dan manifest | Dicek | Dicek |
| Hash dan ukuran file bukti yang tersedia | Dicek terhadap descriptor yang terikat ledger | Dicek setelah prasyarat binding dan konteks terpenuhi |
| File yang tidak tersedia | `NOT_OBTAINED` | `NOT_OBTAINED`, bila mencapai pemeriksaan byte |
| Hash file alat yang dideklarasikan | Dicek; alat tidak dieksekusi | Pemeriksaan paket existing; alat tidak dieksekusi |
| Jejak registrasi record/versi | Dicatat beserta aktor, txID, blok/index | Tersedia dari replay yang sama |
| Kelengkapan dependency material yang harus disertakan | `NOT_EVALUATED` | Direkonstruksi menurut target dan scope |
| Kelengkapan limitation/challenge pada basis review | `NOT_EVALUATED` | Dicek |
| Kelengkapan presented review history | `NOT_EVALUATED` | Dicek bila disclosure dipresentasikan |
| Makna challenge, predecessor, prior review, disposition, dan perbedaan waktu checkpoint | `NOT_EVALUATED` | Diberi disclosure/flag sesuai aturan |
| Otorisasi aktor sesuai scope | `NOT_EVALUATED` | Scoped authority replay |
| Kontinuitas serah-terima penguasaan bukti | Tidak diuji; record transfer tidak tersedia | Tidak dievaluasi sebagai protokol transfer pada eksperimen ini |
| Menjalankan ulang prosedur forensik | `NOT_RUN` | `NOT_RUN` pada entrypoint yang dipakai |

Baseline bukan sekadar membandingkan dua string hash. Ia juga mengikat descriptor pada record ledger, memastikan paket ditujukan ke request dan versi yang benar, mengecek identitas creator, dan memeriksa kronologi checkpoint. Namun ia tidak menafsirkan catatan mana yang wajib muncul agar sebuah kesimpulan dapat diperiksa.

Baseline mengecek cakupan blob untuk **material yang disertakan**, bukan menurunkan himpunan dependency material yang wajib disertakan. Kelengkapan dependency berada di luar profil baseline dan dicatat eksplisit dalam `baseline-spec.json`. Tidak ada percobaan penghilangan dependency material baru dalam 24 baris hasil ini.

## Menjalankan ulang

Prasyarat: Node.js >=20.19, npm, dan folder campaign asli yang sudah diekstrak. Folder tersebut harus berisi `network-binding.json` dan `cases/`. Arsip sumber experiment adalah `pcc-full-pc20261002T014736-review081-20261002T030800436249Z.tar.gz`. Gunakan folder campaign di dalam hasil ekstraksinya, bukan folder root source v081.

```bash
cd LWFA_HashCoC_Comparison_v010
npm run setup

# Ganti path ini dengan lokasi campaign hasil eksperimen Anda.
export LWFA_CAMPAIGN="/path/ke/campaign"

npm test
npm run compare -- --campaign "$LWFA_CAMPAIGN" --out results/recheck-01
```

`npm run setup` memasang dependency Fabric SDK 2.5.8 dari lockfile disclosure; hanya tahap pemasangan dependency yang membutuhkan akses registry. Pemeriksaan setelah itu berjalan offline. Pilih folder output baru untuk setiap eksekusi. Runner menolak menimpa folder hasil existing atau menulis ke dalam campaign.

Perintah di atas tidak membutuhkan Docker atau Fabric aktif, tidak mengirim transaksi, tidak deploy chaincode, dan tidak mengubah campaign. Gunakan perintah root paket ini; script deploy/run lama di dalam `vendor/` disertakan sebagai source asli, bukan langkah untuk eksperimen pembanding ini.

Pada validasi yang disertakan, pemeriksaan dijalankan dengan Node v24.19.0 dan Fabric SDK 2.5.8 yang sudah tersedia dari source pengguna. Fresh install npm pada mesin lain belum dijalankan di sini. Tidak ada klaim waktu verifikasi atau performa dari durasi test runner.

## Alur runner dan jejak audit

1. Memeriksa hash source vendor terhadap `source-origin.json`.
2. Mengunci hash semua file campaign sebelum evaluasi. Lock ini merupakan pencatatan lokal input yang tersedia, bukan bukti asal-usul independen.
3. Membaca blok `.pb` asli dari blok 0 sampai checkpoint setiap pasangan, menghitung ulang hash/urutan blok, dan melakukan replay record pada namespace/case yang tepat.
4. Menurunkan identitas creator transaksi menggunakan Fabric `ClientIdentity`, bukan mengganti identitas tersebut dengan deklarasi aktor di record.
5. Memberikan input yang sama kepada baseline dan entrypoint PCC existing, `assessResearchPackage`. JSON assessment tersimpan tidak digunakan oleh kedua checker sebagai input keputusan.
6. Membandingkan hasil PCC baru dengan assessment tersimpan menggunakan kesetaraan JSON canonical. Kesetaraan ini memeriksa reproduksibilitas, bukan membuktikan kebenaran ground truth.
7. Menulis hasil per dimensi dan menghitung ulang hash campaign setelah eksekusi untuk memastikan file sumber tidak berubah.

`pairedInputSHA256`, `baselineInputSHA256`, dan `pccInputSHA256` harus identik dalam setiap hasil. Digest memakai JSON dari daftar path/ukuran/hash file yang diurutkan secara deterministik. File assessment tersimpan tidak masuk digest input keputusan tiap pasangan; file itu masuk lock campaign keseluruhan sebagai bahan pemeriksaan reproduksibilitas.

`implementation-lock.json` mencatat hash implementasi dan spesifikasi yang dipakai. Source vendor dipertahankan identik dengan embedded client pada `LWFA_PCC_Evaluation_v081.zip`; memakai client yang kebetulan bernama v0.5.1 dari release lain berpotensi berbeda. Hash ZIP sumber: `05a7d5a75481d161cdab14f9b3f4585cbc62a3ac94e9e79a25ade03e2d031525`.

## Membaca hasil

- `MATCH` hanya berlaku untuk dimensi yang disebut, misalnya binding. Ia bukan putusan seluruh bukti diterima.
- `VALID` pada baseline berarti struktur input dapat diproses; selalu baca `materialResults` dan `toolResults` secara terpisah.
- `HASH_MATCH` berarti byte sesuai descriptor yang terikat ledger. Ia tidak menjamin isi atau kesimpulan benar.
- `NOT_OBTAINED` berarti byte tidak tersedia; jangan digabung dengan `HASH_MISMATCH`.
- `NOT_EVALUATED` berarti kewajiban itu tidak dilakukan baseline. Jangan mengubahnya menjadi PASS, FAIL, false acceptance, atau false negative.
- `context: UNSATISFIED` berarti konteks yang diwajibkan tidak disertakan tepat. Pada kondisi ini, entrypoint PCC dapat berhenti sebelum membaca byte; `materialResults: []` harus dibaca sebagai **belum diperiksa**, bukan “semua hash cocok”.
- `presentedDisclosureCheck: NOT_PRESENTED` berarti tidak ada paket disclosure terpisah yang diserahkan. PCC tetap menghitung disclosure canonical dari snapshot; status itu bukan kegagalan kelengkapan.
- Flag challenge adalah informasi yang wajib diungkap, bukan putusan bukti palsu. Hilangnya flag sesudah disposition tidak menghapus record riwayatnya.

SR-04 dan SR-05 omission memakai manifest baru yang benar-benar terikat package record baru pada eksperimen asli. Perbedaannya bukan sekadar menghapus isi manifest tanpa memperbarui commitment. Ini penting: hash paket dan byte dapat cocok, sementara konteks yang diwajibkan tetap tidak lengkap.

SR-03 correct-version adalah kontrol untuk **version binding**. Ia masih dapat memiliki flag challenge predecessor. Jangan menyebut semua baris berlabel control “bebas seluruh masalah”.

## Cakupan dan batas klaim

Ini **analisis ulang offline terhadap rekaman eksperimen Fabric yang sebelumnya live**, bukan eksperimen Fabric baru. Ada 24 pasangan checker, berasal dari 10 keluarga skenario yang saling berkaitan dalam satu bounded SecRespond reference case. Angka itu bukan 24 kasus forensik independen, bukan 24 pengulangan statistik, dan bukan evaluasi terhadap seluruh dataset SecRespond.

Pemilihan skenario bersifat purposive dan retrospektif; hasil PCC sudah diketahui saat baseline dirancang. Keluarga yang dipakai: SR-00, SR-01, SR-03, SR-04, SR-05, SR-10, SR-13, SR-13b, SR-14, SR-16. Mereka mencakup kontrol integritas, kesalahan binding, availability, omission, dan disclosure. Jangan menggeneralisasi hasil ini ke seluruh jenis gangguan atau seluruh sistem hash-CoC.

Keduanya menggunakan parser/representasi ledger dan sebagian utilitas yang sama. Ini mengendalikan input dalam ablation, tetapi membatasi independensi implementasi dan dapat membawa bug bersama. Hasil tambahan PCC menunjukkan konsekuensi dari kewajiban pemeriksaannya, bukan bukti bahwa setiap sistem lain yang menggunakan hash tidak mungkin menyediakan fitur konteks.

Checkpoint reviewer serta metadata VALID dari akuisisi peer Org3 asli tetap menjadi asumsi kepercayaan. Runner memeriksa konsistensi receipt, raw blocks, record commitment, dan binding identitas secara offline; ia tidak membuat koneksi TLS baru atau memverifikasi ulang tanda tangan, MSP, endorsement, dan konsensus secara independen. Hash lock yang baru dibuat tidak mengautentikasi ulang asal rekaman.

Independent oracle approval pada studi awal masih belum selesai; paket ini tidak mengubah status itu. Laporan yang aman menggunakan istilah **conformance, reproduction, dan scope of checks**, bukan akurasi kebenaran forensik atau admissibility. Tidak dihitung detection rate, false acceptance rate, p-value, maupun confidence interval dari baris yang saling berkaitan ini.

Perbandingan ini tidak menggunakan payload Figure 1/2 dan tidak menghasilkan pengukuran TPS, latency, atau overhead chaincode. Tidak perlu menjalankan ulang Figure 1/2 untuk mereproduksi hasil pembanding ini.

## Isi paket

| Lokasi | Isi |
|---|---|
| `baseline-spec.json` | Kemampuan, batas, dan status baseline |
| `comparison-plan.json` | Mapping 24 pasangan ke file sumber; outcome-known dicatat |
| `lib/baseline.js` | Implementasi pembanding |
| `lib/campaign.js` | Loader blok, checkpoint, identitas, dan input lock |
| `bin/compare.js` | Runner dan keluaran CSV/JSON |
| `tests/comparator.test.js` | 14 uji kontrol dan reproduksi |
| `vendor/` | Source existing yang tidak dimodifikasi; dependency npm tidak dibundel |
| `results/offline-20261005/comparison.csv` | Ringkasan semua pasangan |
| `results/offline-20261005/results.json` | Hasil terperinci kedua checker |
| `results/offline-20261005/trials/` | Hasil terpisah per pasangan |
| `results/offline-20261005/input-lock.json` | Hash 20.894 file campaign sebelum eksekusi |
| `validation/` | Output uji dan receipt eksekusi paket ini |

Raw campaign tidak digandakan ke ZIP ini. Gunakan arsip asli Anda untuk menjalankan ulang; hasil dan hash input disertakan agar eksekusi tersebut dapat dibandingkan.
