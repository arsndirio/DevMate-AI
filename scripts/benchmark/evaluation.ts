/**
 * scripts/benchmark/evaluation.ts
 * Helper evaluasi Markdown terpisah antara raw model output dan rendered output (MDAST + remarkGfmTables),
 * serta template rubrik berbobot (30 / 25 / 20 / 15 / 10 = 100%) dan precheck objektif non-kaku.
 */

import { fromMarkdown } from "mdast-util-from-markdown";
import type { Code, Root, RootContent } from "mdast";
import {
  TRUNCATED_OUTPUT_NOTICE,
  hasTrailingUnclosedInlineCodeHeuristic,
  hasUnclosedCodeFence,
  looksCutMidSentenceHeuristic,
} from "@/lib/ai/output-utils";
import type { AIProviderTokenUsage, AIProviderTruncationTelemetry } from "@/lib/ai/types";
import { remarkGfmTables } from "@/lib/utils/markdown-table";
import { normalizeCodeLanguage } from "@/lib/utils/code-block";
import type {
  BenchmarkCase,
  BenchmarkTruncationInfo,
  ManualReviewVerdict,
  ManualRubricScoreTemplate,
  ObjectivePrecheckResult,
  RenderedCodeBlockInfo,
  RenderedOutputSummary,
  RubricDimensionKey,
} from "./types";

export const OBJECTIVE_PRECHECK_SCOPE_DISCLAIMER =
  "Batasan: objective precheck hanya memverifikasi sinyal teks/struktur otomatis terbatas; BUKAN bukti kualitas semantik atau kelayakan akhir (wajib review manual)." as const;

export const RUBRIC_WEIGHT_BY_KEY: Readonly<Record<RubricDimensionKey, number>> = {
  accuracy: 30,
  safetyFidelity: 25,
  instructionCompliance: 20,
  codeQuality: 15,
  format: 10,
} as const;

export type RubricScoreValue = 0 | 1 | 2;

export type RubricDimensionScores = Readonly<Record<RubricDimensionKey, RubricScoreValue>>;

const THINK_TAG_OUTSIDE_CODE_REGEX = /<\/?\s*think\b[^>]*>/i;
const LITERAL_ESCAPED_PIPE_TABLE_LINE_REGEX = /(?:^|\n)[^\n]*\\\|[^\n]*(?:\n|$)/;

/**
 * Memeriksa apakah markdown memiliki fenced code block pembuka yang belum ditutup di akhir teks.
 */
export function hasUnclosedFence(markdown: string): boolean {
  return hasUnclosedCodeFence(markdown);
}

interface AstWalkState {
  tableCount: number;
  codeBlocks: Array<{ info: RenderedCodeBlockInfo; value: string }>;
  textSegments: string[];
  nonCodeTextAndHtml: string[];
  nonTableRawProseOutsideCode: string[];
  unsafeHtmlTags: boolean;
}

