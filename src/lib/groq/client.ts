/**
 * src/lib/groq/client.ts
 * Service komunikasi Groq API (model Qwen) — SERVER ONLY.
 * Mengelola konfigurasi GROQ_API_KEY di server, format pesan OpenAI-compatible,
 * pemanggilan endpoint resmi Groq, pembatasan waktu tunggu (timeout), dan pemetaan error yang aman.
 */

import dns from "node:dns";
import type { ChatMessageInput, AnalysisSettingsInput } from "@/validations/chat";
import type {
  AIProviderResponseTelemetry,
  AIProviderTokenUsage,
  AIProviderTruncationTelemetry,
} from "@/lib/ai/types";
import { buildSystemInstruction } from "@/lib/ai/prompts";
import { finalizeTruncatedReplyWithMetadata } from "@/lib/ai/output-utils";
import { buildGroqTokenUsage, toTruncationTelemetry } from "@/lib/ai/token-usage";
import { redactSecrets } from "@/lib/security/sanitize";
import {
  extractValidHttpStatus,
  parseRateLimitDurationMs,
  parseRetryAfterSeconds,
  readSafeHeaderFromSource,
  sanitizeUpstreamErrorMessage,
  sanitizeUpstreamIdentifier,
  type AIProviderErrorDiagnostics,
} from "@/lib/ai/error-diagnostics";
import {
  RequestCancelledError,
  createLinkedAbortController,
  isAbortError,
  throwIfRequestCancelled,
} from "@/lib/ai/cancellation";

// Prioritaskan resolusi DNS IPv4 agar koneksi ke API eksternal di Windows tidak tertahan timeout IPv6
dns.setDefaultResultOrder("ipv4first");

export const DEFAULT_GROQ_MODEL = "qwen/qwen3.8-27b";
export const SUPPORTED_GROQ_MODELS: ReadonlyArray<string> = [
  "qwen/qwen3.8-27b",
];
export const GROQ_API_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
export const GROQ_TIMEOUT_MS = 30_000;
export const MAX_GROQ_OUTPUT_TOKENS = 4096;

const PLACEHOLDER_KEYS = new Set([
  "your-groq-api-key-here",
  "your_groq_api_key_here",
  "your-api-key-here",
  "your_api_key_here",
  "insert-api-key-here",
  "changeme",
]);

const SAFE_GROQ_MODEL_REGEX = /^[a-zA-Z0-9._/-]+$/;

export type GroqErrorCode =
  | "GROQ_CONFIG_ERROR"
  | "GROQ_AUTH_ERROR"
  | "GROQ_MODEL_NOT_FOUND"
  | "GROQ_RATE_LIMIT"
  | "GROQ_TIMEOUT"
  | "GROQ_EMPTY_RESPONSE"
  | "GROQ_PROVIDER_ERROR";

export type GroqLimitCategory =
  | "rate_limit"
  | "token_limit"
  | "quota_exhausted"
  | "unknown";

export type GroqErrorDiagnostics = AIProviderErrorDiagnostics;
export { parseRateLimitDurationMs as parseGroqRateLimitDurationMs };

export interface GroqRateLimitInfo {
  readonly category: GroqLimitCategory;
  readonly retryAfterSeconds?: number | undefined;
  readonly retryAfterMs?: number | undefined;
  readonly retryAfterRaw?: string | undefined;
  readonly limitRequests?: string | undefined;
  readonly remainingRequests?: string | undefined;
  readonly resetRequests?: string | undefined;
  readonly resetRequestsMs?: number | undefined;
  readonly limitTokens?: string | undefined;
  readonly remainingTokens?: string | undefined;
  readonly resetTokens?: string | undefined;
  readonly resetTokensMs?: number | undefined;
  readonly upstreamType?: string | undefined;
  readonly upstreamCode?: string | undefined;
  readonly sanitizedUpstreamMessage?: string | undefined;
}

