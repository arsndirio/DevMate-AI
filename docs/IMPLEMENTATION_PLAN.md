# IMPLEMENTATION_PLAN.md — Rencana Implementasi DevMate AI

> **Aturan Pelaporan Status:**
> - `Not Started` — Belum dikerjakan
> - `In Progress` — Sedang dikerjakan
> - `Blocked` — Menunggu keputusan atau dependency lain
> - `Done` — Selesai dan telah diverifikasi dengan bukti aktual
>
> **JANGAN tandai Done tanpa menjalankan verifikasi dan mencatat hasilnya.**

---

## Tahap 0 — Foundation & Engineering Standards

**Status: Done**
**Selesai:** 2026-10-15
**Tujuan:** Menyiapkan fondasi proyek, standar engineering, dan panduan permanen.

### Deliverables
- [x] Direktori proyek diperiksa dan terkonfirmasi kosong
- [x] Stack teknologi dikunci dan didokumentasikan
- [x] `package.json` dengan dependency yang kompatibel
- [x] `tsconfig.json` dengan strict mode aktif
- [x] `next.config.ts` dengan security headers dasar
- [x] `vitest.config.ts` terkonfigurasi
- [x] `eslint.config.mjs` dengan aturan TypeScript
- [x] `src/app/layout.tsx` — Root layout dengan metadata
- [x] `src/app/page.tsx` — Halaman placeholder
- [x] `src/app/globals.css` — Design tokens dasar
- [x] `src/lib/utils/cn.ts` — Utility pertama dengan unit test
- [x] `src/test/setup.ts` — Vitest setup
- [x] Struktur folder `src/` sesuai blueprint
- [x] `AGENTS.md` — Panduan permanen untuk AI agent
- [x] `docs/PROJECT_BLUEPRINT.md`
- [x] `docs/IMPLEMENTATION_PLAN.md`
- [x] `docs/TECH_DECISIONS.md`
- [x] `docs/QUALITY_CHECKLIST.md`
- [x] `.env.example` tanpa secret asli
- [x] `.gitignore` yang mengecualikan secret dan build output
- [x] `README.md` yang akurat sesuai status aktual
- [x] Git repository diinisialisasi
- [x] Initial commit dibuat

### Verifikasi Tahap 0
```bash
npm run typecheck   # PASS: 0 errors
npm run lint        # PASS: 0 errors
npm run test        # PASS: 1 file, 4 tests passed
npm run build       # PASS: Compiled successfully, 3/3 static pages generated
```

**Hasil Aktual (2026-10-15):**
- `npm run typecheck`: **PASS** (TypeScript 7.0.2 compiler memeriksa seluruh codebase tanpa error)
- `npm run lint`: **PASS** (ESLint 9 flat config + Babel parser memeriksa file `.ts` dan `.tsx` tanpa error)
- `npm run test`: **PASS** (Vitest 5.0.5 menjalankan 4 unit tests untuk `cn()` utility dalam 1.27s)
- `npm run build`: **PASS** (Next.js 16.4.1 Turbopack berhasil mengompilasi production build dan merender rute statis)

---

## Tahap 1 — Design System & Layout Dasar

**Status: Done**
**Selesai:** 2026-10-16
**Dependency:** Tahap 0 selesai
**Tujuan:** Implementasi design system lengkap dan shell layout aplikasi.

### Deliverables
- [x] Design tokens lengkap di `globals.css` (colors, spacing, typography, shadows)
- [x] `src/components/layout/Header.tsx` — Header dengan branding, badge status, & toggle
- [x] `src/components/layout/Sidebar.tsx` — Sidebar navigasi, status model, & riwayat
- [x] `src/components/ui/Button.tsx` — Komponen Button dengan variants dan typed props
- [x] `src/components/ui/Badge.tsx` — Komponen Badge status & indikator bahasa
- [x] `src/components/ui/Icon.tsx` — Set ikon SVG konsisten tanpa emoji UI
- [x] Responsive layout dasar (mobile backdrop, desktop layout)
- [x] PostCSS configuration (`postcss.config.mjs`) untuk kompilasi Tailwind v4

### Verifikasi
- `npm run typecheck`: **PASS** (0 errors)
- `npm run lint`: **PASS** (0 errors)
- `npm run test`: **PASS** (4 unit tests pass)
- `npm run build`: **PASS** (Turbopack static pages compiled)

---

## Tahap 2 — Chat Interface (UI Only, No AI)

