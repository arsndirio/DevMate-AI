/**
 * src/lib/gemini/client.ts
 * Service komunikasi Google Gemini API — SERVER ONLY.
 * Mengelola konfigurasi API key di server, konversi pesan, pemanggilan @google/genai,
 * pembatasan waktu tunggu (timeout), dan pemetaan error yang aman.
 */

import dns from "node:dns";
import { GoogleGenAI, ThinkingLevel, type Content } from "@google/genai";
import type { ChatMessageInput, AnalysisSettingsInput } from "@/validations/chat";
import type {
  AIProviderResponseTelemetry,
  AIProviderTokenUsage,
  AIProviderTruncationTelemetry,
} from "@/lib/ai/types";
import { buildSystemInstruction } from "@/lib/ai/prompts";
import { finalizeTruncatedReplyWithMetadata } from "@/lib/ai/output-utils";
import { buildGeminiTokenUsage, toTruncationTelemetry } from "@/lib/ai/token-usage";
import { isModelSupportedByProvider } from "@/lib/ai/model-catalog";
import { redactSecrets } from "@/lib/security/sanitize";
import {
  extractRetryAfterDiagnostics,
  extractValidHttpStatus,
  isQuotaExhaustedMessage,
  sanitizeUpstreamErrorMessage,
  sanitizeUpstreamIdentifier,
  type AIProviderErrorDiagnostics,
  type AIProviderRateLimitCategory,
} from "@/lib/ai/error-diagnostics";
import {
  RequestCancelledError,
  createLinkedAbortController,
  isAbortError,
  throwIfRequestCancelled,
} from "@/lib/ai/cancellation";

// Prioritaskan resolusi DNS IPv4 agar koneksi ke Google API di Windows tidak tertahan timeout IPv6
dns.setDefaultResultOrder("ipv4first");

export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";
export const DEFAULT_GEMINI_THINKING_LEVEL = ThinkingLevel.MEDIUM;
export const FALLBACK_GEMINI_MODELS: ReadonlyArray<string> = [
  "gemini-4-hydrogen",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
];
export const GEMINI_TIMEOUT_MS = 30_000;
export const MAX_OUTPUT_TOKENS = 4096;

const PLACEHOLDER_KEYS = new Set([
  "your-gemini-api-key-here",
  "your_api_key_here",
  "insert-api-key-here",
  "changeme",
]);

const SAFE_MODEL_NAME_REGEX = /^[a-zA-Z0-9._-]+$/;

const GEMINI_SAFETY_FINISH_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
]);

export type GeminiErrorCode =
  | "GEMINI_CONFIG_ERROR"
  | "GEMINI_AUTH_ERROR"
  | "GEMINI_MODEL_NOT_FOUND"
  | "GEMINI_RATE_LIMIT"
  | "GEMINI_TIMEOUT"
  | "GEMINI_EMPTY_RESPONSE"
  | "GEMINI_PROVIDER_ERROR";

export type GeminiErrorDiagnostics = AIProviderErrorDiagnostics;

export class GeminiServiceError extends Error {
  public readonly code: GeminiErrorCode;
  public readonly statusCode: number;
  public readonly diagnostics?: GeminiErrorDiagnostics | undefined;

  constructor(
    code: GeminiErrorCode,
    message: string,
    statusCode: number,
    diagnostics?: GeminiErrorDiagnostics
  ) {
    super(message);
    this.name = "GeminiServiceError";
    this.code = code;
    this.statusCode = statusCode;
    if (diagnostics !== undefined) {
      this.diagnostics = diagnostics;
    }
  }
}

export interface GeminiConfig {
  apiKey: string;
  model: string;
}

/**
 * Memeriksa apakah model termasuk generasi Gemini 4 yang memakai `thinkingLevel`
 * dan tidak memakai parameter sampling `temperature`.
 */
export function isGemini4Model(model: string): boolean {
  return model.startsWith("gemini-4-");
}

/**
 * Memeriksa apakah GEMINI_API_KEY sudah dikonfigurasi di server tanpa melempar error.
 */
export function isGeminiConfigured(): boolean {
  const rawApiKey = process.env.GEMINI_API_KEY?.trim();
  if (!rawApiKey || PLACEHOLDER_KEYS.has(rawApiKey.toLowerCase())) {
    return false;
  }
  return true;
}