export class GroqServiceError extends Error {
  public readonly code: GroqErrorCode;
  public readonly statusCode: number;
  public readonly rateLimitInfo?: GroqRateLimitInfo | undefined;
  public readonly diagnostics?: GroqErrorDiagnostics | undefined;

  constructor(
    code: GroqErrorCode,
    message: string,
    statusCode: number,
    rateLimitInfo?: GroqRateLimitInfo,
    diagnostics?: GroqErrorDiagnostics
  ) {
    super(message);
    this.name = "GroqServiceError";
    this.code = code;
    this.statusCode = statusCode;
    if (rateLimitInfo !== undefined) {
      this.rateLimitInfo = rateLimitInfo;
    }
    if (diagnostics !== undefined) {
      this.diagnostics = diagnostics;
    }
  }
}

export interface GroqConfig {
  apiKey: string;
  model: string;
}

/**
 * Memeriksa apakah GROQ_API_KEY sudah dikonfigurasi di server tanpa melempar error.
 */
export function isGroqConfigured(): boolean {
  const rawApiKey = process.env.GROQ_API_KEY?.trim();
  if (!rawApiKey || PLACEHOLDER_KEYS.has(rawApiKey.toLowerCase())) {
    return false;
  }
  return true;
}

/**
 * Membaca dan memvalidasi konfigurasi Groq dari environment variables server.
 */
export function getGroqConfig(requestedModel?: string): GroqConfig {
  const rawApiKey = process.env.GROQ_API_KEY?.trim();

  if (!rawApiKey || PLACEHOLDER_KEYS.has(rawApiKey.toLowerCase())) {
    throw new GroqServiceError(
      "GROQ_CONFIG_ERROR",
      "Layanan Groq AI belum dikonfigurasi. Pastikan GROQ_API_KEY telah diisi pada file .env.local di server.",
      503
    );
  }

  const envModel = process.env.GROQ_MODEL?.trim();
  const candidateModel =
    requestedModel && requestedModel.trim().length > 0
      ? requestedModel.trim()
      : envModel && envModel.length > 0
        ? envModel
        : DEFAULT_GROQ_MODEL;

  if (!SAFE_GROQ_MODEL_REGEX.test(candidateModel)) {
    throw new GroqServiceError(
      "GROQ_CONFIG_ERROR",
      `Konfigurasi nama model Groq tidak valid. Gunakan ${DEFAULT_GROQ_MODEL}.`,
      503
    );
  }

  if (!SUPPORTED_GROQ_MODELS.includes(candidateModel)) {
    throw new GroqServiceError(
      "GROQ_CONFIG_ERROR",
      `Konfigurasi nama model Groq (${candidateModel}) belum didukung. Gunakan ${DEFAULT_GROQ_MODEL}.`,
      503
    );
  }

  return {
    apiKey: rawApiKey,
    model: candidateModel,
  };
}

export interface GroqChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * Mengonversi system instruction dan daftar pesan aplikasi menjadi format pesan Chat Completions Groq.
 */
export function formatMessagesForGroq(
  messages: ReadonlyArray<ChatMessageInput>,
  systemInstruction: string
): GroqChatMessage[] {
  return [
    {
      role: "system",
      content: systemInstruction,
    },
    ...messages.map((msg) => ({
      role: msg.role,
      content: msg.content,
    })),
  ];
}

/**
 * Membersihkan blok penalaran internal `<think>...</think>` yang berada di awal respons model Qwen
 * tanpa menghapus tag `<think>` yang muncul sebagai bagian valid dari contoh kode atau isi jawaban.
 * Jika respons diawali `<think>` yang belum tertutup (mis. terpotong batas token), seluruh blok
 * dibersihkan agar penalaran internal tidak bocor ke pengguna.
 */
