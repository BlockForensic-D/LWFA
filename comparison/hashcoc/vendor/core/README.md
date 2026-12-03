# LWFA v0.5.1 — koreksi audit implementasi
+
+Versi ini memperbaiki v0.5.0 yang terdapat dalam handoff 16 September 2026. Gunakan namespace baru **lwfaContractV051**, version **0.5.1**, sequence **1**. Profil alpha0, pi0-m2, dan nu0-m2 menjadi **version 5** dengan digest baru. Record dan hasil lama tetap berada pada namespace v0.5.0; tidak ada migrasi atau reinterpretasi profil lama.
+
+## Menjalankan di lab
+
+Tempatkan folder ini sebagai `$LWFA_FABRIC_ROOT/lwfa-v0.5.1`, berdampingan dengan source v0.5.0. Default fabric root: `$HOME/2labforensic/fabric-samples`.
+
+```bash
+export LWFA_FABRIC_ROOT="$HOME/2labforensic/fabric-samples"
+cd "$LWFA_FABRIC_ROOT/lwfa-v0.5.1"
+bash scripts/run-update.sh
+```
+
+Script memakai network, identitas empat role, Docker image Node 22, dan enrollment yang sudah ada. Ia memeriksa source serta jurnal kasus v0.5.0 sebelum/sesudah, menjalankan tes native, deploy chaincode dengan nama baru, lalu menjalankan smoke M2, M3, dan koreksi audit. Script tidak membangun infrastruktur. Jika namespace baru sudah ada tanpa receipt source yang cocok, script berhenti untuk mencegah pemakaian kode yang tidak dapat diidentifikasi.
+
+`scripts/run-all.sh` adalah alias entry point baru. `client/audit-smoke.js` memakai kasus terpisah `LWFA-AUDIT-051`; kasus M3 utama tetap memiliki 32 record.
+
+## Perubahan perilaku
+
+1. Semua observation menggunakan channel transaksi sebenarnya. CHECKS tetap harus mengikuti chi yang valid; REJECTED_INPUT tidak bergantung pada chi yang justru sedang ditolak.
+2. `rejectionObservation()` memeriksa bahwa snapshot reviewer pada kappa memuat request yang dituju. Kontrak tidak mengautentikasi header block hanya dari parameter checkpoint.
+3. Metadata wajib yang tidak cocok menghasilkan Context=UNSATISFIED, tanpa backfill atau rerun. Input yang tidak terikat/berformat salah menghasilkan REJECTED_INPUT. Kegagalan I/O atau sumber history tetap error operasional.
+4. Exporter dapat mempertahankan descriptor saat byte blob/tool tidak tersedia. Blob menjadi NOT_OBTAINED; tool yang tidak diperoleh membuat rerun NOT_RUN. Digest executable tetap harus telah dideklarasikan untuk adapter paket ini.
+5. Inventaris direktori hanya menerima manifest dan path descriptor; menolak file/direktori tambahan, symlink, path duplikat/traversal. Batas: 512 file, 128 MiB total, 16 MiB tiap blob/tool, 1 MiB manifest. Paket harus tetap tidak berubah selama verifikasi.
+6. Hash manifest adalah SHA-256 **byte UTF-8 asli**, termasuk spasi/newline. Writer menghasilkan canonical JSON tanpa newline; verifier tidak melakukan normalisasi sebelum memeriksa hash. Format tetap LWFA_PACKAGE_2.
+
+## Pemeriksaan lokal dan status
+
+```bash
+npm ci --prefix chaincode
+npm test
+npm run release:check
+```
+
+Lihat `../VALIDATION.md` untuk hasil build update. Tes lokal tidak membuktikan deployment, endorsement, SmartBFT, performa jaringan, atau eksperimen forensik final telah dijalankan. Script runtime hanya mencetak PASS setelah assertion terkait terpenuhi.
+
+Dokumen M2/M3 dan API sebelumnya tetap menjelaskan mekanisme dasar. Aturan koreksi pada README ini dan profil version 5 menjadi acuan untuk versi baru.
+