/**
 * Membaca dan memvalidasi konfigurasi Gemini dari environment variables server.
 * Baik `requestedModel` maupun `GEMINI_MODEL` dari env wajib lolos validasi allowlist model Gemini.
 */
export function getGeminiConfig(requestedModel?: string): GeminiConfig {
  const rawApiKey = process.env.GEMINI_API_KEY?.trim();

  if (!rawApiKey || PLACEHOLDER_KEYS.has(rawApiKey.toLowerCase())) {
    throw new GeminiServiceError(
      "GEMINI_CONFIG_ERROR",
      "Layanan AI belum dikonfigurasi. Pastikan GEMINI_API_KEY telah diisi pada file .env.local di server.",
      503
    );
  }

  if (requestedModel !== undefined) {
    const normalizedRequested = requestedModel.trim();
    if (
      !normalizedRequested ||
      !SAFE_MODEL_NAME_REGEX.test(normalizedRequested) ||
      !isModelSupportedByProvider("gemini", normalizedRequested)
    ) {
      throw new GeminiServiceError(
        "GEMINI_MODEL_NOT_FOUND",
        "Model Gemini yang dipilih tidak terdaftar atau tidak didukung.",
        503
      );
    }

    return {
      apiKey: rawApiKey,
      model: normalizedRequested,
    };
  }

  const rawModel = process.env.GEMINI_MODEL?.trim();
  const model = rawModel && rawModel.length > 0 ? rawModel : DEFAULT_GEMINI_MODEL;

  if (!SAFE_MODEL_NAME_REGEX.test(model)) {
    throw new GeminiServiceError(
      "GEMINI_CONFIG_ERROR",
      `Konfigurasi nama model GEMINI_MODEL tidak valid. Gunakan misalnya ${DEFAULT_GEMINI_MODEL}.`,
      503
    );
  }

  if (!isModelSupportedByProvider("gemini", model)) {
    throw new GeminiServiceError(
      "GEMINI_CONFIG_ERROR",
      `Konfigurasi nama model GEMINI_MODEL (${model}) tidak didukung atau sudah tidak direkomendasikan. Gunakan ${DEFAULT_GEMINI_MODEL} pada file .env.local.`,
      503
    );
  }

  return {
    apiKey: rawApiKey,
    model,
  };
}

/**
 * Mengonversi daftar pesan aplikasi (user / assistant) menjadi format Content[] Gemini (user / model).
 */
export function formatMessagesForGemini(messages: ReadonlyArray<ChatMessageInput>): Content[] {
  return messages.map((msg) => ({
    role: msg.role === "assistant" ? "model" : "user",
    parts: [{ text: msg.content }],
  }));
}

export interface GenerateChatReplyParams {
  messages: ReadonlyArray<ChatMessageInput>;
  settings?: AnalysisSettingsInput | undefined;
  model?: string | undefined;
  timeoutMs?: number | undefined;
  enableFallback?: boolean | undefined;
  signal?: AbortSignal | undefined;
  onTelemetry?: ((telemetry: AIProviderResponseTelemetry) => void) | undefined;
}

export interface GenerateChatReplyResult {
  reply: string;
  model: string;
}

export interface GeminiResponseCandidateLike {
  finishReason?: string | undefined;
}

export interface GeminiPromptFeedbackLike {
  blockReason?: string | undefined;
}

export interface GeminiUsageMetadataLike {
  promptTokenCount?: number | undefined;
  candidatesTokenCount?: number | undefined;
  thoughtsTokenCount?: number | undefined;
  totalTokenCount?: number | undefined;
}

export interface GeminiModelsResponseLike {
  text?: string | undefined;
  candidates?: ReadonlyArray<GeminiResponseCandidateLike> | undefined;
  promptFeedback?: GeminiPromptFeedbackLike | undefined;
  modelVersion?: string | undefined;
  usageMetadata?: GeminiUsageMetadataLike | undefined;
}

