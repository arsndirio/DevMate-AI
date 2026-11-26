# DevMate AI

> **AI Coding Assistant Khusus Pemecahan Masalah Programming (Portofolio / CV Showcase)** — Dibangun dengan **Next.js 16 + TypeScript** serta arsitektur **dual-provider resilient** (**Gemini 4 Hydrogen** sebagai *primary* + **Qwen 3.8 27B via Groq** sebagai *automatic fallback* saat Gemini down atau terkena limit).

---

## Fokus Domain & Konteks Proyek

DevMate AI bukan AI chatbot serba guna (*general-purpose AI*). Aplikasi ini secara spesifik difokuskan pada penyelesaian masalah pemrograman (analisis *error trace*, pelacakan *bug*, *code review*, dan *refactoring*), dan dikembangkan sebagai proyek **portofolio/CV** untuk mendemonstrasikan:
- **Integrasi Multi-API AI Server-Side yang Andal (Zero-Budget Ready):** Dimulai dari integrasi **Google Gemini**, lalu ditingkatkan dengan **automatic fallback ke Qwen (Groq)** ketika layanan utama terkena *rate limit*, *quota exhausted* Free Tier, *overload* (`503`), atau *timeout*, tanpa membocorkan API key ke browser.
- **Rekayasa Konteks & Guardrail Spesifik Programming:** Pemisahan *system instruction* terfokus (bahasa, level pengalaman, fokus analisis, kepatuhan instruksi, dan pencegahan mutasi saat refactoring) serta *markdown/code rendering* aman anti-XSS.

## Status Proyek

**Fase saat ini: Production Ready (Tahap 0 hingga Tahap 6 — Selesai)**

Seluruh tahapan pengembangan **DevMate AI** telah selesai diimplementasikan dan diverifikasi:
- **Integrasi Google Gemini API Server-Side (`POST /api/chat`)** menggunakan `@google/genai` (`gemini-4-hydrogen` sebagai **primary provider** dengan `thinkingLevel: MEDIUM` dan *automatic model fallback* ke `gemini-3.6-flash` serta `gemini-3.5-flash-lite`).
- **Multi-Model & Controlled Fallback AI**: **Gemini 4 Hydrogen (Google)** menjadi primary provider dan **Qwen3.8-27B (Groq)** berperan sebagai *automatic fallback provider* (serta tetap dapat dipilih secara manual di komposer). Saat Gemini mengalami `quota_exhausted`, rate limit (`429`), overload (`503`), timeout, atau API key/konfigurasi belum tersedia (sementara Groq tersedia), `dispatchChatGeneration()` otomatis mengalihkan permintaan ke Qwen 3.8 27B secara transparan melalui metadata respons (`provider`, `model`, `fallbackUsed`, `primaryErrorCode`). Mode benchmark dengan `enableFallback: false` tetap terisolasi tanpa fallback.
- **Defense in Depth Security Hardening**: Validasi Zod ketat (`.strict()`), pemeriksaan `Origin`/`Sec-Fetch-Site`, pembatasan ukuran payload (`<= 100 KB`), *sliding-window rate limiting* (`15 req / 60 detik`), redaksi secret otomatis, Content Security Policy (CSP), dan sanitasi URL pada Markdown.
- **Persistensi `localStorage` Tahan Refresh**: Riwayat percakapan, sesi chat aktif, dan preferensi analisis otomatis disimpan di browser pengguna dengan validasi Zod (*self-healing storage*), *SSR Hydration Guard*, dan *auto-pruning* (maksimal 50 percakapan).
- **Crash Recovery & UX Polish**: Dilengkapi React Error Boundary (`src/app/error.tsx`), halaman 404 kustom (`src/app/not-found.tsx`), *auto-scroll* percakapan, serta *syntax highlighting* interaktif.

Lihat [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) untuk rincian tahapan yang telah diselesaikan.

---

## Prasyarat

Pastikan kamu sudah menginstall:

| Tool | Versi Minimum | Versi yang Digunakan |
|------|---------------|----------------------|
| Node.js | 20.x | 24.x |
| npm | 10.x | 11.x |
| Git | 2.x | 2.42.x |

---

## Setup

### 1. Clone repository

