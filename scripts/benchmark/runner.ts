/**
 * scripts/benchmark/runner.ts
 * Mesin eksekusi benchmark DevMate AI (Gemini vs Qwen) yang terisolasi.
 * Memastikan model pinning ketat (`enableFallback: false`), estimasi request sebelum eksekusi,
 * isolasi kegagalan per percobaan, verifikasi `actualModel === requestedModel`, serta pemblokiran
 * eksekusi API eksternal otomatis pada mode `pilot` dan `full`.
 */

import { createHash, randomUUID } from "node:crypto";
import { buildSystemInstruction } from "@/lib/ai/prompts";
import { dispatchChatGeneration } from "@/lib/ai/registry";
import type { AIProviderResponseTelemetry } from "@/lib/ai/types";
import { GeminiServiceError, type GeminiErrorDiagnostics } from "@/lib/gemini/client";
import {
  GroqServiceError,
  type GroqErrorDiagnostics,
  type GroqRateLimitInfo,
} from "@/lib/groq/client";
import { extractUpstreamWaitHintMs, isQuotaExhaustedMessage } from "@/lib/ai/error-diagnostics";
import { RequestCancelledError } from "@/lib/ai/cancellation";
import type { AIProviderId } from "@/types/chat";
import type { AnalysisSettingsInput } from "@/validations/chat";
import {
  BENCHMARK_CONFIG,
  BENCHMARK_MAX_RETRIES,
  BENCHMARK_MAX_RETRY_WAIT_MS,
  BENCHMARK_MIN_RATE_LIMIT_WAIT_MS,
  BENCHMARK_PROVIDER_COOLDOWN_MS,
  estimateBenchmarkRequests,
  validateBenchmarkConfig,
} from "./config";
import { assertLiveEnvironmentReady, ensureBenchmarkEnvLoaded } from "./env";
import { BENCHMARK_CASES, selectBenchmarkCases, validateBenchmarkCases } from "./cases";
import {
  OBJECTIVE_PRECHECK_SCOPE_DISCLAIMER,
  analyzeBenchmarkTruncation,
  createManualRubricTemplate,
  renderMarkdownEvaluation,
  runObjectivePrecheck,
} from "./evaluation";
import { BENCHMARK_CSV_SCHEMA_VERSION, sanitizeBenchmarkText } from "./exporter";
import { createMockBenchmarkDispatcher } from "./mock-provider";
import type {
  BenchmarkAttemptRecord,
  BenchmarkCase,
  BenchmarkDispatchRequest,
  BenchmarkDispatchResponse,
  BenchmarkDispatcher,
  BenchmarkErrorDiagnostics,
  BenchmarkExecutionConfig,
  BenchmarkMode,
  BenchmarkRequestEstimate,
  BenchmarkRunReport,
  PinVerificationStatus,
  PinnedModelTarget,
  ProviderCooldownMap,
  ProviderSummaryStats,
} from "./types";

export const LIVE_EXTERNAL_CONFIRMATION_TOKEN = "ALLOW_LIVE_EXTERNAL_BENCHMARK" as const;

export type BenchmarkSleepFn = (delayMs: number, signal?: AbortSignal) => Promise<void>;

export interface BenchmarkRetryDecision {
  readonly shouldRetry: boolean;
  readonly waitMs: number;
  readonly reason: string;
}

export interface RunBenchmarkOptions {
  readonly mode: BenchmarkMode;
  readonly caseIds?: ReadonlyArray<string> | undefined;
  readonly trials?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly interRequestDelayMs?: number | undefined;
  readonly maxRetries?: number | undefined;
  readonly maxRetryWaitMs?: number | undefined;
  readonly providerCooldownMs?: Partial<ProviderCooldownMap> | undefined;
  readonly sleepFn?: BenchmarkSleepFn | undefined;
  readonly nowMsFn?: (() => number) | undefined;
  readonly randomFn?: (() => number) | undefined;
  readonly useMock?: boolean | undefined;
  readonly includeAllCasesInDryRun?: boolean | undefined;
  readonly allowExternalApi?: boolean | undefined;
  readonly externalExecutionConfirmation?: string | undefined;
  readonly dispatcher?: BenchmarkDispatcher | undefined;
  readonly config?: BenchmarkExecutionConfig | undefined;
  readonly cases?: ReadonlyArray<BenchmarkCase> | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly benchmarkId?: string | undefined;
  readonly onEstimateReady?: ((estimate: BenchmarkRequestEstimate) => void) | undefined;
}

/**
 * Adapter resmi menuju `dispatchChatGeneration()` dengan model pinning dan telemetry lengkap.
 */
export async function dispatchViaProjectRegistry(
  params: BenchmarkDispatchRequest
): Promise<BenchmarkDispatchResponse> {
  let capturedTelemetry: AIProviderResponseTelemetry | undefined;

  const result = await dispatchChatGeneration({
    messages: params.messages,
    settings: params.settings,
    provider: params.provider,
    model: params.model,
    timeoutMs: params.timeoutMs,
    enableFallback: params.enableFallback,
    ...(params.signal !== undefined ? { signal: params.signal } : {}),
    onTelemetry: (telemetry) => {
      capturedTelemetry = telemetry;
      params.onTelemetry?.(telemetry);
    },
  });

  return {
    reply: result.reply,
    model: result.model,
    provider: result.provider,
    ...(capturedTelemetry !== undefined ? { telemetry: capturedTelemetry } : {}),
  };
}

/**
 * Memvalidasi apakah percobaan mematuhi model pinning dan no-fallback.
 * Model aktual yang kosong, hilang, tidak terverifikasi, atau berbeda dari `requestedModel`
 * selalu ditandai gagal dan tidak boleh diklaim berhasil.
 */
export function verifyPinnedModelResponse(
  target: PinnedModelTarget,
  response: BenchmarkDispatchResponse
): {
  actualModel: string | null;
  verified: boolean;
  pinStatus: PinVerificationStatus;
  errorCode: string | null;
  errorMessage: string | null;
} {
  if (response.provider !== target.provider) {
    return {
      actualModel: response.model?.trim() || null,
      verified: false,
      pinStatus: "mismatch",
      errorCode: "PROVIDER_MISMATCH",
      errorMessage: `Provider respons '${response.provider}' tidak sesuai dengan target '${target.provider}'.`,
    };
  }

  const telemetry = response.telemetry;
  if (telemetry) {
    if (telemetry.executedModel !== target.modelId) {
      return {
        actualModel: telemetry.upstreamModel ?? (telemetry.executedModel || null),
        verified: false,
        pinStatus: "mismatch",
        errorCode: "FALLBACK_DETECTED",
        errorMessage: `Model eksekusi '${telemetry.executedModel}' berbeda dari pin '${target.modelId}' (indikasi fallback).`,
      };
    }

    const upstreamModel = telemetry.upstreamModel?.trim();
    if (!upstreamModel || upstreamModel.toLowerCase() === "unknown") {
      return {
        actualModel: null,
        verified: false,
        pinStatus: "unverified",
        errorCode: "UNVERIFIED_ACTUAL_MODEL",
        errorMessage:
          "Respons upstream tidak menyertakan identitas actual model yang terverifikasi.",
      };
    }

    if (upstreamModel !== target.modelId) {
      return {
        actualModel: upstreamModel,
        verified: false,
        pinStatus: "mismatch",
        errorCode: "MODEL_PIN_MISMATCH",
        errorMessage: `Actual model '${upstreamModel}' tidak sesuai dengan requested model '${target.modelId}'.`,
      };
    }

    return {
      actualModel: upstreamModel,
      verified: true,
      pinStatus: "verified",
      errorCode: null,
      errorMessage: null,
    };
  }

  const reportedModel = response.model?.trim();
  if (
    !reportedModel ||
    reportedModel.toLowerCase() === "unknown" ||
    reportedModel.toLowerCase() === "unverified"
  ) {
    return {
      actualModel: null,
      verified: false,
      pinStatus: "unverified",
      errorCode: "UNVERIFIED_ACTUAL_MODEL",
      errorMessage: "Actual model dari provider tidak tersedia atau tidak terverifikasi.",
    };
  }

  if (reportedModel !== target.modelId) {
    return {
      actualModel: reportedModel,
      verified: false,
      pinStatus: "mismatch",
      errorCode: "MODEL_PIN_MISMATCH",
      errorMessage: `Actual model '${reportedModel}' tidak sama dengan requested model '${target.modelId}'.`,
    };
  }

  return {
    actualModel: reportedModel,
    verified: true,
    pinStatus: "verified",
    errorCode: null,
    errorMessage: null,
  };
}