export function stripThinkingBlocks(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return "";
  }

  const withoutLeadingClosed = trimmed.replace(/^(?:\s*<think>[\s\S]*?<\/think>)+\s*/i, "");

  if (/^\s*<think>(?![\s\S]*<\/think>)/i.test(withoutLeadingClosed)) {
    return "";
  }

  return withoutLeadingClosed.trim();
}

export interface GenerateGroqChatReplyParams {
  messages: ReadonlyArray<ChatMessageInput>;
  settings?: AnalysisSettingsInput | undefined;
  model?: string | undefined;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
  onTelemetry?: ((telemetry: AIProviderResponseTelemetry) => void) | undefined;
}

export interface GenerateGroqChatReplyResult {
  reply: string;
  model: string;
}

interface GroqTokenUsagePayload {
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  total_tokens?: number | null;
  completion_tokens_details?: {
    reasoning_tokens?: number | null;
  } | null;
}

interface GroqChatCompletionResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | null;
      reasoning?: string | null;
    };
  }>;
  usage?: GroqTokenUsagePayload | null;
  error?: {
    message?: string;
    type?: string;
    code?: string;
  };
}

export function extractGroqTokenUsage(
  usage: GroqTokenUsagePayload | null | undefined
): AIProviderTokenUsage | undefined {
  return buildGroqTokenUsage(usage);
}

/**
 * Mengirim percakapan ke Groq Chat Completions API dan mengembalikan teks jawaban yang telah divalidasi.
 */