**Status: Done**
**Selesai:** 2026-10-16
**Dependency:** Tahap 1 selesai
**Tujuan:** Bangun UI chat yang fungsional tanpa koneksi AI.

### Deliverables
- [x] `src/types/chat.ts` — Type definitions untuk ChatMessage, ChatConversation, AnalysisSettings
- [x] `src/lib/data/sampleConversations.ts` — Dataset realistis untuk studi kasus demo
- [x] `src/components/chat/WelcomeState.tsx` — Sapaan & 4 suggestion cards interaktif
- [x] `src/components/chat/CodeBlock.tsx` — Syntax highlighting & copy button interaktif
- [x] `src/components/chat/MessageBubble.tsx` — Markdown renderer terformat dengan badge demo
- [x] `src/components/chat/AnalysisSettingsBar.tsx` — Kontrol kustomisasi parameter analisis
- [x] `src/components/chat/ChatComposer.tsx` — Textarea multi-line, helper sisipkan kode, & tombol kirim
- [x] State management lokal pada `src/app/page.tsx`
- [x] Penanda mode demo yang jelas dan transparan (tanpa AI palsu)

### Verifikasi
- `npm run typecheck`: **PASS** (0 errors)
- `npm run lint`: **PASS** (0 errors)
- `npm run test`: **PASS** (4 unit tests pass)
- `npm run build`: **PASS** (Turbopack static pages compiled)

---

## Tahap 3 — Gemini API Integration

**Status: Done**
**Selesai:** 2026-11-06
**Dependency:** Tahap 2 selesai
**Tujuan:** Hubungkan chat UI ke Gemini API secara server-side dengan *Defense in Depth* security hardening.

### Deliverables
- [x] `src/lib/gemini/client.ts` — Inisialisasi `@google/genai` SDK (server only), timeout 30s, dan error mapping aman
- [x] `src/lib/gemini/prompts.ts` — System instruction khusus DevMate AI yang terpisah dari input pengguna
- [x] `src/validations/chat.ts` — Zod v4 schema ketat (`strict()`, batas 30 pesan, 16.000 karakter/pesan, 64.000 karakter total)
- [x] `src/lib/security/` — Rate limiter (`rate-limiter.ts`), validasi Origin (`origin-check.ts`), redaksi secret & sanitasi URL (`sanitize.ts`)
- [x] `src/app/api/chat/route.ts` — Route Handler `POST /api/chat` (serta `405` untuk method lain)
- [x] Integrasi `POST /api/chat` ke `src/app/page.tsx` dengan dukungan percakapan multi-turn
- [x] Error handling ramah pengguna dilengkapi tombol **Coba Lagi (Retry)** tanpa menghilangkan pesan pengguna
- [x] Loading state akurat dan pencegahan double-submit
- [x] Unit & security tests lengkap (`chat.test.ts`, `security.test.ts`, `client.test.ts`, `route.test.ts`, `chat-ui.test.tsx`)

### Verifikasi
- `npm run typecheck`: **PASS** (0 errors)
- `npm run lint`: **PASS** (0 errors)
- `npm run test`: **PASS** (6 test files, 43 unit & integration tests passed)
- `npm run build`: **PASS** (Next.js 16 Turbopack production build compiled `/` dan `/api/chat`)

---

## Tahap 4 — Markdown Rendering & Syntax Highlighting

**Status: Done**
**Selesai:** 2026-11-06
**Dependency:** Tahap 3 selesai
**Tujuan:** Tampilkan respons AI dengan format yang baik dan aman dari XSS.

### Deliverables
- [x] Integrasi `react-markdown` untuk rendering respons AI di `src/components/chat/MessageBubble.tsx`
- [x] Integrasi `react-syntax-highlighter` untuk code blocks di `src/components/chat/CodeBlock.tsx`
- [x] Copy-to-clipboard interaktif untuk code blocks dan pesan asisten
- [x] Sanitasi HTML output (raw HTML dinonaktifkan secara default di `react-markdown`, protokol link disanitasi via `sanitizeUrl`, dan gambar eksternal tidak di-load otomatis)

### Kriteria Selesai
- Code blocks ditampilkan dengan syntax highlighting yang sesuai bahasa
- Markdown (bold, italic, list, heading, blockquotes) dirender dengan benar
- Tidak ada XSS vulnerability dari output AI (`javascript:`, `data:`, `vbscript:` diblokir dan diuji di `chat-ui.test.tsx`)

