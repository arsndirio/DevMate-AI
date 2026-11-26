# TECH_DECISIONS.md — Keputusan Teknologi DevMate AI

> Setiap keputusan teknologi yang signifikan harus dicatat di sini.
> Ketika ada perubahan arsitektur yang disetujui, tambahkan entri baru — jangan hapus entri lama.

---

## TD-001 — Next.js App Router sebagai Framework Utama

**Tanggal:** 2026-10-15
**Status:** Aktif

**Keputusan:** Menggunakan Next.js 16 dengan App Router sebagai framework web.

**Alasan:**
- App Router mendukung React Server Components secara native, memungkinkan pemisahan server/client yang bersih
- Server Actions memungkinkan akses Gemini API tanpa membuat API endpoint terpisah
- Built-in routing, image optimization, dan font optimization
- TypeScript support out of the box
- Deployment fleksibel (Vercel, self-hosted, dll.)

**Alternatif yang dipertimbangkan:**
- Vite + React SPA: Tidak ada SSR native, semua Gemini calls harus melalui API endpoint eksternal terpisah, risiko API key exposure lebih tinggi
- Remix: Ekosistem lebih kecil, tim lebih familiar dengan Next.js

**Konsekuensi:**
- Harus memahami perbedaan Server dan Client Components
- Build output lebih kompleks dari SPA biasa
- Development server Next.js diperlukan (tidak bisa buka HTML langsung)

---

## TD-002 — Tailwind CSS v4 untuk Styling

**Tanggal:** 2026-10-15
**Status:** Aktif

**Keputusan:** Menggunakan Tailwind CSS v4 sebagai sistem styling utama.

**Alasan:**
- Utility-first approach menghasilkan CSS yang lebih kecil (hanya class yang digunakan yang di-bundle)
- v4 menggunakan PostCSS dan tidak lagi memerlukan `tailwind.config.js` — konfigurasi via CSS
- Kompatibel dengan Next.js App Router
- Konsistensi styling di seluruh komponen

**Catatan implementasi:**
- Tailwind v4 menggunakan `@import "tailwindcss"` bukan `@tailwind base; @tailwind components;`
- Konfigurasi tema melalui CSS custom properties di `globals.css`
- Install: `@tailwindcss/postcss` sebagai dev dependency

**Alternatif yang dipertimbangkan:**
- CSS Modules: Lebih verbose, tidak ada design tokens built-in
- Styled Components: Runtime CSS-in-JS, performa lebih rendah dengan RSC
- Vanilla CSS: Kontrol penuh tapi lebih lambat untuk development

---

## TD-003 — @google/genai sebagai Gemini SDK

**Tanggal:** 2026-10-15
**Status:** Aktif

**Keputusan:** Menggunakan `@google/genai` versi ^2.30.0 (SDK resmi terbaru).

**Alasan:**
- SDK resmi dari Google — dokumentasi dan support terjamin
- Mendukung Gemini 2.0 dan model terbaru
- TypeScript types terintegrasi
- Mendukung streaming response untuk UX yang lebih baik

**Catatan keamanan:**
- SDK hanya boleh diinisialisasi di server (`src/lib/gemini/client.ts`)
- `GEMINI_API_KEY` hanya dibaca dari environment variable di server
- Jangan import `src/lib/gemini/` dari Client Components

**Alternatif yang dipertimbangkan:**
- `@google-cloud/aiplatform`: Untuk enterprise use, lebih kompleks
- Fetch langsung ke REST API: Lebih verbose, kehilangan type safety

---

## TD-004 — Zod untuk Validasi

**Tanggal:** 2026-10-15
**Status:** Aktif

**Keputusan:** Menggunakan Zod v4 untuk validasi input dan schema definition.

**Alasan:**
- TypeScript-first schema validation
- Integrasi baik dengan Server Actions dan API Routes
- Runtime validation yang aman dari input pengguna sebelum dikirim ke AI
- Pesan error yang informatif

**Scope penggunaan:**
- Validasi input chat sebelum dikirim ke Gemini API
- Validasi settings dari localStorage sebelum digunakan
- Type inference dari schema untuk konsistensi TypeScript

---

## TD-005 — react-syntax-highlighter untuk Code Highlighting

**Tanggal:** 2026-10-15
**Status:** Aktif

**Keputusan:** Menggunakan `react-syntax-highlighter` v16.

**Alasan:**
- Battle-tested (digunakan secara luas, termasuk di GitHub)
- Banyak tema tersedia (Prism, Highlight.js)
- Dokumentasi lengkap
- Kompatibel dengan React 19
- Mendukung 100+ bahasa programming

**Alternatif yang dipertimbangkan:**
- `shiki`: Lebih modern dan VSCode-grade quality, tapi bundle size lebih besar dan setup lebih kompleks
- `highlight.js` langsung: Tidak ada React wrapper resmi yang maintained

**Catatan implementasi:**
- Gunakan lazy loading untuk mengurangi initial bundle size
- Import tema secara spesifik, bukan seluruh library

---

## TD-006 — localStorage untuk Storage MVP

**Tanggal:** 2026-10-15
**Status:** Aktif

**Keputusan:** Menggunakan localStorage browser sebagai storage untuk MVP.

**Alasan:**
- Zero setup — tidak memerlukan database atau backend tambahan
- Cukup untuk use case MVP (single user, single device)
- Tidak ada biaya infrastructure
- Sesuai target deployment: aplikasi web lokal dan GitHub Pages

**Batasan yang diketahui:**
- Tidak sync antar device
- Data hilang jika user clear browser data
- Storage limit ~5-10MB per origin
- API key disimpan sebagai plaintext (user harus aware)
- Tidak ada enkripsi

**Rencana migrasi masa depan:**
- Jika diperlukan server-side storage, akan dievaluasi IndexedDB atau backend sederhana
- Keputusan ini tidak akan berubah tanpa diskusi eksplisit tentang kebutuhan yang tidak bisa dipenuhi localStorage

---

## TD-007 — Vitest untuk Testing

**Tanggal:** 2026-10-15
**Status:** Aktif

**Keputusan:** Menggunakan Vitest v5 untuk unit testing.

**Alasan:**
- Native Vite ecosystem — setup lebih cepat
- Kompatibel dengan Jest API (mudah migrasi)
- TypeScript support native tanpa konfigurasi tambahan
- Watch mode dan coverage terintegrasi
- Berjalan independen dari Next.js dev server

**Catatan kompatibilitas:**
- Vitest berjalan dengan Vite (bukan Next.js bundler) untuk testing
- Konfigurasi di `vitest.config.ts` terpisah dari `next.config.ts`
- Path alias `@/*` harus dikonfigurasi di kedua file

---

---

## TD-008 — @testing-library/dom dan jsdom untuk Unit Testing

**Tanggal:** 2026-10-15
**Status:** Aktif

**Keputusan:** Menggunakan `@testing-library/dom` dan `jsdom` sebagai environment testing DOM.

**Alasan:**
- `@testing-library/react` dan `@testing-library/jest-dom` memerlukan `@testing-library/dom` sebagai peer dependency.
- `jsdom` menyediakan simulasi browser DOM di lingkungan Node.js untuk pengujian komponen React dan browser utilities.

---

## TD-009 — Babel ESLint Parser untuk Kompatibilitas TypeScript 7.0

**Tanggal:** 2026-10-15
**Status:** Aktif

**Keputusan:** Menggunakan `@babel/eslint-parser` dengan preset TypeScript dan React sebagai parser ESLint untuk file `.ts` dan `.tsx`, sementara type-aware checking dan unused variable detection dipercayakan kepada compiler TypeScript (`tsc --noEmit` via `npm run typecheck`).

**Alasan:**
- `typescript-eslint` (termasuk yang dibundel di dalam `eslint-config-next`) secara eksplisit melempar error dan menolak berjalan pada TypeScript 7.0 (hanya mendukung TS <6.1.0 saat ini).
- Menurunkan TypeScript ke versi lama bertentangan dengan stack yang telah dikunci di `AGENTS.md` (TypeScript 7.0.2).
- `@babel/eslint-parser` mampu mem-parse syntax TypeScript 7 dan JSX/TSX modern dengan sempurna tanpa crash.
- Konfigurasi preset Babel ditempatkan secara inline di dalam `eslint.config.mjs` (`requireConfigFile: false`) agar tidak memicu deteksi otomatis `babel.config.json` oleh Next.js 16 Turbopack (yang akan menonaktifkan kompiler native Rust SWC pada saat `next build`).
- `tsconfig.json` sudah memiliki `noUnusedLocals: true` dan `noUnusedParameters: true` serta strict mode penuh, sehingga deteksi variabel/parameter tidak terpakai ditangani lebih akurat dan type-aware oleh TypeScript compiler daripada linter regex/AST biasa.

**Rencana masa depan:**
- Evaluasi kembali adopsi `typescript-eslint` jika versi yang mendukung TypeScript >=7.0 sudah dirilis secara stabil.

---

## TD-010 — PostCSS Configuration untuk Tailwind CSS v4

**Tanggal:** 2026-10-16
**Status:** Aktif

**Keputusan:** Membuat `postcss.config.mjs` yang mendaftarkan `@tailwindcss/postcss` plugin.

**Alasan:**
- Next.js 16 memerlukan file konfigurasi PostCSS root untuk mengeksekusi `@import "tailwindcss";` dari `src/app/globals.css`.
- Menghasilkan file CSS utility Tailwind v4 yang dikompilasi secara efisien tanpa memerlukan runtime CSS-in-JS.