export async function generateGroqChatReply(
  params: GenerateGroqChatReplyParams,
  customFetch?: typeof fetch
): Promise<GenerateGroqChatReplyResult> {
  throwIfRequestCancelled(params.signal);

  const { apiKey, model } = getGroqConfig(params.model);
  const timeoutMs = params.timeoutMs ?? GROQ_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new GroqServiceError(
      "GROQ_TIMEOUT",
      "Permintaan ke layanan Groq AI melebihi batas waktu tunggu. Silakan coba lagi dengan pertanyaan yang lebih ringkas.",
      504
    );
  }
  const fetchFn = customFetch ?? globalThis.fetch;

  const latestUserMessage = params.messages[params.messages.length - 1]?.content;
  const systemInstruction = buildSystemInstruction(params.settings, latestUserMessage);
  const groqMessages = formatMessagesForGroq(params.messages, systemInstruction);

  const linked = createLinkedAbortController(timeoutMs, params.signal);

  try {
    const response = await fetchFn(GROQ_API_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: groqMessages,
        temperature: 0.3,
        max_completion_tokens: MAX_GROQ_OUTPUT_TOKENS,
      }),
      signal: linked.signal,
    });

    throwIfRequestCancelled(params.signal);

    const data = (await response.json().catch(() => null)) as GroqChatCompletionResponse | null;

    throwIfRequestCancelled(params.signal);

    if (!response.ok) {
      const secretCandidates = [apiKey, process.env.GEMINI_API_KEY, process.env.GROQ_API_KEY];
      const upstreamMessage =
        data && typeof data.error?.message === "string" ? data.error.message : "";
      const upstreamType =
        data && typeof data.error?.type === "string" ? data.error.type : undefined;
      const upstreamCode =
        data && typeof data.error?.code === "string" ? data.error.code : undefined;
      const headers = extractGroqRateLimitHeaders(response, secretCandidates);
      throw mapGroqHttpError(
        response.status,
        upstreamMessage,
        model,
        {
          ...(upstreamType !== undefined ? { upstreamType } : {}),
          ...(upstreamCode !== undefined ? { upstreamCode } : {}),
          headers,
        },
        secretCandidates
      );
    }

    const primaryChoice = data?.choices?.[0];
    const finishReason =
      typeof primaryChoice?.finish_reason === "string" ? primaryChoice.finish_reason : undefined;
    const upstreamModel =
      typeof data?.model === "string" && data.model.trim().length > 0
        ? data.model.trim()
        : undefined;
    const tokenUsage = extractGroqTokenUsage(data?.usage);
    const isTruncated = finishReason === "length";

    const emitTelemetry = (truncationTelemetry?: AIProviderTruncationTelemetry) => {
      params.onTelemetry?.({
        provider: "groq",
        requestedModel: model,
        executedModel: model,
        ...(upstreamModel !== undefined ? { upstreamModel } : {}),
        ...(finishReason !== undefined ? { finishReason } : {}),
        truncated: isTruncated,
        ...(tokenUsage !== undefined ? { tokenUsage } : {}),
        ...(truncationTelemetry !== undefined ? { truncationTelemetry } : {}),
      });
    };

    if (finishReason === "content_filter") {
      emitTelemetry();
      throw new GroqServiceError(
        "GROQ_EMPTY_RESPONSE",
        "Permintaan atau respons dihentikan oleh filter keamanan layanan Groq AI. Silakan sesuaikan kembali pertanyaan Anda.",
        502
      );
    }

    const rawContent = primaryChoice?.message?.content;
    const cleanedReply = typeof rawContent === "string" ? stripThinkingBlocks(rawContent) : "";

    if (!cleanedReply) {
      emitTelemetry();
      if (isTruncated) {
        throw new GroqServiceError(
          "GROQ_EMPTY_RESPONSE",
          "Respons model Qwen (Groq) melebihi batas panjang token sebelum menghasilkan jawaban akhir. Silakan buat pertanyaan lebih ringkas atau bertahap.",
          502
        );
      }

      throw new GroqServiceError(
        "GROQ_EMPTY_RESPONSE",
        "Model Qwen (Groq) tidak menghasilkan jawaban untuk permintaan ini. Silakan perjelas pertanyaan Anda dan coba kembali.",
        502
      );
    }

    const resolvedModel =
      typeof data?.model === "string" && data.model.trim().length > 0 ? data.model : model;
    const secretCandidates = [apiKey, process.env.GEMINI_API_KEY, process.env.GROQ_API_KEY];
    const redactedRawReply = redactSecrets(cleanedReply, secretCandidates);

    if (isTruncated) {
      const finalized = finalizeTruncatedReplyWithMetadata(redactedRawReply);
      emitTelemetry(toTruncationTelemetry(finalized));
      return {
        reply: redactSecrets(finalized.reply, secretCandidates),
        model: resolvedModel,
      };
    }

    emitTelemetry();
    return {
      reply: redactedRawReply,
      model: resolvedModel,
    };
  } catch (error: unknown) {
    if (
      error instanceof RequestCancelledError ||
      params.signal?.aborted ||
      linked.cancelledByCaller()
    ) {
      throw error instanceof RequestCancelledError ? error : new RequestCancelledError();
    }

    if (error instanceof GroqServiceError) {
      throw error;
    }

    const secretCandidates = [apiKey, process.env.GEMINI_API_KEY, process.env.GROQ_API_KEY];
    const networkStatus = extractValidHttpStatus(error);
    const networkCode =
      error && typeof error === "object" && "code" in error
        ? sanitizeUpstreamIdentifier(error.code, secretCandidates)
        : undefined;
    const rawNetworkMessage =
      error && typeof error === "object" && "message" in error ? error.message : undefined;
    const sanitizedNetworkMessage = sanitizeUpstreamErrorMessage(
      rawNetworkMessage,
      secretCandidates
    );
    const nonHttpDiagnostics: GroqErrorDiagnostics = {
      ...(networkStatus !== undefined ? { upstreamStatus: networkStatus } : {}),
      isTransientOverload: false,
      ...(networkCode !== undefined ? { upstreamCode: networkCode } : {}),
      ...(sanitizedNetworkMessage !== undefined
        ? { sanitizedUpstreamMessage: sanitizedNetworkMessage }
        : {}),
    };

    if (linked.timedOut() || linked.signal.aborted || isAbortError(error)) {
      throw new GroqServiceError(
        "GROQ_TIMEOUT",
        "Permintaan ke layanan Groq AI melebihi batas waktu tunggu. Silakan coba lagi dengan pertanyaan yang lebih ringkas.",
        504,
        undefined,
        nonHttpDiagnostics
      );
    }

    throw new GroqServiceError(
      "GROQ_PROVIDER_ERROR",
      "Terjadi gangguan saat menghubungi layanan Groq AI. Silakan coba kembali beberapa saat lagi.",
      502,
      undefined,
      nonHttpDiagnostics
    );
  } finally {
    linked.cleanup();
  }
}

