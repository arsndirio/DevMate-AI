/**
 * src/lib/ai/error-diagnostics.ts
 * Utilitas diagnostik error dan redaksi metadata non-sensitif lintas provider (Gemini & Groq) — SERVER ONLY.
 * Menyediakan parser durasi rate-limit ke milidetik, parser Retry-After, ekstraksi HTTP status valid,
 * serta sanitasi teks pesan upstream tanpa pernah menyertakan API key, auth headers, atau payload prompt.
 */

import { redactSecrets } from "@/lib/security/sanitize";

export const SAFE_HEADER_VALUE_REGEX = /^[A-Za-z0-9._:, +-]{1,48}$/;
export const SAFE_UPSTREAM_IDENTIFIER_REGEX = /^[a-zA-Z0-9_.-]{1,64}$/;
export const DEFAULT_UPSTREAM_MESSAGE_MAX_LENGTH = 420;

export type AIProviderRateLimitCategory = "rate_limit" | "token_limit" | "quota_exhausted" | "unknown";

export interface AIProviderErrorDiagnostics {
  readonly upstreamStatus?: number | undefined;
  readonly isTransientOverload: boolean;
  readonly limitCategory?: AIProviderRateLimitCategory | undefined;
  readonly retryAfterSeconds?: number | undefined;
  readonly retryAfterMs?: number | undefined;
  readonly retryAfterRaw?: string | undefined;
  readonly upstreamType?: string | undefined;
  readonly upstreamCode?: string | undefined;
  readonly sanitizedUpstreamMessage?: string | undefined;
}

export interface RetryAfterDiagnostics {
  readonly retryAfterRaw?: string | undefined;
  readonly retryAfterSeconds?: number | undefined;
  readonly retryAfterMs?: number | undefined;
}

function collectRuntimeSecrets(
  extraSecrets: ReadonlyArray<string | undefined> = []
): ReadonlyArray<string | undefined> {
  return [process.env.GEMINI_API_KEY, process.env.GROQ_API_KEY, ...extraSecrets];
}

function normalizeControlCharsToSpace(input: string): string {
  let result = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      result += " ";
    } else if (code > 0x1f && (code < 0x7f || code > 0x9f)) {
      result += input[i];
    }
  }
  return result;
}

/**
 * Menyensor API key yang diketahui, pola key provider, token Bearer, header otentikasi,
 * dan parameter query sensitif dari teks diagnostik maupun laporan benchmark.
 */
export function redactAndSanitizeDiagnosticText(
  text: string,
  extraSecrets: ReadonlyArray<string | undefined> = []
): string {
  if (!text) {
    return "";
  }

  let cleaned = redactSecrets(text, collectRuntimeSecrets(extraSecrets));

  cleaned = cleaned.replace(
    /\bBearer\s+(?!\[REDACTED)[A-Za-z0-9._-]{6,}\b/gi,
    "Bearer [REDACTED_SECRET]"
  );
  cleaned = cleaned.replace(
    /\b(authorization|x-goog-api-key|x-api-key|api-key|cookie)\s*[:=]\s*(?:Bearer\s+)?(?!\[REDACTED)[^\s"',;}{]+/gi,
    "$1=[REDACTED_SECRET]"
  );
  cleaned = cleaned.replace(
    /([?&](?:key|api_key|apikey|token|access_token)=)[^&\s"'<>]+/gi,
    "$1[REDACTED_SECRET]"
  );

  return cleaned;
}

/**
 * Membersihkan pesan error mentah dari upstream untuk kebutuhan diagnostik non-sensitif
 * dengan panjang dibatasi dan redaksi secret/header penuh.
 */
export function sanitizeUpstreamErrorMessage(
  rawMessage: unknown,
  extraSecrets: ReadonlyArray<string | undefined> = [],
  maxLength: number = DEFAULT_UPSTREAM_MESSAGE_MAX_LENGTH
): string | undefined {
  if (typeof rawMessage !== "string") {
    return undefined;
  }

  const normalized = normalizeControlCharsToSpace(rawMessage);
  const redacted = redactAndSanitizeDiagnosticText(normalized, extraSecrets)
    .replace(/\s+/g, " ")
    .trim();

  if (!redacted) {
    return undefined;
  }

  if (maxLength >= 4 && redacted.length > maxLength) {
    return `${redacted.slice(0, maxLength - 3).trimEnd()}...`;
  }

  return redacted;
}

/**
 * Memvalidasi nilai header diagnostik (mis. Retry-After, x-ratelimit-*) terhadap karakter aman dan secret.
 */
export function sanitizeDiagnosticHeaderValue(
  raw: string | null | undefined,
  extraSecrets: ReadonlyArray<string | undefined> = []
): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }

  const trimmed = raw.trim();
  if (!trimmed || !SAFE_HEADER_VALUE_REGEX.test(trimmed)) {
    return undefined;
  }

  if (/^(?:gsk_|aiza|bearer\s)/i.test(trimmed)) {
    return undefined;
  }

  const redacted = redactAndSanitizeDiagnosticText(trimmed, extraSecrets);
  return redacted === trimmed ? trimmed : undefined;
}

/**
 * Memvalidasi identifier error singkat dari upstream (mis. rate_limit_exceeded, UNAVAILABLE, ECONNRESET).
 */
export function sanitizeUpstreamIdentifier(
  raw: unknown,
  extraSecrets: ReadonlyArray<string | undefined> = []
): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }

  const trimmed = raw.trim();
  if (!trimmed || !SAFE_UPSTREAM_IDENTIFIER_REGEX.test(trimmed)) {
    return undefined;
  }

  if (/^(?:gsk_|aiza)/i.test(trimmed)) {
    return undefined;
  }

  const redacted = redactAndSanitizeDiagnosticText(trimmed, extraSecrets);
  return redacted === trimmed ? trimmed : undefined;
}