function toGeminiErrorDiagnostics(
  geminiDiagnostics: GeminiErrorDiagnostics | undefined
): BenchmarkErrorDiagnostics | null {
  if (!geminiDiagnostics) {
    return null;
  }

  return {
    ...(geminiDiagnostics.upstreamStatus !== undefined
      ? { upstreamStatus: geminiDiagnostics.upstreamStatus }
      : {}),
    isTransientOverload: geminiDiagnostics.isTransientOverload,
    ...(geminiDiagnostics.limitCategory !== undefined
      ? { limitCategory: sanitizeBenchmarkText(geminiDiagnostics.limitCategory) }
      : {}),
    ...(geminiDiagnostics.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: geminiDiagnostics.retryAfterSeconds }
      : {}),
    ...(geminiDiagnostics.retryAfterMs !== undefined
      ? { retryAfterMs: geminiDiagnostics.retryAfterMs }
      : {}),
    ...(geminiDiagnostics.retryAfterRaw !== undefined
      ? { retryAfterRaw: sanitizeBenchmarkText(geminiDiagnostics.retryAfterRaw) }
      : {}),
    ...(geminiDiagnostics.upstreamType !== undefined
      ? { upstreamType: sanitizeBenchmarkText(geminiDiagnostics.upstreamType) }
      : {}),
    ...(geminiDiagnostics.upstreamCode !== undefined
      ? { upstreamCode: sanitizeBenchmarkText(geminiDiagnostics.upstreamCode) }
      : {}),
    ...(geminiDiagnostics.sanitizedUpstreamMessage !== undefined
      ? {
          sanitizedUpstreamMessage: sanitizeBenchmarkText(
            geminiDiagnostics.sanitizedUpstreamMessage
          ),
        }
      : {}),
  };
}