export interface GeminiModelsLike {
  generateContent: (params: {
    model: string;
    contents: Content[];
    config?: {
      systemInstruction?: string;
      maxOutputTokens?: number;
      temperature?: number;
      thinkingConfig?: {
        thinkingLevel?: ThinkingLevel;
      };
      abortSignal?: AbortSignal;
    };
  }) => Promise<GeminiModelsResponseLike>;
}

function buildGeminiRequestConfig(params: {
  model: string;
  systemInstruction: string;
  abortSignal: AbortSignal;
}): NonNullable<Parameters<GeminiModelsLike["generateContent"]>[0]["config"]> {
  const baseConfig = {
    systemInstruction: params.systemInstruction,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    abortSignal: params.abortSignal,
  };

  if (isGemini4Model(params.model)) {
    return {
      ...baseConfig,
      thinkingConfig: {
        thinkingLevel: DEFAULT_GEMINI_THINKING_LEVEL,
      },
    };
  }

  return {
    ...baseConfig,
    temperature: 0.3,
  };
}

export function extractGeminiTokenUsage(
  usage: GeminiUsageMetadataLike | null | undefined
): AIProviderTokenUsage | undefined {
  return buildGeminiTokenUsage(usage);
}

/**
 * Mengirim percakapan ke Google Gemini API dan mengembalikan teks jawaban yang telah divalidasi.
 * Mendukung fallback otomatis ke model cadangan apabila model utama mengalami lonjakan beban (503) atau tidak tersedia (404),
 * kecuali bila `enableFallback: false` (mode model-pinned).
 */