const DURATION_UNIT_MULTIPLIER_MS: Readonly<Record<string, number>> = {
  h: 3_600_000,
  m: 60_000,
  s: 1_000,
  ms: 1,
};

/**
 * Mem-parse string durasi header rate-limit Groq/API (mis. "1ms", "32.28s", "2m52.8s", "1h2m3.5s")
 * ke angka milidetik bulat. Mengembalikan `undefined` untuk input kosong atau format tidak dikenal.
 */
export function parseRateLimitDurationMs(raw: string | null | undefined): number | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }

  const compact = raw.trim().replace(/\s+/g, "");
  if (!compact) {
    return undefined;
  }

  const tokenRegex = /(\d+(?:\.\d+)?)(ms|h|m|s)/gi;
  const seenUnits = new Set<string>();
  let totalMs = 0;
  let expectedIndex = 0;

  for (const match of compact.matchAll(tokenRegex)) {
    const matchIndex = match.index;
    const fullToken = match[0];
    const numStr = match[1];
    const rawUnit = match[2];

    if (
      matchIndex === undefined ||
      matchIndex !== expectedIndex ||
      !fullToken ||
      !numStr ||
      !rawUnit
    ) {
      return undefined;
    }

    const unit = rawUnit.toLowerCase();
    if (seenUnits.has(unit)) {
      return undefined;
    }
    seenUnits.add(unit);

    const numericValue = Number(numStr);
    const multiplier = DURATION_UNIT_MULTIPLIER_MS[unit];
    if (!Number.isFinite(numericValue) || numericValue < 0 || multiplier === undefined) {
      return undefined;
    }

    totalMs += numericValue * multiplier;
    expectedIndex += fullToken.length;
  }

  if (expectedIndex !== compact.length || seenUnits.size === 0) {
    return undefined;
  }

  const rounded = Math.round(totalMs);
  return Number.isFinite(rounded) && rounded >= 0 ? rounded : undefined;
}

/**
 * Mengurai saran waktu tunggu dari teks pesan error upstream
 * (mis. "Please try again in 21.84s." atau "Please retry in 14s").
 */
export function extractUpstreamWaitHintMs(rawMessage: string | null | undefined): number | undefined {
  if (typeof rawMessage !== "string" || !rawMessage.trim()) {
    return undefined;
  }

  const match =
    /\b(?:please\s+)?(?:try\s+again|retry)\s+in\s+([0-9]+(?:\.[0-9]+)?\s*(?:ms|h|m|s)(?:\s*[0-9]+(?:\.[0-9]+)?\s*(?:ms|h|m|s))*)\b/i.exec(
      rawMessage
    );
  if (!match?.[1]) {
    return undefined;
  }

  return parseRateLimitDurationMs(match[1]);
}

/**
 * Menentukan apakah pesan error 429 menandakan kuota habis permanen (`quota_exhausted`)
 * dan membedakannya secara tegas dari pembatasan sementara per menit (`RPM`/`TPM`/`OTPM`).
 */
