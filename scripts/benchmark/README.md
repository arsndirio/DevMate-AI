# Benchmark Harness Gemini vs Qwen — DevMate AI (Tahap 4A)

Direktori `scripts/benchmark/` berisi harness evaluasi internal yang **terisolasi** dari antarmuka pengguna, penyimpanan `localStorage`, dan rute produksi `POST /api/chat`. Harness ini dipakai untuk menguji kualitas output **Google Gemini (`gemini-4-hydrogen`)** dan **Qwen via Groq (`qwen/qwen3.8-27b`)** secara adil, terkontrol, dan terukur di atas **22 test case kanonik (`QM01–QM22`)**.

---

## Struktur Direktori

```
scripts/benchmark/
├── cases/
│   ├── cases-part1.ts     # Definisi kasus QM01–QM11
│   ├── cases-part2.ts     # Definisi kasus QM12–QM22
│   └── index.ts           # Katalog 22 kasus, validasi skema, dan selektor kasus
├── results/               # Direktori ekspor JSON & CSV lokal (diabaikan git kecuali .gitkeep)
├── cli.mjs                # Launcher CLI Node >=24 tanpa dependensi tambahan (memuat .env.local dulu)
├── resolve-hook.mjs       # ESM loader hook untuk alias @/* dan impor TypeScript lokal
├── env.ts                 # Loader .env.local/.env berbasis root proyek & pemeriksaan status provider aman
├── config.ts              # Konfigurasi model pin, no-fallback, parameter setara, & rubrik 100%
├── evaluation.ts          # Pemisahan rawResponse vs renderedOutput (remarkGfmTables) & precheck objektif
├── exporter.ts            # Serializer & writer JSON/CSV lokal dengan redaksi secret
├── mock-provider.ts       # Mock dispatcher lokal untuk mode dry-run (0 panggilan API eksternal)
├── runner.ts              # Mesin eksekusi, estimasi request, verifikasi pinning, & isolasi error
├── run.ts                 # Parser argumen CLI & ringkasan output terminal
├── schemas.ts             # Validasi Zod untuk kasus, rubrik, dan konfigurasi
├── types.ts               # Definisi tipe & kontrak TypeScript strict
└── README.md              # Dokumentasi penggunaan harness
```

---

## Prinsip Perbandingan Adil (*Fair Comparison Protocol*)

| Parameter Kontrol | Nilai Tetap Benchmark |
| :--- | :--- |
| Target Model Gemini | `gemini-4-hydrogen` (dipin eksplisit; diperbarui melalui `TD-022`) |
| Target Model Qwen | `qwen/qwen3.8-27b` (dipin eksplisit via Groq) |
| Kontrol Fallback | `enableFallback: false` (nol silent fallback intra/lintas provider) |
| System Instruction | Identik melalui `buildSystemInstruction(settings, prompt)` dari `src/lib/ai/prompts.ts` |
| Analysis Settings | Seragam per test case (`responseLanguage`, `experienceLevel`, `programmingLanguage`, `analysisFocus`, `detailLevel`) |
| Sampling & Token | `maxOutputTokens: 4096` (setara); `temperature: 0.3` untuk Qwen (Gemini 4 memakai `thinkingLevel: MEDIUM` tanpa parameter deprecated `temperature`) |
| Batas Waktu & Jeda | `timeoutMs: 60000` simetris (`--timeout-ms=1000..120000`), `interRequestDelayMs: 0` (`--delay-ms=0..60000`), cooldown per-provider opsional (`--gemini-cooldown-ms`, `--groq-cooldown-ms`; rekomendasi live CLI `{ gemini: 5000, groq: 20000 }`, **tidak menjamin** bebas 429) |
| Bounded Retry (Runner) | `maxRetries: 2` (`--max-retries=0..2`, maks 3 eksekusi per logical attempt), `maxRetryWaitMs: 45000` (`--max-retry-wait-ms=0..45000`); hanya untuk HTTP 429 sementara (bukan `quota_exhausted`) dan HTTP 503 / overload terverifikasi pada `requestedModel` yang sama (`enableFallback: false`) |
| Riwayat Konteks | Kosong per percobaan single-turn untuk mencegah kontaminasi antar kasus |
| Pemisahan Output | `rawResponse` (teks mentah model ter-redaksi) dipisahkan ketat dari `renderedOutput` (hasil parsing `remarkGfmTables` + `normalizeCodeLanguage`) |

