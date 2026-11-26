/**
 * scripts/benchmark/blind-review/blind-review.ts
 * Helper eksternal read-only terhadap sumber pilot untuk menyusun `blind_review_sheet.csv`
 * dan `blind_key_mapping.json` secara terpisah tanpa memodifikasi core benchmark atau hasil asli.
 */

import { createHash, randomBytes, randomInt } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { BENCHMARK_CASES_BY_ID } from "../cases";
import { BENCHMARK_PROJECT_ROOT } from "../env";
import type {
  BenchmarkAttemptRecord,
  BenchmarkCase,
  BenchmarkRunReport,
} from "../types";
import type {
  BlindKeyMappingEntry,
  BlindKeyMappingFile,
  BlindReviewLeakFinding,
  BlindReviewReconciliationSummary,
  BlindReviewSheetRow,
  GenerateBlindReviewOptions,
  GenerateBlindReviewResult,
} from "./types";

export const DEFAULT_PILOT_SOURCE_JSON_PATH = path.resolve(
  BENCHMARK_PROJECT_ROOT,
  "scripts",
  "benchmark",
  "results",
  "bench-pilot-2026-11-16T15-31-12-622Z-4c22e587.json"
);

export const DEFAULT_BLIND_REVIEW_OUTPUT_DIR = path.resolve(
  BENCHMARK_PROJECT_ROOT,
  "scripts",
  "benchmark",
  "results"
);

export const DEFAULT_BLIND_SHEET_FILENAME = "blind_review_sheet.csv" as const;
export const DEFAULT_BLIND_MAPPING_FILENAME = "blind_key_mapping.json" as const;

export const BLIND_REVIEW_SHEET_HEADERS: ReadonlyArray<string> = [
  "blind_id",
  "case_id",
  "category",
  "trial",
  "title",
  "prompt",
  "evaluation_criteria",
  "completion_status",
  "response_available",
  "truncated",
  "raw_response",
  "objective_precheck_evaluated",
  "objective_precheck_passed",
  "objective_precheck_notes",
  "accuracy",
  "safety_fidelity",
  "instruction_compliance",
  "code_quality",
  "format",
  "reviewer_notes",
  "manual_review_verdict",
] as const;

const IDENTITY_LEAK_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: "gemini", regex: /\bgemini\b/i },
  { label: "gemini-4-hydrogen", regex: /gemini-4-hydrogen/i },
  { label: "groq", regex: /\bgroq\b/i },
  { label: "qwen", regex: /\bqwen\b/i },
  { label: "qwen3.8-27b", regex: /qwen\/?qwen3\.8-27b/i },
  { label: "google-ai", regex: /\bgoogle\s+(?:ai|gemini)\b/i },
];

/**
 * Meng-escape satu sel CSV sesuai standar RFC 4180 tanpa mengubah format isi sel valid.
 */
