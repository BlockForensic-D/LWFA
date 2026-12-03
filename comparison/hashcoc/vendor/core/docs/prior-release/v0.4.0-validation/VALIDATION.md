# Validasi paket kandidat v0.4.0

## Hasil yang benar-benar dijalankan di lingkungan penyusunan

Lingkungan: Node.js v22.16.0, npm 10.9.2, Linux. Tidak tersedia Docker daemon,
peer Fabric, CA, sertifikat lab, atau jaringan penelitian dalam lingkungan ini.

| Pemeriksaan | Hasil | Batas bukti |
|---|---|---|
| `npm run test:isolated` | **190 PASS, 0 FAIL, 0 SKIP** | Test double SDK diaktifkan eksplisit; bukan Fabric live |
| Regresi asal | 127 skenario dipertahankan | Ekspektasi profile diperbarui dari v2 menjadi v3 |
| Tes runner/admission v0.4 | 36 skenario | Tool fixture benar-benar dieksekusi dengan Node host; sandbox Docker tidak dijalankan |
| Tes history/protobuf | 10 skenario | Blok protobuf fixture + vector header block 13 dari log baseline; bukan pengambilan QSCC live |
| Tes package verifier | 16 skenario | Metadata/byte/path/omission/chronology terkontrol |
| Tes orchestrator end-to-end lokal | 1 skenario | Adapter Fabric in-memory, eksekusi tool Node nyata, dua versi dan retry |
| `bash -n scripts/run-all.sh` | PASS | Pemeriksaan sintaks shell, bukan deployment |
| `node release-check.js` | PASS | 21 file JS/CJS, konsistensi lock, profile, sembilan method publik, isolasi package chaincode |
| `state.js`, `index.js` dibanding baseline | Identik byte-for-byte | Tidak diubah oleh update |

Log gabungan final: `all-isolated.tap`. Log subset lainnya adalah hasil antara
selama pengembangan; rujukan final seluruh source adalah log gabungan dan
`source-manifest.json`.

## Hasil yang belum dijalankan di lingkungan penyusunan

- `npm test` dengan SDK native terinstal untuk source v0.4 final.
- Generate metadata Fabric SDK native untuk source v0.4.
- Peluncuran container Docker runner aktual, pengendalian resource, dan cleanup timeout.
- Deployment `lwfaContractV04` serta endorsement/commit nyata pada tiga peer.
- Pembacaan QSCC melalui TLS/ACL organisasi lab.
- Kampanye gangguan, pengukuran kinerja, dataset SecResponse, M3, atau pemenuhan PCC penuh.

Percobaan instalasi dependency native di lingkungan penyusunan tidak dapat
menyelesaikan akses registry. Karena itu tidak ada klaim SDK/native/network PASS.
Tidak ada fallback diam-diam: `scripts/run-all.sh` harus lulus instalasi dependency,
`npm test` native, release check, dan metadata di image Node 22 milik lab sebelum
melakukan deployment.

## Apa yang dibuktikan tes lokal

Tool yang dipin benar-benar memproses fixture sehingga output normal dibandingkan
sebagai `EXECUTED_MATCH`. Kondisi output acuan salah sejak registrasi dibandingkan
sebagai `EXECUTED_MISMATCH`. Error/timeout diuji melalui hasil executor terkontrol,
bukan fault injection terhadap daemon Docker aktual. Argumen sandbox diperiksa
sebagai struktur argumen dan tidak dianggap bukti isolasi kernel.

Tes orchestrator menggunakan mock yang dinyatakan eksplisit, menghasilkan 17 record
lokal, 10 penolakan proposal terarah, dan mempertahankan jumlah record saat retry.
Angka tersebut adalah hasil harness lokal, bukan transaksi Fabric yang sudah
terjadi. File `results/runtime-v0.4.0/summary.json` belum tersedia sampai script lab
dijalankan dan seluruh kriterianya lulus.

## Kriteria keberhasilan runtime lab

1. SDK native + metadata berhasil; definition v0.4.0 sequence 1 terbaca dari 3 org.
2. Fresh case mencapai 17 journal entries tanpa mutasi lain; setiap receipt berhasil
   ditautkan ke transaksi VALID pada blok peer.
3. Org3 menyusun snapshot dari QSCC full blocks, bukan dari orderer atau cache investigator.
4. Versi 1 menghasilkan EXECUTED_MATCH; versi 2 menghasilkan EXECUTED_MISMATCH.
5. Sepuluh negative proposals ditolak dengan kode yang diharapkan; journal tidak berubah.
6. REPORT v1 dan journal kasus baseline v0.3.1 tetap identik.

`PASS` runtime hanya muncul setelah pemeriksaan tersebut, bukan dari exit code
komparator yang di-hard-code atau status query proposal 200 semata.
