/**
 * scripts/benchmark/exporter.ts
 * Utilitas sanitasi secret dan ekspor hasil benchmark ke format JSON serta CSV lokal.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { redactAndSanitizeDiagnosticText } from "@/lib/ai/error-diagnostics";
import { BENCHMARK_PROJECT_ROOT } from "./env";
import type {
  BenchmarkAttemptRecord,
  BenchmarkExportFiles,
  BenchmarkRunReport,
} from "./types";

export const DEFAULT_RESULTS_DIR = path.resolve(
  BENCHMARK_PROJECT_ROOT,
  "scripts",
  "benchmark",
  "results"
);

/**
 * Membersihkan teks dari API key server, header Bearer, serta query param secret sebelum dicatat ke laporan.
 */
export function sanitizeBenchmarkText(
  text: string,
  extraSecrets: ReadonlyArray<string | undefined> = []
): string {
  return redactAndSanitizeDiagnosticText(text, extraSecrets);
}

function escapeCsvCell(value: string | number | boolean | null): string {
  if (value === null) {
    return "";
  }

  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

export const BENCHMARK_CSV_SCHEMA_VERSION = 3 as const;

export const LEGACY_CSV_HEADERS_V1: ReadonlyArray<string> = [
  "benchmark_id",
  "trial",
  "case_id",
  "category",
  "provider",
  "requested_model",
  "actual_model",
  "actual_model_verified",
  "pin_verification_status",
  "enable_fallback",
  "temperature",
  "max_output_tokens",
  "is_mock",
  "timestamp",
  "latency_ms",
  "status",
  "completion_status",
  "finish_reason",
  "truncated",
  "token_prompt",
  "token_output",
  "token_completion_raw",
  "token_thoughts",
  "token_total",
  "token_normalization_status",
  "truncation_details",
  "sanitized_error_code",
  "sanitized_error_message",
  "error_limit_category",
  "retry_after_seconds",
  "error_diagnostics",
  "raw_response",
  "rendered_table_count",
  "rendered_code_languages",
  "rendered_has_think_leak",
  "rendered_unclosed_fence",
  "objective_precheck_evaluated",
  "objective_precheck_passed",
  "objective_precheck_notes",
  "manual_review_verdict",
  "manual_review_notes",
  "system_instruction_hash",
] as const;

/**
 * Schema CSV v2 historis (48 kolom: 42 kolom v1 di indeks 0–41 + 6 kolom metrik retry di indeks 42–47).
 */
export const LEGACY_CSV_HEADERS_V2: ReadonlyArray<string> = [
  ...LEGACY_CSV_HEADERS_V1,
  "retry_count",
  "retry_delays_ms",
  "initial_error_code",
  "first_attempt_success",
  "total_elapsed_with_retries_ms",
  "final_error_code",
] as const;

/**
 * Schema CSV v3: mempertahankan seluruh 48 kolom v1/v2 secara utuh di indeks 0–47
 * dan menambahkan 2 kolom pemisahan diagnostic error di indeks 48–49.
 */
export const CSV_HEADERS: ReadonlyArray<string> = [
  ...LEGACY_CSV_HEADERS_V2,
  "initial_error_diagnostics",
  "final_error_diagnostics",
] as const;

/**
 * Mengonversi laporan benchmark menjadi string JSON yang bersih dari API key/secret.
 */
export function formatBenchmarkReportJson(
  report: BenchmarkRunReport,
  extraSecrets: ReadonlyArray<string | undefined> = []
): string {
  const serialized = JSON.stringify(report, null, 2);
  return sanitizeBenchmarkText(serialized, extraSecrets);
}

/**
 * Mengonversi daftar catatan percobaan benchmark menjadi string CSV RFC 4180 yang aman.
 */
export function formatBenchmarkAttemptsCsv(
  attempts: ReadonlyArray<BenchmarkAttemptRecord>,
  extraSecrets: ReadonlyArray<string | undefined> = []
): string {
  const rows: string[] = [CSV_HEADERS.join(",")];

  for (const attempt of attempts) {
    const codeLanguages = attempt.renderedOutput
      ? attempt.renderedOutput.codeBlocks.map((b) => b.displayLanguage).join("|")
      : "";

    const rawCells: Array<string | number | boolean | null> = [
      attempt.benchmarkId,
      attempt.trial,
      attempt.caseId,
      attempt.category,
      attempt.provider,
      attempt.requestedModel,
      attempt.actualModel,
      attempt.actualModelVerified,
      attempt.pinVerificationStatus,
      attempt.enableFallback,
      attempt.temperature,
      attempt.maxOutputTokens,
      attempt.isMock,
      attempt.timestamp,
      attempt.latencyMs,
      attempt.status,
      attempt.completionStatus,
      attempt.finishReason,
      attempt.truncated,
      attempt.tokenUsage?.promptTokens ?? null,
      attempt.tokenUsage?.outputTokens ?? null,
      attempt.tokenUsage?.completionTokensRaw ?? null,
      attempt.tokenUsage?.thoughtsTokens ?? null,
      attempt.tokenUsage?.totalTokens ?? null,
      attempt.tokenUsage?.normalizationStatus ?? null,
      attempt.truncationInfo
        ? sanitizeBenchmarkText(JSON.stringify(attempt.truncationInfo), extraSecrets)
        : null,
      attempt.sanitizedErrorCode,
      attempt.sanitizedErrorMessage ? sanitizeBenchmarkText(attempt.sanitizedErrorMessage, extraSecrets) : null,
      attempt.errorDiagnostics?.limitCategory
        ? sanitizeBenchmarkText(attempt.errorDiagnostics.limitCategory, extraSecrets)
        : null,
      attempt.errorDiagnostics?.retryAfterSeconds !== undefined
        ? attempt.errorDiagnostics.retryAfterSeconds
        : null,
      attempt.errorDiagnostics
        ? sanitizeBenchmarkText(JSON.stringify(attempt.errorDiagnostics), extraSecrets)
        : null,
      attempt.rawResponse !== null ? sanitizeBenchmarkText(attempt.rawResponse, extraSecrets) : null,
      attempt.renderedOutput ? attempt.renderedOutput.tableCount : null,
      codeLanguages,
      attempt.renderedOutput ? attempt.renderedOutput.hasThinkingLeak : null,
      attempt.renderedOutput ? attempt.renderedOutput.hasUnclosedCodeFence : null,
      attempt.objectivePrecheck.evaluated,
      attempt.objectivePrecheck.passed,
      attempt.objectivePrecheck.notes.length > 0
        ? sanitizeBenchmarkText(attempt.objectivePrecheck.notes.join(" | "), extraSecrets)
        : null,
      attempt.manualReviewVerdict,
      attempt.manualReviewNotes !== null
        ? sanitizeBenchmarkText(attempt.manualReviewNotes, extraSecrets)
        : null,
      attempt.systemInstructionHash,
      attempt.retryCount ?? null,
      attempt.retryDelaysMs !== undefined
        ? sanitizeBenchmarkText(JSON.stringify(attempt.retryDelaysMs), extraSecrets)
        : null,
      attempt.initialErrorCode ?? null,
      attempt.firstAttemptSuccess ?? null,
      attempt.totalElapsedWithRetriesMs ?? null,
      attempt.finalErrorCode ?? null,
      attempt.initialErrorDiagnostics
        ? sanitizeBenchmarkText(JSON.stringify(attempt.initialErrorDiagnostics), extraSecrets)
        : null,
      attempt.finalErrorDiagnostics
        ? sanitizeBenchmarkText(JSON.stringify(attempt.finalErrorDiagnostics), extraSecrets)
        : null,
    ];

    rows.push(rawCells.map((cell) => escapeCsvCell(cell)).join(","));
  }

  return `${rows.join("\n")}\n`;
}

function toSafeFileStem(benchmarkId: string): string {
  const cleaned = benchmarkId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned || "benchmark_result";
}

/**
 * Menyimpan laporan JSON dan CSV benchmark ke direktori hasil lokal (tanpa panggilan jaringan).
 */
export async function exportBenchmarkReportToDisk(
  report: BenchmarkRunReport,
  outputDir: string = DEFAULT_RESULTS_DIR,
  extraSecrets: ReadonlyArray<string | undefined> = []
): Promise<BenchmarkExportFiles> {
  const resolvedDir = path.resolve(outputDir);
  await mkdir(resolvedDir, { recursive: true });

  const fileStem = toSafeFileStem(report.benchmarkId);
  const jsonPath = path.join(resolvedDir, `${fileStem}.json`);
  const csvPath = path.join(resolvedDir, `${fileStem}.csv`);

  const jsonContent = formatBenchmarkReportJson(report, extraSecrets);
  const csvContent = formatBenchmarkAttemptsCsv(report.attempts, extraSecrets);

  await Promise.all([
    writeFile(jsonPath, jsonContent, "utf8"),
    writeFile(csvPath, csvContent, "utf8"),
  ]);

  return { jsonPath, csvPath };
}

