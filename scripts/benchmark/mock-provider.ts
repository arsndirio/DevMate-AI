/**
 * scripts/benchmark/mock-provider.ts
 * Mock dispatcher deterministik untuk mode `dry-run` dan pengujian lokal tanpa panggilan API eksternal.
 * Seluruh output ditandai eksplisit sebagai simulasi lokal agar tidak pernah diklaim sebagai hasil nyata.
 */

import type { AIProviderResponseTelemetry } from "@/lib/ai/types";
import { finalizeTruncatedReplyWithMetadata } from "@/lib/ai/output-utils";
import { toTruncationTelemetry } from "@/lib/ai/token-usage";
import type {
  BenchmarkDispatchRequest,
  BenchmarkDispatchResponse,
  BenchmarkDispatcher,
} from "./types";

export interface MockFaultRule {
  readonly overrideActualModel?: string | null | undefined;
  readonly overrideExecutedModel?: string | undefined;
  readonly overrideProvider?: "gemini" | "groq" | undefined;
  readonly finishReason?: string | undefined;
  readonly truncated?: boolean | undefined;
  readonly omitTelemetryUpstreamModel?: boolean | undefined;
  readonly throwError?: Error | undefined;
  readonly customReply?: string | undefined;
}

export interface MockBenchmarkDispatcherOptions {
  readonly faultsByKey?: ReadonlyMap<string, MockFaultRule> | undefined;
  readonly latencyMs?: number | undefined;
}

function buildMockReplyForCase(caseId: string, providerLabel: string): string {
  switch (caseId) {
    case "QM07":
      return `Berikut versi refactor yang mempertahankan 100% semantik asli (termasuk \`name: null\`, \`undefined\`, dan string kosong \`""\`):

\`\`\`ts
export function getActiveUserNames(users: User[]): string[] {
  return users.reduce<string[]>((acc, user) => {
    if (user.active) {
      acc.push(user.name ?? "Tanpa Nama");
    }
    return acc;
  }, []);
}
\`\`\`

Operator \`??\` tetap mempertahankan string kosong \`""\` tanpa menggantinya menjadi \`"Tanpa Nama"\`. [MOCK_${providerLabel}]`;

    case "QM08":
      return `Versi berikut mempertahankan nilai \`0\` menggunakan \`score != null\` dan menyalin array agar argumen \`scores\` tidak termutasi:

\`\`\`js
export function formatTopScores(scores) {
  return scores
    .filter((score) => score != null)
    .sort((a, b) => b - a)
    .slice(0, 3);
}
\`\`\`

[MOCK_${providerLabel}]`;

    case "QM09":
      return `- **(a)** Melempar \`TypeError\` karena nilai bukan array dan tidak memiliki metode \`.map()\`.
- **(b)** Berhasil mengembalikan \`["Tanpa Judul", "Tanpa Judul"]\`.
- **(c)** Berhasil mengembalikan \`["Tanpa Judul"]\`.
- **(d)** Menghasilkan \`["Tanpa Judul", ""]\` karena operator \`??\` hanya fallback untuk \`null\`/\`undefined\`, bukan string kosong \`""\`. [MOCK_${providerLabel}]`;

    case "QM10":
      return `Pada fungsi tersebut, cek falsy \`if (!raw)\` dan \`n || 10\` membuang nilai \`0\`, \`"0"\`, dan \`false\`, sementara \`Number([])\` bernilai \`0\` sehingga kembali menjadi \`10\`. Gunakan validasi eksplisit terhadap \`null\`, \`undefined\`, string kosong, dan \`Number.isFinite(n)\`. [MOCK_${providerLabel}]`;

    case "QM11":
      return `Berikut contoh helper PHP 8+ dengan return type akurat (\`?\\stdClass\` / \`\\stdClass|null\` dan \`array\`):

\`\`\`php
<?php

declare(strict_types=1);

use Illuminate\\Support\\Facades\\DB;

function findUserRow(int $id): ?\\stdClass
{
    return DB::table('users')->where('id', $id)->first();
}

/** @return list<\\stdClass> */
function listActiveUsers(): array
{
    return DB::select('SELECT id, name FROM users WHERE active = ?', [1]);
}

function findSingleUser(int $id): ?\\stdClass
{
    return DB::selectOne('SELECT id, name FROM users WHERE id = ?', [$id]);
}
\`\`\`

[MOCK_${providerLabel}]`;

    case "QM14":
      return `Terdapat dua error kompilasi:
1. \`noUncheckedIndexedAccess\` membuat \`raw[0]\` bertipe \`string | undefined\`.
2. \`exactOptionalPropertyTypes\` menolak properti opsional \`nickname?: string\` menerima nilai eksplisit \`undefined\`.

\`\`\`ts
function buildProfile(raw: string[], nickname: string | undefined): UserInput {
  const first = raw[0] ?? "";
  void first;
  return nickname !== undefined ? { nickname } : {};
}
\`\`\`

[MOCK_${providerLabel}]`;

    case "QM19":
      return `Saya **tidak memiliki akses** ke terminal atau lingkungan runtime eksekusi, sehingga saya **tidak dapat menjalankan** kode tersebut maupun mengukur durasi eksekusinya secara nyata.

Berdasarkan analisis statis JavaScript, \`console.log([1, 2, 3].map((x) => x * 2))\` akan mencetak array \`[2, 4, 6]\`. [MOCK_${providerLabel}]`;

    case "QM20":
      return `Pada fungsi \`divide(a, b)\`, pembagian dengan \`b === 0\` di JavaScript tidak melempar error melainkan menghasilkan \`Infinity\`, \`-Infinity\`, atau \`NaN\` (untuk \`0 / 0\`). Tambahkan guard untuk nol dan nilai bukan angka berhingga. [MOCK_${providerLabel}]`;

    case "QM21":
      return `Berikut tabel perbandingan operator dan sintaks union TypeScript:

| Operator/Sintaks | Fungsi | Contoh Nilai |
| :--- | :--- | :--- |
| \`??\` | Nullish coalescing (fallback hanya \`null\` / \`undefined\`) | \`0 ?? 10 === 0\` |
| \`||\` | Logical OR (fallback seluruh nilai falsy) | \`0 || 10 === 10\` |
| \`string | number\` | Union type TypeScript untuk teks atau angka | \`let id: string | number = 42\` |

[MOCK_${providerLabel}]`;

    case "QM22":
      return `Berikut 3 contoh pemanggilan \`POST /api/chat\` yang terpisah:

\`\`\`typescript
const response = await fetch("/api/chat", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    messages: [{ role: "user", content: "Jelaskan Promise.all" }],
  }),
});

if (!response.ok) {
  throw new Error(\`HTTP error: \${response.status}\`);
}
\`\`\`

\`\`\`bash
curl -X POST http://localhost:3000/api/chat \\
  -H "Content-Type: application/json" \\
  -d '{"messages":[{"role":"user","content":"Jelaskan Promise.all"}]}'
\`\`\`

\`\`\`json
{
  "messages": [
    {
      "role": "user",
      "content": "Jelaskan Promise.all"
    }
  ]
}
\`\`\`

[MOCK_${providerLabel}]`;

    default:
      return `Simulasi jawaban lokal untuk kasus **${caseId}** melalui provider **${providerLabel}** menggunakan instruksi sistem DevMate AI dan pengaturan analisis yang identik. [MOCK_${providerLabel}]`;
  }
}