---

## Tahap 5 — Persistensi localStorage

**Status: Done**
**Selesai:** 2026-11-10
**Dependency:** Tahap 4 selesai
**Tujuan:** Simpan riwayat percakapan dan pengaturan analisis di browser secara tahan refresh (SSR Hydration Safe & Zod Validated).

### Deliverables
- [x] `src/lib/storage/chat-history.ts` — CRUD riwayat chat dan ID percakapan aktif di `localStorage` dengan validasi Zod & batas 50 percakapan
- [x] `src/lib/storage/settings.ts` — Simpan/baca pengaturan analisis pengguna (`AnalysisSettings`) dengan validasi Zod
- [x] `src/hooks/useChatHistory.ts` — Custom hook sinkronisasi riwayat chat dengan *SSR hydration guard*
- [x] `src/hooks/useSettings.ts` — Custom hook sinkronisasi pengaturan analisis
- [x] `src/lib/storage/storage.test.ts` — Unit test untuk persistensi, pemulihan JSON rusak, dan pembatasan kuota
- [x] Tombol hapus per percakapan (`trash` icon), tombol **Bersihkan Riwayat**, dan tombol **Muat Contoh Awal** di `src/components/layout/Sidebar.tsx`

### Kriteria Selesai
- Chat history dan percakapan aktif tersimpan serta terbaca kembali setelah halaman di-refresh (`F5`)
- Settings analisis tersimpan lokal di browser
- `GEMINI_API_KEY` tetap 100% aman di server (`.env.local`) sesuai aturan keamanan `AGENTS.md`

### Verifikasi
- `npm run typecheck`: **PASS** (0 errors)
- `npm run lint`: **PASS** (0 errors)
- `npm run test`: **PASS** (7 test files, 56 unit & integration tests passed)

---

## Tahap 6 — Polish & GitHub Readiness

**Status: Done**
**Selesai:** 2026-11-10
**Dependency:** Tahap 5 selesai
**Tujuan:** Finalisasi aplikasi untuk rilis ke GitHub dan deployment produksi.

### Deliverables
- [x] `README.md` diperbarui dengan dokumentasi lengkap (Tahap 0–6)
- [x] `src/app/error.tsx` & `src/app/not-found.tsx` — Error boundary untuk *crash recovery* tanpa mengekspos *stack trace* dan halaman 404 kustom
- [x] Auto-scroll otomatis ke pesan terbaru di `src/app/page.tsx`
- [x] Accessibility polish (`Escape` key handler & `aria-modal="true"` pada `AnalysisSettingsModal.tsx`, `role="status"` & `role="alert"`)
- [x] Content Security Policy (CSP) & `Permissions-Policy` di `next.config.ts`
- [x] Security review selesai (0 secret bocor, 0 kerentanan pada `npm audit`, anti-XSS teruji)
- [x] Semua unit & integration tests lulus (`57 tests passed` pada 7 file test)

### Verifikasi
- `npm run typecheck`: **PASS** (0 errors)
- `npm run lint`: **PASS** (0 errors)
- `npm run test`: **PASS** (7 test files, 57 tests passed)
- `npm audit`: **PASS** (0 vulnerabilities)

---

## Tahap 7 — Multi-Model AI (Gemini + Groq/Qwen)

**Status: Done (diverifikasi dengan API Groq nyata + penyempurnaan Model Catalog & Request Cancellation)**
**Selesai:** 2026-11-13
**Dependency:** Tahap 6 selesai
**Tujuan:** Pengguna dapat memilih model AI dari antarmuka chat tanpa meninggalkan aplikasi.