```bash
git clone https://github.com/arsndirio/DevMate-AI.git
cd DevMate-AI
```

### 2. Install dependencies

```bash
npm install
```

### 3. Konfigurasi environment (`.env.local`)

Salin file template `.env.example` menjadi `.env.local`:

```bash
cp .env.example .env.local
```

Buka `.env.local` dan isi `GEMINI_API_KEY` dengan kunci asli milikmu:

```env
GEMINI_API_KEY=your-gemini-api-key-here
GEMINI_MODEL=gemini-4-hydrogen

# Opsional — mengaktifkan model Qwen via Groq
GROQ_API_KEY=your-groq-api-key-here
GROQ_MODEL=qwen/qwen3.8-27b
```

> **Dapatkan API key di:** https://aistudio.google.com/apikey (Gemini) dan https://console.groq.com/keys (Groq)
>
> **Cara memasukkan `GROQ_API_KEY` secara lokal:**
> 1. Buat API key di Groq Console (https://console.groq.com/keys).
> 2. Buka file `.env.local` di root proyek (file ini sudah di-`.gitignore`) lalu isi `GROQ_API_KEY=` dengan key tersebut — langsung di editor, **jangan** ditempel ke chat/issue/commit.
> 3. Restart `npm run dev`. Pilihan **Qwen3.8-27B — Groq** pada komposer akan aktif.
> 4. Jika `GROQ_API_KEY` kosong, opsi Qwen tampil nonaktif ("belum dikonfigurasi") dan Gemini tetap berfungsi normal.
>
> **Penting:**
> - `GEMINI_API_KEY` dan `GROQ_API_KEY` hanya dibaca di server (`src/lib/gemini/client.ts`, `src/lib/groq/client.ts`) dan tidak pernah dikirim ke browser.
> - Jangan pernah menambahkan prefix `NEXT_PUBLIC_` pada API key.
> - Setelah mengubah `.env.local`, **restart server development** (`npm run dev`).

### 4. Jalankan development server

```bash
npm run dev
```

Buka http://localhost:3000 di browser.

---

## Arsitektur Komunikasi AI (`POST /api/chat`)

1. **Client (`src/app/page.tsx`)** mengirim riwayat percakapan (`messages`) dan preferensi analisis (`settings`: fokus, kedalaman, bahasa) ke `POST /api/chat`.
2. **Route Handler (`src/app/api/chat/route.ts`)** memverifikasi header `Origin`/`Sec-Fetch-Site`, `Content-Type: application/json`, batas ukuran body (`<= 100 KB`), *rate limit* (`15 req / 60 detik`), serta skema Zod (`src/validations/chat.ts`).
3. **AI Provider Registry (`src/lib/ai/registry.ts`)** mengeksekusi `GeminiProvider` (`src/lib/gemini/client.ts`, primary provider, timeout global 30 dtk) terlebih dahulu ketika tersedia, atau `GroqProvider` (`src/lib/groq/client.ts`, Qwen 3.8 27B, timeout 30 dtk) sebagai fallback terkontrol untuk error dalam allowlist (`429`, `503`, timeout, atau konfigurasi Gemini kosong saat Groq tersedia) maupun ketika dipilih manual. *System instruction* DevMate AI identik pada kedua provider dan terpisah dari input pengguna, sedangkan mode benchmark (`enableFallback: false`) menonaktifkan seluruh fallback.
4. **Client** menerima balasan JSON (`{ reply, model, provider, fallbackUsed, primaryErrorCode, timestamp }`) atau pesan error aman yang sudah diredaksi dari potensi kebocoran secret, lalu merendernya menggunakan `react-markdown` + `CodeBlock` yang telah diamankan dengan `sanitizeUrl`.

---

## NPM Scripts

| Script | Perintah | Deskripsi |
|--------|----------|-----------|
| Development | `npm run dev` | Jalankan dev server |
| Build | `npm run build` | Build production |
| Start | `npm run start` | Jalankan production build |
| Type Check | `npm run typecheck` | Periksa TypeScript errors |
| Lint | `npm run lint` | Jalankan ESLint |
| Test | `npm run test` | Jalankan unit tests |
| Test Watch | `npm run test:watch` | Test dengan watch mode |
| Coverage | `npm run test:coverage` | Generate coverage report |

---

## Struktur Proyek

```
DevMate-AI/
├── src/
│   ├── app/                    # Next.js App Router
│   │   ├── api/
│   │   │   └── chat/
│   │   │       └── route.ts    # Endpoint POST /api/chat (Server-only)
│   │   ├── layout.tsx          # Root layout
│   │   ├── page.tsx            # Halaman utama
│   │   └── globals.css         # Global styles & design tokens
│   ├── components/
│   │   ├── ui/                 # Komponen UI reusable
│   │   ├── chat/               # Komponen domain chat
│   │   └── layout/             # Komponen layout
│   ├── hooks/                  # Custom React hooks
│   ├── lib/
│   │   ├── ai/                 # Registry multi-provider, katalog model, provider (SERVER ONLY kecuali model-catalog)
│   │   ├── data/               # Dataset percakapan contoh
│   │   ├── gemini/             # Integrasi Gemini API (SERVER ONLY)
│   │   ├── groq/               # Integrasi Groq API / Qwen (SERVER ONLY)
│   │   ├── security/           # Rate limiter, origin check, & sanitasi URL/secret
│   │   ├── storage/            # Abstraksi localStorage
│   │   └── utils/              # Utility functions
│   ├── types/                  # TypeScript types
│   ├── validations/            # Zod schemas
│   └── test/                   # Test setup
├── docs/                       # Dokumentasi proyek
│   ├── PROJECT_BLUEPRINT.md
│   ├── IMPLEMENTATION_PLAN.md
│   ├── TECH_DECISIONS.md
│   └── QUALITY_CHECKLIST.md
├── .env.example                # Template environment variables
└── README.md                   # File ini
```

---

## Stack Teknologi

| Layer | Teknologi | Versi |
|-------|-----------|-------|
| Framework | Next.js (App Router) | ^16.4.6 |
| UI | React | ^19.3.1 |
| Bahasa | TypeScript (strict) | ^7.0.2 |
| Styling | Tailwind CSS v4 | ^4.3.3 |
| AI SDK | @google/genai | ^2.30.0 |
| Validasi | Zod | ^4.6.7 |
| Markdown | react-markdown | ^10.1.0 |
| Highlighting | react-syntax-highlighter | ^16.1.2 |
| Testing | Vitest | ^5.0.5 |
| Linting | ESLint | ^9.0.0 |

---

## Kontribusi

Kontribusi dan saran pengembangan dipersilakan melalui Pull Request dengan tetap menjaga standar TypeScript strict mode, linting ESLint, serta pengujian Vitest (`npm run typecheck`, `npm run lint`, dan `npm run test`).

---

## Keamanan & Privasi

- **Jangan pernah commit** file `.env.local` atau API key ke Git repository.
- `GEMINI_API_KEY` dan `GROQ_API_KEY` hanya diakses di server — tidak pernah dikirim atau dibundel ke klien.
- **Privasi Data:** Pesan dan potongan kode yang dikirim melalui antarmuka chat diproses oleh layanan pihak ketiga sesuai model yang Anda pilih (**Google Gemini API** atau **Groq API**). Jangan mengirimkan kredensial produksi, token rahasia, kunci privat, atau data pribadi sensitif ke dalam percakapan.
- **Keamanan & Privasi Data** (redaksi secret, sanitasi URL, validasi Zod).
- **Benchmark Harness (`scripts/benchmark/`)**: Evaluasi terisolasi Gemini vs Qwen (`enableFallback: false`, timeout simetris `60s`, bounded retry dengan deteksi `quota_exhausted` vs rate limit sementara, backoff khusus OTPM Groq, pemisahan `initialErrorDiagnostics` / `finalErrorDiagnostics`, serta ekspor JSON + CSV schema v3 dan *blind review* `21` kolom). Lihat [`scripts/benchmark/README.md`](scripts/benchmark/README.md) dan [`docs/TECH_DECISIONS.md`](docs/TECH_DECISIONS.md) (`TD-025`–`TD-027`).

---

## Lisensi

MIT License — Lihat [LICENSE](LICENSE) untuk detail.