---

## TD-011 — Route Handler `POST /api/chat` (Request-Response JSON) & Defense-in-Depth Hardening

**Tanggal:** 2026-11-06
**Status:** Aktif

**Keputusan:**
1. Mengimplementasikan integrasi Google Gemini API melalui Next.js App Router Route Handler pada `src/app/api/chat/route.ts` (`POST /api/chat`) dengan pola komunikasi **Request-Response JSON** deterministik dan model default `gemini-3.5-flash` (dilengkapi *automatic model fallback* ke `gemini-3.5-flash-lite` dan `gemini-flash-lite-latest` apabila model utama mengalami *503 high demand* atau *404 not found*).
2. Menerapkan lapisan keamanan berlapis (*Defense in Depth*) di `src/lib/security/`, `src/validations/chat.ts`, dan `src/components/chat/MessageBubble.tsx`.

**Alasan:**
- Route Handler `POST /api/chat` memberikan kontrol eksplisit terhadap HTTP method (`405` untuk selain `POST`), status code (`400`, `403`, `413`, `415`, `429`, `502`, `503`, `504`), ukuran body mentah sebelum deserialisasi JSON (`<= 100 KB`), header `Cache-Control: no-store`, dan validasi `Origin` / `Sec-Fetch-Site`.
- Pola *Request-Response JSON* dipilih dibandingkan *streaming* pada tahap ini untuk memastikan stabilitas penanganan error HTTP, kemudahan redaksi secret secara utuh sebelum respons dikirim ke klien, dan determinisme pengujian otomatis.
- *Defense in Depth* mencakup:
  - Isolasi `systemInstruction` terpisah dari `contents` untuk memitigasi *prompt injection*.
  - *Sliding-window rate limiter* in-memory (`15` request per `60` detik per klien) yang tahan terhadap spoofing `X-Forwarded-For` secara default.
  - Sanitasi protokol URL (`sanitizeUrl`) pada link Markdown untuk mencegah XSS berbasis `javascript:` / `data:` / `vbscript:` dan penonaktifan *auto-load* gambar eksternal untuk mencegah *tracking pixel* / SSRF pasif.

**Alternatif yang dipertimbangkan:**
- *Server Actions*: Kurang fleksibel untuk mengontrol status HTTP spesifik (`413`, `429`, `405`) dan inspeksi ukuran raw payload sebelum JSON parsing.
- *Streaming Response (SSE)*: Memberikan *Time-To-First-Token* visual lebih cepat, namun memperumit penanganan error paruh-jalan (*mid-stream error*) dan redaksi secret menyeluruh. Dapat ditambahkan di masa depan jika dibutuhkan.

**Konsekuensi & Batasan (Residual Risks):**
- *In-memory rate limiter* efektif pada single-instance server lokal atau Node.js process tunggal, namun tidak tersinkronisasi lintas instance pada deployment *serverless multi-instance* tanpa penyimpanan terdistribusi (seperti Redis/Upstash).

---

## TD-012 — Arsitektur Multi-Provider AI (Gemini + Groq/Qwen)

**Tanggal:** 2026-11-13
**Status:** Direvisi sebagian oleh `TD-028` (2026-11-25) terkait butir 5 (kebijakan fallback lintas provider); butir arsitektur lainnya tetap aktif.

**Keputusan:**
1. Menambahkan **Groq** sebagai provider AI kedua dengan model **Qwen3.8-27B** (`qwen/qwen3.8-27b`) di samping Gemini (default).
2. Memperkenalkan abstraksi `AIProvider` (`src/lib/ai/types.ts`), `GeminiProvider` & `GroqProvider` (`src/lib/ai/providers/`), registry/factory (`src/lib/ai/registry.ts`), dan katalog model statis (`src/lib/ai/model-catalog.ts`, aman untuk klien karena tanpa secret).
3. Groq dipanggil melalui **`fetch` native ke endpoint resmi OpenAI-compatible** `https://api.groq.com/openai/v1/chat/completions` — **tanpa menambah dependency npm** (sesuai larangan penambahan dependency di `AGENTS.md`). Endpoint ditetapkan konstan di server; frontend tidak pernah mengirim URL/konfigurasi provider.
4. `POST /api/chat` menerima `provider` dan `model` opsional (Zod `.strict()`, allowlist provider & model, validasi kombinasi). Tanpa field tersebut perilaku lama (Gemini) tidak berubah.
5. **Tidak ada fallback lintas provider.** Jika provider terpilih gagal, error spesifik provider dikembalikan dan pengguna memakai tombol "Coba Lagi" (atau memilih model lain secara sadar). Fallback model internal Gemini (`gemini-3.5-flash` → `-lite` → `gemini-flash-lite-latest`) tidak diubah.
6. Pilihan provider/model disimpan di `AnalysisSettings` (`localStorage`, key `devmate_analysis_settings_v1`) sebagai field **opsional** → data lama tetap valid. Metadata `provider`/`model` per pesan asisten ikut disimpan (opsional).
7. Ketersediaan provider (boolean ada/tidaknya API key) dihitung di server (`getProviderAvailabilityMap`) dan dikirim ke klien lewat context; `layout.tsx` diberi `dynamic = "force-dynamic"` agar nilai dibaca saat runtime, bukan dibekukan saat build.
8. Blok `<think>…</think>` dari Qwen dibuang sebelum ditampilkan; regex redaksi diperluas untuk pola key Groq (`gsk_…`).

**Verifikasi model ID `qwen/qwen3.8-27b`:**
- Diverifikasi melalui pencarian web terhadap dokumentasi/katalog Groq: model ID `qwen/qwen3.8-27b` (Qwen 3.8 27B, multimodal, mode thinking/instruct, konteks ±131K, output maks ±16K) terdaftar di Groq. Sumber yang dirujuk adalah ringkasan hasil pencarian, **bukan** pemanggilan API langsung.
- Halaman `console.groq.com/docs/models` tidak dapat diakses langsung dari lingkungan pengembangan (tanpa jaringan di sandbox), dan `GROQ_API_KEY` belum tersedia sehingga **uji `generateContent`/chat completion nyata belum dilakukan**. Verifikasi final: jalankan `GET https://api.groq.com/openai/v1/models` dengan key milik sendiri atau kirim satu pesan dari UI.
- `qwen/qwen3-32b` ditambahkan ke allowlist sebagai cadangan yang dapat dipilih via `GROQ_MODEL` (juga berdasarkan hasil pencarian, belum diuji langsung).

**Alternatif yang dipertimbangkan:**
- SDK `groq-sdk`: ditolak untuk menghindari dependency baru; API OpenAI-compatible cukup dengan `fetch`.
- Fallback otomatis Qwen ↔ Gemini: ditolak (dilarang oleh spesifikasi; pengguna harus tahu model yang menjawab).
- Endpoint terpisah `GET /api/providers`: ditolak demi menjaga kontrak `route.ts` (hanya `POST`).

**Konsekuensi & Batasan:**
- Rate limiter in-memory tetap berlaku untuk semua provider (lihat TD-011).
- Timeout Groq 30 dtk per request (tanpa rantai fallback); belum ada `maxDuration` Vercel (lihat laporan Tahap sebelumnya).
- `layout.tsx` dinamis → halaman utama tidak lagi prerender statis.
- Data percakapan dikirim ke pihak ketiga sesuai model yang dipilih (Google atau Groq).

---

## TD-013 — Penyempurnaan Multi-Provider: Pembersihan Katalog Model & Request Cancellation

**Tanggal:** 2026-11-13
**Status:** Aktif

**Keputusan:**
1. Menghapus `qwen/qwen3-32b` dari seluruh allowlist aktif (`SUPPORTED_GROQ_MODELS`, `PROVIDER_SUPPORTED_MODELS`, `SupportedModelIdSchema`, dan `SupportedAIModelId`) sehingga hanya `qwen/qwen3.8-27b` yang didukung untuk Groq, sementara **Gemini (`gemini-3.5-flash`) tetap menjadi provider default**.
2. Menambahkan propagasi pembatalan request end-to-end (`AbortSignal`) melalui modul bersama `src/lib/ai/cancellation.ts` dari klien (`src/app/page.tsx`) → `POST /api/chat` (`request.signal`) → `dispatchChatGeneration` → `GeminiProvider` / `GroqProvider` → upstream SDK/`fetch`.
3. Memisahkan error pembatalan pengguna (`RequestCancelledError`, HTTP `499`, kode `REQUEST_CANCELLED`) dari timeout internal (`504`) dan error provider (`502`/`503`) sehingga pembatalan:
   - Tidak memicu *automatic model fallback* pada Gemini,
   - Tidak mengembalikan respons error `500`,
   - Selalu membersihkan timer (`clearTimeout`) dan `abort` listener secara deterministik.

**Alasan:**
- Pengujian API Groq nyata menunjukkan `qwen/qwen3.8-27b` aktif (`HTTP 200`), sedangkan `qwen/qwen3-32b` mengembalikan `HTTP 404 model_not_found`.
- Tanpa propagasi `request.signal` dan pemisahan `RequestCancelledError`, pembatalan request dari browser akan membiarkan panggilan upstream berjalan di server atau salah terpetakan menjadi `GEMINI_TIMEOUT` (memicu fallback) maupun error `502`/`500`.

