# QUALITY_CHECKLIST.md — Checklist Kualitas DevMate AI

> Gunakan checklist ini sebelum menandai setiap tahap sebagai **Done**.
> Centang item hanya jika sudah diverifikasi secara nyata, bukan hanya asumsi.

---

## 1. Checklist Kualitas Kode

### TypeScript
- [x] Tidak ada `any` yang tidak terdokumentasi
- [x] Tidak ada TypeScript error (`npm run typecheck` = 0 errors)
- [x] Semua fungsi memiliki parameter dan return type yang eksplisit
- [x] Interface dan type didefinisikan di `src/types/` atau dekat dengan penggunaannya
- [x] Tidak ada `@ts-ignore` tanpa komentar penjelasan

### JavaScript / React
- [x] Tidak ada `console.log` yang tertinggal di production code
- [x] Semua event handlers dibersihkan (`useEffect` cleanup)
- [x] Tidak ada memory leaks pada komponen yang unmount
- [x] Semua dependencies di `useEffect` terdaftar dengan benar
- [x] Tidak ada infinite render loop

### ESLint
- [x] `npm run lint` tidak menghasilkan error
- [x] Warnings yang tersisa terdokumentasi dan memiliki alasan

### Struktur Kode
- [x] Setiap file memiliki satu responsibility yang jelas
- [x] Tidak ada circular dependencies
- [x] Import paths menggunakan alias `@/*`, bukan path relatif yang dalam
- [x] File ditempatkan di folder yang sesuai dengan arsitektur

---

## 2. Checklist Keamanan

- [x] `GEMINI_API_KEY` dan `GROQ_API_KEY` tidak ada di kode klien atau bundle output (hanya boolean ketersediaan yang dikirim ke klien)
- [x] Tidak ada variabel `NEXT_PUBLIC_` yang mengekspos secret
- [x] Frontend tidak memanggil Gemini/Groq langsung; hanya `POST /api/chat`
- [x] Provider/model divalidasi allowlist Zod; URL/konfigurasi provider bebas ditolak
- [x] Pola key Groq (`gsk_…`) ikut diredaksi dari pesan error/respons
- [x] `.env.local` ada di `.gitignore` dan tidak pernah di-commit
- [x] Input pengguna divalidasi dengan Zod sebelum dikirim ke API
- [x] Output dari AI di-sanitasi sebelum dirender ke DOM
- [x] Tidak ada `dangerouslySetInnerHTML` tanpa sanitasi
- [x] HTTP security headers aktif (X-Content-Type-Options, X-Frame-Options, Content-Security-Policy, dll.)
- [x] Tidak ada secret dalam komentar kode, console.log, atau error messages

---

## 3. Checklist UI/UX dan Responsivitas

### Responsivitas
- [x] Layout berfungsi di 375px (mobile kecil)
- [x] Layout berfungsi di 768px (tablet)
- [x] Layout berfungsi di 1280px (desktop)
- [x] Tidak ada horizontal overflow yang tidak disengaja

### Aksesibilitas
- [x] Semua elemen interaktif bisa diakses dengan keyboard
- [x] Focus indicator terlihat jelas
- [x] Semua gambar memiliki `alt` text yang deskriptif
- [x] Form elements memiliki label yang terasosiasi
- [x] ARIA attributes digunakan dengan benar jika diperlukan
- [x] Contrast ratio memenuhi WCAG AA (4.5:1 untuk teks biasa)

### User Experience
- [x] Loading state ditampilkan saat menunggu respons AI
- [x] Error state ditampilkan dengan pesan yang ramah pengguna
- [x] Empty state ditampilkan dengan tepat
- [x] Animasi tidak mengganggu (bisa dimatikan jika `prefers-reduced-motion`)

---

## 4. Checklist Pengujian

- [x] `npm run test` berjalan dan semua test pass
- [x] Setiap utility function memiliki unit test
- [x] Test tidak bergantung pada state eksternal yang tidak dikontrol
- [x] Mocking digunakan untuk dependency eksternal (API calls, localStorage)
- [x] Test cases mencakup happy path, error case, dan edge case
- [ ] Coverage report dihasilkan (`npm run test:coverage`)

---

## 5. Checklist Kesiapan GitHub

- [ ] `README.md` akurat dan up to date
- [ ] `npm run build` berhasil tanpa error atau warning yang signifikan
- [ ] `git status` tidak menampilkan file yang seharusnya di-ignore
- [ ] `.gitignore` mencakup semua file sensitif
- [ ] Tidak ada API key, password, atau secret dalam commit history
- [ ] Branch utama (`main`) dalam kondisi bisa di-build
- [ ] Commit messages deskriptif dan bermakna

---

## 6. Kriteria Penerimaan Fitur

Setiap fitur baru dianggap selesai jika:

1. **Fungsional:** Fitur bekerja sesuai spesifikasi yang tercatat di `IMPLEMENTATION_PLAN.md`
2. **Terverifikasi:** `npm run typecheck`, `npm run lint`, dan `npm run test` semua pass
3. **Aman:** Tidak ada security vulnerability baru yang diintroduce
4. **Terdokumentasi:** Perubahan tercatat di `IMPLEMENTATION_PLAN.md` dengan status `Done` dan bukti verifikasi
5. **Responsif:** UI berfungsi di semua breakpoint yang ditargetkan
6. **Accessible:** Memenuhi standar aksesibilitas dasar