function toGroqErrorDiagnostics(
  rateLimitInfo: GroqRateLimitInfo | undefined,
  groqDiagnostics: GroqErrorDiagnostics | undefined
): BenchmarkErrorDiagnostics | null {
  if (!rateLimitInfo && !groqDiagnostics) {
    return null;
  }

  const retryAfterSeconds = rateLimitInfo?.retryAfterSeconds ?? groqDiagnostics?.retryAfterSeconds;
  const retryAfterMs = rateLimitInfo?.retryAfterMs ?? groqDiagnostics?.retryAfterMs;
  const retryAfterRaw = rateLimitInfo?.retryAfterRaw ?? groqDiagnostics?.retryAfterRaw;
  const upstreamType = rateLimitInfo?.upstreamType ?? groqDiagnostics?.upstreamType;
  const upstreamCode = rateLimitInfo?.upstreamCode ?? groqDiagnostics?.upstreamCode;
  const sanitizedUpstreamMessage =
    rateLimitInfo?.sanitizedUpstreamMessage ?? groqDiagnostics?.sanitizedUpstreamMessage;

  return {
    ...(groqDiagnostics?.upstreamStatus !== undefined
      ? { upstreamStatus: groqDiagnostics.upstreamStatus }
      : {}),
    ...(groqDiagnostics?.isTransientOverload !== undefined
      ? { isTransientOverload: groqDiagnostics.isTransientOverload }
      : {}),
    ...(rateLimitInfo ? { limitCategory: rateLimitInfo.category } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(retryAfterRaw !== undefined ? { retryAfterRaw: sanitizeBenchmarkText(retryAfterRaw) } : {}),
    ...(rateLimitInfo?.limitRequests !== undefined
      ? { limitRequests: sanitizeBenchmarkText(rateLimitInfo.limitRequests) }
      : {}),
    ...(rateLimitInfo?.remainingRequests !== undefined
      ? { remainingRequests: sanitizeBenchmarkText(rateLimitInfo.remainingRequests) }
      : {}),
    ...(rateLimitInfo?.resetRequests !== undefined
      ? { resetRequests: sanitizeBenchmarkText(rateLimitInfo.resetRequests) }
      : {}),
    ...(rateLimitInfo?.resetRequestsMs !== undefined
      ? { resetRequestsMs: rateLimitInfo.resetRequestsMs }
      : {}),
    ...(rateLimitInfo?.limitTokens !== undefined
      ? { limitTokens: sanitizeBenchmarkText(rateLimitInfo.limitTokens) }
      : {}),
    ...(rateLimitInfo?.remainingTokens !== undefined
      ? { remainingTokens: sanitizeBenchmarkText(rateLimitInfo.remainingTokens) }
      : {}),
    ...(rateLimitInfo?.resetTokens !== undefined
      ? { resetTokens: sanitizeBenchmarkText(rateLimitInfo.resetTokens) }
      : {}),
    ...(rateLimitInfo?.resetTokensMs !== undefined
      ? { resetTokensMs: rateLimitInfo.resetTokensMs }
      : {}),
    ...(upstreamType !== undefined ? { upstreamType: sanitizeBenchmarkText(upstreamType) } : {}),
    ...(upstreamCode !== undefined ? { upstreamCode: sanitizeBenchmarkText(upstreamCode) } : {}),
    ...(sanitizedUpstreamMessage !== undefined
      ? { sanitizedUpstreamMessage: sanitizeBenchmarkText(sanitizedUpstreamMessage) }
      : {}),
  };
}

async function sleepWithAbortSignal(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (delayMs <= 0) {
    return;
  }

  if (signal?.aborted) {
    throw new RequestCancelledError("Permintaan benchmark dibatalkan sebelum delay antar-request.");
  }

  await new Promise<void>((resolve, reject) => {
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      signal?.removeEventListener("abort", onAbort);
    };

    const onAbort = () => {
      cleanup();
      reject(new RequestCancelledError("Permintaan benchmark dibatalkan saat jeda antar-request."));
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    timerId = setTimeout(() => {
      cleanup();
      resolve();
    }, delayMs);
  });
}

interface MappedBenchmarkFailure {
  code: string;
  message: string;
  finishReason: string | null;
  truncated: boolean;
  diagnostics: BenchmarkErrorDiagnostics | null;
}

/**
 * Menyusun objek errorDiagnostics akhir saat terjadi retry (termasuk saat retry berhasil pulih)
 * agar metadata error sementara awal dan ringkasan retry tetap terdokumentasi secara aman.
 */
function buildPreservedRetryErrorDiagnostics(params: {
  initialErrorCode: string | null;
  retryCount: number;
  retryDelaysMs: ReadonlyArray<number>;
  baseDiagnostics: BenchmarkErrorDiagnostics | null;
}): BenchmarkErrorDiagnostics | null {
  const { initialErrorCode, retryCount, retryDelaysMs, baseDiagnostics } = params;
  if (initialErrorCode === null && baseDiagnostics === null) {
    return null;
  }

  return {
    ...(initialErrorCode !== null
      ? { initialErrorCode: sanitizeBenchmarkText(initialErrorCode) }
      : {}),
    retryCount,
    retryDelaysMs: [...retryDelaysMs],
    ...(baseDiagnostics ?? {}),
  };
}

function clampWithJitter(
  baseMs: number,
  maxJitterMs: number,
  maxRetryWaitMs: number,
  rand: number
): number {
  const safeRand = Number.isFinite(rand) ? Math.min(0.999999, Math.max(0, rand)) : 0.5;
  const jitter = Math.round(safeRand * maxJitterMs);
  return Math.min(maxRetryWaitMs, baseMs + jitter);
}

function isQuotaExhaustedDiagnostics(mappedError: MappedBenchmarkFailure): boolean {
  if (mappedError.diagnostics?.limitCategory === "quota_exhausted") {
    return true;
  }
  const combinedMessage = [
    mappedError.diagnostics?.sanitizedUpstreamMessage ?? "",
    mappedError.message ?? "",
  ].join(" ");
  return isQuotaExhaustedMessage(combinedMessage);
}

function isGroqOtpmDiagnostics(mappedError: MappedBenchmarkFailure): boolean {
  const combinedMessage = [
    mappedError.diagnostics?.sanitizedUpstreamMessage ?? "",
    mappedError.message ?? "",
  ].join(" ");
  return /output\s+tokens\s+per\s+minute|\botpm\b/i.test(combinedMessage);
}

function isVerifiedOverload503Error(
  error: unknown,
  mappedError: MappedBenchmarkFailure
): boolean {
  if (mappedError.code !== "GEMINI_PROVIDER_ERROR" && mappedError.code !== "GROQ_PROVIDER_ERROR") {
    return false;
  }
  if (
    mappedError.diagnostics?.upstreamStatus === 503 ||
    mappedError.diagnostics?.isTransientOverload === true
  ) {
    return true;
  }
  if (error instanceof GeminiServiceError || error instanceof GroqServiceError) {
    return error.statusCode === 503;
  }
  return false;
}

/**
 * Menentukan kelayakan bounded retry (maks 2 retry) serta durasi backoff khusus benchmark runner.
 * Hanya mengizinkan HTTP 429 sementara (bukan quota_exhausted) dan HTTP 503 / overload terverifikasi.
 */
export function evaluateBenchmarkRetryPolicy(params: {
  readonly error: unknown;
  readonly mappedError: MappedBenchmarkFailure;
  readonly retryCountSoFar: number;
  readonly maxRetries: number;
  readonly maxRetryWaitMs: number;
  readonly signal?: AbortSignal | undefined;
  readonly randomFn?: (() => number) | undefined;
}): BenchmarkRetryDecision {
  const {
    error,
    mappedError,
    retryCountSoFar,
    maxRetries,
    maxRetryWaitMs,
    signal,
    randomFn = Math.random,
  } = params;

  if (mappedError.code === "REQUEST_CANCELLED" || signal?.aborted) {
    return { shouldRetry: false, waitMs: 0, reason: "cancelled" };
  }

  if (retryCountSoFar >= maxRetries) {
    return { shouldRetry: false, waitMs: 0, reason: "max_retries_reached" };
  }

  const rand = randomFn();
  const isRateLimit429 =
    mappedError.code === "GROQ_RATE_LIMIT" ||
    mappedError.code === "GEMINI_RATE_LIMIT" ||
    mappedError.diagnostics?.upstreamStatus === 429;

  if (isRateLimit429) {
    if (isQuotaExhaustedDiagnostics(mappedError)) {
      return { shouldRetry: false, waitMs: 0, reason: "quota_exhausted" };
    }

    const diag = mappedError.diagnostics;
    const isOtpmError = isGroqOtpmDiagnostics(mappedError);
    const retryAfterMs =
      diag?.retryAfterMs !== undefined && diag.retryAfterMs > 0
        ? diag.retryAfterMs
        : diag?.retryAfterSeconds !== undefined && diag.retryAfterSeconds > 0
          ? Math.round(diag.retryAfterSeconds * 1000)
          : undefined;

    if (retryAfterMs !== undefined) {
      if (retryAfterMs > maxRetryWaitMs) {
        return { shouldRetry: false, waitMs: 0, reason: "wait_exceeds_max_retry_wait_ms" };
      }
      return {
        shouldRetry: true,
        waitMs: clampWithJitter(retryAfterMs, 400, maxRetryWaitMs, rand),
        reason: "rate_limit_retry_after",
      };
    }

    const upstreamHintMs =
      extractUpstreamWaitHintMs(diag?.sanitizedUpstreamMessage) ??
      extractUpstreamWaitHintMs(mappedError.message);
    if (upstreamHintMs !== undefined && upstreamHintMs > 0) {
      if (!isOtpmError || upstreamHintMs >= BENCHMARK_MIN_RATE_LIMIT_WAIT_MS) {
        if (upstreamHintMs > maxRetryWaitMs) {
          return { shouldRetry: false, waitMs: 0, reason: "wait_exceeds_max_retry_wait_ms" };
        }
        return {
          shouldRetry: true,
          waitMs: clampWithJitter(upstreamHintMs, 400, maxRetryWaitMs, rand),
          reason: "rate_limit_upstream_hint",
        };
      }
    }

    const category = diag?.limitCategory;
    const rawResetMs =
      category === "token_limit"
        ? diag?.resetTokensMs
        : category === "rate_limit"
          ? diag?.resetRequestsMs
          : (diag?.resetTokensMs ?? diag?.resetRequestsMs);

    // Pada batas OTPM Groq, x-ratelimit-reset-tokens ("1ms" / bucket 8000 TPM penuh) bukan representasi jendela OTPM 1000.
    const isResetHeaderUnusableForOtpm =
      isOtpmError &&
      rawResetMs !== undefined &&
      (rawResetMs < BENCHMARK_MIN_RATE_LIMIT_WAIT_MS ||
        (diag?.limitTokens !== undefined &&
          diag?.remainingTokens !== undefined &&
          diag.remainingTokens === diag.limitTokens));

    if (rawResetMs !== undefined && !isResetHeaderUnusableForOtpm) {
      if (rawResetMs > maxRetryWaitMs) {
        return { shouldRetry: false, waitMs: 0, reason: "wait_exceeds_max_retry_wait_ms" };
      }
      const flooredMs =
        rawResetMs >= 0 && rawResetMs < BENCHMARK_MIN_RATE_LIMIT_WAIT_MS
          ? BENCHMARK_MIN_RATE_LIMIT_WAIT_MS
          : rawResetMs;
      return {
        shouldRetry: true,
        waitMs: clampWithJitter(flooredMs, 350, maxRetryWaitMs, rand),
        reason: "rate_limit_reset_header",
      };
    }

    if (isOtpmError) {
      const otpmBaseMs = retryCountSoFar === 0 ? 20_000 : 30_000;
      if (otpmBaseMs > maxRetryWaitMs) {
        return { shouldRetry: false, waitMs: 0, reason: "wait_exceeds_max_retry_wait_ms" };
      }
      return {
        shouldRetry: true,
        waitMs: clampWithJitter(otpmBaseMs, 500, maxRetryWaitMs, rand),
        reason: "rate_limit_otpm_backoff",
      };
    }

    const fallbackBaseMs = retryCountSoFar === 0 ? 5_000 : 12_000;
    if (fallbackBaseMs > maxRetryWaitMs) {
      return { shouldRetry: false, waitMs: 0, reason: "wait_exceeds_max_retry_wait_ms" };
    }
    return {
      shouldRetry: true,
      waitMs: clampWithJitter(fallbackBaseMs, 500, maxRetryWaitMs, rand),
      reason: "rate_limit_exponential_backoff",
    };
  }

  if (isVerifiedOverload503Error(error, mappedError)) {
    const diag = mappedError.diagnostics;
    const retryAfterMs =
      diag?.retryAfterMs !== undefined && diag.retryAfterMs > 0
        ? diag.retryAfterMs
        : diag?.retryAfterSeconds !== undefined && diag.retryAfterSeconds > 0
          ? Math.round(diag.retryAfterSeconds * 1000)
          : undefined;

    if (retryAfterMs !== undefined) {
      if (retryAfterMs > maxRetryWaitMs) {
        return { shouldRetry: false, waitMs: 0, reason: "wait_exceeds_max_retry_wait_ms" };
      }
      return {
        shouldRetry: true,
        waitMs: clampWithJitter(retryAfterMs, 500, maxRetryWaitMs, rand),
        reason: "overload_503_retry_after",
      };
    }

    const baseMs = retryCountSoFar === 0 ? 5_000 : 12_000;
    if (baseMs > maxRetryWaitMs) {
      return { shouldRetry: false, waitMs: 0, reason: "wait_exceeds_max_retry_wait_ms" };
    }
    return {
      shouldRetry: true,
      waitMs: clampWithJitter(baseMs, retryCountSoFar === 0 ? 750 : 1_000, maxRetryWaitMs, rand),
      reason: "overload_503_backoff",
    };
  }

  return { shouldRetry: false, waitMs: 0, reason: "non_retryable" };
}

function mapBenchmarkFailureError(
  error: unknown,
  telemetry: AIProviderResponseTelemetry | undefined
): MappedBenchmarkFailure {
  const finishReason = telemetry?.finishReason ?? null;
  const truncated = telemetry?.truncated ?? false;

  if (error instanceof RequestCancelledError || (error instanceof Error && error.name === "AbortError")) {
    return {
      code: "REQUEST_CANCELLED",
      message: "Permintaan benchmark dibatalkan sebelum selesai.",
      finishReason,
      truncated,
      diagnostics: null,
    };
  }

  if (error instanceof GeminiServiceError) {
    return {
      code: error.code,
      message: sanitizeBenchmarkText(error.message),
      finishReason,
      truncated,
      diagnostics: toGeminiErrorDiagnostics(error.diagnostics),
    };
  }

  if (error instanceof GroqServiceError) {
    return {
      code: error.code,
      message: sanitizeBenchmarkText(error.message),
      finishReason,
      truncated,
      diagnostics: toGroqErrorDiagnostics(error.rateLimitInfo, error.diagnostics),
    };
  }

  if (error instanceof Error) {
    return {
      code: "BENCHMARK_EXECUTION_ERROR",
      message: sanitizeBenchmarkText(error.message),
      finishReason,
      truncated,
      diagnostics: null,
    };
  }

  return {
    code: "UNKNOWN_BENCHMARK_ERROR",
    message: "Terjadi kegagalan tak dikenal saat mengeksekusi percobaan benchmark.",
    finishReason,
    truncated,
    diagnostics: null,
  };
}

function createProviderSummaries(
  targets: ReadonlyArray<PinnedModelTarget>,
  attempts: ReadonlyArray<BenchmarkAttemptRecord>,
  executedRequestsByProvider?: Readonly<Partial<Record<AIProviderId, number>>>
): ReadonlyArray<ProviderSummaryStats> {
  return targets.map((target) => {
    const matching = attempts.filter(
      (item) => item.provider === target.provider && item.requestedModel === target.modelId
    );
    const totalAttempts = matching.length;
    const completeCount = matching.filter(
      (item) => item.completionStatus === "complete"
    ).length;
    const truncatedCount = matching.filter(
      (item) => item.completionStatus === "truncated"
    ).length;
    const successCount = completeCount + truncatedCount;
    const firstAttemptSuccessCount = matching.filter(
      (item) => item.firstAttemptSuccess === true || (item.firstAttemptSuccess === undefined && item.status === "success" && (item.retryCount ?? 0) === 0)
    ).length;
    const postRetrySuccessCount = matching.filter(
      (item) => item.status === "success" && (item.retryCount ?? 0) > 0
    ).length;
    const totalRetryAttempts = matching.reduce((sum, item) => sum + (item.retryCount ?? 0), 0);
    const totalRequestAttempts =
      executedRequestsByProvider?.[target.provider] ??
      matching.reduce(
        (sum, item) =>
          sum +
          (item.sanitizedErrorCode === "REQUEST_CANCELLED" && item.latencyMs === 0 && (item.retryCount ?? 0) === 0
            ? 0
            : 1 + (item.retryCount ?? 0)),
        0
      );
    const failedCount = matching.filter((item) => item.status === "failed").length;
    const truncatedErrorCount = matching.filter(
      (item) =>
        item.status === "failed" &&
        item.truncated &&
        item.rawResponse === null &&
        item.sanitizedErrorCode !== "REQUEST_CANCELLED" &&
        (item.finishReason === "MAX_TOKENS" || item.finishReason === "length")
    ).length;
    const verifiedPinCount = matching.filter((item) => item.actualModelVerified).length;
    const unverifiedOrMismatchCount = matching.filter(
      (item) =>
        item.pinVerificationStatus === "unverified" || item.pinVerificationStatus === "mismatch"
    ).length;
    const totalLatency = matching.reduce((sum, item) => sum + item.latencyMs, 0);
    const averageLatencyMs = totalAttempts > 0 ? Math.round(totalLatency / totalAttempts) : 0;
    const objectivePrecheckEvaluatedCount = matching.filter(
      (item) => item.objectivePrecheck.evaluated
    ).length;
    const objectivePrecheckNotEvaluatedCount = totalAttempts - objectivePrecheckEvaluatedCount;
    const objectivePrecheckPassedCount = matching.filter(
      (item) => item.objectivePrecheck.evaluated && item.objectivePrecheck.passed === true
    ).length;
    const objectivePrecheckFailedCount = matching.filter(
      (item) => item.objectivePrecheck.evaluated && item.objectivePrecheck.passed === false
    ).length;
    const manualReviewPendingCount = matching.filter(
      (item) => item.manualReviewVerdict === "PENDING_MANUAL_REVIEW"
    ).length;
    const manualReviewPassCount = matching.filter(
      (item) => item.manualReviewVerdict === "PASS"
    ).length;
    const manualReviewFailCount = matching.filter(
      (item) => item.manualReviewVerdict === "FAIL"
    ).length;
    const manualReviewNeedsRevisionCount = matching.filter(
      (item) => item.manualReviewVerdict === "NEEDS_REVISION"
    ).length;

    return {
      provider: target.provider,
      requestedModel: target.modelId,
      totalAttempts,
      successCount,
      firstAttemptSuccessCount,
      postRetrySuccessCount,
      totalRequestAttempts,
      totalRetryAttempts,
      completeCount,
      truncatedCount,
      failedCount,
      truncatedErrorCount,
      verifiedPinCount,
      unverifiedOrMismatchCount,
      averageLatencyMs,
      objectivePrecheckEvaluatedCount,
      objectivePrecheckNotEvaluatedCount,
      objectivePrecheckPassedCount,
      objectivePrecheckFailedCount,
      manualReviewPendingCount,
      manualReviewPassCount,
      manualReviewFailCount,
      manualReviewNeedsRevisionCount,
    };
  });
}

function buildSharedSettingsForTarget(
  testCase: BenchmarkCase,
  target: PinnedModelTarget
): AnalysisSettingsInput {
  return {
    responseLanguage: testCase.analysisSettings.responseLanguage,
    experienceLevel: testCase.analysisSettings.experienceLevel,
    programmingLanguage: testCase.analysisSettings.programmingLanguage,
    analysisFocus: testCase.analysisSettings.analysisFocus,
    detailLevel: testCase.analysisSettings.detailLevel,
    provider: target.provider,
    model: target.modelId,
  };
}

/**
 * Mengembalikan ID benchmark unik yang dapat dijadikan nama berkas laporan lokal.
 */
export function createBenchmarkRunId(mode: BenchmarkMode, isMock: boolean): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const suffix = randomUUID().slice(0, 8);
  const mockTag = isMock ? "mock-" : "";
  return `bench-${mode}-${mockTag}${stamp}-${suffix}`;
}