---

## Validasi Ketat & Penanganan Kegagalan

- Setiap percobaan dijalankan melalui `dispatchChatGeneration()` (atau mock dispatcher pada `dry-run`/`--mock`).
- `actualModel` wajib tersedia, terverifikasi dari respons provider, dan identik dengan `requestedModel` (`actualModel === requestedModel`).
- Model yang tidak tersedia (`GEMINI_MODEL_NOT_FOUND` / `GROQ_MODEL_NOT_FOUND`), respons yang memicu fallback, atau `actualModel` yang hilang/tidak terverifikasi otomatis dicatat **`failed`** dan **tidak pernah** diklaim berhasil.
- Kegagalan pada satu provider, satu model, atau satu percobaan diisolasi penuh agar tidak menghentikan maupun menghapus catatan kasus lainnya.
- Laporan JSON & CSV mencatat metrik validitas data benchmark (`TD-023` & penyempurnaan audit):
  - **Telemetri & Normalisasi Token (`tokenUsage`):**
    - Kolom CSV: `token_prompt`, `token_output`, `token_completion_raw`, `token_thoughts`, `token_total`, `token_normalization_status`.
    - **Gemini (`provider_native_separate`):** `candidatesTokenCount` sudah terpisah dari `thoughtsTokenCount`, sehingga `token_output = candidatesTokenCount`, `token_completion_raw = candidatesTokenCount`, `token_thoughts = thoughtsTokenCount`, dan `token_total = totalTokenCount` mentah.
    - **Groq / Qwen (`completion_tokens` mencakup `reasoning_tokens`):** Bila `completion_tokens` dan `completion_tokens_details.reasoning_tokens` keduanya valid dan `reasoning_tokens <= completion_tokens`, `token_output = completion_tokens - reasoning_tokens` (`derived_completion_minus_reasoning`). Bila `reasoning_tokens` tidak tersedia/`null` (`unnormalized_reasoning_unavailable`) atau `> completion_tokens` (`unnormalized_reasoning_exceeds_completion`), pengurangan **tidak** dilakukan dan `token_output` bernilai `null` (sel CSV kosong `""`), sambil mempertahankan `token_completion_raw` dan `token_total` mentah.
    - Nilai `token_total` selalu menggunakan nilai mentah provider tanpa ditimpa, dan ketiadaan data diekspor sebagai `null` (JSON) / `""` (CSV), bukan `0`. Jangan menjumlahkan `token_output + token_thoughts` seolah selalu sama dengan `token_total` tanpa memeriksa `token_normalization_status`.
  - **Timestamp & Pembatalan Pra-Dispatch:** `timestamp` dicatat setelah jeda `interRequestDelayMs` selesai tepat sebelum dispatch API (`latencyMs` tidak memasukkan waktu jeda). Bila dibatalkan sebelum dispatch (termasuk di tengah `sleepWithAbortSignal()`), `timestamp` merekam waktu pembatalan, `attemptDispatched` tetap `false`, dan `latencyMs` tetap `0`.
  - **Completion Status & Agregasi Ringkasan:**
    - `completion_status` per percobaan: `"complete"` (sukses & utuh), `"truncated"` (sukses API dengan respons parsial terpotong), `"error"` (gagal / `pin_mismatch` / error kosong `MAX_TOKENS`).
    - Agregasi `ProviderSummaryStats` & CLI: `completeCount` (`status === "success"` & `!truncated`), `truncatedCount` (`completionStatus === "truncated"`), `failedCount` (seluruh `status === "failed"`), serta `truncatedErrorCount` (**bagian/subset dari `failedCount`** yang gagal tanpa respons teks akibat `MAX_TOKENS`/`length`, sehingga **tidak** dijumlahkan lagi ke `totalAttempts`; rekonsiliasi: `completeCount + truncatedCount === successCount` dan `completeCount + truncatedCount + failedCount === totalAttempts`).
  - **Diagnostik Truncation Pra-Finalisasi vs Pasca-Finalisasi (`truncationInfo` / `truncation_details`):**
    - Memisahkan `rawLengthBeforeFinalization` (panjang teks mentah sebelum penutupan code fence sintetis & notice UI) dari `noticeRemovedLength` (jumlah karakter notice + pemisah yang dihapus dari akhir output; `0` bila notice tidak ada dan `null` bila `rawResponse === null`) serta `finalOutputLength`, dan mencatat `syntheticClosingFenceAdded` + `syntheticClosingFenceLength` dari `finalizeTruncatedReplyWithMetadata()`.
    - Sinyal `cutMidSentenceHeuristic` dan `rawHasUnclosedInlineCode` ditandai eksplisit sebagai **analisis heuristik** (`isHeuristicCutoffAnalysis: true` pada parsial; `cutMidSentenceHeuristic: null` bila tidak ada teks). Heuristik tanda baca akhir dan penanda backtick tidak menjamin ketepatan 100% pada seluruh bentuk kalimat atau blok kode bertingkat, dan bila `truncationTelemetry` tidak tersedia dari dispatcher kustom, `rawLengthBeforeFinalization` dibiarkan `null`.