### Deliverables
- [x] `src/lib/ai/` — `types.ts` (interface `AIProvider`), `registry.ts` (registry/factory + `dispatchChatGeneration`), `model-catalog.ts`, `prompts.ts` (shared core system instruction untuk seluruh provider), `cancellation.ts` (utilitas `AbortSignal` & `RequestCancelledError`), `provider-status-context.tsx`, `providers/gemini-provider.ts`, `providers/groq-provider.ts`
- [x] `src/lib/groq/client.ts` — klien Groq server-only (`fetch` resmi, timeout 30s, propagasi pembatalan, pemetaan error aman 401/404/408/429/503/504/5xx, penanganan `finish_reason`, pembersihan `<think>` aman tanpa menghapus blok kode)
- [x] `src/validations/chat.ts` — `provider`/`model` (allowlist ketat tanpa `qwen/qwen3-32b`, `.strict()`, validasi kombinasi) di request dan settings
- [x] `src/app/api/chat/route.ts` — routing via registry, propagasi `request.signal` → `HTTP 499 REQUEST_CANCELLED`, respons `{ reply, model, provider, timestamp }`, redaksi kedua API key
- [x] `src/components/chat/ModelSelector.tsx` + integrasi di `ChatComposer`/`LandingView`/`page.tsx` (`AbortController` + tombol Batalkan + retry aman); badge model di `MessageBubble`
- [x] Persistensi pilihan model lewat `settings` localStorage (opsional → kompatibel mundur)
- [x] `.env.example`, `README.md`, dokumen `docs/` diperbarui
- [x] Test: `ai/cancellation.test.ts`, `groq/client.test.ts`, `gemini/client.test.ts`, `api/chat/route.multi-provider.test.ts`, `chat/multi-model-ui.test.tsx`, `ai/multi-provider.test.ts`, `validations/chat.test.ts`

### Verifikasi Live API & Penyempurnaan
- [x] Panggilan nyata ke Groq (`GET /models` & `POST /chat/completions`) mengonfirmasi `qwen/qwen3.8-27b` aktif (`200`) dan `qwen/qwen3-32b` tidak tersedia (`404 model_not_found`) — `qwen/qwen3-32b` dihapus dari seluruh daftar model didukung.

### Verifikasi
- `npm run typecheck`: **PASS** (0 errors)
- `npm run lint`: **PASS** (0 errors)
- `npm run test`: **PASS** (14 test files, 123 tests passed)
- `npx next build --webpack`: **PASS** (rute `/`, `/_not-found`, `/api/chat` dinamis; layout `force-dynamic`)

---

## Penyempurnaan Lanjutan (TD-014 & TD-015 — Kualitas Output AI & Persistensi Retry Per-Percakapan)

**Status: Done**
**Selesai:** 2026-11-13
**Tujuan:** Menyelaraskan shared system instruction lintas provider (TD-014) serta memperbaiki hilangnya status error dan tombol **Coba Lagi** saat berpindah percakapan atau reload halaman (TD-015).

### Deliverables
- [x] `src/types/chat.ts` — `ChatRequestStatus` (`"sending" | "success" | "error" | "cancelled"`), `ConversationRequestState`, dan field `requestState` pada `ChatConversation`
- [x] `src/lib/storage/chat-history.ts` — validasi Zod & normalisasi `requestState` serializable (menensor secret, serta menurunkan status `"sending"` menjadi `"cancelled"` agar tidak pernah pulih sebagai loading aktif setelah reload)
- [x] `src/app/page.tsx` — pelacakan `requestControllersRef` & `sendingConversationIds` per percakapan, pemeliharaan `provider`/`model` asli saat retry, pembedaan banner `error` vs `cancelled`, serta penghapusan reset error saat navigasi antar percakapan
- [x] Test tambahan: `src/lib/storage/storage.test.ts` & `src/components/chat/retry-persistence.test.tsx` (skenario A–J)

---

## Penyempurnaan Kualitas Output AI — Tahap 1 (Prompt Engineering & Default Settings)

**Status: Done**
**Selesai:** 2026-11-13
**Tujuan:** Meningkatkan akurasi kepatuhan instruksi tingkat detail, menghilangkan bias default bahasa pemrograman, dan memperkuat guardrail refactoring tanpa mengubah provider maupun rendering Markdown.

### Deliverables
- [x] `src/lib/ai/prompts.ts` — perbaikan `detectRequestedDetailLevel()` & `resolveDetailLevel()` (negasi, blok kode, ambiguitas), penyelarasan instruksi `concise`/`deep`/`balanced`, dan perluasan guardrail refactoring (`sort`/`toSorted`, falsy `0`/`false`/`""`, `??` vs `||`, `Promise.all()`, `catch`, mutasi)
- [x] `src/lib/storage/settings.ts` & `src/components/chat/AnalysisSettingsModal.tsx` — default `programmingLanguage: "auto"` dan `detailLevel: "balanced"` termasuk tombol **Reset Default** tanpa mengganggu pengaturan valid `localStorage` lama
- [x] Unit tests tambahan pada `src/lib/ai/prompts.test.ts`, `src/lib/storage/storage.test.ts`, dan `src/components/chat/chat-ui.test.tsx`

---