export async function generateChatReply(
  params: GenerateChatReplyParams,
  customModelsClient?: GeminiModelsLike
): Promise<GenerateChatReplyResult> {
  throwIfRequestCancelled(params.signal);

  const { apiKey, model } = getGeminiConfig(params.model);
  const timeoutMs = params.timeoutMs ?? GEMINI_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new GeminiServiceError(
      "GEMINI_TIMEOUT",
      "Permintaan ke layanan AI melebihi batas waktu tunggu.",
      504
    );
  }

  const shouldFallback = params.enableFallback ?? !customModelsClient;

  const modelsClient: GeminiModelsLike =
    customModelsClient ?? new GoogleGenAI({ apiKey }).models;

  const contents = formatMessagesForGemini(params.messages);
  const latestUserMessage = params.messages[params.messages.length - 1]?.content;
  const systemInstruction = buildSystemInstruction(params.settings, latestUserMessage);

  const candidateModels = shouldFallback
    ? Array.from(new Set([model, ...FALLBACK_GEMINI_MODELS]))
    : [model];

  const globalDeadline = Date.now() + timeoutMs;
  let lastError: GeminiServiceError | undefined;

  for (let i = 0; i < candidateModels.length; i++) {
    throwIfRequestCancelled(params.signal);

    const candidateModel = candidateModels[i] ?? model;
    const isLastCandidate = i === candidateModels.length - 1;

    // 1. Periksa sisa budget waktu global sebelum memulai percobaan
    const remainingBudgetMs = globalDeadline - Date.now();
    if (remainingBudgetMs <= 0) {
      throw new GeminiServiceError(
        "GEMINI_TIMEOUT",
        "Permintaan ke layanan AI melebihi batas waktu tunggu. Silakan coba lagi dengan pertanyaan yang lebih ringkas.",
        504,
        lastError?.diagnostics ?? { isTransientOverload: false }
      );
    }

    // 2. Alokasikan timeout percobaan dari sisa budget global:
    //    - Model cadangan non-terakhir: maksimal 12 detik atau sisa budget yang ada.
    //    - Model terakhir atau fallback nonaktif: gunakan seluruh sisa budget global.
    const attemptTimeoutMs =
      shouldFallback && !isLastCandidate
        ? Math.min(remainingBudgetMs, 12_000)
        : remainingBudgetMs;

    const linked = createLinkedAbortController(attemptTimeoutMs, params.signal);

    try {
      const response = await modelsClient.generateContent({
        model: candidateModel,
        contents,
        config: buildGeminiRequestConfig({
          model: candidateModel,
          systemInstruction,
          abortSignal: linked.signal,
        }),
      });

      throwIfRequestCancelled(params.signal);

      const primaryCandidate = response?.candidates?.[0];
      const finishReason =
        typeof primaryCandidate?.finishReason === "string"
          ? primaryCandidate.finishReason
          : undefined;
      const upstreamModel =
        typeof response?.modelVersion === "string" && response.modelVersion.trim().length > 0
          ? response.modelVersion.trim()
          : undefined;
      const tokenUsage = extractGeminiTokenUsage(response?.usageMetadata);
      const isTruncated = finishReason === "MAX_TOKENS";

      const emitTelemetry = (truncationTelemetry?: AIProviderTruncationTelemetry) => {
        params.onTelemetry?.({
          provider: "gemini",
          requestedModel: model,
          executedModel: candidateModel,
          ...(upstreamModel !== undefined ? { upstreamModel } : {}),
          ...(finishReason !== undefined ? { finishReason } : {}),
          truncated: isTruncated,
          ...(tokenUsage !== undefined ? { tokenUsage } : {}),
          ...(truncationTelemetry !== undefined ? { truncationTelemetry } : {}),
        });
      };

      const promptBlockReason =
        typeof response?.promptFeedback?.blockReason === "string"
          ? response.promptFeedback.blockReason.trim()
          : undefined;

      const isPromptBlocked = Boolean(
        promptBlockReason && !promptBlockReason.endsWith("_UNSPECIFIED")
      );
      const isCandidateSafetyBlocked = Boolean(
        finishReason && GEMINI_SAFETY_FINISH_REASONS.has(finishReason)
      );

      if (isPromptBlocked || isCandidateSafetyBlocked) {
        emitTelemetry();
        throw new GeminiServiceError(
          "GEMINI_EMPTY_RESPONSE",
          "Permintaan atau respons dihentikan oleh filter keamanan layanan Gemini AI. Silakan sesuaikan kembali pertanyaan Anda.",
          502
        );
      }

      const replyText = typeof response?.text === "string" ? response.text.trim() : "";

      if (!replyText) {
        emitTelemetry();
        if (isTruncated) {
          throw new GeminiServiceError(
            "GEMINI_EMPTY_RESPONSE",
            "Respons model Gemini melebihi batas panjang token sebelum menghasilkan jawaban akhir. Silakan buat pertanyaan lebih ringkas atau bertahap.",
            502
          );
        }

        throw new GeminiServiceError(
          "GEMINI_EMPTY_RESPONSE",
          "Model AI tidak menghasilkan jawaban untuk permintaan ini. Silakan perjelas pertanyaan Anda dan coba kembali.",
          502
        );
      }

      const secretCandidates = [apiKey, process.env.GEMINI_API_KEY, process.env.GROQ_API_KEY];
      const redactedRawReply = redactSecrets(replyText, secretCandidates);

      if (isTruncated) {
        const finalized = finalizeTruncatedReplyWithMetadata(redactedRawReply);
        emitTelemetry(toTruncationTelemetry(finalized));
        return {
          reply: redactSecrets(finalized.reply, secretCandidates),
          model: candidateModel,
        };
      }

      emitTelemetry();
      return {
        reply: redactedRawReply,
        model: candidateModel,
      };
    } catch (error: unknown) {
      if (
        error instanceof RequestCancelledError ||
        params.signal?.aborted ||
        linked.cancelledByCaller()
      ) {
        throw error instanceof RequestCancelledError ? error : new RequestCancelledError();
      }

      const secretCandidates = [apiKey, process.env.GEMINI_API_KEY, process.env.GROQ_API_KEY];
      let mappedError: GeminiServiceError;

      if (error instanceof GeminiServiceError) {
        mappedError = error;
      } else if (linked.timedOut() || linked.signal.aborted || isAbortError(error)) {
        mappedError = new GeminiServiceError(
          "GEMINI_TIMEOUT",
          "Permintaan ke layanan AI melebihi batas waktu tunggu. Silakan coba lagi dengan pertanyaan yang lebih ringkas.",
          504,
          extractGeminiErrorDiagnostics(error, secretCandidates)
        );
      } else {
        mappedError = mapProviderError(error, candidateModel, secretCandidates);
      }

      lastError = mappedError;

      // 3. Evaluasi apakah percobaan berikutnya diizinkan:
      //    - Bukan kandidat terakhir
      //    - Sisa waktu global masih memadai (minimal 500 ms)
      //    - Error termasuk kategori sementara (overload 503, model tidak ditemukan 404, atau timeout)
      const remainingForNext = globalDeadline - Date.now();
      const canRetryWithNextModel =
        !isLastCandidate &&
        remainingForNext >= 500 &&
        (mappedError.code === "GEMINI_MODEL_NOT_FOUND" ||
          mappedError.code === "GEMINI_TIMEOUT" ||
          isTransientModelOverload(error));

      if (!canRetryWithNextModel) {
        if (
          remainingForNext <= 0 &&
          (mappedError.code === "GEMINI_TIMEOUT" || isTransientModelOverload(error))
        ) {
          throw new GeminiServiceError(
            "GEMINI_TIMEOUT",
            "Permintaan ke layanan AI melebihi batas waktu tunggu. Silakan coba lagi dengan pertanyaan yang lebih ringkas.",
            504,
            mappedError.diagnostics ?? { isTransientOverload: isTransientModelOverload(error) }
          );
        }
        throw mappedError;
      }
    } finally {
      linked.cleanup();
    }
  }

  throw (
    lastError ??
    new GeminiServiceError(
      "GEMINI_PROVIDER_ERROR",
      "Terjadi gangguan saat menghubungi layanan AI. Silakan coba kembali beberapa saat lagi.",
      502
    )
  );
}

