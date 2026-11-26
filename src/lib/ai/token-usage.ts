/**
 * src/lib/ai/token-usage.ts
 * Helper normalisasi telemetri token lintas provider (Gemini & Groq) — SERVER ONLY.
 * Menjaga nilai mentah provider (`completionTokensRaw`, `totalTokens`) sekaligus
 * menghitung `outputTokens` non-reasoning yang tervalidasi tanpa fabrikasi nilai.
 */

import type {
  AIProviderTokenUsage,
  AIProviderTruncationTelemetry,
  TokenNormalizationStatus,
} from "./types";
import type { FinalizedTruncatedReplyResult } from "./output-utils";

/**
 * Memvalidasi apakah nilai token dari provider berupa angka berhingga non-negatif.
 */
export function toValidTokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Membangun metadata tokenUsage untuk respons Google Gemini API.
 * Pada Gemini, `candidatesTokenCount` sudah terpisah dari `thoughtsTokenCount`.
 */
export function buildGeminiTokenUsage(usage: {
  promptTokenCount?: unknown;
  candidatesTokenCount?: unknown;
  thoughtsTokenCount?: unknown;
  totalTokenCount?: unknown;
} | null | undefined): AIProviderTokenUsage | undefined {
  if (!usage || typeof usage !== "object") {
    return undefined;
  }

  const promptTokens = toValidTokenCount(usage.promptTokenCount);
  const candidatesRaw = toValidTokenCount(usage.candidatesTokenCount);
  const thoughtsTokens = toValidTokenCount(usage.thoughtsTokenCount);
  const totalTokens = toValidTokenCount(usage.totalTokenCount);

  if (
    promptTokens === undefined &&
    candidatesRaw === undefined &&
    thoughtsTokens === undefined &&
    totalTokens === undefined
  ) {
    return undefined;
  }

  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(candidatesRaw !== undefined
      ? {
          outputTokens: candidatesRaw,
          completionTokensRaw: candidatesRaw,
          normalizationStatus: "provider_native_separate" as const,
        }
      : {}),
    ...(thoughtsTokens !== undefined ? { thoughtsTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}

/**
 * Membangun metadata tokenUsage untuk respons Groq API (OpenAI-compatible).
 * Pada Groq/OpenAI, `completion_tokens` dapat mencakup `completion_tokens_details.reasoning_tokens`.
 * Pengurangan `completion_tokens - reasoning_tokens` hanya dilakukan bila kedua nilai valid
 * dan `reasoning_tokens <= completion_tokens`; bila tidak, `outputTokens` diset `null`
 * sambil tetap mempertahankan `completionTokensRaw` dan `totalTokens` mentah.
 */
export function buildGroqTokenUsage(usage: {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  total_tokens?: unknown;
  completion_tokens_details?: {
    reasoning_tokens?: unknown;
  } | null | undefined;
} | null | undefined): AIProviderTokenUsage | undefined {
  if (!usage || typeof usage !== "object") {
    return undefined;
  }

  const promptTokens = toValidTokenCount(usage.prompt_tokens);
  const completionRaw = toValidTokenCount(usage.completion_tokens);
  const reasoning = toValidTokenCount(usage.completion_tokens_details?.reasoning_tokens);
  const totalTokens = toValidTokenCount(usage.total_tokens);

  if (
    promptTokens === undefined &&
    completionRaw === undefined &&
    reasoning === undefined &&
    totalTokens === undefined
  ) {
    return undefined;
  }

  let outputTokens: number | null | undefined;
  let normalizationStatus: TokenNormalizationStatus | undefined;

  if (completionRaw !== undefined) {
    if (reasoning !== undefined) {
      if (reasoning <= completionRaw) {
        outputTokens = completionRaw - reasoning;
        normalizationStatus = "derived_completion_minus_reasoning";
      } else {
        outputTokens = null;
        normalizationStatus = "unnormalized_reasoning_exceeds_completion";
      }
    } else {
      outputTokens = null;
      normalizationStatus = "unnormalized_reasoning_unavailable";
    }
  }

  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(completionRaw !== undefined ? { completionTokensRaw: completionRaw } : {}),
    ...(reasoning !== undefined ? { thoughtsTokens: reasoning } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(normalizationStatus !== undefined ? { normalizationStatus } : {}),
  };
}

/**
 * Mengonversi hasil finalisasi truncation menjadi telemetri struktural non-sensitif.
 */
export function toTruncationTelemetry(
  finalized: FinalizedTruncatedReplyResult
): AIProviderTruncationTelemetry {
  return {
    rawLengthBeforeFinalization: finalized.rawLengthBeforeFinalization,
    finalizedLength: finalized.finalizedLength,
    syntheticClosingFenceAdded: finalized.syntheticClosingFenceAdded,
    syntheticClosingFenceLength: finalized.syntheticClosingFence?.length ?? 0,
    rawHasUnclosedCodeFence: finalized.rawHasUnclosedCodeFence,
    rawHasUnclosedInlineCode: finalized.rawHasUnclosedInlineCode,
    rawCutMidSentenceHeuristic: finalized.rawCutMidSentenceHeuristic,
  };
}

