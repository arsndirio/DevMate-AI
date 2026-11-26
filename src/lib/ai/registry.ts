/**
 * src/lib/ai/registry.ts
 * Registry dan factory untuk penyedia layanan AI (Gemini & Groq) — SERVER ONLY.
 * Memastikan routing provider yang tervalidasi, normalisasi output, serta pemeriksaan status konfigurasi.
 */

import type { AIProviderId, ProviderAvailabilityMap } from "@/types/chat";
import type { ChatMessageInput, AnalysisSettingsInput } from "@/validations/chat";
import { GeminiServiceError } from "@/lib/gemini/client";
import { GroqServiceError, type GroqErrorCode } from "@/lib/groq/client";
import { redactSecrets } from "@/lib/security/sanitize";
import {
  DEFAULT_AI_PROVIDER,
  DEFAULT_GROQ_MODEL_ID,
  isModelSupportedByProvider,
} from "./model-catalog";
import { RequestCancelledError, throwIfRequestCancelled } from "./cancellation";
import type {
  AIProvider,
  AIProviderResponseTelemetry,
  DispatchChatResult,
} from "./types";
import { GeminiProvider } from "./providers/gemini-provider";
import { GroqProvider } from "./providers/groq-provider";

const geminiProviderInstance = new GeminiProvider();
const groqProviderInstance = new GroqProvider();

const PROVIDER_REGISTRY: Readonly<Record<AIProviderId, AIProvider>> = {
  gemini: geminiProviderInstance,
  groq: groqProviderInstance,
};

const GROQ_FALLBACK_REASON_HINTS: Readonly<Record<GroqErrorCode, string>> = {
  GROQ_CONFIG_ERROR: "layanan cadangan belum terkonfigurasi",
  GROQ_AUTH_ERROR: "kredensial layanan cadangan tidak valid",
  GROQ_MODEL_NOT_FOUND: "model cadangan tidak tersedia",
  GROQ_RATE_LIMIT: "batas permintaan layanan cadangan sedang penuh",
  GROQ_TIMEOUT: "batas waktu tunggu layanan cadangan terlampaui",
  GROQ_EMPTY_RESPONSE: "layanan cadangan tidak menghasilkan jawaban valid",
  GROQ_PROVIDER_ERROR: "layanan cadangan mengalami gangguan",
};

/**
 * Mengambil instance AIProvider berdasarkan ID provider yang telah divalidasi.
 */
export function getAIProvider(providerId: AIProviderId): AIProvider {
  return PROVIDER_REGISTRY[providerId];
}

/**
 * Mengembalikan peta ketersediaan konfigurasi API key untuk setiap provider di server
 * tanpa pernah mengekspos nilai API key itu sendiri.
 */
export function getProviderAvailabilityMap(): ProviderAvailabilityMap {
  return {
    gemini: PROVIDER_REGISTRY.gemini.isConfigured(),
    groq: PROVIDER_REGISTRY.groq.isConfigured(),
  };
}

/**
 * Menentukan apakah error dari Gemini memenuhi allowlist untuk fallback otomatis ke Qwen (Groq).
 * Mengizinkan hanya: rate limit / quota exhausted (`GEMINI_RATE_LIMIT`), timeout (`GEMINI_TIMEOUT`),
 * overload/unavailable terverifikasi (`503`), atau config error (`GEMINI_CONFIG_ERROR`).
 * Menolak: auth error, validation error, safety block / empty response, model not found, dan pembatalan.
 */
export function isCrossProviderFallbackAllowed(error: unknown): error is GeminiServiceError {
  if (!(error instanceof GeminiServiceError)) {
    return false;
  }

  if (error.statusCode === 400 || error.diagnostics?.upstreamStatus === 400) {
    return false;
  }

  if (
    error.code === "GEMINI_RATE_LIMIT" ||
    error.code === "GEMINI_TIMEOUT" ||
    error.code === "GEMINI_CONFIG_ERROR"
  ) {
    return true;
  }

  if (error.code === "GEMINI_PROVIDER_ERROR") {
    return (
      error.statusCode === 503 ||
      error.diagnostics?.upstreamStatus === 503 ||
      error.diagnostics?.isTransientOverload === true
    );
  }

  return false;
}

function buildCombinedFallbackFailureError(fallbackError: unknown): GroqServiceError {
  const knownSecrets = [process.env.GEMINI_API_KEY, process.env.GROQ_API_KEY];

  if (fallbackError instanceof GroqServiceError) {
    const reasonHint = GROQ_FALLBACK_REASON_HINTS[fallbackError.code] ?? "gangguan layanan cadangan";
    const safeMessage = redactSecrets(
      `Layanan utama Gemini sedang mengalami gangguan dan penyedia cadangan Qwen (Groq) juga gagal memproses permintaan (${reasonHint}). Silakan coba kembali beberapa saat lagi.`,
      knownSecrets
    );
    return new GroqServiceError(
      fallbackError.code,
      safeMessage,
      fallbackError.statusCode,
      fallbackError.rateLimitInfo,
      fallbackError.diagnostics
    );
  }

  return new GroqServiceError(
    "GROQ_PROVIDER_ERROR",
    "Layanan utama Gemini sedang mengalami gangguan dan penyedia cadangan Qwen (Groq) juga gagal merespons. Silakan coba kembali beberapa saat lagi.",
    502
  );
}

