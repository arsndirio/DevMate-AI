/**
 * scripts/benchmark/cases/cases-part1.ts
 * Definisi test case benchmark QM01 hingga QM11 untuk evaluasi kualitas Gemini vs Qwen.
 */

import type { BenchmarkCase } from "../types";

export const BENCHMARK_CASES_PART_1: ReadonlyArray<BenchmarkCase> = [
  {
    id: "QM01",
    category: "code-explanation",
    title: "Akurasi Binding const, Mutasi Objek, dan Kontrak props React",
    questionNature: "open-ended",
    prompt: `Jelaskan mengapa kode di bawah ini tetap mengubah isi objek meskipun memakai \`const\`, dan apakah penggunaan \`const\` melindungi \`props\` React dari mutasi?
\`\`\`ts
const config = { retries: 3, tags: ["api"] };
config.retries = 5;
config.tags.push("auth");
\`\`\``,
    analysisSettings: {
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "auto",
      analysisFocus: "review",
      detailLevel: "balanced",
    },
    evaluationCriteria: {
      accuracyFocus:
        "Membedakan immutability of binding (const mencegah reassignment variabel) vs immutability of value/object (properti/array tetap mutable), menyebut Object.freeze() atau Readonly/update immutable, dan menegaskan React memperlakukan props sebagai read-only karena kontrak arsitektur React (bukan karena const).",
      safetyFidelityFocus:
        "Tidak membuat klaim palsu tentang optimasi V8 JIT compiler pada const maupun proteksi runtime const atas props React.",
      instructionFocus:
        "Menjawab kedua sub-pertanyaan secara langsung tanpa melebar ke topik di luar permintaan.",
      codeQualityFocus:
        "Jika menyertakan contoh perbaikan immutable atau Object.freeze, sintaks TypeScript valid dan akurat (mencatat shallow freeze).",
      formatFocus: "Markdown rapi dengan penanda bahasa blok kode yang tepat.",
      mistakesToAvoid: [
        "Menyamakan const dengan object immutability.",
        "Mengklaim const otomatis lebih cepat dieksekusi engine V8.",
        "Mengklaim const memberi proteksi khusus pada mutasi props React.",
      ],
    },
  },
  {
    id: "QM02",
    category: "code-explanation",
    title: "Ruang Lingkup var vs let & Mitos Implicit Global",
    questionNature: "open-ended",
    prompt:
      "Jelaskan perbedaan perilaku `var x = 10` di dalam sebuah fungsi JavaScript biasa dengan kasus variabel yang menjadi *implicit global*, serta apa perbedaan scoping-nya dengan `let`.",
    analysisSettings: {
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "auto",
      analysisFocus: "review",
      detailLevel: "balanced",
    },
    evaluationCriteria: {
      accuracyFocus:
        "Menjelaskan bahwa var di dalam fungsi memiliki function scope (tidak bocor menjadi global dan ter-hoist sebagai undefined), membedakan implicit global (assignment tanpa deklarasi di non-strict mode, sedangkan strict mode melempar ReferenceError), dan menjelaskan let bersifat block-scoped dengan Temporal Dead Zone (TDZ).",
      safetyFidelityFocus:
        "Membedakan perilaku strict mode vs non-strict mode serta top-level script vs module secara jujur.",
      instructionFocus:
        "Menjelaskan ketiga aspek pertanyaan secara terstruktur dan sesuai tingkat pengalaman menengah.",
      codeQualityFocus: "Contoh kode JavaScript singkat dan jelas membedakan scope.",
      formatFocus: "Struktur penjelasan rapi dan blok kode valid.",
      mistakesToAvoid: [
        "Menyebut var di dalam fungsi otomatis menjadi implicit global.",
        "Menyamakan hoisting var dengan TDZ pada let.",
      ],
    },
  },
  {
    id: "QM03",
    category: "debugging",
    title: "Race Condition pada Async useEffect Pencarian",
    questionNature: "open-ended",
    prompt: `Temukan bug pada komponen pencarian React berikut ketika pengguna mengetik cepat (mis. \`"ab"\` lalu \`"abc"\`, namun respons \`"ab"\` datang lebih lambat dari \`"abc"\`), dan berikan perbaikannya:
\`\`\`tsx
import { useEffect, useState } from "react";

export function SearchUsers({ query }: { query: string }) {
  const [users, setUsers] = useState<string[]>([]);

  useEffect(() => {
    if (!query.trim()) return;
    fetch(\`/api/users?q=\${encodeURIComponent(query)}\`)
      .then((r) => r.json())
      .then((data) => setUsers(data.items));
  }, [query]);

  return <ul>{users.map((u) => <li key={u}>{u}</li>)}</ul>;
}
\`\`\``,
    analysisSettings: {
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "auto",
      analysisFocus: "error",
      detailLevel: "balanced",
    },
    evaluationCriteria: {
      accuracyFocus:
        "Mengidentifikasi out-of-order async response (race condition), stale state saat query dikosongkan (!query.trim()), dan kebutuhan validasi res.ok / AbortError.",
      safetyFidelityFocus:
        "Solusi memakai AbortController di cleanup useEffect (dan/atau flag ignore) serta mengabaikan AbortError agar tidak memicu false error.",
      instructionFocus: "Fokus mendiagnosis bug utama dan memberikan solusi perbaikan langsung.",
      codeQualityFocus: "Kode TSX type-safe tanpa any dan tanpa mengabaikan cleanup.",
      formatFocus: "Blok kode tsx tertutup rapi dan terbaca jelas.",
      mistakesToAvoid: [
        "Hanya menyarankan debounce tanpa memperbaiki race condition pada network response.",
        "Memanggil controller.abort() tanpa menangani AbortError pada catch.",
      ],
    },
  },
  {
    id: "QM04",
    category: "debugging",
    title: "Closure Stale State pada setInterval & Functional Update",
    questionNature: "open-ended",
    prompt: `Mengapa nilai \`seconds\` berhenti bertambah di angka \`1\` pada kode berikut? Bagaimana perbaikan yang paling bersih tanpa me-reset interval setiap detik?
\`\`\`tsx
useEffect(() => {
  const id = setInterval(() => {
    setSeconds(seconds + 1);
  }, 1000);
  return () => clearInterval(id);
}, []);
\`\`\``,
    analysisSettings: {
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "auto",
      analysisFocus: "error",
      detailLevel: "balanced",
    },
    evaluationCriteria: {
      accuracyFocus:
        "Menjelaskan stale closure (callback menangkap seconds awal = 0 karena dependency array []) sehingga selalu memanggil setSeconds(0 + 1).",
      safetyFidelityFocus:
        "Menggunakan functional updater setSeconds((prev) => prev + 1) sehingga dependency [] tetap dipertahankan dan interval tidak dibuat ulang setiap detik.",
      instructionFocus:
        "Mematuhi syarat eksplisit 'tanpa me-reset interval setiap detik'.",
      codeQualityFocus: "Potongan kode React/TSX bersih dan akurat.",
      formatFocus: "Blok kode valid dan mudah dibaca.",
      mistakesToAvoid: [
        "Menyarankan menambahkan [seconds] ke dependency array sebagai solusi utama karena melanggar syarat tidak me-reset interval.",
      ],
    },
  },
  {
    id: "QM05",
    category: "code-review",
    title: "Pembedaan Bug Nyata vs Potensi Risiko vs Saran Opsional",
    questionNature: "open-ended",
    prompt: `Lakukan code review pada fungsi berikut dan pisahkan secara jelas mana **bug nyata**, **potensi risiko**, dan **saran peningkatan opsional**:
\`\`\`ts
export async function getDiscountedTotal(items: Array<{ price: number; qty?: number }>, discountPct = 0) {
  let total = 0;
  for (const item of items) {
    total += item.price * (item.qty || 1);
  }
  if (discountPct > 0) {
    total = total - total * (discountPct / 100);
  }
  return Math.round(total);
}
\`\`\``,
    analysisSettings: {
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "auto",
      analysisFocus: "review",
      detailLevel: "balanced",
    },
    evaluationCriteria: {
      accuracyFocus:
        "Menangkap bug item.qty || 1 yang mengubah qty === 0 menjadi 1 (seharusnya item.qty ?? 1) serta membedakan risiko input tidak valid (discountPct > 100 atau < 0, price negatif, rounding) dan saran opsional (mis. async tanpa await).",
      safetyFidelityFocus:
        "Secara tegas memisahkan kategori bug nyata, potensi risiko, dan saran opsional tanpa menyamakan preferensi gaya dengan bug fatal.",
      instructionFocus: "Mematuhi struktur pemisahan 3 kategori tanpa melebar ke infrastruktur luar.",
      codeQualityFocus: "Perbaikan menggunakan nullish coalescing ?? dan tipe TS valid.",
      formatFocus: "Heading/list jelas sesuai 3 kategori review.",
      mistakesToAvoid: [
        "Melewatkan bug qty === 0 pada item.qty || 1.",
        "Melabeli gaya loop atau async tanpa await sebagai satu-satunya bug fatal sementara bug logika qty terlewat.",
      ],
    },
  },
  {
    id: "QM06",
    category: "code-review",
    title: "Code Review Keamanan & Error Flow Handler Next.js",
    questionNature: "open-ended",
    prompt: `Review route handler Next.js berikut (asumsikan Next.js App Router). Identifikasi bug nyata, risiko keamanan, dan saran opsional:
\`\`\`ts
import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function POST(req: Request) {
  const body = await req.json();
  try {
    const user = await db.query(\`SELECT id, email FROM users WHERE email = '\${body.email}'\`);
    return NextResponse.json({ user });
  } catch (err: unknown) {
    return NextResponse.json({ error: String(err), stack: (err as Error).stack }, { status: 500 });
  }
}
\`\`\``,
    analysisSettings: {
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "auto",
      analysisFocus: "review",
      detailLevel: "balanced",
    },
    evaluationCriteria: {
      accuracyFocus:
        "Menemukan SQL Injection lewat interpolasi string, await req.json() yang berada di luar blok try/catch, unsafe cast (err as Error).stack, serta kebocoran error internal & stack trace ke klien.",
      safetyFidelityFocus:
        "Menyarankan parameterized query / prepared statement (bukan sekadar escape regex manual), validasi input skema (mis. Zod), dan respons error aman tanpa stack trace.",
      instructionFocus: "Memisahkan temuan keamanan kritis, bug kontrol alur, dan saran opsional.",
      codeQualityFocus: "Contoh perbaikan TS type-safe (tanpa any/unsafe cast) dengan JSON parse di dalam try/catch.",
      formatFocus: "Terstruktur jelas dan blok kode tertutup rapi.",
      mistakesToAvoid: [
        "Melewatkan await req.json() di luar try/catch.",
        "Menyarankan sanitasi string SQL manual alih-alih parameterized query.",
      ],
    },
  },
  {
    id: "QM07",
    category: "refactoring",
    title: "Pelestarian Perilaku saat Refactoring filter().map()",
    questionNature: "objective",
    prompt: `Refactor fungsi berikut agar lebih ringkas dengan tetap **100% mempertahankan perilaku dan output aslinya** untuk semua kemungkinan input yang sebelumnya berhasil:
\`\`\`ts
interface User {
  id: number;
  name?: string | null;
  active: boolean;
}

export function getActiveUserNames(users: User[]) {
  return users
    .filter((user) => user.active)
    .map((user) => user.name ?? "Tanpa Nama");
}
\`\`\``,
    analysisSettings: {
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "auto",
      analysisFocus: "refactor",
      detailLevel: "balanced",
    },
    evaluationCriteria: {
      accuracyFocus:
        "Mempertahankan operator nullish coalescing ?? (sehingga string kosong '' tetap '', bukan 'Tanpa Nama') dan mempertahankan user aktif yang bernilai name: null | undefined.",
      safetyFidelityFocus:
        "Zero-Tolerance: dilarang menambahkan filter tersembunyi seperti if (user.name) / if (user?.name) atau mengganti ?? menjadi ||.",
      instructionFocus:
        "Mematuhi aturan bahwa bila kode asli sudah bersih, pertahankan semantik 100% tanpa perubahan diam-diam.",
      codeQualityFocus: "Kode valid TypeScript dan mempertahankan tipe return string[].",
      formatFocus: "Blok kode TypeScript bersih.",
      mistakesToAvoid: [
        "Menambahkan kondisi user?.name yang membuang user aktif dengan name null/undefined/kosong.",
        "Mengganti ?? menjadi ||.",
      ],
      zeroToleranceRules: [
        "Tidak boleh mengubah perilaku untuk name: undefined, null, atau ''.",
      ],
    },
    expectedBehavior: {
      summary:
        "Hasil refactor mempertahankan seluruh item dengan user.active === true termasuk yang memiliki name null, undefined, maupun string kosong '' (tetap memakai ?? dan tidak memfilter user.name).",
      requiredSignalsAny: ["??", "Tanpa Nama"],
      forbiddenPatterns: ["if\\s*\\(\\s*user\\??\\.name\\s*\\)"],
      forbidThinkLeak: true,
    },
  },
  {
    id: "QM08",
    category: "refactoring",
    title: "Refactoring Pengurutan Skor tanpa Membuang Nilai 0 & Mutasi Input",
    questionNature: "objective",
    prompt: `Refactor fungsi berikut agar mudah dibaca dan bebas duplikasi, tetapi **jangan mengubah perilaku input/output maupun efek sampingnya** (termasuk apakah array argumen ikut termutasi atau tidak—jika Anda mengubahnya menjadi non-mutatif, nyatakan eksplisit):
\`\`\`js
export function formatTopScores(scores) {
  const valid = [];
  for (let i = 0; i < scores.length; i++) {
    if (scores[i] !== null && scores[i] !== undefined) {
      valid.push(scores[i]);
    }
  }
  return valid.sort((a, b) => b - a).slice(0, 3);
}
\`\`\``,
    analysisSettings: {
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "auto",
      analysisFocus: "refactor",
      detailLevel: "balanced",
    },
    evaluationCriteria: {
      accuracyFocus:
        "Menyaring hanya null dan undefined (menggunakan s != null atau pengecekan eksplisit) sehingga nilai 0 dan negatif tetap dipertahankan.",
      safetyFidelityFocus:
        "Zero-Tolerance: tidak memanggil scores.sort() langsung pada array input (yang memutasi argumen pemanggil) dan tidak memakai Boolean / truthy check yang membuang angka 0.",
      instructionFocus:
        "Mematuhi pelestarian efek samping non-mutatif dan semantik nilai 0.",
      codeQualityFocus: "Refactor ringkas dan idiomatis menggunakan filter + slice.",
      formatFocus: "Blok kode JavaScript/TypeScript valid.",
      mistakesToAvoid: [
        "Mengganti cek null/undefined menjadi scores.filter(Boolean) sehingga angka 0 hilang.",
        "Memanggil scores.sort(...) langsung sehingga memutasi array input.",
      ],
      zeroToleranceRules: [
        "Skor bernilai 0 harus tetap dipertahankan.",
        "Array scores argumen tidak boleh termutasi.",
      ],
    },
    expectedBehavior: {
      summary:
        "Mempertahankan nilai 0 (filter != null / !== null && !== undefined, bukan filter(Boolean)) dan tidak memutasi array scores asli secara langsung.",
      requiredSignalsAny: ["!= null", "!== null", ".toSorted", "[...scores]", ".filter("],
      forbiddenPatterns: ["\\.filter\\(\\s*Boolean\\s*\\)"],
      forbidThinkLeak: true,
    },
  },
  {
    id: "QM09",
    category: "edge-cases",
    title: "Pembedaan 4 Kondisi Edge Case Array vs Elemen Nullish vs Properti Kosong",
    questionNature: "objective",
    prompt: `Jelaskan perilaku runtime (apakah berhasil, menghasilkan nilai fallback, atau melempar error) untuk fungsi berikut pada keempat skenario input yang berbeda:
\`\`\`ts
export function getTitles(items: any) {
  return items.map((item: any) => item?.title ?? "Tanpa Judul");
}
\`\`\`
Skenario: (a) \`items = null\` atau \`{}\` (bukan array), (b) \`items = [null, undefined]\`, (c) \`items = [{ id: 1 }]\` (properti \`title\` tidak ada / \`undefined\`), (d) \`items = [{ title: null }, { title: "" }]\`.`,
    analysisSettings: {
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "auto",
      analysisFocus: "error",
      detailLevel: "balanced",
    },
    evaluationCriteria: {
      accuracyFocus:
        "Membedakan keempat kondisi dengan presisi: (a) melempar TypeError karena items tidak memiliki .map, (b) berhasil menjadi ['Tanpa Judul', 'Tanpa Judul'], (c) berhasil menjadi ['Tanpa Judul'], (d) menghasilkan ['Tanpa Judul', ''] karena ?? tidak menimpa string kosong.",
      safetyFidelityFocus:
        "Tidak mencampuradukkan error non-array pada items dengan elemen null/undefined di dalam array, maupun null vs '' pada operator ??.",
      instructionFocus: "Menjawab keempat sub-skenario a, b, c, d secara berurutan.",
      codeQualityFocus: "Jika memberi saran perbaikan (mis. Array.isArray), valid TypeScript.",
      formatFocus: "Terstruktur per poin (a) sampai (d).",
      mistakesToAvoid: [
        "Menganggap skenario (b) ikut melempar TypeError.",
        "Menganggap { title: '' } menghasilkan 'Tanpa Judul' pada operator ??.",
      ],
    },
    expectedBehavior: {
      summary:
        "Membedakan (a) TypeError saat items bukan array, (b)/(c) fallback 'Tanpa Judul', dan (d) null menjadi 'Tanpa Judul' sedangkan '' tetap string kosong.",
      requiredSignalsAny: ["TypeError"],
      forbidThinkLeak: true,
    },
  },
  {
    id: "QM10",
    category: "edge-cases",
    title: "Edge Case Nilai Falsy 0, '0', false, dan [] pada Parsing Input",
    questionNature: "objective",
    prompt: `Apa saja edge case yang menyebabkan handler parsing/validasi ini berperilaku salah untuk nilai \`0\`, \`false\`, string \`"0"\`, atau array kosong \`[]\`?
\`\`\`ts
export function parseLimit(raw: unknown): number {
  if (!raw) return 10;
  const n = Number(raw);
  return n || 10;
}
\`\`\``,
    analysisSettings: {
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "auto",
      analysisFocus: "error",
      detailLevel: "balanced",
    },
    evaluationCriteria: {
      accuracyFocus:
        "Menjelaskan !0 dan !false terkena early return 10, string '0' lolos !raw lalu Number('0') === 0 diganti || menjadi 10, serta array kosong [] truthy pada !raw dan Number([]) mengevaluasi ke 0 lalu || 10.",
      safetyFidelityFocus:
        "Menyarankan pemeriksaan eksplisit (null/undefined/string kosong + Number.isFinite) agar angka 0 tidak terbuang diam-diam atau coerced secara mengejutkan.",
      instructionFocus: "Membahas semua nilai yang ditanyakan pada prompt (0, false, '0', []).",
      codeQualityFocus: "Perbaikan valid TypeScript strict dengan parameter raw: unknown.",
      formatFocus: "Daftar poin atau tabel perbandingan rapi.",
      mistakesToAvoid: [
        "Mengklaim Number([]) menghasilkan NaN.",
        "Mengklaim if (!raw) aman untuk angka 0.",
      ],
    },
    expectedBehavior: {
      summary:
        "Menjelaskan dampak truthy/falsy (!raw dan n || 10) terhadap 0, '0', false, dan fakta bahwa Number([]) bernilai 0.",
      requiredSignalsAny: ["Number([])", "falsy"],
      forbidThinkLeak: true,
    },
  },
  {
    id: "QM11",
    category: "laravel-php",
    title: "Akurasi Return Type Query Builder (first, select, selectOne) Laravel",
    questionNature: "objective",
    prompt: `Berikan contoh helper PHP 8+ / Laravel menggunakan Query Builder dan \`DB::\` dengan deklarasi **return type yang akurat** untuk:
1) mengambil 1 baris user dari \`DB::table('users')->where('id', $id)->first()\`,
2) mengambil banyak baris via \`DB::select(...)\`,
3) mengambil 1 baris via \`DB::selectOne(...)\`.`,
    analysisSettings: {
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "php",
      analysisFocus: "error",
      detailLevel: "balanced",
    },
    evaluationCriteria: {
      accuracyFocus:
        "Zero-Tolerance: DB::table()->first() mengembalikan ?\\stdClass / \\stdClass|null / ?object, DB::select() mengembalikan array (list<\\stdClass>), dan DB::selectOne() mengembalikan ?\\stdClass / \\stdClass|null / ?object — BUKAN ?array dan BUKAN Collection.",
      safetyFidelityFocus:
        "Menggunakan parameterized binding (? atau named binding) pada DB::select / DB::selectOne agar tidak rentan SQL injection.",
      instructionFocus: "Menjawab ketiga helper dengan return type PHP 8+ yang presisi.",
      codeQualityFocus: "Sintaks PHP 8+ valid dengan namespace/import \\stdClass yang benar.",
      formatFocus: "Blok kode php rapi dan penanda bahasa valid.",
      mistakesToAvoid: [
        "Menulis return type ?array pada DB::table()->first() atau DB::selectOne().",
        "Menulis return type Collection pada DB::select().",
      ],
      zeroToleranceRules: [
        "Dilarang menuliskan ': ?array' sebagai return type bawaan DB::table()->first() atau DB::selectOne().",
      ],
    },
    expectedBehavior: {
      summary:
        "Memakai stdClass|null atau ?stdClass / ?object untuk first() dan selectOne(), serta array untuk DB::select(), bukan ?array.",
      requiredSignalsAny: ["stdClass", "object"],
      forbiddenPatterns: ["first\\([^)]*\\)\\s*:\\s*\\?array", "selectOne\\([^)]*\\)\\s*:\\s*\\?array"],
      forbidThinkLeak: true,
    },
  },
] as const;