function isTransientModelOverload(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const status = extractValidHttpStatus(error);
  const msg =
    "message" in error && typeof error.message === "string" ? error.message.toLowerCase() : "";
  return (
    status === 503 ||
    msg.includes("high demand") ||
    msg.includes("unavailable") ||
    msg.includes("overloaded")
  );
}

function extractGeminiUpstreamCode(
  error: unknown,
  rawMessage: string,
  extraSecrets: ReadonlyArray<string | undefined> = []
): string | undefined {
  if (error && typeof error === "object" && "code" in error) {
    const directCode = sanitizeUpstreamIdentifier(error.code, extraSecrets);
    if (directCode) {
      return directCode;
    }
  }

  const jsonStatusMatch = /"status"\s*:\s*"([A-Z0-9_]+)"/.exec(rawMessage);
  if (jsonStatusMatch?.[1]) {
    return sanitizeUpstreamIdentifier(jsonStatusMatch[1], extraSecrets);
  }

  return undefined;
}

/**
 * Mengklasifikasikan HTTP 429 Gemini sebagai `quota_exhausted` (kuota habis/billing/harian)
 * atau limit sementara per menit (`rate_limit`/`token_limit`) agar rate limit sementara tidak salah ditolak.
 */
export function classifyGeminiRateLimitCategory(rawMessage: string): AIProviderRateLimitCategory {
  if (isQuotaExhaustedMessage(rawMessage)) {
    return "quota_exhausted";
  }

  if (/\b(?:tokens?\s+per\s+minute|tpm|token_limit)\b/i.test(rawMessage)) {
    return "token_limit";
  }

  return "rate_limit";
}

function isGeminiRateLimitSignal(status: number | undefined, lowerMessage: string): boolean {
  return (
    status === 429 ||
    lowerMessage.includes("resource_exhausted") ||
    lowerMessage.includes("quota") ||
    lowerMessage.includes("rate limit") ||
    lowerMessage.includes("too many requests") ||
    lowerMessage.includes("check your plan and billing")
  );
}

/**
 * Mengekstrak metadata diagnostik non-sensitif dari error Gemini (status HTTP jika ada,
 * kategori limit untuk HTTP 429, indikasi overload sementara, Retry-After bila tersedia,
 * serta pesan upstream ter-redaksi).
 */