export function isQuotaExhaustedMessage(rawMessage: string | null | undefined): boolean {
  if (typeof rawMessage !== "string" || !rawMessage.trim()) {
    return false;
  }

  const lowerMsg = rawMessage.toLowerCase();

  if (
    lowerMsg.includes("insufficient_quota") ||
    lowerMsg.includes("insufficient quota") ||
    lowerMsg.includes("quota_exhausted") ||
    lowerMsg.includes("exceeded your current quota") ||
    lowerMsg.includes("check your plan and billing details") ||
    lowerMsg.includes("check your plan and billing") ||
    lowerMsg.includes("daily limit") ||
    lowerMsg.includes("requests per day") ||
    lowerMsg.includes("tokens per day") ||
    /\b(?:rpd|tpd)\b/.test(lowerMsg)
  ) {
    return true;
  }

  // Jangan menganggap pesan per-menit (RPM/TPM/OTPM) sebagai kuota habis permanen
  const mentionsPerMinute =
    /\b(?:per\s*minute|rpm|tpm|otpm|output\s+tokens\s+per\s+minute)\b/i.test(rawMessage);
  if (!mentionsPerMinute && lowerMsg.includes("quota exceeded") && lowerMsg.includes("billing")) {
    return true;
  }

  return false;
}

/**
 * Mem-parse nilai header HTTP `Retry-After` (detik numerik atau tanggal HTTP) menjadi detik >= 0.
 */
export function parseRetryAfterSeconds(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }

  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }

  const parsedDateMs = Date.parse(raw);
  if (Number.isFinite(parsedDateMs)) {
    return Math.max(0, Math.ceil((parsedDateMs - Date.now()) / 1000));
  }

  return undefined;
}

/**
 * Membaca header tertentu secara aman dari Web `Headers` maupun object record polos (case-insensitive).
 */
export function readSafeHeaderFromSource(
  headersSource: unknown,
  headerName: string,
  extraSecrets: ReadonlyArray<string | undefined> = []
): string | undefined {
  if (!headersSource || typeof headersSource !== "object") {
    return undefined;
  }

  let rawValue: string | null | undefined;
  if ("get" in headersSource && typeof headersSource.get === "function") {
    const getterResult: unknown = (headersSource as { get: (name: string) => unknown }).get(
      headerName
    );
    if (typeof getterResult === "string") {
      rawValue = getterResult;
    }
  } else {
    const targetLower = headerName.toLowerCase();
    for (const [key, value] of Object.entries(headersSource as Record<string, unknown>)) {
      if (key.toLowerCase() === targetLower) {
        if (typeof value === "string") {
          rawValue = value;
        } else if (typeof value === "number" && Number.isFinite(value)) {
          rawValue = String(value);
        } else if (Array.isArray(value) && typeof value[0] === "string") {
          rawValue = value[0];
        }
        break;
      }
    }
  }

  return sanitizeDiagnosticHeaderValue(rawValue, extraSecrets);
}

/**
 * Mengekstrak informasi `Retry-After` ter-sanitasi dari header maupun properti error terkait.
 */
export function extractRetryAfterDiagnostics(
  source: unknown,
  extraSecrets: ReadonlyArray<string | undefined> = []
): RetryAfterDiagnostics {
  let retryAfterRaw: string | undefined;

  if (source && typeof source === "object") {
    if ("headers" in source) {
      retryAfterRaw = readSafeHeaderFromSource(source.headers, "retry-after", extraSecrets);
    }
    if (retryAfterRaw === undefined) {
      retryAfterRaw = readSafeHeaderFromSource(source, "retry-after", extraSecrets);
    }
    if (retryAfterRaw === undefined && "retryAfterSeconds" in source) {
      const candidate = source.retryAfterSeconds;
      if (typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0) {
        retryAfterRaw = String(candidate);
      }
    }
    if (retryAfterRaw === undefined && "retryAfter" in source) {
      const candidate = source.retryAfter;
      if (typeof candidate === "string") {
        retryAfterRaw = sanitizeDiagnosticHeaderValue(candidate, extraSecrets);
      } else if (typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0) {
        retryAfterRaw = String(candidate);
      }
    }
  }

  const retryAfterSeconds = parseRetryAfterSeconds(retryAfterRaw);
  const retryAfterMs =
    retryAfterSeconds !== undefined ? Math.round(retryAfterSeconds * 1000) : undefined;

  return {
    ...(retryAfterRaw !== undefined ? { retryAfterRaw } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  };
}

/**
 * Mengekstrak kode status HTTP yang valid (100–599) dari object error tanpa menebak atau memalsukan nilai.
 */
export function extractValidHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }

  const rawStatus =
    "status" in error && typeof error.status === "number"
      ? error.status
      : "statusCode" in error && typeof error.statusCode === "number"
        ? error.statusCode
        : undefined;

  if (
    rawStatus !== undefined &&
    Number.isInteger(rawStatus) &&
    rawStatus >= 100 &&
    rawStatus <= 599
  ) {
    return rawStatus;
  }

  return undefined;
}