## Penyempurnaan Kualitas Output AI — Tahap 2 (Konsistensi Penanganan Output Provider Gemini & Groq)

**Status: Done**
**Selesai:** 2026-11-13
**Tujuan:** Menyamakan penanganan output (`MAX_TOKENS`, filter keamanan, output kosong), timeout, redaksi secret, model pinning, serta kontrol fallback aman antara provider Gemini dan Groq tanpa mengubah UI maupun kontrak API publik.

### Deliverables
- [x] `src/lib/ai/output-utils.ts` & `src/lib/ai/output-utils.test.ts` — helper bersama `TRUNCATED_OUTPUT_NOTICE`, `closeUnclosedCodeFence`, dan `finalizeTruncatedReply` untuk dipakai ulang oleh Gemini dan Groq
- [x] `src/lib/gemini/client.ts` & `src/lib/groq/client.ts` — konsistensi penanganan `finishReason` (`MAX_TOKENS` / `length`, safety/content filter, `promptFeedback.blockReason`), penutupan code fence parsial, validasi `timeoutMs`, pemetaan HTTP `408`/`504`, serta redaksi dua arah `GEMINI_API_KEY` dan `GROQ_API_KEY`
- [x] `src/lib/ai/types.ts`, `src/lib/ai/providers/gemini-provider.ts`, `src/lib/ai/registry.ts` — perbaikan penerusan `model` pada `GeminiProvider`, validasi server allowlist pada `getGeminiConfig(requestedModel?)`, penambahan parameter internal `enableFallback`, dan typed error `GEMINI_MODEL_NOT_FOUND` / `GROQ_MODEL_NOT_FOUND` (503) di `dispatchChatGeneration`
- [x] Unit tests berbasis mock pada `src/lib/ai/output-utils.test.ts`, `src/lib/gemini/client.test.ts`, `src/lib/gemini/fallback-audit.test.ts`, `src/lib/groq/client.test.ts`, `src/lib/ai/multi-provider.test.ts`, dan `src/app/api/chat/route.multi-provider.test.ts`

---

## Penyempurnaan Kualitas Output AI — Tahap 3 (Audit & Penyempurnaan Markdown & Code Rendering)

**Status: Done**
**Selesai:** 2026-11-13
**Tujuan:** Menyempurnakan parsing tabel GFM (termasuk tanpa leading pipe dan `<br>` aman tanpa `rehype-raw`), menambahkan dukungan strikethrough/task list/autolink yang aman, memperbaiki dukungan bahasa `c++`/`c#`/`objective-c`, nesting `<pre>`, pelestarian indentasi pada `CodeBlock`, serta ketahanan layout `MessageBubble` tanpa menambah dependensi baru.

### Deliverables
- [x] `src/lib/utils/markdown-table.ts` & `src/lib/utils/markdown-table.test.ts` — perbaikan `remarkGfmTables()` untuk tabel tanpa leading pipe (`-`, `1.`, `>`, `#`), multi-backtick inline pipe & escaped pipe, `<br>` / `<br/>` -> node `break`, serta strikethrough, task list, dan autolink aman
- [x] `src/lib/utils/code-block.ts` & `src/lib/utils/code-block.test.ts` — normalisasi bahasa kode (`c++`, `c#`, `objective-c`, fallback aman) dan `stripOuterBlankLines()` agar indentasi bermakna tetap utuh
- [x] `src/components/chat/CodeBlock.tsx` & `src/components/chat/MessageBubble.tsx` — penghapusan nesting invalid `<pre><div><pre>` via handler `pre` HAST, dukungan fenced code block satu baris tanpa bahasa, pemetaan Tailwind `text-left`/`text-center`/`text-right` pada sel tabel, dukungan `<del>` & checkbox task list, serta pengamanan `min-w-0`/wrapping desktop-mobile
- [x] Regression tests pada `src/lib/utils/markdown-table.test.ts`, `src/lib/utils/code-block.test.ts`, dan `src/components/chat/chat-ui.test.tsx` (termasuk output truncation Tahap 2)

---

## Penyempurnaan Kualitas Output AI — Tahap 4A (Implementasi Benchmark Harness Gemini vs Qwen)

**Status: Done**
**Selesai:** 2026-11-14
**Tujuan:** Membangun benchmark harness internal yang terisolasi untuk komparasi adil `gemini-4-hydrogen` (semula `gemini-3.5-flash`, diperbarui di `TD-022`) vs `qwen/qwen3.8-27b` di atas 22 kasus `QM01–QM22` dengan model pinning (`enableFallback: false`), estimasi request sebelum eksekusi, ekspor JSON/CSV ter-redaksi secret, serta pengaman tanpa pemanggilan API eksternal otomatis.