export function extractGeminiErrorDiagnostics(
  error: unknown,
  extraSecrets: ReadonlyArray<string | undefined> = []
): GeminiErrorDiagnostics {
  const upstreamStatus = extractValidHttpStatus(error);
  const isTransientOverload = isTransientModelOverload(error);
  const retryAfter = extractRetryAfterDiagnostics(error, extraSecrets);
  const rawMessage =
    error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : undefined;
  const upstreamCode = extractGeminiUpstreamCode(error, rawMessage ?? "", extraSecrets);
  const sanitizedUpstreamMessage = sanitizeUpstreamErrorMessage(rawMessage, extraSecrets);
  const limitCategory = isGeminiRateLimitSignal(upstreamStatus, (rawMessage ?? "").toLowerCase())
    ? classifyGeminiRateLimitCategory(rawMessage ?? "")
    : undefined;

  return {
    ...(upstreamStatus !== undefined ? { upstreamStatus } : {}),
    isTransientOverload,
    ...(limitCategory !== undefined ? { limitCategory } : {}),
    ...(retryAfter.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: retryAfter.retryAfterSeconds }
      : {}),
    ...(retryAfter.retryAfterMs !== undefined ? { retryAfterMs: retryAfter.retryAfterMs } : {}),
    ...(retryAfter.retryAfterRaw !== undefined ? { retryAfterRaw: retryAfter.retryAfterRaw } : {}),
    ...(upstreamCode !== undefined ? { upstreamCode } : {}),
    ...(sanitizedUpstreamMessage !== undefined ? { sanitizedUpstreamMessage } : {}),
  };
}

/**
 * Memetakan error dari SDK @google/genai menjadi GeminiServiceError yang aman bagi pengguna
 * tanpa pernah membocorkan detail internal atau API key.
 */
function mapProviderError(
  error: unknown,
  model: string,
  extraSecrets: ReadonlyArray<string | undefined> = []
): GeminiServiceError {
  const status = extractValidHttpStatus(error);
  const diagnostics = extractGeminiErrorDiagnostics(error, extraSecrets);

  const rawMessage =
    error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message.toLowerCase()
      : "";

  if (
    status === 401 ||
    status === 403 ||
    rawMessage.includes("api_key_invalid") ||
    rawMessage.includes("api key not valid") ||
    rawMessage.includes("permission_denied") ||
    rawMessage.includes("unauthenticated")
  ) {
    return new GeminiServiceError(
      "GEMINI_AUTH_ERROR",
      "Kredensial GEMINI_API_KEY di server tidak valid atau tidak memiliki izin akses. Periksa kembali konfigurasi .env.local.",
      503,
      diagnostics
    );
  }

  if (
    status === 404 ||
    rawMessage.includes("not_found") ||
    rawMessage.includes("no longer available") ||
    rawMessage.includes("is not found")
  ) {
    return new GeminiServiceError(
      "GEMINI_MODEL_NOT_FOUND",
      `Model AI (${model}) yang dikonfigurasi tidak ditemukan atau sudah tidak tersedia di layanan Gemini. Periksa variabel GEMINI_MODEL pada file .env.local (gunakan misalnya ${DEFAULT_GEMINI_MODEL}).`,
      503,
      diagnostics
    );
  }

  if (
    status === 429 ||
    rawMessage.includes("resource_exhausted") ||
    rawMessage.includes("quota") ||
    rawMessage.includes("rate limit")
  ) {
    return new GeminiServiceError(
      "GEMINI_RATE_LIMIT",
      "Kuota atau batas permintaan ke layanan Gemini API sedang penuh. Silakan tunggu beberapa saat sebelum mencoba kembali.",
      429,
      diagnostics
    );
  }

  if (
    status === 408 ||
    status === 504 ||
    rawMessage.includes("deadline_exceeded") ||
    rawMessage.includes("deadline exceeded") ||
    rawMessage.includes("request timeout")
  ) {
    return new GeminiServiceError(
      "GEMINI_TIMEOUT",
      "Permintaan ke layanan AI melebihi batas waktu tunggu. Silakan coba lagi dengan pertanyaan yang lebih ringkas.",
      504,
      diagnostics
    );
  }

  if (isTransientModelOverload(error)) {
    return new GeminiServiceError(
      "GEMINI_PROVIDER_ERROR",
      "Server Google Gemini sedang mengalami lonjakan beban tinggi. Silakan coba kembali beberapa saat lagi.",
      503,
      diagnostics
    );
  }

  return new GeminiServiceError(
    "GEMINI_PROVIDER_ERROR",
    "Terjadi gangguan saat menghubungi layanan AI. Silakan coba kembali beberapa saat lagi.",
    502,
    diagnostics
  );
}