function resolveCasesAndTrials(
  options: RunBenchmarkOptions,
  config: BenchmarkExecutionConfig,
  allCases: ReadonlyArray<BenchmarkCase>
): { selectedCases: ReadonlyArray<BenchmarkCase>; trialsPerCase: number } {
  if (options.mode === "validate") {
    return { selectedCases: allCases, trialsPerCase: 0 };
  }

  if (options.mode === "full") {
    const selectedCases =
      options.caseIds && options.caseIds.length > 0
        ? selectBenchmarkCases(options.caseIds)
        : allCases;
    return {
      selectedCases,
      trialsPerCase: options.trials ?? config.fullTrialsPerCase,
    };
  }

  if (options.mode === "pilot") {
    const caseIds =
      options.caseIds && options.caseIds.length > 0
        ? options.caseIds
        : config.defaultPilotCaseIds;
    const selectedCases = selectBenchmarkCases(caseIds);

    if (
      selectedCases.length < config.pilotMinCases ||
      selectedCases.length > config.pilotMaxCases
    ) {
      throw new Error(
        `Mode pilot harus memuat ${config.pilotMinCases}–${config.pilotMaxCases} kasus, diterima ${selectedCases.length} kasus.`
      );
    }

    return {
      selectedCases,
      trialsPerCase: options.trials ?? 1,
    };
  }

  // mode === "dry-run"
  const useAllDryRun = options.includeAllCasesInDryRun === true;
  const caseIds =
    options.caseIds && options.caseIds.length > 0
      ? options.caseIds
      : useAllDryRun
        ? undefined
        : config.defaultPilotCaseIds;
  const selectedCases = selectBenchmarkCases(caseIds);
  const trialsPerCase = options.trials ?? (useAllDryRun ? config.fullTrialsPerCase : 1);

  return { selectedCases, trialsPerCase };
}