interface GroqRateLimitHeadersSnapshot {
  readonly retryAfterRaw?: string | undefined;
  readonly limitRequests?: string | undefined;
  readonly remainingRequests?: string | undefined;
  readonly resetRequests?: string | undefined;
  readonly limitTokens?: string | undefined;
  readonly remainingTokens?: string | undefined;
  readonly resetTokens?: string | undefined;
}

interface GroqHttpErrorMetadata {
  readonly upstreamType?: string | undefined;
  readonly upstreamCode?: string | undefined;
  readonly headers?: GroqRateLimitHeadersSnapshot | undefined;
}

/**
 * Mengekstrak dan menyanitasi header rate-limit Groq tanpa membaca header otentikasi.
 */
export function extractGroqRateLimitHeaders(
  response: Response,
  extraSecrets: ReadonlyArray<string | undefined> = []
): GroqRateLimitHeadersSnapshot {
  const retryAfterRaw = readSafeHeaderFromSource(response.headers, "retry-after", extraSecrets);
  const limitRequests = readSafeHeaderFromSource(
    response.headers,
    "x-ratelimit-limit-requests",
    extraSecrets
  );
  const remainingRequests = readSafeHeaderFromSource(
    response.headers,
    "x-ratelimit-remaining-requests",
    extraSecrets
  );
  const resetRequests = readSafeHeaderFromSource(
    response.headers,
    "x-ratelimit-reset-requests",
    extraSecrets
  );
  const limitTokens = readSafeHeaderFromSource(
    response.headers,
    "x-ratelimit-limit-tokens",
    extraSecrets
  );
  const remainingTokens = readSafeHeaderFromSource(
    response.headers,
    "x-ratelimit-remaining-tokens",
    extraSecrets
  );
  const resetTokens = readSafeHeaderFromSource(
    response.headers,
    "x-ratelimit-reset-tokens",
    extraSecrets
  );

  return {
    ...(retryAfterRaw !== undefined ? { retryAfterRaw } : {}),
    ...(limitRequests !== undefined ? { limitRequests } : {}),
    ...(remainingRequests !== undefined ? { remainingRequests } : {}),
    ...(resetRequests !== undefined ? { resetRequests } : {}),
    ...(limitTokens !== undefined ? { limitTokens } : {}),
    ...(remainingTokens !== undefined ? { remainingTokens } : {}),
    ...(resetTokens !== undefined ? { resetTokens } : {}),
  };
}

function classifyGroqLimitCategory(
  lowerMsg: string,
  upstreamType: string | undefined,
  upstreamCode: string | undefined,
  headers: GroqRateLimitHeadersSnapshot
): GroqLimitCategory {
  const lowerType = upstreamType?.toLowerCase() ?? "";
  const lowerCode = upstreamCode?.toLowerCase() ?? "";

  if (
    lowerCode.includes("insufficient_quota") ||
    lowerType.includes("insufficient_quota") ||
    lowerMsg.includes("insufficient_quota") ||
    lowerMsg.includes("insufficient quota") ||
    lowerMsg.includes("exceeded your current quota") ||
    lowerMsg.includes("quota exceeded") ||
    lowerMsg.includes("daily limit") ||
    lowerMsg.includes("requests per day") ||
    lowerMsg.includes("tokens per day") ||
    /\b(?:rpd|tpd)\b/.test(lowerMsg)
  ) {
    return "quota_exhausted";
  }

  if (
    lowerCode.includes("token") ||
    lowerType.includes("token") ||
    lowerMsg.includes("tokens per minute") ||
    lowerMsg.includes("token limit") ||
    /\btpm\b/.test(lowerMsg) ||
    headers.remainingTokens === "0"
  ) {
    return "token_limit";
  }

  if (
    lowerCode.includes("rate_limit") ||
    lowerType.includes("rate_limit") ||
    lowerMsg.includes("rate_limit") ||
    lowerMsg.includes("rate limit") ||
    lowerMsg.includes("requests per minute") ||
    /\brpm\b/.test(lowerMsg) ||
    headers.remainingRequests === "0"
  ) {
    return "rate_limit";
  }

  return "unknown";
}