### Deliverables
- [x] `scripts/benchmark/` (`types.ts`, `schemas.ts`, `config.ts`, `cases/`, `evaluation.ts`, `exporter.ts`, `mock-provider.ts`, `runner.ts`, `run.ts`, `cli.mjs`, `resolve-hook.mjs`, `results/.gitkeep`, `README.md`) — harness terisolasi beserta katalog 22 kasus `QM01–QM22`, rubrik 30/25/20/15/10, pemisahan `rawResponse` vs `renderedOutput`, dan mode `validate`, `dry-run`, `pilot`, `full`
- [x] `src/lib/ai/types.ts`, `src/lib/ai/registry.ts`, `src/lib/ai/providers/*.ts`, `src/lib/gemini/client.ts`, `src/lib/groq/client.ts` — dukungan callback internal opsional `onTelemetry` (non-breaking) untuk memverifikasi `upstreamModel`, `executedModel`, `finishReason`, dan `truncated` lewat `dispatchChatGeneration()`
- [x] `.gitignore` — mengabaikan berkas artefak ekspor runtime `scripts/benchmark/results/*.json` & `*.csv` tanpa menyentuh konfigurasi existing
- [x] Unit & integration tests berbasis mock pada `src/lib/benchmark/benchmark.test.ts`

---

## Tahap A & B — Pembaruan Arsitektur & Controlled Cross-Provider Fallback (TD-028)

**Status: Done**
**Tanggal:** 2026-11-25
**Dependency:** Audit Komprehensif Proyek & Persetujuan Arsitektur Pengguna
**Tujuan:** Menetapkan Gemini 4 Hydrogen sebagai primary provider dan Qwen 3.8 27B (Groq) sebagai automatic fallback provider yang terkontrol, transparan, aman, dan tetap mengisolasi mode benchmark (`enableFallback: false`).

### Deliverables
- [x] **Tahap A (Dokumentasi & Keputusan Arsitektur):** Pembaruan `docs/PROJECT_BLUEPRINT.md`, `docs/IMPLEMENTATION_PLAN.md`, `README.md`, dan pencatatan `TD-028` di `docs/TECH_DECISIONS.md` tanpa menghapus keputusan historis (`TD-012` tetap dipertahankan sebagai arsip historis yang direvisi sebagian).
- [x] **Tahap B (Server-Side Controlled Fallback):** Implementasi allowlist fallback Gemini → Qwen di `dispatchChatGeneration()` (`src/lib/ai/registry.ts`), penambahan metadata respons (`provider`, `model`, `fallbackUsed`, `primaryErrorCode`) pada `POST /api/chat` (`src/app/api/chat/route.ts`), propagasi `AbortSignal`, isolasi `enableFallback: false` untuk benchmark, serta unit & integration tests wajib.
- [x] **Tahap C (UI Bersih & Context Trimming — TD-029):** Penyederhanaan label model UI menjadi `Gemini` / `Qwen` tanpa banner peringatan fallback yang mengganggu UX (metadata `fallbackUsed` & `primaryErrorCode` tetap tersimpan bersih), tombol `Salin Jawaban`, pemangkasan konteks otomatis `<= 64.000` karakter di `src/lib/ai/context-trim.ts`, tombol sekunder retry dengan model terpilih di `src/app/page.tsx`, pembaruan copywriting UI (`LandingView`, `Sidebar`), serta penegasan fokus domain programming & portofolio zero-budget pada dokumentasi `.md`.
- [x] **Tahap D (Pembatasan Domain Khusus Pemrograman Dua Lapis — TD-030):** Aturan batas domain mutlak + penanganan sapaan (`"halo"`) di `BASE_SYSTEM_INSTRUCTION` (`src/lib/ai/prompts.ts`) dan pra-filter lokal hemat kuota `evaluateProgrammingDomainScope()` (`src/lib/ai/domain-guard.ts`) pada `POST /api/chat` (`src/app/api/chat/route.ts`).

---

## Catatan Penting

- **Setiap tahap harus diverifikasi** sebelum melanjutkan ke tahap berikutnya
- **Jangan skip tahap** atau menggabungkan dua tahap dalam satu sesi
- **Update status di dokumen ini** setiap kali ada perubahan