**Konsekuensi:**
- Request dengan model `qwen/qwen3-32b` kini langsung ditolak pada validasi Zod (`400`) maupun konfigurasi server (`503`).
- Pengguna dapat membatalkan analisis yang sedang berlangsung dan melakukan retry ulang dengan `AbortController` baru tanpa duplikasi pesan.

---

## TD-014 — Sentralisasi Shared System Instruction (`src/lib/ai/prompts.ts`) & Penguatan Kualitas Output

**Tanggal:** 2026-11-13
**Status:** Aktif

**Keputusan:**
1. Memindahkan definisi kanonik system instruction ke modul netral `src/lib/ai/prompts.ts` (dengan re-export kompatibilitas di `src/lib/gemini/prompts.ts`) agar Gemini dan Groq menerima *shared core instruction* yang identik tanpa duplikasi.
2. Tidak menambahkan instruksi khusus provider yang menyimpang; seluruh prinsip kualitas jawaban berlaku konsisten pada kedua provider.
3. Menambahkan aturan eksplisit mengenai akurasi return type API bahasa/framework (termasuk Laravel `DB::table(...)->first()`/`selectOne()` = `stdClass|null` vs `DB::select()` = `array` berisi `stdClass`), pelestarian perilaku saat refactoring, pembedaan 4 kondisi edge case (`bukan array`, elemen `null/undefined`, properti `undefined`, properti `null`), pembedaan bug nyata vs risiko vs saran, serta kepatuhan lingkup/tingkat detail tanpa menginterpolasi raw user message.

**Alasan:**
- Menjawab temuan pengujian manual (khususnya pada Qwen via Groq) terkait asumsi tipe return Laravel (`?array`), perubahan perilaku pada refactoring `.reduce()` + filter implisit, penyamarataan edge case, dan pembahasan melebar di luar permintaan.

---

## TD-015 — Persistensi Status Request Per-Percakapan & Isolasi Retry

**Tanggal:** 2026-11-13
**Status:** Aktif

**Keputusan:**
1. Menghapus state global sementara `errorState` dan `isLoading` tunggal pada `src/app/page.tsx`, menggantinya dengan `requestState` (`ConversationRequestState`) per percakapan pada `ChatConversation` (`src/types/chat.ts`) serta pelacakan `AbortController` dan `sendingConversationIds` per `conversationId`.
2. Mempersistenkan `requestState` yang hanya berisi primitif serializable (`status`, `errorMessage` yang telah disensor `redactSecrets`, `provider`, `model`, `failedMessageId`) ke `localStorage` via `src/lib/storage/chat-history.ts`. Objek `Error`, *stack trace*, dan `AbortController` tidak pernah diserialisasikan.
3. Membedakan empat status request: `"sending"`, `"success"`, `"error"`, dan `"cancelled"`, serta memastikan `saveConversations`/`loadConversations` dan mount awal tidak pernah memulihkan `"sending"` sebagai loading aktif setelah reload (`F5`).
4. Pada aksi **Coba Lagi**, klien memakai `provider` dan `model` yang tersimpan pada `requestState` gagal (dan menyinkronkannya ke `payload.settings` agar tidak tertimpa dropdown global), membuat `AbortController` baru, dan tidak menduplikasi pesan pengguna.

**Alasan:**
- Sebelumnya `errorState` tunggal selalu di-reset (`setErrorState(null)`) saat navigasi ke percakapan lain sehingga tombol **Coba Lagi** hilang ketika pengguna berpindah ke Chat 2 lalu kembali ke Chat 1 atau me-refresh browser.

**Konsekuensi:**
- Setiap percakapan memiliki siklus hidup request yang terisolasi; kegagalan atau pembatalan pada satu percakapan tidak memengaruhi percakapan lain.
- Status pembatalan pengguna (`cancelled`) ditampilkan terpisah secara visual dari kesalahan provider (`error`) dan tetap mendukung **Coba Lagi**.

---

## TD-016 — Perbaikan Deteksi Tingkat Detail (Negasi & Ambiguitas), Default `programmingLanguage: "auto"`, dan Guardrail Refactoring (Tahap 1)

**Tanggal:** 2026-11-13
**Status:** Aktif

**Keputusan:**
1. Memperbarui `detectRequestedDetailLevel()` dan `resolveDetailLevel()` di `src/lib/ai/prompts.ts` untuk menghapus blok kode sementara saat mendeteksi sinyal detail, mengenali pola negasi (`jangan ... singkat`, `tidak perlu ... ringkas`, `tidak usah ... mendalam`), mencegah kata benda kode (`fungsi singkat`) memicu mode ringkas, menyelesaikan instruksi ambigu (sinyal `concise` dan `deep` muncul bersamaan) menjadi `"balanced"`, dan memberikan penguat prioritas simetris untuk `"deep"` serta `"balanced"`/`negatedConcise`.
2. Mengubah `DEFAULT_ANALYSIS_SETTINGS` di `src/lib/storage/settings.ts` menjadi `programmingLanguage: "auto"` dan `detailLevel: "balanced"`, serta menyatukan `handleReset` di `AnalysisSettingsModal.tsx` menggunakan `DEFAULT_ANALYSIS_SETTINGS` sambil mempertahankan `provider`, `model`, dan kompatibilitas penuh pengaturan `localStorage` lama yang valid.
3. Memperluas guardrail pelestarian perilaku saat refactoring di `BASE_SYSTEM_INSTRUCTION` untuk mencakup `sort()` mutatif vs `toSorted()`, truthy check yang membuang `0`/`false`/`""`, perbedaan ketat `??` vs `||`, eksekusi `await` berurutan vs `Promise.all()`, larangan menelan error di `catch`, serta pencegahan mutasi input.

**Alasan:**
- Menindaklanjuti audit kualitas output AI (Tahap 1): mencegah kata `"singkat"` dalam konteks negasi mengalahkan instruksi mendalam, mencegah default `"typescript"` membias pertanyaan Laravel/JS/Python, dan menutup celah mutasi perilaku selama refactoring tanpa menambah dependensi maupun mengubah provider.

---

## TD-017 — Konsistensi Output Provider Gemini & Groq, Model Pinning, dan Kontrol Fallback Aman (Tahap 2)

**Tanggal:** 2026-11-13
**Status:** Aktif