function buildGroqRateLimitMessage(info: GroqRateLimitInfo): string {
  const baseByCategory: Record<GroqLimitCategory, string> = {
    quota_exhausted: "Kuota penggunaan Groq API telah habis atau mencapai batas harian.",
    token_limit: "Batas token per menit (TPM) layanan Groq API tercapai.",
    rate_limit: "Batas frekuensi permintaan (RPM) ke layanan Groq API tercapai.",
    unknown: "Kuota atau batas permintaan ke layanan Groq API sedang penuh.",
  };

  const baseMessage = baseByCategory[info.category];

  if (info.retryAfterSeconds !== undefined && info.retryAfterSeconds > 0) {
    return `${baseMessage} Silakan tunggu sekitar ${Math.ceil(info.retryAfterSeconds)} detik sebelum mencoba kembali.`;
  }

  if (info.category === "token_limit" && info.resetTokens) {
    return `${baseMessage} Estimasi reset token: ${info.resetTokens}. Silakan tunggu beberapa saat sebelum mencoba kembali.`;
  }

  if (info.category === "rate_limit" && info.resetRequests) {
    return `${baseMessage} Estimasi reset permintaan: ${info.resetRequests}. Silakan tunggu beberapa saat sebelum mencoba kembali.`;
  }

  return `${baseMessage} Silakan tunggu beberapa saat sebelum mencoba kembali.`;
}

function isGroqTransientOverload(status: number, lowerMsg: string): boolean {
  return (
    status === 503 ||
    lowerMsg.includes("overloaded") ||
    lowerMsg.includes("unavailable") ||
    lowerMsg.includes("high demand")
  );
}