async function executeSingleAttempt(params: {
  benchmarkId: string;
  trial: number;
  testCase: BenchmarkCase;
  target: PinnedModelTarget;
  config: BenchmarkExecutionConfig;
  isMock: boolean;
  dispatcher: BenchmarkDispatcher;
  preAttemptDelayMs?: number | undefined;
  sleepFn: BenchmarkSleepFn;
  nowMsFn: () => number;
  randomFn: () => number;
  signal?: AbortSignal | undefined;
}): Promise<{ record: BenchmarkAttemptRecord; executedRequestsCount: number }> {
  const {
    benchmarkId,
    trial,
    testCase,
    target,
    config,
    isMock,
    dispatcher,
    preAttemptDelayMs = 0,
    sleepFn,
    nowMsFn,
    randomFn,
    signal,
  } = params;
  const settings = buildSharedSettingsForTarget(testCase, target);
  const sharedSystemInstruction = buildSystemInstruction(settings, testCase.prompt);
  const systemInstructionHash = createHash("sha256")
    .update(sharedSystemInstruction, "utf8")
    .digest("hex");

  const maxRetries = Math.min(2, Math.max(0, config.maxRetries ?? BENCHMARK_MAX_RETRIES));
  const maxRetryWaitMs = Math.min(
    BENCHMARK_MAX_RETRY_WAIT_MS,
    Math.max(0, config.maxRetryWaitMs ?? BENCHMARK_MAX_RETRY_WAIT_MS)
  );

  let timestamp = new Date().toISOString();

  if (preAttemptDelayMs > 0) {
    try {
      await sleepFn(preAttemptDelayMs, signal);
    } catch (cancelErr: unknown) {
      timestamp = new Date().toISOString();
      const mappedCancel = mapBenchmarkFailureError(cancelErr, undefined);
      const rubricTemplate = createManualRubricTemplate();
      return {
        executedRequestsCount: 0,
        record: {
          benchmarkId,
          trial,
          caseId: testCase.id,
          category: testCase.category,
          provider: target.provider,
          requestedModel: target.modelId,
          actualModel: null,
          actualModelVerified: false,
          pinVerificationStatus: "not-applicable-error",
          enableFallback: config.enableFallback,
          temperature: config.temperature,
          maxOutputTokens: config.maxOutputTokens,
          isMock,
          timestamp,
          latencyMs: 0,
          status: "failed",
          completionStatus: "error",
          finishReason: null,
          truncated: false,
          tokenUsage: null,
          truncationInfo: analyzeBenchmarkTruncation({
            truncated: false,
            finishReason: null,
            rawResponse: null,
            maxOutputTokens: config.maxOutputTokens,
            tokenUsage: null,
            isError: true,
          }),
          rawResponse: null,
          renderedOutput: null,
          sanitizedErrorCode: mappedCancel.code,
          sanitizedErrorMessage: mappedCancel.message,
          errorDiagnostics: null,
          initialErrorDiagnostics: null,
          finalErrorDiagnostics: null,
          retryCount: 0,
          retryDelaysMs: [],
          initialErrorCode: mappedCancel.code,
          firstAttemptSuccess: false,
          totalElapsedWithRetriesMs: 0,
          finalErrorCode: mappedCancel.code,
          systemInstructionHash,
          objectivePrecheck: {
            evaluated: false,
            passed: null,
            evaluatedCriteria: [],
            scopeDisclaimer: OBJECTIVE_PRECHECK_SCOPE_DISCLAIMER,
            notes: ["Tidak dievaluasi: percobaan gagal sebelum menghasilkan jawaban yang dapat diperiksa."],
          },
          manualReviewVerdict: rubricTemplate.verdict,
          manualReviewNotes: rubricTemplate.reviewerNotes,
          rubricTemplate,
        },
      };
    }
  }

  if (signal?.aborted) {
    timestamp = new Date().toISOString();
    const mappedCancel = mapBenchmarkFailureError(
      new RequestCancelledError("Permintaan benchmark dibatalkan sebelum dikirim."),
      undefined
    );
    const rubricTemplate = createManualRubricTemplate();
    return {
      executedRequestsCount: 0,
      record: {
        benchmarkId,
        trial,
        caseId: testCase.id,
        category: testCase.category,
        provider: target.provider,
        requestedModel: target.modelId,
        actualModel: null,
        actualModelVerified: false,
        pinVerificationStatus: "not-applicable-error",
        enableFallback: config.enableFallback,
        temperature: config.temperature,
        maxOutputTokens: config.maxOutputTokens,
        isMock,
        timestamp,
        latencyMs: 0,
        status: "failed",
        completionStatus: "error",
        finishReason: null,
        truncated: false,
        tokenUsage: null,
        truncationInfo: analyzeBenchmarkTruncation({
          truncated: false,
          finishReason: null,
          rawResponse: null,
          maxOutputTokens: config.maxOutputTokens,
          tokenUsage: null,
          isError: true,
        }),
        rawResponse: null,
        renderedOutput: null,
        sanitizedErrorCode: mappedCancel.code,
        sanitizedErrorMessage: mappedCancel.message,
        errorDiagnostics: null,
        initialErrorDiagnostics: null,
        finalErrorDiagnostics: null,
        retryCount: 0,
        retryDelaysMs: [],
        initialErrorCode: mappedCancel.code,
        firstAttemptSuccess: false,
        totalElapsedWithRetriesMs: 0,
        finalErrorCode: mappedCancel.code,
        systemInstructionHash,
        objectivePrecheck: {
          evaluated: false,
          passed: null,
          evaluatedCriteria: [],
          scopeDisclaimer: OBJECTIVE_PRECHECK_SCOPE_DISCLAIMER,
          notes: ["Tidak dievaluasi: percobaan gagal sebelum menghasilkan jawaban yang dapat diperiksa."],
        },
        manualReviewVerdict: rubricTemplate.verdict,
        manualReviewNotes: rubricTemplate.reviewerNotes,
        rubricTemplate,
      },
    };
  }

  const logicalStartMs = nowMsFn();
  const retryDelaysMs: number[] = [];
  let initialErrorCode: string | null = null;
  let initialErrorDiagnostics: BenchmarkErrorDiagnostics | null = null;
  let executedRequestsCount = 0;

  for (let retryIndex = 0; retryIndex <= maxRetries; retryIndex++) {
    let capturedTelemetry: AIProviderResponseTelemetry | undefined;
    let attemptDispatched = false;
    let reqStartMs = nowMsFn();

    try {
      if (signal?.aborted) {
        throw new RequestCancelledError("Permintaan benchmark dibatalkan sebelum dikirim.");
      }

      attemptDispatched = true;
      executedRequestsCount += 1;
      timestamp = new Date().toISOString();
      reqStartMs = nowMsFn();

      const response = await dispatcher({
        messages: [{ role: "user", content: testCase.prompt }],
        settings,
        provider: target.provider,
        model: target.modelId,
        timeoutMs: config.timeoutMs,
        enableFallback: false,
        ...(signal !== undefined ? { signal } : {}),
        onTelemetry: (telemetry) => {
          capturedTelemetry = telemetry;
        },
      });

      const latencyMs = Math.max(0, Math.round(nowMsFn() - reqStartMs));
      const totalElapsedWithRetriesMs = Math.max(
        latencyMs,
        Math.round(nowMsFn() - logicalStartMs)
      );
      const effectiveTelemetry = response.telemetry ?? capturedTelemetry;
      const pinCheck = verifyPinnedModelResponse(target, {
        ...response,
        ...(effectiveTelemetry !== undefined ? { telemetry: effectiveTelemetry } : {}),
      });

      const finishReason = effectiveTelemetry?.finishReason ?? null;
      const truncated = effectiveTelemetry?.truncated ?? false;
      const tokenUsage = effectiveTelemetry?.tokenUsage ?? null;
      const sanitizedRaw = sanitizeBenchmarkText(response.reply);
      const renderedOutput = renderMarkdownEvaluation(sanitizedRaw);
      const objectivePrecheck = runObjectivePrecheck(testCase, sanitizedRaw, renderedOutput, {
        truncated,
        pinVerified: pinCheck.verified,
      });
      const completionStatus = pinCheck.verified
        ? truncated
          ? "truncated"
          : "complete"
        : "error";
      const truncationInfo = analyzeBenchmarkTruncation({
        truncated,
        finishReason,
        rawResponse: sanitizedRaw,
        maxOutputTokens: config.maxOutputTokens,
        tokenUsage,
        truncationTelemetry: effectiveTelemetry?.truncationTelemetry,
      });
      const rubricTemplate = createManualRubricTemplate();
      const attemptInitialErrorCode =
        retryIndex === 0 ? (pinCheck.verified ? null : pinCheck.errorCode) : initialErrorCode;
      const attemptErrorDiagnostics =
        retryIndex > 0
          ? buildPreservedRetryErrorDiagnostics({
              initialErrorCode,
              retryCount: retryIndex,
              retryDelaysMs,
              baseDiagnostics: initialErrorDiagnostics,
            })
          : null;

      return {
        executedRequestsCount,
        record: {
          benchmarkId,
          trial,
          caseId: testCase.id,
          category: testCase.category,
          provider: target.provider,
          requestedModel: target.modelId,
          actualModel: pinCheck.actualModel,
          actualModelVerified: pinCheck.verified,
          pinVerificationStatus: pinCheck.pinStatus,
          enableFallback: config.enableFallback,
          temperature: config.temperature,
          maxOutputTokens: config.maxOutputTokens,
          isMock,
          timestamp,
          latencyMs,
          status: pinCheck.verified ? "success" : "failed",
          completionStatus,
          finishReason,
          truncated,
          tokenUsage,
          truncationInfo,
          rawResponse: sanitizedRaw,
          renderedOutput,
          sanitizedErrorCode: pinCheck.errorCode,
          sanitizedErrorMessage: pinCheck.errorMessage,
          errorDiagnostics: attemptErrorDiagnostics,
          initialErrorDiagnostics: retryIndex > 0 ? initialErrorDiagnostics : null,
          finalErrorDiagnostics: null,
          retryCount: retryIndex,
          retryDelaysMs: [...retryDelaysMs],
          initialErrorCode: attemptInitialErrorCode,
          firstAttemptSuccess: retryIndex === 0 && pinCheck.verified,
          totalElapsedWithRetriesMs,
          finalErrorCode: pinCheck.verified ? null : pinCheck.errorCode,
          systemInstructionHash,
          objectivePrecheck,
          manualReviewVerdict: rubricTemplate.verdict,
          manualReviewNotes: rubricTemplate.reviewerNotes,
          rubricTemplate,
        },
      };
    } catch (error: unknown) {
      const reqLatencyMs = attemptDispatched ? Math.max(0, Math.round(nowMsFn() - reqStartMs)) : 0;
      const mappedError = mapBenchmarkFailureError(error, capturedTelemetry);
      if (retryIndex === 0) {
        initialErrorCode = mappedError.code;
        initialErrorDiagnostics = mappedError.diagnostics;
      }

      const retryDecision = evaluateBenchmarkRetryPolicy({
        error,
        mappedError,
        retryCountSoFar: retryIndex,
        maxRetries,
        maxRetryWaitMs,
        signal,
        randomFn,
      });

      if (retryDecision.shouldRetry) {
        try {
          await sleepFn(retryDecision.waitMs, signal);
          retryDelaysMs.push(retryDecision.waitMs);
          continue;
        } catch {
          const totalElapsedWithRetriesMs = Math.max(
            reqLatencyMs,
            Math.round(nowMsFn() - logicalStartMs)
          );
          const backoffCancelRetryCount = Math.max(0, executedRequestsCount - 1);
          const rubricTemplate = createManualRubricTemplate();
          return {
            executedRequestsCount,
            record: {
              benchmarkId,
              trial,
              caseId: testCase.id,
              category: testCase.category,
              provider: target.provider,
              requestedModel: target.modelId,
              actualModel: null,
              actualModelVerified: false,
              pinVerificationStatus: "not-applicable-error",
              enableFallback: config.enableFallback,
              temperature: config.temperature,
              maxOutputTokens: config.maxOutputTokens,
              isMock,
              timestamp: new Date().toISOString(),
              latencyMs: 0,
              status: "failed",
              completionStatus: "error",
              finishReason: null,
              truncated: false,
              tokenUsage: null,
              truncationInfo: analyzeBenchmarkTruncation({
                truncated: false,
                finishReason: null,
                rawResponse: null,
                maxOutputTokens: config.maxOutputTokens,
                tokenUsage: null,
                isError: true,
              }),
              rawResponse: null,
              renderedOutput: null,
              sanitizedErrorCode: "REQUEST_CANCELLED",
              sanitizedErrorMessage: "Permintaan benchmark dibatalkan saat menunggu backoff retry.",
              errorDiagnostics: buildPreservedRetryErrorDiagnostics({
                initialErrorCode,
                retryCount: backoffCancelRetryCount,
                retryDelaysMs,
                baseDiagnostics: initialErrorDiagnostics,
              }),
              initialErrorDiagnostics,
              finalErrorDiagnostics: null,
              retryCount: backoffCancelRetryCount,
              retryDelaysMs: [...retryDelaysMs],
              initialErrorCode,
              firstAttemptSuccess: false,
              totalElapsedWithRetriesMs,
              finalErrorCode: "REQUEST_CANCELLED",
              systemInstructionHash,
              objectivePrecheck: {
                evaluated: false,
                passed: null,
                evaluatedCriteria: [],
                scopeDisclaimer: OBJECTIVE_PRECHECK_SCOPE_DISCLAIMER,
                notes: ["Tidak dievaluasi: percobaan gagal sebelum menghasilkan jawaban yang dapat diperiksa."],
              },
              manualReviewVerdict: rubricTemplate.verdict,
              manualReviewNotes: rubricTemplate.reviewerNotes,
              rubricTemplate,
            },
          };
        }
      }

      const totalElapsedWithRetriesMs = Math.max(
        reqLatencyMs,
        Math.round(nowMsFn() - logicalStartMs)
      );
      const tokenUsage = capturedTelemetry?.tokenUsage ?? null;
      const truncationInfo = analyzeBenchmarkTruncation({
        truncated: mappedError.truncated,
        finishReason: mappedError.finishReason,
        rawResponse: null,
        maxOutputTokens: config.maxOutputTokens,
        tokenUsage,
        isError: true,
      });
      const finalRetryCount = Math.max(0, executedRequestsCount - 1);
      const combinedErrorDiagnostics =
        retryIndex > 0
          ? buildPreservedRetryErrorDiagnostics({
              initialErrorCode,
              retryCount: finalRetryCount,
              retryDelaysMs,
              baseDiagnostics: mappedError.diagnostics ?? initialErrorDiagnostics,
            })
          : mappedError.diagnostics;
      const rubricTemplate = createManualRubricTemplate();

      return {
        executedRequestsCount,
        record: {
          benchmarkId,
          trial,
          caseId: testCase.id,
          category: testCase.category,
          provider: target.provider,
          requestedModel: target.modelId,
          actualModel: null,
          actualModelVerified: false,
          pinVerificationStatus: "not-applicable-error",
          enableFallback: config.enableFallback,
          temperature: config.temperature,
          maxOutputTokens: config.maxOutputTokens,
          isMock,
          timestamp,
          latencyMs: reqLatencyMs,
          status: "failed",
          completionStatus: "error",
          finishReason: mappedError.finishReason,
          truncated: mappedError.truncated,
          tokenUsage,
          truncationInfo,
          rawResponse: null,
          renderedOutput: null,
          sanitizedErrorCode: mappedError.code,
          sanitizedErrorMessage: mappedError.message,
          errorDiagnostics: combinedErrorDiagnostics,
          initialErrorDiagnostics,
          finalErrorDiagnostics: mappedError.diagnostics,
          retryCount: finalRetryCount,
          retryDelaysMs: [...retryDelaysMs],
          initialErrorCode,
          firstAttemptSuccess: false,
          totalElapsedWithRetriesMs,
          finalErrorCode: mappedError.code,
          systemInstructionHash,
          objectivePrecheck: {
            evaluated: false,
            passed: null,
            evaluatedCriteria: [],
            scopeDisclaimer: OBJECTIVE_PRECHECK_SCOPE_DISCLAIMER,
            notes: [
              mappedError.truncated
                ? "Tidak dievaluasi: percobaan gagal akibat kehabisan batas token sebelum menghasilkan jawaban yang dapat diperiksa."
                : "Tidak dievaluasi: percobaan gagal sebelum menghasilkan jawaban yang dapat diperiksa.",
            ],
          },
          manualReviewVerdict: rubricTemplate.verdict,
          manualReviewNotes: rubricTemplate.reviewerNotes,
          rubricTemplate,
        },
      };
    }
  }

  throw new Error("Loop eksekusi percobaan berakhir tidak terduga.");
}