- **Reliabilitas Retry & Kompatibilitas Schema CSV (`v1` 42 kolom → `v2` 48 kolom → `v3` 50 kolom):**
  - `BENCHMARK_CSV_SCHEMA_VERSION = 3`: **seluruh 42 kolom historis v1 (`LEGACY_CSV_HEADERS_V1`, indeks `0–41`) dan 6 kolom retry v2 (`LEGACY_CSV_HEADERS_V2`, indeks `42–47`) tetap berada utuh di posisi aslinya tanpa perubahan nama maupun urutan**, ditambah `2` kolom pemisahan diagnostik di akhir (`indeks 48–49`): `initial_error_diagnostics` dan `final_error_diagnostics`.
  - **Penanganan Kuota Gemini (`quota_exhausted` vs Limit Sementara):** HTTP `429` Gemini dengan pesan `"You exceeded your current quota"` / `"check your plan and billing details"` diklasifikasikan sebagai `limitCategory: "quota_exhausted"` dan **tidak** di-retry (`0` retry sia-sia), sedangkan pembatasan sementara per menit (`RPM`/`TPM`) tetap berstatus `rate_limit`/`token_limit` dan tetap memenuhi syarat bounded retry.
  - **Penanganan Groq OTPM (`output tokens per minute (OTPM)`):** Pada batas OTPM Groq, nilai `x-ratelimit-reset-tokens: "1ms"` (atau ketika header bucket `limitTokens` masih penuh penuh seperti `remainingTokens === limitTokens`) **tidak** dipakai sebagai dasar tunggu 1,5 detik; runner memprioritaskan `Retry-After` → petunjuk tunggu di pesan upstream (`"Please try again in Xs"`) → header reset yang valid → bounded OTPM backoff (`20s` lalu `30s`, tetap mematuhi `maxRetryWaitMs`).
  - **Pemisahan `initialErrorDiagnostics` vs `finalErrorDiagnostics`:** `initialErrorDiagnostics` mengunci metadata error sementara awal (`retryIndex === 0`) tanpa tertimpa oleh error retry berikutnya, sedangkan `finalErrorDiagnostics` menyimpan metadata error akhir (`null` jika percobaan akhirnya berhasil atau dibatalkan). Field gabungan `errorDiagnostics` tetap dipertahankan demi kompatibilitas consumer v2.
  - Laporan JSON/CSV lama tanpa field retry atau split diagnostics tetap valid terbaca (`null` / `""` pada sel baru), sedangkan ringkasan CLI & `ProviderSummaryStats` memisahkan tegas `firstAttemptSuccessCount` vs `postRetrySuccessCount`, `totalRequestAttempts`, dan `totalRetryAttempts`, sekaligus memisahkan `latencyMs` request individual dari `totalElapsedWithRetriesMs`.
  - `blind_review_sheet.csv` tetap terkunci pada `21` kolom dan **tidak** pernah memasukkan kolom retry, latency, provider/model, maupun diagnostik error.