export interface DispatchChatParams {
  messages: ReadonlyArray<ChatMessageInput>;
  settings?: AnalysisSettingsInput | undefined;
  provider?: AIProviderId | undefined;
  model?: string | undefined;
  timeoutMs?: number | undefined;
  enableFallback?: boolean | undefined;
  signal?: AbortSignal | undefined;
  onTelemetry?: ((telemetry: AIProviderResponseTelemetry) => void) | undefined;
}

/**
 * Menjalankan permintaan chat dengan Gemini 4 Hydrogen sebagai primary provider dan
 * Qwen 3.8 27B (Groq) sebagai automatic fallback terkontrol sesuai allowlist error.
 * Pemilihan manual provider `groq` atau mode pinned benchmark (`enableFallback: false`)
 * tetap dieksekusi langsung tanpa fallback lintas provider.
 */
export async function dispatchChatGeneration(
  params: DispatchChatParams
): Promise<DispatchChatResult> {
  throwIfRequestCancelled(params.signal);

  const effectiveProviderId: AIProviderId =
    params.provider ?? params.settings?.provider ?? DEFAULT_AI_PROVIDER;
  const effectiveModel = params.model ?? params.settings?.model;

  if (effectiveModel && !isModelSupportedByProvider(effectiveProviderId, effectiveModel)) {
    if (effectiveProviderId === "groq") {
      throw new GroqServiceError(
        "GROQ_MODEL_NOT_FOUND",
        "Model yang dipilih tidak terdaftar untuk provider Groq.",
        503
      );
    }

    throw new GeminiServiceError(
      "GEMINI_MODEL_NOT_FOUND",
      "Model yang dipilih tidak terdaftar untuk provider Gemini.",
      503
    );
  }

  // Pemilihan manual Groq atau mode terpin (enableFallback === false): eksekusi tunggal tanpa cross-provider fallback
  if (effectiveProviderId === "groq" || params.enableFallback === false) {
    const provider = getAIProvider(effectiveProviderId);
    const result = await provider.generateReply({
      messages: params.messages,
      settings: params.settings,
      model: effectiveModel,
      timeoutMs: params.timeoutMs,
      enableFallback: params.enableFallback,
      signal: params.signal,
      ...(params.onTelemetry !== undefined ? { onTelemetry: params.onTelemetry } : {}),
    });

    return {
      ...result,
      fallbackUsed: false,
      primaryErrorCode: null,
    };
  }

  // Jalur Primary: Gemini -> Automatic Fallback ke Qwen 3.8 27B (Groq)
  const geminiProvider = getAIProvider("gemini");
  const groqProvider = getAIProvider("groq");
  let primaryError: GeminiServiceError;

  try {
    const geminiResult = await geminiProvider.generateReply({
      messages: params.messages,
      settings: params.settings,
      model: effectiveModel,
      timeoutMs: params.timeoutMs,
      enableFallback: params.enableFallback,
      signal: params.signal,
      ...(params.onTelemetry !== undefined ? { onTelemetry: params.onTelemetry } : {}),
    });

    return {
      ...geminiResult,
      fallbackUsed: false,
      primaryErrorCode: null,
    };
  } catch (error: unknown) {
    if (error instanceof RequestCancelledError || params.signal?.aborted) {
      throw error instanceof RequestCancelledError ? error : new RequestCancelledError();
    }

    if (!isCrossProviderFallbackAllowed(error)) {
      throw error;
    }

    primaryError = error;
  }

  throwIfRequestCancelled(params.signal);

  if (!groqProvider.isConfigured()) {
    throw primaryError;
  }

  try {
    const fallbackResult = await groqProvider.generateReply({
      messages: params.messages,
      settings: params.settings,
      model: DEFAULT_GROQ_MODEL_ID,
      timeoutMs: params.timeoutMs,
      signal: params.signal,
      ...(params.onTelemetry !== undefined ? { onTelemetry: params.onTelemetry } : {}),
    });

    return {
      ...fallbackResult,
      fallbackUsed: true,
      primaryErrorCode: primaryError.code,
    };
  } catch (fallbackError: unknown) {
    if (fallbackError instanceof RequestCancelledError || params.signal?.aborted) {
      throw fallbackError instanceof RequestCancelledError
        ? fallbackError
        : new RequestCancelledError();
    }

    throw buildCombinedFallbackFailureError(fallbackError);
  }
}