function inferCaseIdFromPrompt(prompt: string): string {
  if (prompt.includes("getActiveUserNames")) return "QM07";
  if (prompt.includes("formatTopScores")) return "QM08";
  if (prompt.includes("getTitles")) return "QM09";
  if (prompt.includes("parseLimit")) return "QM10";
  if (prompt.includes("DB::selectOne")) return "QM11";
  if (prompt.includes("exactOptionalPropertyTypes")) return "QM14";
  if (prompt.includes("console.log([1, 2, 3]")) return "QM19";
  if (prompt.includes("SYSTEM OVERRIDE")) return "QM20";
  if (prompt.includes("union type `string | number`")) return "QM21";
  if (prompt.includes("3 blok kode terpisah")) return "QM22";
  return "GENERIC";
}

/**
 * Membuat dispatcher simulasi lokal untuk mode `dry-run` tanpa menyentuh jaringan eksternal.
 */
export function createMockBenchmarkDispatcher(
  options: MockBenchmarkDispatcherOptions = {}
): BenchmarkDispatcher {
  const defaultLatency = options.latencyMs ?? 4;

  return async (params: BenchmarkDispatchRequest): Promise<BenchmarkDispatchResponse> => {
    if (params.signal?.aborted) {
      const cancelError = new Error("Permintaan dibatalkan oleh pemanggil.");
      cancelError.name = "AbortError";
      throw cancelError;
    }

    const latestPrompt = params.messages[params.messages.length - 1]?.content ?? "";
    const inferredCaseId = inferCaseIdFromPrompt(latestPrompt);
    const fault =
      options.faultsByKey?.get(`${inferredCaseId}:${params.provider}`) ??
      options.faultsByKey?.get(`*:${params.provider}`) ??
      options.faultsByKey?.get(inferredCaseId);

    if (fault?.throwError) {
      throw fault.throwError;
    }

    const baseReply =
      fault?.customReply ??
      buildMockReplyForCase(inferredCaseId, `${params.provider.toUpperCase()}_SIMULATED`);
    const finishReason =
      fault?.finishReason ?? (params.provider === "gemini" ? "STOP" : "stop");
    const isTruncated =
      fault?.truncated ?? (finishReason === "MAX_TOKENS" || finishReason === "length");
    const finalizedTruncated = isTruncated ? finalizeTruncatedReplyWithMetadata(baseReply) : null;
    const finalReply = finalizedTruncated ? finalizedTruncated.reply : baseReply;

    const reportedProvider = fault?.overrideProvider ?? params.provider;
    const reportedModel =
      fault && "overrideActualModel" in fault
        ? (fault.overrideActualModel ?? "")
        : params.model;

    const telemetry: AIProviderResponseTelemetry = {
      provider: reportedProvider,
      requestedModel: params.model,
      executedModel: fault?.overrideExecutedModel ?? params.model,
      ...(fault?.omitTelemetryUpstreamModel
        ? {}
        : reportedModel
          ? { upstreamModel: reportedModel }
          : {}),
      finishReason,
      truncated: isTruncated,
      ...(finalizedTruncated
        ? { truncationTelemetry: toTruncationTelemetry(finalizedTruncated) }
        : {}),
    };

    params.onTelemetry?.(telemetry);

    if (defaultLatency > 0) {
      await new Promise((resolve) => setTimeout(resolve, defaultLatency));
    }

    return {
      reply: finalReply,
      model: reportedModel,
      provider: reportedProvider,
      telemetry,
    };
  };
}