function mapGroqHttpError(
  status: number,
  rawMessage: string,
  model: string,
  metadata?: GroqHttpErrorMetadata,
  extraSecrets: ReadonlyArray<string | undefined> = []
): GroqServiceError {
  const lowerMsg = rawMessage.toLowerCase();
  const headers = metadata?.headers ?? {};
  const upstreamType = sanitizeUpstreamIdentifier(metadata?.upstreamType, extraSecrets);
  const upstreamCode = sanitizeUpstreamIdentifier(metadata?.upstreamCode, extraSecrets);
  const retryAfterSeconds = parseRetryAfterSeconds(headers.retryAfterRaw);
  const retryAfterMs =
    retryAfterSeconds !== undefined ? Math.round(retryAfterSeconds * 1000) : undefined;
  const sanitizedUpstreamMessage = sanitizeUpstreamErrorMessage(rawMessage, extraSecrets);
  const baseDiagnostics: GroqErrorDiagnostics = {
    upstreamStatus: status,
    isTransientOverload: isGroqTransientOverload(status, lowerMsg),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(headers.retryAfterRaw !== undefined ? { retryAfterRaw: headers.retryAfterRaw } : {}),
    ...(upstreamType !== undefined ? { upstreamType } : {}),
    ...(upstreamCode !== undefined ? { upstreamCode } : {}),
    ...(sanitizedUpstreamMessage !== undefined ? { sanitizedUpstreamMessage } : {}),
  };

  if (
    status === 401 ||
    status === 403 ||
    lowerMsg.includes("invalid_api_key") ||
    lowerMsg.includes("invalid api key") ||
    lowerMsg.includes("unauthorized")
  ) {
    return new GroqServiceError(
      "GROQ_AUTH_ERROR",
      "Kredensial GROQ_API_KEY di server tidak valid atau tidak memiliki izin akses. Periksa kembali konfigurasi .env.local.",
      503,
      undefined,
      baseDiagnostics
    );
  }

  if (
    status === 404 ||
    lowerMsg.includes("model_not_found") ||
    lowerMsg.includes("does not exist") ||
    lowerMsg.includes("decommissioned")
  ) {
    return new GroqServiceError(
      "GROQ_MODEL_NOT_FOUND",
      `Model Qwen (${model}) yang dikonfigurasi tidak ditemukan atau sudah tidak tersedia di layanan Groq. Periksa variabel GROQ_MODEL pada file .env.local (gunakan misalnya ${DEFAULT_GROQ_MODEL}).`,
      503,
      undefined,
      baseDiagnostics
    );
  }

  if (
    status === 429 ||
    lowerMsg.includes("rate_limit") ||
    lowerMsg.includes("rate limit") ||
    lowerMsg.includes("quota")
  ) {
    const category = classifyGroqLimitCategory(lowerMsg, upstreamType, upstreamCode, headers);
    const resetRequestsMs = parseRateLimitDurationMs(headers.resetRequests);
    const resetTokensMs = parseRateLimitDurationMs(headers.resetTokens);

    const rateLimitInfo: GroqRateLimitInfo = {
      category,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      ...(headers.retryAfterRaw !== undefined ? { retryAfterRaw: headers.retryAfterRaw } : {}),
      ...(headers.limitRequests !== undefined ? { limitRequests: headers.limitRequests } : {}),
      ...(headers.remainingRequests !== undefined
        ? { remainingRequests: headers.remainingRequests }
        : {}),
      ...(headers.resetRequests !== undefined ? { resetRequests: headers.resetRequests } : {}),
      ...(resetRequestsMs !== undefined ? { resetRequestsMs } : {}),
      ...(headers.limitTokens !== undefined ? { limitTokens: headers.limitTokens } : {}),
      ...(headers.remainingTokens !== undefined
        ? { remainingTokens: headers.remainingTokens }
        : {}),
      ...(headers.resetTokens !== undefined ? { resetTokens: headers.resetTokens } : {}),
      ...(resetTokensMs !== undefined ? { resetTokensMs } : {}),
      ...(upstreamType !== undefined ? { upstreamType } : {}),
      ...(upstreamCode !== undefined ? { upstreamCode } : {}),
      ...(sanitizedUpstreamMessage !== undefined ? { sanitizedUpstreamMessage } : {}),
    };

    return new GroqServiceError(
      "GROQ_RATE_LIMIT",
      buildGroqRateLimitMessage(rateLimitInfo),
      429,
      rateLimitInfo,
      baseDiagnostics
    );
  }

  if (status === 408 || status === 504) {
    return new GroqServiceError(
      "GROQ_TIMEOUT",
      "Permintaan ke layanan Groq AI melebihi batas waktu tunggu. Silakan coba lagi dengan pertanyaan yang lebih ringkas.",
      504,
      undefined,
      baseDiagnostics
    );
  }

  if (baseDiagnostics.isTransientOverload) {
    return new GroqServiceError(
      "GROQ_PROVIDER_ERROR",
      "Server Groq AI sedang mengalami lonjakan beban tinggi. Silakan coba kembali beberapa saat lagi.",
      503,
      undefined,
      baseDiagnostics
    );
  }

  return new GroqServiceError(
    "GROQ_PROVIDER_ERROR",
    "Terjadi gangguan saat menghubungi layanan Groq AI. Silakan coba kembali beberapa saat lagi.",
    502,
    undefined,
    baseDiagnostics
  );
}

