# Blind Review Sheet Helper (Eksternal & Terisolasi)

Helper terpisah di `scripts/benchmark/blind-review/` untuk menyusun lembar penilaian manual tersamar (`blind_review_sheet.csv`) beserta file pemetaan kunci terpisah (`blind_key_mapping.json`) dari hasil JSON Live Pilot DevMate AI.

## Karakteristik Keamanan & Integritas
- **Tidak memodifikasi core benchmark** (`runner.ts`, `config.ts`, `exporter.ts`, `run.ts`) maupun file hasil pilot asli (terverifikasi lewat SHA-256 pada mapping).
- **100% offline:** tidak membaca `.env`/`.env.local` dan tidak melakukan request API eksternal.
- **Urutan baris teracak** memakai CSPRNG `node:crypto.randomInt` dan `blind_id` acak (`BLD-XXXXXXXX`) sehingga urutan penilai tidak mencerminkan urutan `[gemini, groq]`.
- **Semua percobaan tetap terwakili:** percobaan gagal tanpa jawaban tetap dimasukkan dengan `response_available = false`, `raw_response = ""`, nilai rubrik `null` (sel kosong `""`), dan `manual_review_verdict = PENDING_MANUAL_REVIEW`.
- **Blinding ketat:** kolom identitas (`provider`, `requested_model`, `actual_model`, `pin_verification_status`, `finish_reason`, `token_*`, `latency_ms`, `error_*`, `system_instruction_hash`, `timestamp`) dihilangkan seluruhnya dari `blind_review_sheet.csv`.

## Cara Menjalankan
Default mengolah `scripts/benchmark/results/bench-pilot-2026-11-16T15-31-12-622Z-4c22e587.json` dan menulis ke `scripts/benchmark/results/`:

```bash
node scripts/benchmark/blind-review/cli.mjs
```

Dengan argumen kustom:
```bash
node scripts/benchmark/blind-review/cli.mjs --input=scripts/benchmark/results/bench-pilot-2026-11-16T15-31-12-622Z-4c22e587.json --out-dir=scripts/benchmark/results
```