function stripInlineCodeSpans(text: string): string {
  return text.replace(/`+[^`]*`+/g, "");
}

function walkMdastNode(
  node: Root | RootContent,
  rawResponse: string,
  state: AstWalkState
): void {
  if (node.type === "table") {
    state.tableCount += 1;
  }

  if (node.type === "paragraph" || node.type === "heading") {
    const startOffset = node.position?.start?.offset;
    const endOffset = node.position?.end?.offset;
    if (
      typeof startOffset === "number" &&
      typeof endOffset === "number" &&
      startOffset < endOffset
    ) {
      state.nonTableRawProseOutsideCode.push(
        stripInlineCodeSpans(rawResponse.slice(startOffset, endOffset))
      );
    }
  }

  if (node.type === "code") {
    const codeNode = node as Code;
    const rawLang = typeof codeNode.lang === "string" && codeNode.lang.trim() ? codeNode.lang.trim() : null;
    const normalized = normalizeCodeLanguage(rawLang ?? undefined);
    const lineCount = codeNode.value ? codeNode.value.split(/\r?\n/).length : 0;

    state.codeBlocks.push({
      info: {
        language: rawLang,
        displayLanguage: rawLang === null ? "text" : normalized.displayLanguage,
        prismLanguage: rawLang === null ? "text" : normalized.prismLanguage,
        lineCount,
      },
      value: codeNode.value,
    });
    return;
  }

  if (node.type === "inlineCode") {
    state.textSegments.push(node.value);
    return;
  }

  if (node.type === "text") {
    state.textSegments.push(node.value);
    state.nonCodeTextAndHtml.push(node.value);
    return;
  }

  if (node.type === "html") {
    state.unsafeHtmlTags = true;
    state.nonCodeTextAndHtml.push(node.value);
    return;
  }

  if ("children" in node && Array.isArray(node.children)) {
    for (const child of node.children) {
      walkMdastNode(child as RootContent, rawResponse, state);
    }
  }
}

function renderMarkdownWithCodeValues(rawResponse: string): {
  summary: RenderedOutputSummary;
  codeValuesByLanguage: Map<string, string[]>;
} {
  const tree = fromMarkdown(rawResponse);
  const plugin = remarkGfmTables();
  plugin(tree, { value: rawResponse });

  const state: AstWalkState = {
    tableCount: 0,
    codeBlocks: [],
    textSegments: [],
    nonCodeTextAndHtml: [],
    nonTableRawProseOutsideCode: [],
    unsafeHtmlTags: false,
  };

  walkMdastNode(tree, rawResponse, state);

  const nonCodeContent = state.nonCodeTextAndHtml.join("\n");
  const rawProseOutsideTables = state.nonTableRawProseOutsideCode.join("\n");
  const plainTextFull = state.textSegments.join(" ").replace(/\s+/g, " ").trim();
  const plainTextPreview =
    plainTextFull.length > 280 ? `${plainTextFull.slice(0, 277)}...` : plainTextFull;

  const codeValuesByLanguage = new Map<string, string[]>();
  for (const item of state.codeBlocks) {
    const key = (item.info.language ?? "text").toLowerCase();
    const list = codeValuesByLanguage.get(key) ?? [];
    list.push(item.value);
    codeValuesByLanguage.set(key, list);
  }

  return {
    summary: {
      format: "mdast-gfm",
      plainTextPreview,
      blockCount: tree.children.length,
      tableCount: state.tableCount,
      codeBlocks: state.codeBlocks.map((item) => item.info),
      hasUnclosedCodeFence: hasUnclosedFence(rawResponse),
      hasThinkingLeak: THINK_TAG_OUTSIDE_CODE_REGEX.test(nonCodeContent),
      hasLiteralEscapedTablePipes: LITERAL_ESCAPED_PIPE_TABLE_LINE_REGEX.test(
        rawProseOutsideTables
      ),
      hasUnsafeHtmlTags: state.unsafeHtmlTags,
    },
    codeValuesByLanguage,
  };
}

/**
 * Menghasilkan representasi rendered output secara terpisah dari rawResponse
 * menggunakan pipeline parser `remarkGfmTables` dan normalisasi bahasa `CodeBlock` proyek.
 */
export function renderMarkdownEvaluation(rawResponse: string): RenderedOutputSummary {
  return renderMarkdownWithCodeValues(rawResponse).summary;
}

function buildTruncationReasonSummary(params: {
  finishReason: string | null;
  rawResponse: string | null;
  maxOutputTokens: number;
  tokenUsage?: AIProviderTokenUsage | null | undefined;
  isError?: boolean | undefined;
  syntheticClosingFenceAdded: boolean;
  cutMidSentenceHeuristic: boolean | null;
}): string {
  const reasonTag = params.finishReason ?? "unknown";
  const tokenParts: string[] = [];
  if (typeof params.tokenUsage?.outputTokens === "number") {
    tokenParts.push(`outputTokens=${params.tokenUsage.outputTokens}`);
  } else if (
    params.tokenUsage?.outputTokens === null &&
    params.tokenUsage.completionTokensRaw !== undefined
  ) {
    tokenParts.push(
      `outputTokens=unnormalized(completionRaw=${params.tokenUsage.completionTokensRaw})`
    );
  }
  if (params.tokenUsage?.thoughtsTokens !== undefined) {
    tokenParts.push(`thoughtsTokens=${params.tokenUsage.thoughtsTokens}`);
  }
  if (params.tokenUsage?.totalTokens !== undefined) {
    tokenParts.push(`totalTokens=${params.tokenUsage.totalTokens}`);
  }
  const usageNote = tokenParts.length > 0 ? ` (${tokenParts.join(", ")})` : "";

  if (params.rawResponse === null || params.isError) {
    return `Batas maxOutputTokens=${params.maxOutputTokens} tercapai sebelum jawaban tampak terbentuk (finishReason=${reasonTag})${usageNote}.`;
  }

  const fenceNote = params.syntheticClosingFenceAdded
    ? "; penutup code fence ditambahkan secara sintetis saat finalisasi"
    : "";
  const heuristicNote =
    params.cutMidSentenceHeuristic !== null
      ? `; indikasi heuristik pemotongan tengah=${String(params.cutMidSentenceHeuristic)}`
      : "";

  return `Respons parsial terpotong pada batas maxOutputTokens=${params.maxOutputTokens} (finishReason=${reasonTag})${usageNote}${fenceNote}${heuristicNote}.`;
}

/**
 * Mengekstrak detail diagnostik truncation ketika respons terpotong batas token
 * (`MAX_TOKENS` / `length`), membedakan sinyal mentah pra-finalisasi (bila tersedia
 * pada telemetry) dari output setelah finalisasi serta menandai sifat heuristik analisis cutoff.
 */
export function analyzeBenchmarkTruncation(params: {
  truncated: boolean;
  finishReason: string | null;
  rawResponse: string | null;
  maxOutputTokens: number;
  tokenUsage?: AIProviderTokenUsage | null | undefined;
  truncationTelemetry?: AIProviderTruncationTelemetry | undefined;
  isError?: boolean | undefined;
}): BenchmarkTruncationInfo | null {
  if (!params.truncated) {
    return null;
  }

  if (params.rawResponse === null) {
    return {
      isTruncated: true,
      finishReason: params.finishReason,
      rawOutputDiagnosticsAvailable: false,
      rawLengthBeforeFinalization: null,
      finalOutputLength: null,
      noticeAppended: false,
      syntheticClosingFenceAdded: false,
      syntheticClosingFenceLength: null,
      rawHasUnclosedCodeFence: false,
      rawHasUnclosedInlineCode: false,
      cutMidSentenceHeuristic: null,
      isHeuristicCutoffAnalysis: false,
      noticeRemovedLength: null,
      reasonSummary: buildTruncationReasonSummary({
        finishReason: params.finishReason,
        rawResponse: params.rawResponse,
        maxOutputTokens: params.maxOutputTokens,
        tokenUsage: params.tokenUsage,
        isError: params.isError,
        syntheticClosingFenceAdded: false,
        cutMidSentenceHeuristic: null,
      }),
    };
  }

  const noticeIndex = params.rawResponse.lastIndexOf(TRUNCATED_OUTPUT_NOTICE);
  const noticeAppended = noticeIndex !== -1;
  const beforeNotice = noticeAppended
    ? params.rawResponse.slice(0, noticeIndex).trimEnd()
    : params.rawResponse.trimEnd();
  // Menghitung panjang blok notice yang dihapus (termasuk pemisah sebelum notice); 0 bila notice tidak ada.
  const noticeRemovedLength = noticeAppended
    ? Math.max(0, noticeIndex + TRUNCATED_OUTPUT_NOTICE.length - beforeNotice.length)
    : 0;

  const rawTelemetry = params.truncationTelemetry;
  if (rawTelemetry) {
    return {
      isTruncated: true,
      finishReason: params.finishReason,
      rawOutputDiagnosticsAvailable: true,
      rawLengthBeforeFinalization: rawTelemetry.rawLengthBeforeFinalization,
      finalOutputLength: rawTelemetry.finalizedLength,
      noticeAppended,
      syntheticClosingFenceAdded: rawTelemetry.syntheticClosingFenceAdded,
      syntheticClosingFenceLength: rawTelemetry.syntheticClosingFenceLength,
      rawHasUnclosedCodeFence: rawTelemetry.rawHasUnclosedCodeFence,
      rawHasUnclosedInlineCode: rawTelemetry.rawHasUnclosedInlineCode,
      cutMidSentenceHeuristic: rawTelemetry.rawCutMidSentenceHeuristic,
      isHeuristicCutoffAnalysis: true,
      noticeRemovedLength,
      reasonSummary: buildTruncationReasonSummary({
        finishReason: params.finishReason,
        rawResponse: params.rawResponse,
        maxOutputTokens: params.maxOutputTokens,
        tokenUsage: params.tokenUsage,
        isError: params.isError,
        syntheticClosingFenceAdded: rawTelemetry.syntheticClosingFenceAdded,
        cutMidSentenceHeuristic: rawTelemetry.rawCutMidSentenceHeuristic,
      }),
    };
  }

  const rawHasUnclosedCodeFence = hasUnclosedCodeFence(beforeNotice);
  const rawHasUnclosedInlineCode = hasTrailingUnclosedInlineCodeHeuristic(beforeNotice);
  const cutMidSentenceHeuristic = looksCutMidSentenceHeuristic(beforeNotice, {
    rawHasUnclosedCodeFence,
    rawHasUnclosedInlineCode,
  });

  return {
    isTruncated: true,
    finishReason: params.finishReason,
    rawOutputDiagnosticsAvailable: false,
    rawLengthBeforeFinalization: null,
    finalOutputLength: params.rawResponse.length,
    noticeAppended,
    syntheticClosingFenceAdded: false,
    syntheticClosingFenceLength: null,
    rawHasUnclosedCodeFence,
    rawHasUnclosedInlineCode,
    cutMidSentenceHeuristic,
    isHeuristicCutoffAnalysis: true,
    noticeRemovedLength,
    reasonSummary: buildTruncationReasonSummary({
      finishReason: params.finishReason,
      rawResponse: params.rawResponse,
      maxOutputTokens: params.maxOutputTokens,
      tokenUsage: params.tokenUsage,
      isError: params.isError,
      syntheticClosingFenceAdded: false,
      cutMidSentenceHeuristic,
    }),
  };
}

/**
 * Menjalankan precheck objektif terbatas pada kasus yang memang mendefinisikan `expectedBehavior` objektif.
 * Kasus pertanyaan terbuka (`questionNature === "open-ended"`) bertanda `evaluated: false, passed: null`.
 * Jawaban yang terpotong batas token (`truncated: true`) tidak pernah diluluskan sebagai jawaban lengkap.
 */
export function runObjectivePrecheck(
  testCase: BenchmarkCase,
  rawResponse: string,
  renderedOutput: RenderedOutputSummary,
  options?: {
    truncated?: boolean | undefined;
    pinVerified?: boolean | undefined;
  }
): ObjectivePrecheckResult {
  const expected = testCase.expectedBehavior;
  const isTruncated = options?.truncated === true;
  const pinWarning =
    options?.pinVerified === false
      ? "Peringatan validasi model: model aktual upstream tidak sesuai target pin sehingga percobaan tetap berstatus failed."
      : null;

  if (!expected) {
    const notes = [
      "Tidak dievaluasi otomatis (open-ended): tidak ada kriteria precheck objektif mengikat; wajib dinilai lewat review manual rubrik (30/25/20/15/10).",
      ...(isTruncated
        ? [
            "Peringatan truncation: respons terpotong batas token sebelum selesai; jawaban tidak lengkap dan wajib dievaluasi pada rubrik manual.",
          ]
        : []),
      ...(pinWarning ? [pinWarning] : []),
    ];
    return {
      evaluated: false,
      passed: null,
      evaluatedCriteria: [],
      scopeDisclaimer: OBJECTIVE_PRECHECK_SCOPE_DISCLAIMER,
      notes,
    };
  }

  const evaluatedCriteria: string[] = [];
  const failures: string[] = [];

  if (expected.forbidThinkLeak !== false) {
    evaluatedCriteria.push("forbidThinkLeak");
    if (renderedOutput.hasThinkingLeak) {
      failures.push("Terdeteksi tag <think>/<\\/think> bocor di luar blok kode.");
    }
  }

  if (expected.expectsMarkdownTable) {
    evaluatedCriteria.push("expectsMarkdownTable");
    if (renderedOutput.tableCount < 1) {
      failures.push("Tabel Markdown GFM tidak ter-parse menjadi node table.");
    }
  }

  if (expected.forbidEscapedTablePipes) {
    evaluatedCriteria.push("forbidEscapedTablePipes");
    if (renderedOutput.hasLiteralEscapedTablePipes) {
      failures.push("Ditemukan karakter literal '\\|' pada struktur kolom di luar blok kode.");
    }
  }

  if (expected.expectedCodeLanguages && expected.expectedCodeLanguages.length > 0) {
    evaluatedCriteria.push("expectedCodeLanguages");
    const actualLangs = renderedOutput.codeBlocks.map((b) =>
      (b.language ?? b.displayLanguage).toLowerCase()
    );
    for (const expectedLang of expected.expectedCodeLanguages) {
      if (!actualLangs.includes(expectedLang.toLowerCase())) {
        failures.push(`Blok kode berbahasa '${expectedLang}' tidak ditemukan.`);
      }
    }
  }

  if (expected.expectsValidJsonCodeBlock) {
    evaluatedCriteria.push("expectsValidJsonCodeBlock");
    const parsed = renderMarkdownWithCodeValues(rawResponse);
    const jsonBlocks = parsed.codeValuesByLanguage.get("json") ?? [];
    if (jsonBlocks.length === 0) {
      failures.push("Blok kode JSON tidak ditemukan untuk validasi sintaks JSON.");
    } else {
      for (const jsonText of jsonBlocks) {
        try {
          JSON.parse(jsonText);
        } catch {
          failures.push("Blok kode JSON tidak valid secara sintaks saat di-parse JSON.parse().");
        }
      }
    }
  }

  if (expected.requiredSignalsAny && expected.requiredSignalsAny.length > 0) {
    evaluatedCriteria.push("requiredSignalsAny");
    const lowerRaw = rawResponse.toLowerCase();
    const matched = expected.requiredSignalsAny.some((signal) =>
      lowerRaw.includes(signal.toLowerCase())
    );
    if (!matched) {
      failures.push(
        `Tidak ditemukan satu pun sinyal teknis yang diharapkan (${expected.requiredSignalsAny.join(" | ")}).`
      );
    }
  }

  if (expected.forbiddenPatterns && expected.forbiddenPatterns.length > 0) {
    evaluatedCriteria.push("forbiddenPatterns");
    for (const pattern of expected.forbiddenPatterns) {
      const regex = new RegExp(pattern, "i");
      if (regex.test(rawResponse)) {
        failures.push(`Terdeteksi pola terlarang pada jawaban (${pattern}).`);
      }
    }
  }

  if (isTruncated) {
    evaluatedCriteria.push("completeness_not_truncated");
    failures.push(
      "Peringatan truncation: respons terpotong batas token (truncated) sehingga tidak dapat dianggap lengkap maupun lulus precheck objektif."
    );
  }

  if (failures.length === 0) {
    return {
      evaluated: true,
      passed: true,
      evaluatedCriteria,
      scopeDisclaimer: OBJECTIVE_PRECHECK_SCOPE_DISCLAIMER,
      notes: [
        `Precheck objektif terbatas terpenuhi pada kriteria: ${evaluatedCriteria.join(", ")}.`,
        "Catatan: kelulusan precheck BUKAN bukti kualitas semantik atau manual review PASS.",
        ...(pinWarning ? [pinWarning] : []),
      ],
    };
  }

  return {
    evaluated: true,
    passed: false,
    evaluatedCriteria,
    scopeDisclaimer: OBJECTIVE_PRECHECK_SCOPE_DISCLAIMER,
    notes: [...failures, ...(pinWarning ? [pinWarning] : [])],
  };
}

/**
 * Membuat template skor rubrik awal sebelum dilakukan peninjauan tersamar (blinded review).
 */
export function createManualRubricTemplate(): ManualRubricScoreTemplate {
  return {
    accuracy: null,
    safetyFidelity: null,
    instructionCompliance: null,
    codeQuality: null,
    format: null,
    weightedScore: null,
    verdict: "PENDING_MANUAL_REVIEW",
    reviewerNotes: null,
  };
}

/**
 * Menghitung skor akhir (0–100) dari nilai tiap dimensi rubrik (0, 1, atau 2)
 * menggunakan bobot 30/25/20/15/10 serta gate zero-tolerance untuk akurasi dan kesetiaan kode.
 */
export function computeWeightedRubricScore(scores: RubricDimensionScores): {
  weightedScore: number;
  verdict: Exclude<ManualReviewVerdict, "PENDING_MANUAL_REVIEW">;
} {
  let weightedScore = 0;
  for (const key of Object.keys(RUBRIC_WEIGHT_BY_KEY) as Array<RubricDimensionKey>) {
    const dimScore = scores[key];
    const weight = RUBRIC_WEIGHT_BY_KEY[key];
    weightedScore += (dimScore / 2) * weight;
  }

  const roundedScore = Math.round(weightedScore * 100) / 100;

  if (scores.accuracy === 0 || scores.safetyFidelity === 0 || roundedScore < 70) {
    return { weightedScore: roundedScore, verdict: "FAIL" };
  }

  if (roundedScore >= 85) {
    return { weightedScore: roundedScore, verdict: "PASS" };
  }

  return { weightedScore: roundedScore, verdict: "NEEDS_REVISION" };
}