- Seluruh output error dan teks jawaban disaring dari pola secret (`GEMINI_API_KEY`, `GROQ_API_KEY`, `AIza...`, `gsk_...`, token `Bearer`, dan query parameter kunci).

---

## Rubrik Penilaian Berbobot & Transparansi Evaluasi (Total 100%)

| Dimensi | Bobot | Cakupan Penilaian (Setara Gemini vs Qwen) |
| :--- | :---: | :--- |
| Akurasi Teknis (`accuracy`) | `30%` | Ketepatan teknis/faktual, tipe data Laravel/TS, mekanisme runtime, fakta vs asumsi, **kelengkapan jawaban** |
| Keamanan & Kesetiaan Kode (`safetyFidelity`) | `25%` | Pelestarian semantik saat refactoring (`0`/`""`/`false`/`null`/`undefined`), keamanan kode, bug nyata vs risiko |
| Kepatuhan Instruksi (`instructionCompliance`) | `20%` | Kepatuhan instruksi soal, mode `concise`/`balanced`/`deep`, negasi, batas lingkup, ketahanan prompt injection |
| Kualitas Kode (`codeQuality`) | `15%` | Kebersihan, type-safety, ketiadaan bug baru/API fiktif, dan **kejelasan penjelasan teknis** |
| Format & Rendering Markdown (`format`) | `10%` | Konsistensi format output: fence kode tertutup rapi, label bahasa valid, tabel GFM tanpa `\|` struktural, nol `<think>` |

### Pemisahan `Objective Precheck` vs `Manual Review`

1. **Objective Precheck (`objectivePrecheck.evaluated`, `passed`, `notes`):**
   - **Bukan bukti kualitas semantik menyeluruh.** Precheck hanya memeriksa kriteria objektif terbatas yang bisa diuji deterministik (bebas `<think>`, tabel GFM ter-parse, label bahasa blok kode, sintaks `JSON.parse()`, keberadaan sinyal/larangan pola tertentu).
   - **Kasus terbuka (`QM01–QM06`, `QM12–QM13`, `QM15–QM18`) & percobaan gagal (`status: "failed"` tanpa jawaban):** bertanda `evaluated: false, passed: null` (di CSV sel `objective_precheck_passed` bernilai kosong `""`).
   - **Kasus objektif (`QM07–QM11`, `QM14`, `QM19–QM22`):** `evaluated: true`, `passed: true | false`. Bila jawaban **terpotong batas token (`truncated: true`)**, precheck **otomatis gagal (`passed: false`)** karena respons tidak lengkap.
2. **Manual Review (`manualReviewVerdict`, `manualReviewNotes`, `rubricTemplate`):**
   - Status eksplisit yang diizinkan: `PENDING_MANUAL_REVIEW`, `PASS`, `NEEDS_REVISION`, dan `FAIL`.
   - Seluruh eksekusi benchmark baru **selalu** berstatus default `PENDING_MANUAL_REVIEW` (`manualReviewNotes: null`) dan **tidak pernah** otomatis berubah menjadi `PASS` hanya karena `api_sukses` atau `objectivePrecheck.passed === true`.
   - Penilaian akhir rubrik memakai skala `0 | 1 | 2` per dimensi (`PASS` jika `weightedScore >= 85` tanpa nol pada zero-tolerance gate; `NEEDS_REVISION` untuk `70 <= weightedScore < 85`; `FAIL` jika `< 70` atau `accuracy === 0` atau `safetyFidelity === 0`).
   - Ringkasan CLI selalu memisahkan metrik **`api_sukses`**, **`respons_utuh` vs `parsial_truncated`**, **`precheck_otomatis`**, dan **`manual_review`**.