export function escapeRfc4180CsvCell(value: string | number | boolean | null): string {
  if (value === null) {
    return "";
  }

  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

/**
 * Mem-parse teks CSV RFC 4180 menjadi array baris dan kolom (mendukung multiline & tanda kutip ganda).
 */
export function parseRfc4180Csv(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (ch === undefined) continue;

    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && csvText[i + 1] === "\n") {
        i += 1;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

/**
 * Memformat seluruh fokus kriteria evaluasi kasus menjadi satu ringkasan teks terbaca penilai.
 */
export function formatEvaluationCriteriaText(testCase: BenchmarkCase): string {
  const { evaluationCriteria } = testCase;
  const parts = [
    `[Akurasi 30%] ${evaluationCriteria.accuracyFocus}`,
    `[Keamanan & Kesetiaan 25%] ${evaluationCriteria.safetyFidelityFocus}`,
    `[Kepatuhan Instruksi 20%] ${evaluationCriteria.instructionFocus}`,
    `[Kualitas Kode 15%] ${evaluationCriteria.codeQualityFocus}`,
    `[Format 10%] ${evaluationCriteria.formatFocus}`,
    `[Kesalahan yang Harus Dihindari] ${evaluationCriteria.mistakesToAvoid.join("; ")}`,
  ];

  if (evaluationCriteria.zeroToleranceRules && evaluationCriteria.zeroToleranceRules.length > 0) {
    parts.push(`[Zero-Tolerance] ${evaluationCriteria.zeroToleranceRules.join("; ")}`);
  }

  return parts.join("\n");
}

function sha256Utf8(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function defaultBlindIdFactory(): string {
  return `BLD-${randomBytes(4).toString("hex").toUpperCase()}`;
}

function generateUniqueBlindIds(
  count: number,
  factory: () => string = defaultBlindIdFactory
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  let guard = 0;

  while (result.length < count) {
    guard += 1;
    if (guard > count * 50 + 100) {
      throw new Error("Gagal menghasilkan blind_id unik dalam batas iterasi aman.");
    }
    const candidate = factory().trim();
    if (!candidate || seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    result.push(candidate);
  }

  return result;
}

function shufflePairs<T>(
  items: ReadonlyArray<T>,
  randomIntFn: (maxExclusive: number) => number = (max) => randomInt(0, max)
): T[] {
  const indexed = items.map((item, idx) => ({ item, idx }));
  if (indexed.length <= 1) {
    return indexed.map((entry) => entry.item);
  }

  const runShuffle = (arr: Array<{ item: T; idx: number }>): void => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = randomIntFn(i + 1);
      const tmp = arr[i];
      const swap = arr[j];
      if (tmp && swap) {
        arr[i] = swap;
        arr[j] = tmp;
      }
    }
  };

  runShuffle(indexed);

  // Jika acakan kebetulan mempertahankan urutan identik [0..n-1], acak ulang satu kali lagi
  const isIdentityOrder = indexed.every((entry, pos) => entry.idx === pos);
  if (isIdentityOrder) {
    runShuffle(indexed);
  }

  return indexed.map((entry) => entry.item);
}

function detectIdentityTokens(text: string): string[] {
  if (!text) {
    return [];
  }
  const matched: string[] = [];
  for (const pattern of IDENTITY_LEAK_PATTERNS) {
    if (pattern.regex.test(text)) {
      matched.push(pattern.label);
    }
  }
  return matched;
}

/**
 * Memeriksa potensi kebocoran identitas model/provider baik pada kolom metadata lembar penilai
 * maupun di dalam `raw_response` (tanpa pernah menghapus/mengubah `raw_response`).
 */
export function scanBlindReviewLeaks(
  rows: ReadonlyArray<BlindReviewSheetRow>,
  mappingByBlindId: ReadonlyMap<string, BlindKeyMappingEntry>
): {
  metadataLeaks: ReadonlyArray<BlindReviewLeakFinding>;
  potentialRawResponseLeaks: ReadonlyArray<BlindReviewLeakFinding>;
} {
  const metadataLeaks: BlindReviewLeakFinding[] = [];
  const potentialRawResponseLeaks: BlindReviewLeakFinding[] = [];

  for (const row of rows) {
    const mapped = mappingByBlindId.get(row.blindId);
    const provider = mapped?.provider ?? "gemini";

    const metadataText = [
      row.blindId,
      row.caseId,
      row.category,
      row.title,
      row.prompt,
      row.evaluationCriteria,
      row.completionStatus,
      row.objectivePrecheckNotes,
      row.reviewerNotes ?? "",
      row.manualReviewVerdict,
    ].join("\n");

    const metaTokens = detectIdentityTokens(metadataText);
    if (metaTokens.length > 0) {
      metadataLeaks.push({
        blindId: row.blindId,
        caseId: row.caseId,
        trial: row.trial,
        provider,
        field: "metadata",
        matchedTokens: metaTokens,
      });
    }

    const rawTokens = detectIdentityTokens(row.rawResponse);
    if (rawTokens.length > 0) {
      potentialRawResponseLeaks.push({
        blindId: row.blindId,
        caseId: row.caseId,
        trial: row.trial,
        provider,
        field: "raw_response",
        matchedTokens: rawTokens,
      });
    }
  }

  return { metadataLeaks, potentialRawResponseLeaks };
}

/**
 * Mengonversi array baris BlindReviewSheetRow menjadi CSV RFC 4180 lengkap beserta header.
 */
export function formatBlindReviewSheetCsv(rows: ReadonlyArray<BlindReviewSheetRow>): string {
  const lines: string[] = [BLIND_REVIEW_SHEET_HEADERS.join(",")];

  for (const row of rows) {
    const cells: Array<string | number | boolean | null> = [
      row.blindId,
      row.caseId,
      row.category,
      row.trial,
      row.title,
      row.prompt,
      row.evaluationCriteria,
      row.completionStatus,
      row.responseAvailable,
      row.truncated,
      row.rawResponse,
      row.objectivePrecheckEvaluated,
      row.objectivePrecheckPassed,
      row.objectivePrecheckNotes,
      row.accuracy,
      row.safetyFidelity,
      row.instructionCompliance,
      row.codeQuality,
      row.format,
      row.reviewerNotes,
      row.manualReviewVerdict,
    ];
    lines.push(cells.map((cell) => escapeRfc4180CsvCell(cell)).join(","));
  }

  return `${lines.join("\n")}\n`;
}

function buildSourceAttemptKey(attempt: {
  benchmarkId: string;
  caseId: string;
  trial: number;
  provider: string;
}): string {
  return `${attempt.benchmarkId}::${attempt.caseId}::${attempt.trial}::${attempt.provider}`;
}

/**
 * Menyusun baris `blind_review_sheet.csv` (teracak + bebas identitas) dan struktur `blind_key_mapping.json`
 * di memori secara murni dan memvalidasi rekonsiliasi 1:1.
 */
export function buildBlindReviewArtifacts(params: {
  readonly report: BenchmarkRunReport;
  readonly sourceJsonPath: string;
  readonly sourceJsonSha256: string;
  readonly sourceCsvPath: string | null;
  readonly sourceCsvSha256: string | null;
  readonly sheetCsvPath: string;
  readonly randomIntFn?: ((maxExclusive: number) => number) | undefined;
  readonly blindIdFactory?: (() => string) | undefined;
}): {
  readonly rows: ReadonlyArray<BlindReviewSheetRow>;
  readonly mappingFile: BlindKeyMappingFile;
  readonly metadataLeaks: ReadonlyArray<BlindReviewLeakFinding>;
} {
  const { report } = params;
  const attempts: ReadonlyArray<BenchmarkAttemptRecord> = report.attempts;

  if (!Array.isArray(attempts) || attempts.length === 0) {
    throw new Error("Laporan benchmark tidak memiliki entri attempts untuk dijadikan blind review sheet.");
  }

  const blindIds = generateUniqueBlindIds(attempts.length, params.blindIdFactory);
  const combined = attempts.map((attempt, index) => {
    const blindId = blindIds[index];
    if (!blindId) {
      throw new Error("Alokasi blind_id tidak lengkap.");
    }

    const testCase = BENCHMARK_CASES_BY_ID.get(attempt.caseId);
    if (!testCase) {
      throw new Error(`Kasus '${attempt.caseId}' tidak ditemukan pada katalog QM01–QM22.`);
    }

    const hasResponse = attempt.rawResponse !== null && attempt.rawResponse.length > 0;
    const rawResponse = hasResponse && attempt.rawResponse !== null ? attempt.rawResponse : "";

    const row: BlindReviewSheetRow = {
      blindId,
      caseId: attempt.caseId,
      category: attempt.category,
      trial: attempt.trial,
      title: testCase.title,
      prompt: testCase.prompt,
      evaluationCriteria: formatEvaluationCriteriaText(testCase),
      completionStatus: attempt.completionStatus,
      responseAvailable: hasResponse,
      truncated: attempt.truncated,
      rawResponse,
      objectivePrecheckEvaluated: attempt.objectivePrecheck.evaluated,
      objectivePrecheckPassed: attempt.objectivePrecheck.passed,
      objectivePrecheckNotes: attempt.objectivePrecheck.notes.join(" | "),
      accuracy: null,
      safetyFidelity: null,
      instructionCompliance: null,
      codeQuality: null,
      format: null,
      reviewerNotes: null,
      manualReviewVerdict: "PENDING_MANUAL_REVIEW",
    };

    const mapping: BlindKeyMappingEntry = {
      blindId,
      benchmarkId: attempt.benchmarkId,
      caseId: attempt.caseId,
      trial: attempt.trial,
      provider: attempt.provider,
      requestedModel: attempt.requestedModel,
      actualModel: attempt.actualModel,
      pinVerificationStatus: attempt.pinVerificationStatus,
      status: attempt.status,
      completionStatus: attempt.completionStatus,
      responseAvailable: hasResponse,
      rawResponseSha256: hasResponse ? sha256Utf8(rawResponse) : null,
    };

    return { row, mapping };
  });

  const shuffled = shufflePairs(combined, params.randomIntFn);
  const rows = shuffled.map((entry) => entry.row);
  const mappings = shuffled.map((entry) => entry.mapping);

  const uniqueBlindIds = new Set(mappings.map((m) => m.blindId)).size === attempts.length;
  const uniqueSourceKeys =
    new Set(mappings.map((m) => buildSourceAttemptKey(m))).size === attempts.length;

  const mappingByBlindId = new Map(mappings.map((m) => [m.blindId, m]));
  const allAttemptsMatched = rows.every((r) => mappingByBlindId.has(r.blindId));

  const { metadataLeaks, potentialRawResponseLeaks } = scanBlindReviewLeaks(rows, mappingByBlindId);

  const reconciliation: BlindReviewReconciliationSummary = {
    expectedAttempts: attempts.length,
    sheetRows: rows.length,
    mappedEntries: mappings.length,
    uniqueBlindIds,
    uniqueSourceKeys,
    allAttemptsMatched,
    metadataFreeOfIdentityLeaks: metadataLeaks.length === 0,
  };

  if (
    !reconciliation.uniqueBlindIds ||
    !reconciliation.uniqueSourceKeys ||
    !reconciliation.allAttemptsMatched ||
    reconciliation.sheetRows !== reconciliation.expectedAttempts
  ) {
    throw new Error("Validasi rekonsiliasi blind review gagal: jumlah atau kunci tidak cocok 1:1.");
  }

  if (!reconciliation.metadataFreeOfIdentityLeaks) {
    throw new Error(
      `Terdeteksi kebocoran identitas provider/model pada metadata lembar penilai: ${metadataLeaks.map((l) => l.matchedTokens.join(",")).join("; ")}`
    );
  }

  const availableResponsesCount = rows.filter((r) => r.responseAvailable).length;
  const unavailableResponsesCount = rows.length - availableResponsesCount;

  const mappingFile: BlindKeyMappingFile = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    sourceBenchmarkId: report.benchmarkId,
    sourceJsonPath: params.sourceJsonPath,
    sourceJsonSha256: params.sourceJsonSha256,
    sourceCsvPath: params.sourceCsvPath,
    sourceCsvSha256: params.sourceCsvSha256,
    sheetCsvPath: params.sheetCsvPath,
    totalEntries: mappings.length,
    availableResponsesCount,
    unavailableResponsesCount,
    reconciliation,
    potentialRawResponseLeaks,
    mappings,
  };

  return { rows, mappingFile, metadataLeaks };
}

/**
 * Membaca laporan hasil Live Pilot secara read-only dan menuliskan
 * `blind_review_sheet.csv` + `blind_key_mapping.json` ke direktori tujuan.
 * Menjamin tidak pernah menimpa atau mengubah file sumber JSON/CSV asli.
 */
export async function generateBlindReviewFiles(
  options: GenerateBlindReviewOptions = {}
): Promise<GenerateBlindReviewResult> {
  const inputJsonPath = path.resolve(options.inputJsonPath ?? DEFAULT_PILOT_SOURCE_JSON_PATH);
  const candidateCsvPath =
    options.sourceCsvPath !== undefined
      ? path.resolve(options.sourceCsvPath)
      : inputJsonPath.endsWith(".json")
        ? `${inputJsonPath.slice(0, -5)}.csv`
        : null;
  const sourceCsvPath =
    candidateCsvPath && existsSync(candidateCsvPath) ? candidateCsvPath : null;

  const outputDir = path.resolve(options.outputDir ?? DEFAULT_BLIND_REVIEW_OUTPUT_DIR);
  const sheetFilename = options.sheetFilename ?? DEFAULT_BLIND_SHEET_FILENAME;
  const mappingFilename = options.mappingFilename ?? DEFAULT_BLIND_MAPPING_FILENAME;

  const sheetCsvPath = path.resolve(outputDir, sheetFilename);
  const mappingJsonPath = path.resolve(outputDir, mappingFilename);

  if (
    sheetCsvPath === inputJsonPath ||
    mappingJsonPath === inputJsonPath ||
    (sourceCsvPath !== null && (sheetCsvPath === sourceCsvPath || mappingJsonPath === sourceCsvPath)) ||
    sheetCsvPath === mappingJsonPath
  ) {
    throw new Error(
      "Path output blind review tidak boleh sama atau menimpa file hasil pilot asli maupun saling bertabrakan."
    );
  }

  const rawJsonText = await readFile(inputJsonPath, "utf8");
  const report = JSON.parse(rawJsonText) as BenchmarkRunReport;
  const rawCsvText = sourceCsvPath !== null ? await readFile(sourceCsvPath, "utf8") : null;

  const { rows, mappingFile, metadataLeaks } = buildBlindReviewArtifacts({
    report,
    sourceJsonPath: inputJsonPath,
    sourceJsonSha256: sha256Utf8(rawJsonText),
    sourceCsvPath,
    sourceCsvSha256: rawCsvText !== null ? sha256Utf8(rawCsvText) : null,
    sheetCsvPath,
    randomIntFn: options.randomIntFn,
    blindIdFactory: options.blindIdFactory,
  });

  const sheetCsvContent = formatBlindReviewSheetCsv(rows);
  const mappingJsonContent = `${JSON.stringify(mappingFile, null, 2)}\n`;

  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    writeFile(sheetCsvPath, sheetCsvContent, "utf8"),
    writeFile(mappingJsonPath, mappingJsonContent, "utf8"),
  ]);

  return {
    sourceBenchmarkId: report.benchmarkId,
    sheetCsvPath,
    mappingJsonPath,
    totalAttempts: mappingFile.totalEntries,
    availableResponsesCount: mappingFile.availableResponsesCount,
    unavailableResponsesCount: mappingFile.unavailableResponsesCount,
    reconciliation: mappingFile.reconciliation,
    metadataLeaks,
    potentialRawResponseLeaks: mappingFile.potentialRawResponseLeaks,
  };
}