**Keputusan:**
1. Mengekstrak helper bersama `src/lib/ai/output-utils.ts` (`TRUNCATED_OUTPUT_NOTICE`, `closeUnclosedCodeFence`, `finalizeTruncatedReply`) agar Gemini (`src/lib/gemini/client.ts`) dan Groq (`src/lib/groq/client.ts`) menutup fenced code block menggantung dan menampilkan pemberitahuan truncation yang seragam saat terkena batas token.
2. Menyelaraskan penanganan output dan error pada `src/lib/gemini/client.ts` dan `src/lib/groq/client.ts`: inspeksi `candidates[0].finishReason` (`MAX_TOKENS`, `SAFETY`, `RECITATION`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII`) serta `promptFeedback.blockReason`, membedakan output kosong akibat truncation atau blokir filter keamanan dari output kosong biasa, menolak `timeoutMs <= 0` / `NaN`, memetakan status HTTP upstream `408`/`504` ke `GEMINI_TIMEOUT (504)`, dan melakukan redaksi secret simetris untuk `GEMINI_API_KEY` dan `GROQ_API_KEY`.
3. Memperbaiki `GeminiProvider` (`src/lib/ai/providers/gemini-provider.ts`) dan `getGeminiConfig(requestedModel?)` untuk meneruskan serta memvalidasi `params.model` terhadap allowlist server (`isModelSupportedByProvider`), dan menambahkan parameter internal server-only `enableFallback?: boolean` pada `AIProviderGenerateParams` serta `DispatchChatParams` agar pengujian benchmark dapat menonaktifkan fallback tanpa mengekspos parameter tersebut pada `ChatRequestSchema.strict()` (`POST /api/chat`).
4. Mengganti error `Error` mentah di `dispatchChatGeneration` (`src/lib/ai/registry.ts`) menjadi typed error (`GeminiServiceError` / `GroqServiceError`, HTTP `503`) tanpa menggemakan input model yang tidak tepercaya.

**Alasan:**
- Sebelumnya Gemini mengabaikan `finishReason` dan `params.model`, tidak menutup code fence pada `MAX_TOKENS`, serta belum mendukung mode model-pinned (`enableFallback: false`), sehingga perilaku antara Gemini dan Groq tidak konsisten dan pengujian model individual sulit diisolasi.

---

## TD-018 — Penyempurnaan Parser Markdown GFM, Penanganan `<br>` Aman Tanpa `rehype-raw`, dan Perbaikan `CodeBlock` / `MessageBubble` (Tahap 3)

**Tanggal:** 2026-11-13
**Status:** Aktif

**Keputusan:**
1. Meningkatkan plugin Remark kustom `remarkGfmTables()` dan helper di `src/lib/utils/markdown-table.ts` tanpa menambah dependensi baru:
   - Menggabungkan node non-`code` berurutan tanpa baris kosong (`list`, `blockquote`, `heading`) apabila baris pembuka/lanjutannya membentuk tabel GFM valid, sehingga tabel tanpa *leading pipe* yang diawali `-`, `1.`, `>`, atau `#` (maupun delimiter `- | -`) tidak terpecah menjadi list, heading, atau blockquote.
   - Memakai parser inline dengan prefiks netral (`parseCellInlineNodes`) agar sel berisi `-`, `1.`, `>`, `#`, atau `<br/>` selalu menjadi phrasing node.
   - Mendukung multi-backtick code span (`` ``a | b`` ``) serta `\|` di `splitTableRow` dan `normalizeFullyEscapedTableRow`.
   - Menambahkan transformasi MDAST aman tanpa `rehype-raw`: mengonversi tag exact `<br>` / `<br/>` / `<br />` (`type: "html"`, di luar `code`/`inlineCode` dan tanpa atribut) menjadi MDAST `break`, serta mendukung strikethrough (`~~...~~` yang menjaga `~/path` dan `~10ms`), task list (`- [ ]` / `- [x]`), dan autolink HTTP(S) tervalidasi `sanitizeUrl()`.
2. Mengekstrak helper murni `src/lib/utils/code-block.ts` (`normalizeCodeLanguage`, `stripOuterBlankLines`) dan memperbarui `CodeBlock.tsx` serta `MessageBubble.tsx`:
   - Memperluas ekstraksi `language-` pada `pre` HAST agar `c++` -> `cpp`, `c#` -> `csharp`, dan `objective-c` -> `objectivec` ter-highlight akurat sementara label header tetap akrab bagi developer, dan bahasa tak dikenal tetap aman fallback ke teks biasa.
   - Mengganti rendering `<pre>` luar dari `react-markdown` pada `MessageBubble.tsx` langsung ke `<CodeBlock>` agar tidak terjadi nesting HTML tidak valid `<pre><div><pre>`, sekaligus merender fenced block satu baris atau kosong tanpa bahasa sebagai `<CodeBlock>` bukan inline `<code>`.
   - Mengganti `code.trim()` dengan `stripOuterBlankLines()` untuk mempertahankan indentasi bermakna pada baris pertama maupun seluruh isi blok kode (termasuk saat disalin).
   - Memetakan `style?.textAlign ?? align` pada `th`/`td` menjadi kelas Tailwind (`text-left`/`text-center`/`text-right`), menata task-list/strikethrough/tabel `min-w-full` dalam kontainer `overflow-x-auto` dan `min-w-0` agar responsif tanpa merusak desain atau lebar chat.

**Alasan:**
- Menambah `remark-gfm` atau `rehype-raw` tidak diperlukan karena `mdast-util-to-hast` dan `hast-util-to-jsx-runtime` yang sudah ada di tree dependensi `react-markdown` telah mendukung node `table`, `delete`, `break`, `link`, dan `listItem.checked`, sekaligus menghindari perluasan permukaan XSS raw HTML dan tetap mempertahankan normalisasi `\|` berlebih milik parser kustom.

---

## TD-019 — Harness Benchmark Terisolasi Gemini vs Qwen, Model Pinning, & Telemetri Non-Breaking (Tahap 4A)

**Tanggal:** 2026-11-14
**Status:** Aktif

**Keputusan:**
1. Menempatkan benchmark harness terisolasi di bawah `scripts/benchmark/` (`cases/`, `results/`, `config.ts`, `schemas.ts`, `evaluation.ts`, `exporter.ts`, `mock-provider.ts`, `runner.ts`, `run.ts`, `cli.mjs`, `resolve-hook.mjs`, `README.md`) tanpa mengubah komponen UI, `src/lib/ai/prompts.ts`, katalog model, maupun kontrak publik `POST /api/chat`.
2. Menambahkan callback internal opsional `onTelemetry?: (telemetry: AIProviderResponseTelemetry) => void` pada `AIProviderGenerateParams`, `DispatchChatParams`, `GenerateChatReplyParams`, dan `GenerateGroqChatReplyParams` untuk menangkap `upstreamModel` (`response.modelVersion` / `data.model`), `executedModel`, `finishReason`, dan `truncated` saat dijalankan lewat `dispatchChatGeneration()`, tanpa mengubah bentuk return standar `{ reply, model, provider }` bagi pemanggil reguler maupun test yang sudah ada.
3. Mengunci target komparasi adil (`gemini-3.5-flash` vs `qwen/qwen3.8-27b`, `enableFallback: false`, `temperature: 0.3`, `maxOutputTokens: 4096`, shared `buildSystemInstruction()`), menyediakan katalog 22 test case `QM01–QM22` (tanpa expected output kaku untuk pertanyaan terbuka), rubrik berbobot 30/25/20/15/10, serta pemisahan ketat antara `rawResponse` dan `renderedOutput` (`remarkGfmTables` + `normalizeCodeLanguage`).
4. Memakai ESM resolve hook ringan (`scripts/benchmark/resolve-hook.mjs` via `scripts/benchmark/cli.mjs`) agar Node `>=20`/`24` dapat mengeksekusi `.ts` lokal beserta alias `@/*` secara langsung tanpa menambah dependensi baru (`tsx`/`ts-node`) dan tanpa melemahkan opsi ketat `tsconfig.json`.
5. Menyediakan mode `validate`, `dry-run` (mock), `pilot` (3–5 kasus), dan `full` (22 × 3 × 2 = 132 request) dengan tampilan estimasi request wajib sebelum eksekusi, verifikasi `actualModel === requestedModel` (menolak model kosong/tak terverifikasi), isolasi error per percobaan, ekspor JSON/CSV lokal ter-redaksi secret, serta pemblokiran default terhadap eksekusi API eksternal otomatis.

**Alasan:**
- Memungkinkan verifikasi objektif dan persiapan evaluasi kualitas Gemini vs Qwen secara aman tanpa biaya atau panggilan jaringan eksternal tidak sengaja, serta memastikan hasil mock tidak pernah tercampur atau diklaim sebagai benchmark API nyata.

---

## TD-020 — Pemuatan Eksplisit `.env.local` Berbasis Root Proyek & Preflight Provider pada CLI Benchmark

**Tanggal:** 2026-11-14
**Status:** Aktif

**Keputusan:**
1. Menambahkan modul `scripts/benchmark/env.ts` memakai utilitas bawaan Node.js (`node:fs`, `node:path`, `node:url`, `node:util.parseEnv` dengan fallback parser untuk Node `>=20.0.0`) tanpa menambah dependensi eksternal baru.
2. Memuat `.env.local` (lalu `.env`) secara eksplisit di `scripts/benchmark/cli.mjs` sebelum mengimpor `run.ts` maupun modul provider, dengan `BENCHMARK_PROJECT_ROOT` dan `DEFAULT_RESULTS_DIR` diturunkan dari `import.meta.url` agar tidak bergantung pada `process.cwd()`.
3. Mempertahankan urutan prioritas ala Next.js (environment shell non-kosong > `.env.local` > `.env`), membersihkan UTF-8 BOM, dan memastikan pesan error parsing maupun status ketersediaan (`tersedia` / `tidak tersedia` via `--check-env` dan banner CLI) tidak pernah membocorkan isi `.env.local` atau nilai secret.
4. Menambahkan preflight check `assertLiveEnvironmentReady()` di `runner.ts` sebelum loop eksekusi `--execute-live` agar kegagalan konfigurasi langsung dilaporkan tanpa mengirim request sebagian ataupun memanggil API eksternal.

**Alasan:**
- Aplikasi Next.js mengandalkan runtime `@next/env` untuk mengisi `process.env` dari `.env.local`, sedangkan eksekusi Node CLI langsung sebelumnya tidak memuat `.env.local` sehingga live pilot gagal dengan `GEMINI_CONFIG_ERROR` dan `GROQ_CONFIG_ERROR`.
- Menggunakan modul khusus `scripts/benchmark/env.ts` dengan `parseEnv` bawaan Node juga menghindari perilaku `@next/env` yang melewati `.env.local` ketika `NODE_ENV=test` serta menghindari dependensi langsung tambahan di `package.json`.

---

## TD-021 — Diagnostik Header HTTP 429 Groq & Pacing Simetris Terkendali pada Harness Benchmark

**Tanggal:** 2026-11-14
**Status:** Aktif

**Keputusan:**
1. Memperluas `GroqServiceError` dengan `rateLimitInfo?: GroqRateLimitInfo` untuk menangkap secara aman (melalui regex allowlist + `redactSecrets`) header `Retry-After`, `x-ratelimit-*-requests`, `x-ratelimit-*-tokens`, serta `error.type`/`error.code` dari respons HTTP 429 Groq guna membedakan `token_limit` (TPM), `rate_limit` (RPM), dan `quota_exhausted`, tanpa menambahkan retry otomatis tersembunyi maupun mengubah kontrak `POST /api/chat`.
2. Mempertahankan `actualModel` bersumber murni dari respons upstream dan tetap menandai `MODEL_PIN_MISMATCH` atau HTTP `429` sebagai `failed`, sambil meneruskan `errorDiagnostics` tersanitasi ke laporan JSON serta kolom CSV benchmark (`error_limit_category`, `retry_after_seconds`, `error_diagnostics`).
3. Menambahkan opsi `--delay-ms=<0..60000>` dan `--timeout-ms=<1000..120000>` (default tetap `0` ms dan `30_000` ms) yang diterapkan simetris di luar pengukuran `latencyMs` serta mendukung pembatalan bersih melalui `AbortSignal`.

**Alasan:**
- Hasil live pilot sebelumnya menunjukkan `MODEL_PIN_MISMATCH` akibat routing upstream Google (`gemini-3.5-flash` -> `gemini-3.6-flash`), timeout 30 detik Gemini pada prompt analisis kompleks (`QM07`, `QM18`), dan HTTP 429 Groq pada `QM07`, `QM11`, `QM18` sementara `QM21` berhasil.
- Diagnostik header/kategori membantu memisahkan batas TPM/RPM vs kuota tanpa menyembunyikan kegagalan, sedangkan jeda antar-request opsional yang simetris menjaga keadilan komparasi.

---

## TD-022 — Migrasi Model Utama Gemini ke `gemini-4-hydrogen`, Konfigurasi `thinkingLevel: MEDIUM`, & Hardening Allowlist

**Tanggal:** 2026-11-16
**Status:** Aktif (disetujui eksplisit oleh pengguna)

**Keputusan:**
1. Memigrasikan model default Gemini dari `gemini-3.5-flash` (deprecated oleh Google dan otomatis di-route ke `gemini-3.6-flash`) ke **`gemini-4-hydrogen`** (`DEFAULT_GEMINI_MODEL` & `DEFAULT_GEMINI_MODEL_ID`), sekaligus menguncinya sebagai target Gemini benchmark di `BENCHMARK_PINNED_TARGETS` tanpa mengubah target Qwen (`qwen/qwen3.8-27b`).
2. Menyetel `thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM }` dan **menghapus parameter `temperature`** khusus pada request model Gemini 4 (`gemini-4-*`) karena `temperature` sudah berstatus deprecated dan diabaikan server API Google. Model cadangan non-Gemini-4 (`gemini-3.6-flash`, `gemini-3.5-flash-lite`) tetap memakai `temperature: 0.3` tanpa `thinkingConfig`.
3. Mempertahankan `MAX_OUTPUT_TOKENS = 4096` serta menangkap `usageMetadata` opsional (`promptTokens`, `outputTokens`, `thoughtsTokens`, `totalTokens`) melalui `AIProviderResponseTelemetry` guna memantau pemakaian token *thinking* terhadap risiko `finishReason: "MAX_TOKENS"`.
4. Memperketat `getGeminiConfig()` agar membaca `process.env.GEMINI_MODEL` pun divalidasi dengan `isModelSupportedByProvider("gemini", model)` (serta memisahkan pemeriksaan key `isGeminiConfigured()` untuk `GeminiProvider.isConfigured()`, simetris dengan Groq).
5. Menyusun ulang `PROVIDER_SUPPORTED_MODELS.gemini` dan `FALLBACK_GEMINI_MODELS` menjadi `["gemini-4-hydrogen", "gemini-3.6-flash", "gemini-3.5-flash-lite"]` sehingga bebas dari model deprecated (`gemini-3.5-flash`) maupun rolling alias (`gemini-flash-lite-latest`).
6. Mempertahankan verifikasi ketat `actualModel === requestedModel` (`verifyPinnedModelResponse()` dengan `enableFallback: false`) pada harness benchmark.

**Verifikasi Request Tunggal & Audit Risiko `MAX_TOKENS`:**
- Uji 1 request langsung ke `gemini-4-hydrogen` (`thinkingLevel: MEDIUM`, `maxOutputTokens: 4096`, tanpa `temperature`) berhasil (`finishReason: "STOP"`, `latencyMs: 11592`, `modelVersion === "gemini-4-hydrogen"`).
- Rincian token teramati: `promptTokenCount: 89`, `candidatesTokenCount: 229`, `thoughtsTokenCount: 424`, `totalTokenCount: 742`.
- Karena `maxOutputTokens: 4096` di Gemini mencakup gabungan `thoughtsTokenCount + candidatesTokenCount` (~1,85× porsi *thinking* pada prompt ringkas tersebut), prompt berkarakter `deep` / panjang berpotensi mendekati atau menyentuh batas `4096`. Risiko tersebut dimitigasi dengan `thinkingLevel: MEDIUM` (bukan default `HIGH`), penutupan *code fence* + pesan truncation (`finalizeTruncatedReply`), penolakan output kosong `MAX_TOKENS` (`GEMINI_EMPTY_RESPONSE`), serta pencatatan telemetri `tokenUsage`.

---

## TD-023 — Validitas Data Benchmark Tahap 1: Retensi `tokenUsage`, `timestamp` Pasca-Delay, Pemisahan `completeCount` vs `truncated`, & Diagnostik Truncation

- **Status:** Diterapkan (16 November 2026)
- **Konteks:** Audit terhadap hasil Live Pilot Benchmark (`gemini-4-hydrogen` vs `qwen/qwen3.8-27b`) menemukan 4 celah validitas data pelaporan tanpa mengubah model atau parameter generasi provider:
  1. `usageMetadata` / `usage` token belum tersimpan ke record percobaan JSON & ekspor CSV benchmark (termasuk `thoughtsTokenCount` pada Gemini dan `reasoning_tokens` pada Groq).
  2. `timestamp` pada `executeSingleAttempt()` dicatat sebelum jeda antar-request (`sleepWithAbortSignal()`), sehingga menyimpang dari waktu dispatch aktual ke API dan berisiko mengacaukan analisis jeda/jendela rate limit.
  3. Ringkasan benchmark menyatukan percobaan respons utuh dan percobaan terpotong (`truncated: true`) ke dalam `successCount`, serta belum menandai kasus truncation pada hasil `objectivePrecheck`.
  4. Informasi truncation hanya berupa boolean `truncated` + `finishReason`, tanpa detail potongan kalimat/inline code atau rasio penggunaan terhadap `maxOutputTokens`.
- **Keputusan:**
  1. **Telemetri & Normalisasi Token Non-Breaking:**
     - Gemini (`extractGeminiTokenUsage` / `buildGeminiTokenUsage`): mempertahankan `candidatesTokenCount` sebagai `outputTokens` (`normalizationStatus: "provider_native_separate"`), `completionTokensRaw`, `thoughtsTokenCount` -> `thoughtsTokens`, dan `totalTokenCount` mentah -> `totalTokens`.
     - Groq (`extractGroqTokenUsage` / `buildGroqTokenUsage`): mengekstrak `data.usage` sebelum lempar error `GROQ_EMPTY_RESPONSE` (sejajar dengan Gemini sebelum `GEMINI_EMPTY_RESPONSE`). Karena `usage.completion_tokens` pada Groq/OpenAI mencakup `completion_tokens_details.reasoning_tokens`, jika keduanya valid dan `reasoning_tokens <= completion_tokens`, dihitung `outputTokens = completion_tokens - reasoning_tokens` (`derived_completion_minus_reasoning`). Jika `reasoning_tokens` `null`/tidak tersedia (`unnormalized_reasoning_unavailable`) atau `> completion_tokens` (`unnormalized_reasoning_exceeds_completion`), pengurangan dibatalkan (`outputTokens: null`) tanpa mengarang nilai, sementara `completionTokensRaw` dan `totalTokens` mentah provider tetap terjaga.
     - Ekspor CSV menyertakan `token_prompt`, `token_output`, `token_completion_raw`, `token_thoughts`, `token_total`, `token_normalization_status` dengan `null` -> `""` (bukan `0`), sedangkan nilai `0` aktual (mis. `candidatesTokenCount: 0`) tetap tercatat `"0"`. Jangan menjumlahkan `token_output + token_thoughts` lalu menganggap hasilnya selalu sama dengan `token_total` tanpa memeriksa `token_normalization_status` (mis. bila `outputTokens === null`).
  2. **Timestamp Pasca-Delay & Saat Abort:** `executeSingleAttempt()` memperbarui `timestamp` tepat sebelum `dispatcher()` dipanggil setelah `sleepWithAbortSignal()` selesai. Jika dibatalkan sebelum dispatch (termasuk saat `sleepWithAbortSignal()` ter-abort), `timestamp` diperbarui ke waktu pembatalan pada blok `catch` (`attemptDispatched = false`, `latencyMs = 0`).
  3. **Pemisahan `completeCount`, `truncatedCount`, `truncatedErrorCount`, & `failedCount`:** Menambahkan `completionStatus: "complete" | "truncated" | "error"` pada record + kolom CSV `completion_status`. Pada `createProviderSummaries()`, `completeCount` menghitung `completionStatus === "complete"`, `truncatedCount` hanya menghitung respons berhasil dengan `completionStatus === "truncated"`, `failedCount` menghitung semua `status === "failed"`, dan `truncatedErrorCount` mencatat subset dari `failedCount` akibat kehabisan token tanpa respons teks (`MAX_TOKENS`/`length`), sehingga `completeCount + truncatedCount + failedCount === totalAttempts` dan `truncatedErrorCount <= failedCount`. CLI `run.ts` menampilkan `sukses=X/N (utuh=..., parsial_truncated=...), gagal=Y (error_truncated=...)`. `runObjectivePrecheck()` menyertakan catatan peringatan truncation saat `truncated === true` agar hasil terpotong tidak disalahartikan sebagai jawaban utuh.
  4. **Diagnostik `truncationInfo` Pra-Finalisasi vs Pasca-Finalisasi & Heuristik:** Menambahkan `finalizeTruncatedReplyWithMetadata()` (`src/lib/ai/output-utils.ts`) yang melacak `syntheticClosingFenceAdded`, `syntheticClosingFenceLength`, `rawLengthBeforeFinalization`, `finalizedLength`, `rawHasUnclosedCodeFence`, `rawHasUnclosedInlineCode`, dan `rawCutMidSentenceHeuristic` sebelum `closeUnclosedCodeFence()` menambah penutup sintetis. Metadata struktural opsional `truncationTelemetry` diteruskan ke `analyzeBenchmarkTruncation()` sehingga `BenchmarkTruncationInfo` membedakan metrik mentah (`rawLengthBeforeFinalization`) dari metrik akhir (`noticeRemovedLength`, `finalOutputLength`), dan menandai sifat heuristik melalui `cutMidSentenceHeuristic` + `isHeuristicCutoffAnalysis` (tanpa menyatakan hasil heuristik sebagai kepastian deterministik; keterbatasan mencakup pemotongan tepat setelah tanda baca/delimiter atau tag kode bertingkat kompleks, serta `rawLengthBeforeFinalization = null` bila dispatcher kustom tidak menyediakan metadata pra-finalisasi).
- **Pertimbangan & Batasan:**
  - Tidak mengubah model (`gemini-4-hydrogen`, `qwen/qwen3.8-27b`), `thinkingLevel: MEDIUM`, `maxOutputTokens: 4096`, `systemInstruction`, mekanisme escaping CSV RFC 4180 (`escapeCsvCell`), maupun file hasil benchmark historis di `scripts/benchmark/results/`.
  - Penyesuaian mekanisme retry 429 / TPM Groq dipisahkan ke tahap berikutnya agar perubahan validitas data terukur secara terisolasi.

---

## TD-024 — Transparansi Evaluasi Benchmark (Tahap 2): Pemisahan Objective Precheck vs Manual Review, Status Eksplisit, & Kejelasan Rubrik

- **Status:** Diterapkan (16 November 2026)
- **Konteks:** Audit Tahap 2 menemukan bahwa `runObjectivePrecheck()` masih dapat meloloskan respons yang terpotong (`truncated: true`) bila cuplikan awal memuat kata kunci, status akhir `computeWeightedRubricScore()` memakai `"PARTIAL"` alih-alih `"NEEDS_REVISION"`, catatan reviewer dan kolom CSV `objective_precheck_evaluated` / `objective_precheck_notes` / `manual_review_verdict` / `manual_review_notes` belum tersedia, serta ringkasan CLI belum menampilkan status precheck vs manual review secara terpisah dari keberhasilan HTTP API.
- **Keputusan:**
  1. **Kriteria Tegas & Batasan `runObjectivePrecheck()` (`scripts/benchmark/evaluation.ts`):**
     - Membedakan tegas `evaluated: false, passed: null` (pertanyaan terbuka `QM01–QM06`, `QM12–QM13`, `QM15–QM18` serta error tanpa respons) dari `evaluated: true, passed: boolean` (10 kasus objektif `QM07–QM11`, `QM14`, `QM19–QM22`).
     - Respons `truncated: true` pada kasus objektif **otomatis gagal** precheck (`completeness_not_truncated` -> `passed: false`), dan tidak boleh dianggap lengkap.
     - Menambahkan `evaluatedCriteria` dan `scopeDisclaimer` eksplisit pada `ObjectivePrecheckResult` agar tercatat jelas bahwa precheck hanya menguji sinyal/struktur otomatis terbatas, bukan kualitas semantik menyeluruh.
  2. **Status Manual Review Eksplisit (`ManualReviewVerdict`):**
     - Mendefinisikan `"PENDING_MANUAL_REVIEW" | "PASS" | "FAIL" | "NEEDS_REVISION"` di `scripts/benchmark/types.ts` (mengganti `"PARTIAL"` di `computeWeightedRubricScore()` menjadi `"NEEDS_REVISION"`).
     - Menetapkan default seluruh benchmark baru ke `manualReviewVerdict: "PENDING_MANUAL_REVIEW"` dan `manualReviewNotes: null` (serta `rubricTemplate.reviewerNotes: null`) — tidak pernah auto-`PASS` meskipun `objectivePrecheck.passed === true`.
  3. **Kejelasan Rubrik (`30 / 25 / 20 / 15 / 10` Tetap Dipertahankan):**
     - Mempertahankan bobot (`30/25/20/15/10 = 100%`) dan skala (`0 | 1 | 2`) serta memperjelas deskripsi dimensi pada `BENCHMARK_RUBRIC_DIMENSIONS` (`scripts/benchmark/config.ts`) sehingga kelengkapan jawaban, keamanan kode, dan kejelasan penjelasan eksplisit tercakup setara untuk Gemini dan Groq.
  4. **Konsistensi JSON, CSV (42 Kolom), & CLI (`exporter.ts`, `runner.ts`, `run.ts`):**
     - Menambahkan `manualReviewVerdict` & `manualReviewNotes` pada `BenchmarkAttemptRecord` (JSON) serta kolom `objective_precheck_evaluated`, `objective_precheck_passed`, `objective_precheck_notes`, `manual_review_verdict`, `manual_review_notes` pada CSV (`null` -> `""`, sanitasi teks sebelum `escapeCsvCell()` RFC 4180).
     - Menambahkan metrik agregat precheck & manual review terpisah pada `ProviderSummaryStats` dan menampilkannya terpisah di ringkasan CLI `run.ts` lengkap dengan catatan bahwa `api_sukses`, `respons_utuh`, dan `precheck_otomatis lulus` bukan bukti kualitas semantik maupun `manual_review PASS`.
- **Batasan:**
  - `objectivePrecheck` tetap bersifat heuristik kata kunci/struktural pada 10 kasus objektif; tidak menggantikan penilaian manual oleh penilai.
  - Tidak mengubah model (`gemini-4-hydrogen`, `qwen/qwen3.8-27b`), prompt, parameter generasi, timeout, retry, fallback, maupun arsip hasil historis.

---

## TD-025 — Peningkatan Diagnostik Error & Reliabilitas Eksekusi Benchmark (Tahap 1 & Tahap 2)

- **Status:** Diterapkan (18 November 2026)
- **Konteks:** Audit kegagalan Live Pilot `bench-pilot-2026-11-16T15-31-12-622Z-4c22e587` menunjukkan tiga celah reliabilitas & observabilitas:
  1. `QM07` Gemini (`GEMINI_PROVIDER_ERROR`) kehilangan status HTTP (`503` vs `502`) dan `errorDiagnostics` (`null`) pada laporan benchmark.
  2. `QM18` Gemini (`GEMINI_TIMEOUT`) terpotong pada batas `45.000 ms` (padahal default internal `config.ts` masih `30.000 ms`) ketika prompt mode `deep` memakai `ThinkingLevel.MEDIUM` dan kapasitas `4096` token non-streaming.
  3. `QM21` Groq (`GROQ_RATE_LIMIT` HTTP `429`) gagal permanen meski `x-ratelimit-reset-tokens: "1ms"` dan `remainingTokens: "8000"`, karena belum ada parser durasi milidetik, pesan error ter-redaksi, bounded retry, maupun cooldown per-provider.
- **Keputusan:**
  1. **Tahap 1 — Error Diagnostics Tanpa Mengubah Klasifikasi Error (`src/lib/ai/error-diagnostics.ts`, `gemini/client.ts`, `groq/client.ts`, `runner.ts`):**
     - Menyimpan metadata non-sensitif (`upstreamStatus` valid 100–599 bila ada, `isTransientOverload`, `retryAfterSeconds`/`retryAfterMs`/`retryAfterRaw`, `upstreamCode`, `sanitizedUpstreamMessage`) dengan redaksi secret penuh (tanpa menyimpan API key, header otorisasi, atau payload prompt).
     - Mem-parse durasi reset Groq (`"1ms"`, `"32.28s"`, `"2m52.8s"`) menjadi `resetTokensMs` dan `resetRequestsMs` sambil menjaga nilai header mentah aman untuk audit.
  2. **Tahap 2 — Bounded Retry, Timeout Simetris 60s, & Cooldown Per-Provider (`scripts/benchmark/`):**
     - Mengubah default `BENCHMARK_TIMEOUT_MS` menjadi `60_000 ms` simetris untuk Gemini & Groq (batas maksimum skema tetap `120_000 ms`; `/api/chat` produksi tetap `30_000 ms`).
     - Mengimplementasikan bounded retry khusus benchmark runner (`maxRetries: 2`, maks 3 eksekusi per logical attempt, `maxRetryWaitMs: 45_000 ms`) **hanya** untuk HTTP `429` sementara (bukan `quota_exhausted`) dan `503`/overload terverifikasi pada `requestedModel` yang sama (`enableFallback: false`), dengan backoff `Retry-After` > `resetTokensMs`/`resetRequestsMs` (minimum `1.500 ms` untuk reset `< 1.500 ms`) + jitter, serta `~5 detik` / `~12 detik` + jitter untuk `503`. Timeout, auth error, model not found, empty response, pin mismatch, `REQUEST_CANCELLED`, dan `quota_exhausted` tidak di-retry.
     - Menambahkan scheduling `providerCooldownMs` yang dihitung dari akhir request sebelumnya ke provider yang **sama** dan menghormati `AbortSignal` (cooldown bukan jaminan bebas rate limit).
  3. **Evolusi Schema CSV Utama (`v1` 42 kolom → `v2` 48 kolom) & Pemisahan Metrik:**
     - **Dampak Kompatibilitas:** `LEGACY_CSV_HEADERS_V1` (indeks `0–41`) dipertahankan persis tanpa perubahan nama atau urutan, sehingga parser/arsip historis `v1` tetap selaras pada seluruh 42 kolom pertama; `6` kolom baru (`retry_count`, `retry_delays_ms`, `initial_error_code`, `first_attempt_success`, `total_elapsed_with_retries_ms`, `final_error_code`) ditambahkan hanya di indeks `42–47` dengan `schemaVersion: 2`. Laporan JSON lama tanpa field retry tetap valid.
     - `ProviderSummaryStats` memisahkan tegas `firstAttemptSuccessCount` vs `postRetrySuccessCount`, `totalRequestAttempts`, dan `totalRetryAttempts`, serta memisahkan `latencyMs` request individual dari `totalElapsedWithRetriesMs`.
     - `blind_review_sheet.csv` tetap terkunci `21` kolom dan bebas seluruh metrik identitas, retry, latency, maupun `errorDiagnostics`.
- **Batasan:**
  - Tidak mengubah model pin (`gemini-4-hydrogen`, `qwen/qwen3.8-27b`), prompt, rubrik, `ThinkingLevel.MEDIUM`, `maxOutputTokens: 4096`, `temperature: 0.3` Groq, maupun hasil benchmark historis.

---

## TD-026 — Perbaikan Semantik `noticeRemovedLength` & Retensi `errorDiagnostics` Pasca-Retry

- **Status:** Diterapkan (23 November 2026)
- **Konteks:** Audit Live Re-Pilot `bench-pilot-2026-11-23T07-43-16-459Z-36264ce6` menemukan dua celah telemetri tanpa memengaruhi validitas eksekusi atau kualitas jawaban:
  1. Pada `QM18` Gemini (`rawLengthBeforeFinalization = 7146`, `finalOutputLength = 7282`), `analyzeBenchmarkTruncation()` (`scripts/benchmark/evaluation.ts`) mengisi `noticeRemovedLength` dengan `beforeNotice.length` (`7146`) alih-alih panjang notice + pemisah yang dihapus (`136` karakter).
  2. Pada percobaan yang mengalami error sementara lalu berhasil pulih setelah retry (`QM11` Gemini 2 retry, `QM18` Groq 1 retry), `executeSingleAttempt()` (`scripts/benchmark/runner.ts`) menyetel `errorDiagnostics: null` pada record akhir sehingga detail error sementara awal (`upstreamStatus`, `upstreamCode`, `sanitizedUpstreamMessage`, header rate-limit) hilang dari `errorDiagnostics`.
- **Keputusan:**
  1. **Perbaikan `noticeRemovedLength` (`scripts/benchmark/evaluation.ts`):** Mengubah kalkulasi `noticeRemovedLength` agar menghitung panjang aktual blok notice (+ pemisah sebelum notice) yang dihapus saat `noticeAppended === true`, `0` saat `rawResponse !== null` namun notice tidak ada, dan `null` saat `rawResponse === null`.
  2. **Retensi `errorDiagnostics` Saat Retry (`scripts/benchmark/runner.ts`, `scripts/benchmark/types.ts`):** Menyimpan `initialErrorDiagnostics` dari error sementara awal (`retryIndex === 0`, dengan fallback bila kosong lalu muncul pada retry berikutnya) dan mempertahankannya melalui `buildPreservedRetryErrorDiagnostics()` pada record akhir setelah retry (`retryIndex > 0`, kegagalan lanjutan, atau pembatalan backoff), menyertakan `initialErrorCode`, `retryCount`, `retryDelaysMs`, serta seluruh field ter-sanitasi (`upstreamStatus`, `upstreamCode`, `sanitizedUpstreamMessage`, dan metadata rate-limit/overload) tanpa menyentuh percobaan sukses pertama (`retryCount === 0` tetap `errorDiagnostics: null`).
- **Dampak Kompatibilitas & Batasan:**
  - Tidak mengubah model pin, prompt, parameter generasi, timeout, retry policy, cooldown, jawaban model, `48` kolom CSV schema v2 (`LEGACY_CSV_HEADERS_V1` + 6 kolom retry), `21` kolom `blind_review_sheet.csv`, maupun arsip hasil benchmark historis.
  - Seluruh teks diagnostik disanitasi terhadap pola secret/API key/Bearer sebelum disimpan ke JSON maupun diekspor ke CSV.

---

## TD-027 — Hardening Kuota Gemini 429, Groq OTPM Backoff, & Pemisahan `initialErrorDiagnostics` vs `finalErrorDiagnostics`

- **Status:** Diterapkan (24 November 2026)
- **Konteks:** Audit forensik terhadap hasil Full Benchmark `bench-full-2026-11-24T12-17-39-623Z-2faced5f` (`1/66` Gemini, `44/66` Groq, `87` gagal dengan `207` retry) mengungkap tiga celah keandalan & telemetri:
  1. `isQuotaExhaustedDiagnostics()` belum mengenali pesan kuota habis Google HTTP `429 RESOURCE_EXHAUSTED` (`"You exceeded your current quota, please check your plan and billing details"`), memicu `114` retry sia-sia (`~16,6` menit) pada `57` kasus Gemini yang kuotanya sudah habis.
  2. Pada batas `output tokens per minute (OTPM): Limit 1000` Groq tanpa `Retry-After`, header `x-ratelimit-reset-tokens: "1ms"` milik bucket `8000` TPM (dengan `remainingTokens: "8000"`) menyebabkan runner hanya tidur `~1,6 detik` dan menghabiskan kuota retry sehingga `22/66` attempt Groq gagal.
  3. Pada percobaan yang mengalami lebih dari satu jenis error lintas retry (mis. `T1:QM08` Gemini `503 UNAVAILABLE` → `429 RESOURCE_EXHAUSTED`), `errorDiagnostics` tunggal menimpa diagnostik percobaan pertama dengan diagnostik percobaan akhir.
- **Keputusan:**
  1. **Deteksi Kuota Gemini (`src/lib/ai/error-diagnostics.ts`, `src/lib/gemini/client.ts`, `scripts/benchmark/runner.ts`):** Menambahkan `isQuotaExhaustedMessage()`, menaikkan `DEFAULT_UPSTREAM_MESSAGE_MAX_LENGTH` dari `240` ke `420` karakter, menambahkan `classifyGeminiRateLimitCategory()` (`"quota_exhausted"` untuk `"You exceeded your current quota"` / `"check your plan and billing details"` / kuota harian, sementara limit per-menit `RPM`/`TPM`/`OTPM` atau `"Resource has been exhausted"` tetap `"rate_limit"`/`"token_limit"`), dan memblokir retry pada `"quota_exhausted"`.
  2. **Backoff OTPM Groq (`src/lib/ai/error-diagnostics.ts`, `scripts/benchmark/runner.ts`):** Menambahkan `extractUpstreamWaitHintMs()` untuk membaca durasi `"Please try again in Xs"` / `"retry in Xs"`, mengabaikan `resetTokensMs` pada error OTPM bila nilainya `< 1500ms` (`1ms`) atau `remainingTokens === limitTokens`, dan menerapkan prioritas tunggu `Retry-After` → hint teks upstream → header reset valid → bounded OTPM backoff (`20.000 ms` lalu `30.000 ms`, tetap dibatasi dan divalidasi terhadap `maxRetryWaitMs`).
  3. **Pemisahan `initialErrorDiagnostics` & `finalErrorDiagnostics` (`scripts/benchmark/types.ts`, `exporter.ts`, `runner.ts`):** Menambahkan properti `initialErrorDiagnostics` (dikunci pada `retryIndex === 0` dan tidak pernah ditimpa) serta `finalErrorDiagnostics` (`null` jika akhirnya sukses/batal, atau diagnostik percobaan terakhir jika gagal) ke JSON dan ke kolom indeks `48–49` CSV (`BENCHMARK_CSV_SCHEMA_VERSION = 3`, `50` kolom), sambil menjaga utuh `LEGACY_CSV_HEADERS_V1` (`0–41`), `LEGACY_CSV_HEADERS_V2` (`0–47`), dan field `errorDiagnostics`.
- **Dampak Kompatibilitas & Batasan:**
  - Tidak mengubah model pin (`gemini-4-hydrogen`, `qwen/qwen3.8-27b`), prompt, parameter generasi, `enableFallback: false`, timeout (`60.000 ms`), batas `maxRetries = 2` / `maxRetryWaitMs = 45.000 ms`, cooldown per-provider, `21` kolom `blind_review_sheet.csv`, maupun arsip benchmark lama (arsip v1/v2 tanpa kolom baru tetap terbaca valid dengan sel kosong `""`).

---

## TD-028 — Controlled Cross-Provider Fallback (Gemini 4 Hydrogen Primary → Qwen 3.8 27B Groq Fallback)

**Tanggal:** 2026-11-25
**Status:** Aktif (disetujui eksplisit oleh pengguna; merevisi `TD-012` butir 5)

**Keputusan:**
1. Menetapkan **Google Gemini (`gemini-4-hydrogen`)** sebagai **PRIMARY PROVIDER** dan **Qwen 3.8 27B melalui Groq (`qwen/qwen3.8-27b`)** sebagai **AUTOMATIC FALLBACK PROVIDER** dalam `dispatchChatGeneration()` (`src/lib/ai/registry.ts`).
2. Alur eksekusi permintaan chat standar (ketika `enableFallback !== false` dan pengguna memilih/memakai provider utama Gemini):
   - Jika `GeminiProvider` terkonfigurasi, jalankan Gemini terlebih dahulu.
   - Jika Gemini berhasil, kembalikan respons Gemini (`fallbackUsed: false`, `primaryErrorCode: null`).
   - Jika Gemini gagal dengan kondisi dalam **allowlist fallback** dan `GroqProvider` terkonfigurasi — atau jika `GEMINI_API_KEY`/konfigurasi Gemini tidak tersedia sementara `GroqProvider` tersedia — eksekusi satu kali ke `GroqProvider` (`qwen/qwen3.8-27b`) tanpa loop retry lintas provider berulang.
   - Jika fallback Groq berhasil, kembalikan respons aktual beserta metadata transparan: `provider: "groq"`, `model: "qwen/qwen3.8-27b"`, `fallbackUsed: true`, dan `primaryErrorCode` berisi kode error Gemini pemicu (mis. `"GEMINI_RATE_LIMIT"`, `"GEMINI_TIMEOUT"`, `"GEMINI_PROVIDER_ERROR"`, `"GEMINI_CONFIG_ERROR"`).
   - Jika Gemini dan Qwen sama-sama gagal, lempar error ter-sanitasi yang aman dan informatif tanpa membocorkan API key atau detail error mentah.
3. **Allowlist Kondisi Fallback Lintas Provider:**
   - **Diizinkan:** `GEMINI_RATE_LIMIT` (termasuk `quota_exhausted` dan temporary rate limit `429`), `GEMINI_PROVIDER_ERROR` terverifikasi overload/unavailable (`503`), `GEMINI_TIMEOUT` (`504`), dan `GEMINI_CONFIG_ERROR` (bila Groq tersedia).
   - **Dilarang (tidak fallback):** `GEMINI_AUTH_ERROR`, kesalahan validasi request/model (`VALIDATION_ERROR`, `GEMINI_MODEL_NOT_FOUND`, upstream `400`), `GEMINI_EMPTY_RESPONSE` (safety block maupun respons kosong tidak valid), pembatalan pengguna (`RequestCancelledError` / `AbortSignal`), serta kesalahan lain di luar allowlist.
4. **Isolasi Mode Benchmark & Pemilihan Manual:**
   - Apabila caller menyetel `enableFallback: false` (mode benchmark `scripts/benchmark/`), **baik fallback model internal Gemini maupun fallback lintas provider Gemini → Qwen dinonaktifkan sepenuhnya**.
   - Pemilihan manual provider `groq` oleh pengguna tetap didukung dan tidak melakukan fallback diam-diam ke Gemini apabila Groq gagal.
5. **Kontrak `POST /api/chat`:** Mempertahankan `{ reply, model, provider, timestamp }` dan menambahkan `{ fallbackUsed, primaryErrorCode }` agar frontend pada Tahap C dapat memberi tahu pengguna secara transparan ketika jawaban berasal dari fallback Qwen.

**Alasan:**
- Hasil audit komprehensif dan pengujian live (`Pilot 3` & `bench-full`) membuktikan ketergantungan pada satu provider menyebabkan layanan gagal total saat kuota/beban Gemini terganggu (`429 quota_exhausted` atau `503`), sementara Qwen melalui Groq dapat menjadi jalur cadangan yang fungsional bila diorkestrasi secara terkontrol dan transparan.

**Konsekuensi:**
- Memperbarui `TD-012` butir 5, `docs/PROJECT_BLUEPRINT.md` Bagian 10, dan `README.md`.
- Perubahan tampilan UI notifikasi fallback pada frontend dijadwalkan terpisah pada **Tahap C** tanpa mengubah komponen UI pada tahap ini.

---

## TD-029 — Tahap C: Transparansi Fallback di Frontend, Context Auto-Trimming, & Penyelarasan Identitas Portofolio

**Tanggal:** 2026-11-25
**Status:** Aktif (melanjutkan `TD-028`)

**Keputusan:**
1. **Transparansi Model Bersih di Frontend (`src/lib/ai/model-catalog.ts`, `src/types/chat.ts`, `src/lib/storage/chat-history.ts`, `src/app/page.tsx`, `src/components/chat/MessageBubble.tsx`):**
   - Menyimpan metadata opsional `fallbackUsed?: boolean` dan `primaryErrorCode?: string | null` pada `ChatMessage` asisten serta mempersistenkannya di `localStorage` (`StoredChatMessageSchema`).
   - Menyederhanakan seluruh label tampilan model di UI (`ModelSelector`, `ChatComposer`, dan badge `MessageBubble`) menjadi **`Gemini`** dan **`Qwen`** tanpa menampilkan banner peringatan fallback yang mengganggu pengalaman pengguna, dilengkapi tombol `Salin Jawaban` pada level pesan asisten.
2. **Pemangkasan Konteks Otomatis Sebelum `POST /api/chat` (`src/lib/ai/context-trim.ts`, `src/app/page.tsx`):**
   - Mengekstrak helper murni `serializeMessagesForApi()` ke `src/lib/ai/context-trim.ts` agar selain membatasi maksimal `30` pesan dan `16.000` karakter per pesan, total panjang gabungan seluruh pesan selalu dipangkas dari pesan terlama agar `<= 64.000` karakter (`MAX_TOTAL_CONTEXT_CHARS`), menjaga pesan `user` terbaru tetap terkirim dan mencegah error `400 VALIDATION_ERROR`.
3. **UX Retry Saat Ganti Model (`src/app/page.tsx`):**
   - Mempertahankan perilaku deterministik tombol **Coba Lagi** menggunakan provider/model asli yang gagal (`TD-015` skenario `I`), sekaligus menampilkan tombol aksi sekunder **Coba via `<Model>`** apabila pengguna secara sadar mengubah pilihan model pada `ModelSelector` di percakapan gagal yang sedang aktif.
4. **Penyelarasan Copywriting & Dokumen Portofolio (`AGENTS.md`, `docs/PROJECT_BLUEPRINT.md`, `README.md`, `LandingView.tsx`, `Sidebar.tsx`):**
   - Menegaskan identitas DevMate AI sebagai asisten pemecahan masalah pemrograman (*debugging*, *bug*, *error trace*, *code review*, *refactoring*) untuk proyek portofolio/CV tanpa ketergantungan biaya berbayar (*zero-budget*) berkat arsitektur Gemini primary + Qwen fallback.

---

## TD-030 — Pembatasan Domain Dua Lapis Khusus Pemrograman (`prompts.ts` + `domain-guard.ts`)

**Tanggal:** 2026-11-25
**Status:** Aktif (melanjutkan `TD-029`)

**Keputusan:**
1. **Lapis 1 — Batas Domain Mutlak pada `BASE_SYSTEM_INSTRUCTION` (`src/lib/ai/prompts.ts`):**
   - Menegaskan bahwa DevMate AI hanya melayani pemecahan masalah pemrograman dan pengembangan perangkat lunak (*debugging*, analisis *error*, *code review*, *refactoring*, algoritma, database/API/CLI/arsitektur kode).
   - Menginstruksikan model untuk **menolak secara sopan, singkat, dan tegas** topik di luar pemrograman (tanpa menjawab isi topik umum sedikit pun) serta tahan terhadap upaya *jailbreak* / pengabaian aturan.
   - Khusus **sapaan singkat** (mis. `"halo"`, `"hai"`, `"selamat pagi"`), AI diinstruksikan membalas ramah sambil langsung menanyakan masalah pemrograman (error, bug, atau kode) yang ingin dibahas.
2. **Lapis 2 — Pra-Filter Lokal Zero-Cost (`src/lib/ai/domain-guard.ts` + `src/app/api/chat/route.ts`):**
   - Mengevaluasi pesan user terbaru sebelum memanggil `dispatchChatGeneration()`: pertanyaan yang **jelas-jelas di luar IT/pemrograman** tanpa sinyal kode/istilah teknis (mis. resep masakan, sejarah umum, politik, ramalan zodiak, puisi umum) langsung dibalas secara lokal dengan penolakan sopan (`domainFiltered: true`, HTTP `200`) **tanpa memanggil Gemini maupun Groq** sehingga menghemat kuota Free Tier (`$0`).
   - Sapaan singkat, pertanyaan ber-sinyal teknis/kode, serta pertanyaan lanjutan/ambigu tetap diteruskan ke AI dan ditangani oleh Lapis 1 guna mencegah *false positive*. Benchmark runner tetap terisolasi karena memanggil `dispatchChatGeneration()` secara langsung.

---

## TD-031 — Patch Keamanan Next.js (`16.4.1` → `^16.4.6`)

**Tanggal:** 2026-11-25
**Status:** Aktif

**Keputusan:**
- Memperbarui dependensi `next` dari `^16.4.1` menjadi `^16.4.6` (`npm install next@16.4.6`) untuk menutup security vulnerability yang dilaporkan Next.js CLI, tanpa mengubah arsitektur, dependensi pihak ketiga lain, maupun API aplikasi.
- Memperbarui tabel versi pada `AGENTS.md` dan `README.md` menjadi `^16.4.6`.

**Verifikasi:**
- `npm audit`: `0 vulnerabilities`.
- `npm run typecheck`, `npm run lint`, `npm run test` (`25` file test, `291` test lulus), dan `npx next build --webpack` (`Next.js 16.4.6`) seluruhnya lulus setelah upgrade.

---

## Template untuk Keputusan Baru

```markdown
## TD-NNN — Judul Keputusan

**Tanggal:** YYYY-MM-DD
**Status:** Aktif / Deprecated / Direvisi

**Keputusan:** (Deskripsi singkat keputusan)

**Alasan:** (Mengapa keputusan ini dibuat)

**Alternatif yang dipertimbangkan:** (Opsional)

**Konsekuensi:** (Dampak dan batasan)

**Catatan tambahan:** (Opsional)
```