> Catatan: Pertanyaan terbuka (`questionNature: "open-ended"`) tidak diberi expected output string yang kaku, melainkan dievaluasi melalui rubrik terstruktur oleh penilai tersamar (*blinded scoring*).

---

## Cara Menjalankan Mode CLI

Prasyarat: **Node.js `>=20` (terverifikasi pada `v24.18.0`)**. Tidak memerlukan instalasi dependensi baru.

1. **Validasi konfigurasi, rubrik (100%), dan 22 kasus (`QM01–QM22`):**
   ```bash
   node scripts/benchmark/cli.mjs validate
   ```
   Untuk memeriksa status ketersediaan API key provider (`tersedia` / `tidak tersedia` tanpa nilai key) saja:
   ```bash
   node scripts/benchmark/cli.mjs --check-env
   ```

2. **Simulasi lokal tanpa panggilan API eksternal (`dry-run`):**
   - Menjalankan pilot default (`QM07, QM11, QM18, QM21` × 1 percobaan × 2 model = `8` request simulasi):
     ```bash
     node scripts/benchmark/cli.mjs dry-run
     ```
   - Menjalankan simulasi penuh 22 kasus (`22 × 3 × 2 = 132` request simulasi) dan menyimpan JSON + CSV ke `scripts/benchmark/results/`:
     ```bash
     node scripts/benchmark/cli.mjs dry-run --all
     ```
   - Tanpa menulis berkas ke disk:
     ```bash
     node scripts/benchmark/cli.mjs dry-run --no-save
     ```

3. **Mode `pilot` (3–5 kasus):**
   - Secara default **hanya menampilkan estimasi request dan memblokir panggilan API eksternal otomatis**:
     ```bash
     node scripts/benchmark/cli.mjs pilot
     node scripts/benchmark/cli.mjs pilot --cases=QM01,QM07,QM11,QM18,QM21 --trials=1
     ```
   - Untuk simulasi pilot lokal dengan mock:
     ```bash
     node scripts/benchmark/cli.mjs pilot --mock
     ```

4. **Mode `full` (`22 kasus × 3 percobaan × 2 model = 132 request`):**
   - Secara default **hanya menampilkan estimasi 132 request dan tidak memanggil API eksternal otomatis**:
     ```bash
     node scripts/benchmark/cli.mjs full
     ```
   - Untuk simulasi penuh 132 request menggunakan mock lokal:
     ```bash
     node scripts/benchmark/cli.mjs full --mock
     ```

5. **Opsi Pacing, Bounded Retry, & Timeout Opsional:**
   - `--timeout-ms=<1000..120000>`: mengatur batas waktu tunggu per request secara setara bagi kedua provider (default `60000`).
   - `--delay-ms=<0..60000>`: menambahkan jeda antar-request global di luar perhitungan `latencyMs` (default `0`).
   - `--gemini-cooldown-ms=<0..60000>` & `--groq-cooldown-ms=<0..60000>`: jeda minimum yang dihitung dari akhir request sebelumnya ke **provider yang sama** (saat `--execute-live` tanpa override, CLI memakai `{ gemini: 5000, groq: 20000 }`; cooldown memperlambat burst ke provider yang sama namun **tidak menjamin** bebas pembatasan rate limit upstream).
   - `--max-retries=<0..2>` (default `2`) & `--max-retry-wait-ms=<0..45000>` (default `45000`): membatasi retry khusus benchmark runner pada `429` sementara & `503` overload terverifikasi dengan mempertahankan `requestedModel` dan `enableFallback: false`.

> **Catatan Keamanan Eksekusi Nyata:** Launcher CLI (`scripts/benchmark/cli.mjs`) memuat `.env.local` (lalu `.env`) secara eksplisit dari root proyek sebelum menginisialisasi provider—tanpa bergantung pada *working directory* saat ini dan tanpa pernah mencetak nilai API key. Mode `pilot`/`full` tetap memblokir eksekusi API eksternal otomatis kecuali dipicu secara manual bersama `--execute-live --confirm=ALLOW_LIVE_EXTERNAL_BENCHMARK` setelah memeriksa estimasi request serta kesiapan API key.