/**
 * Menjalankan benchmark harness pada mode `validate`, `dry-run`, `pilot`, atau `full`.
 * Mode `pilot` dan `full` tidak pernah menjalankan panggilan API eksternal secara otomatis.
 */
export async function runBenchmark(options: RunBenchmarkOptions): Promise<BenchmarkRunReport> {
  const baseConfig = options.config ?? BENCHMARK_CONFIG;
  const mergedProviderCooldown: ProviderCooldownMap = {
    gemini:
      options.providerCooldownMs?.gemini ??
      baseConfig.providerCooldownMs?.gemini ??
      BENCHMARK_PROVIDER_COOLDOWN_MS.gemini,
    groq:
      options.providerCooldownMs?.groq ??
      baseConfig.providerCooldownMs?.groq ??
      BENCHMARK_PROVIDER_COOLDOWN_MS.groq,
  };
  const config: BenchmarkExecutionConfig = {
    ...baseConfig,
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.interRequestDelayMs !== undefined
      ? { interRequestDelayMs: options.interRequestDelayMs }
      : {}),
    maxRetries: options.maxRetries ?? baseConfig.maxRetries ?? BENCHMARK_MAX_RETRIES,
    maxRetryWaitMs:
      options.maxRetryWaitMs ?? baseConfig.maxRetryWaitMs ?? BENCHMARK_MAX_RETRY_WAIT_MS,
    providerCooldownMs: mergedProviderCooldown,
  };
  const allCases = options.cases ?? BENCHMARK_CASES;

  const configValidation = validateBenchmarkConfig(config);
  if (!configValidation.valid) {
    throw new Error(`Konfigurasi benchmark tidak valid: ${configValidation.errors.join("; ")}`);
  }

  const casesValidation = validateBenchmarkCases(allCases);
  if (!casesValidation.valid) {
    throw new Error(`Katalog kasus benchmark tidak valid: ${casesValidation.errors.join("; ")}`);
  }

  const { selectedCases, trialsPerCase } = resolveCasesAndTrials(options, config, allCases);
  const estimate = estimateBenchmarkRequests({
    mode: options.mode,
    caseCount: selectedCases.length,
    trialsPerCase,
    targets: config.targets,
  });

  options.onEstimateReady?.(estimate);

  const isMockRun = options.mode === "dry-run" || options.useMock === true;
  const benchmarkId = options.benchmarkId ?? createBenchmarkRunId(options.mode, isMockRun);
  const startedAt = new Date().toISOString();
  const configSnapshot = {
    enableFallback: config.enableFallback,
    temperature: config.temperature,
    maxOutputTokens: config.maxOutputTokens,
    timeoutMs: config.timeoutMs,
    interRequestDelayMs: config.interRequestDelayMs,
    maxRetries: config.maxRetries ?? BENCHMARK_MAX_RETRIES,
    maxRetryWaitMs: config.maxRetryWaitMs ?? BENCHMARK_MAX_RETRY_WAIT_MS,
    providerCooldownMs: mergedProviderCooldown,
    targets: config.targets,
  };

  if (options.mode === "validate") {
    return {
      schemaVersion: BENCHMARK_CSV_SCHEMA_VERSION,
      benchmarkId,
      mode: "validate",
      isMock: false,
      executed: true,
      blockedReason: null,
      startedAt,
      finishedAt: new Date().toISOString(),
      estimate,
      configSnapshot,
      providerSummaries: createProviderSummaries(config.targets, []),
      attempts: [],
    };
  }

  const isLiveAuthorized =
    options.allowExternalApi === true &&
    options.externalExecutionConfirmation === LIVE_EXTERNAL_CONFIRMATION_TOKEN;

  if (!isMockRun && !isLiveAuthorized) {
    return {
      schemaVersion: BENCHMARK_CSV_SCHEMA_VERSION,
      benchmarkId,
      mode: options.mode,
      isMock: false,
      executed: false,
      blockedReason:
        "Eksekusi API eksternal otomatis dinonaktifkan untuk mode pilot/full. Estimasi request telah dihitung tanpa memanggil API eksternal; gunakan mode dry-run/--mock untuk simulasi lokal atau konfirmasi manual eksplisit.",
      startedAt,
      finishedAt: new Date().toISOString(),
      estimate,
      configSnapshot,
      providerSummaries: createProviderSummaries(config.targets, []),
      attempts: [],
    };
  }

  if (!isMockRun && isLiveAuthorized && !options.dispatcher) {
    if (process.env.VITEST !== "true") {
      ensureBenchmarkEnvLoaded();
    }
    assertLiveEnvironmentReady({ targets: config.targets });
  }

  const effectiveDispatcher =
    options.dispatcher ??
    (isMockRun ? createMockBenchmarkDispatcher() : dispatchViaProjectRegistry);

  const sleepFn: BenchmarkSleepFn = options.sleepFn ?? sleepWithAbortSignal;
  const nowMsFn = options.nowMsFn ?? (() => performance.now());
  const randomFn = options.randomFn ?? Math.random;

  const attempts: BenchmarkAttemptRecord[] = [];
  const lastCompletedAtByProvider: Partial<Record<AIProviderId, number>> = {};
  const lastAnyAttemptEndMs = { value: undefined as number | undefined };
  const executedRequestsByProvider: Partial<Record<AIProviderId, number>> = {
    gemini: 0,
    groq: 0,
  };

  for (let trial = 1; trial <= trialsPerCase; trial++) {
    if (options.signal?.aborted) {
      break;
    }
    for (const testCase of selectedCases) {
      if (options.signal?.aborted) {
        break;
      }
      for (const target of config.targets) {
        const now = nowMsFn();
        const globalWaitMs =
          attempts.length > 0 && config.interRequestDelayMs > 0
            ? Math.max(
                0,
                Math.ceil(
                  config.interRequestDelayMs -
                    (lastAnyAttemptEndMs.value !== undefined ? now - lastAnyAttemptEndMs.value : 0)
                )
              )
            : 0;
        const providerTargetCooldownMs = mergedProviderCooldown[target.provider] ?? 0;
        const lastSameProviderEndMs = lastCompletedAtByProvider[target.provider];
        const providerWaitMs =
          lastSameProviderEndMs !== undefined && providerTargetCooldownMs > 0
            ? Math.max(0, Math.ceil(providerTargetCooldownMs - (now - lastSameProviderEndMs)))
            : 0;
        const preAttemptDelayMs = Math.max(globalWaitMs, providerWaitMs);

        const { record, executedRequestsCount } = await executeSingleAttempt({
          benchmarkId,
          trial,
          testCase,
          target,
          config,
          isMock: isMockRun,
          dispatcher: effectiveDispatcher,
          preAttemptDelayMs,
          sleepFn,
          nowMsFn,
          randomFn,
          signal: options.signal,
        });
        attempts.push(record);
        executedRequestsByProvider[target.provider] =
          (executedRequestsByProvider[target.provider] ?? 0) + executedRequestsCount;
        const finishedNow = nowMsFn();
        lastAnyAttemptEndMs.value = finishedNow;
        if (executedRequestsCount > 0) {
          lastCompletedAtByProvider[target.provider] = finishedNow;
        }

        if (options.signal?.aborted) {
          break;
        }
      }
    }
  }

  return {
    schemaVersion: BENCHMARK_CSV_SCHEMA_VERSION,
    benchmarkId,
    mode: options.mode,
    isMock: isMockRun,
    executed: true,
    blockedReason: null,
    startedAt,
    finishedAt: new Date().toISOString(),
    estimate,
    configSnapshot,
    providerSummaries: createProviderSummaries(
      config.targets,
      attempts,
      executedRequestsByProvider
    ),
    attempts,
  };
}

