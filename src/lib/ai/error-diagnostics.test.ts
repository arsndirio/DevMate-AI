import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  extractRetryAfterDiagnostics,
  extractUpstreamWaitHintMs,
  extractValidHttpStatus,
  isQuotaExhaustedMessage,
  parseRateLimitDurationMs,
  parseRetryAfterSeconds,
  redactAndSanitizeDiagnosticText,
  sanitizeDiagnosticHeaderValue,
  sanitizeUpstreamErrorMessage,
  sanitizeUpstreamIdentifier,
} from "./error-diagnostics";

describe("error-diagnostics (src/lib/ai/error-diagnostics.ts)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe("parseRateLimitDurationMs", () => {
    it("mengonversi format durasi Groq 1ms, 32.28s, dan 2m52.8s ke milidetik dengan tepat", () => {
      expect(parseRateLimitDurationMs("1ms")).toBe(1);
      expect(parseRateLimitDurationMs("32.28s")).toBe(32_280);
      expect(parseRateLimitDurationMs("2m52.8s")).toBe(172_800);
      expect(parseRateLimitDurationMs("1h2m3.5s")).toBe(3_723_500);
      expect(parseRateLimitDurationMs("0ms")).toBe(0);
      expect(parseRateLimitDurationMs("0s")).toBe(0);
      expect(parseRateLimitDurationMs("  2m 52.8s ")).toBe(172_800);
    });

    it("mengembalikan undefined untuk header kosong atau format tidak dikenal", () => {
      expect(parseRateLimitDurationMs(undefined)).toBeUndefined();
      expect(parseRateLimitDurationMs(null)).toBeUndefined();
      expect(parseRateLimitDurationMs("")).toBeUndefined();
      expect(parseRateLimitDurationMs("   ")).toBeUndefined();
      expect(parseRateLimitDurationMs("unknown")).toBeUndefined();
      expect(parseRateLimitDurationMs("soon")).toBeUndefined();
      expect(parseRateLimitDurationMs("18")).toBeUndefined();
      expect(parseRateLimitDurationMs("-5s")).toBeUndefined();
      expect(parseRateLimitDurationMs("10sm")).toBeUndefined();
      expect(parseRateLimitDurationMs("2m52.8")).toBeUndefined();
      expect(parseRateLimitDurationMs("1s2s")).toBeUndefined();
    });
  });

  describe("parseRetryAfterSeconds & extractRetryAfterDiagnostics", () => {
    it("menguraikan Retry-After angka dan tanggal HTTP dengan aman", () => {
      expect(parseRetryAfterSeconds("17")).toBe(17);
      expect(parseRetryAfterSeconds("2.5")).toBe(2.5);
      expect(parseRetryAfterSeconds("")).toBeUndefined();
      expect(parseRetryAfterSeconds("tidak-valid")).toBeUndefined();

      const futureDate = new Date(Date.now() + 15_000).toUTCString();
      const fromHeaders = extractRetryAfterDiagnostics({
        headers: new Headers({ "retry-after": futureDate }),
      });
      expect(fromHeaders.retryAfterRaw).toBe(futureDate);
      expect(fromHeaders.retryAfterSeconds).toBeGreaterThanOrEqual(12);
      expect(fromHeaders.retryAfterMs).toBe((fromHeaders.retryAfterSeconds ?? 0) * 1000);
    });

    it("membuang header retry-after bila mengandung secret", () => {
      process.env.GROQ_API_KEY = "gsk_SuperSecretHeaderValue1234567890";
      const result = extractRetryAfterDiagnostics({
        headers: new Headers({ "retry-after": `Bearer ${process.env.GROQ_API_KEY}` }),
      });
      expect(result).toEqual({});
    });
  });

  describe("sanitizeUpstreamErrorMessage & redactAndSanitizeDiagnosticText", () => {
    it("menyensor API key, token Bearer, header otentikasi, dan query key dari pesan upstream", () => {
      process.env.GEMINI_API_KEY = "AIzaSyEnvGeminiKeySecret123456789012345";
      process.env.GROQ_API_KEY = "gsk_EnvGroqKeySecret12345678901234567890";

      const raw =
        "Upstream failed at https://api.example.com?key=secretQuery123 " +
        `Authorization: Bearer ${process.env.GROQ_API_KEY} ` +
        `x-goog-api-key=${process.env.GEMINI_API_KEY} ` +
        "fallback AIzaSyOtherInlineGoogleKey12345678901234";

      const sanitized = sanitizeUpstreamErrorMessage(raw, ["custom-secret-key-999"]);
      expect(sanitized).toBeDefined();
      expect(sanitized).not.toContain(process.env.GEMINI_API_KEY);
      expect(sanitized).not.toContain(process.env.GROQ_API_KEY);
      expect(sanitized).not.toContain("secretQuery123");
      expect(sanitized).not.toContain("AIzaSyOtherInlineGoogleKey12345678901234");
      expect(sanitized).toContain("[REDACTED");

      const stripped = redactAndSanitizeDiagnosticText("Bearer abcdefghij123456");
      expect(stripped).toBe("Bearer [REDACTED_SECRET]");
    });

    it("membatasi panjang pesan panjang dan menolak header/identifier tidak aman", () => {
      const longText = "Overload ".repeat(60);
      const truncated = sanitizeUpstreamErrorMessage(longText, [], 50);
      expect(truncated).toBeDefined();
      expect((truncated ?? "").length).toBeLessThanOrEqual(50);
      expect(truncated?.endsWith("...")).toBe(true);

      expect(sanitizeDiagnosticHeaderValue("32.28s")).toBe("32.28s");
      expect(sanitizeDiagnosticHeaderValue("gsk_abcdefghijklmnop")).toBeUndefined();
      expect(sanitizeUpstreamIdentifier("UNAVAILABLE")).toBe("UNAVAILABLE");
      expect(sanitizeUpstreamIdentifier("rate limit invalid space")).toBeUndefined();
    });
  });

  describe("extractValidHttpStatus", () => {
    it("mengekstrak status HTTP valid dan mengembalikan undefined jika tidak ada", () => {
      expect(extractValidHttpStatus({ status: 503 })).toBe(503);
      expect(extractValidHttpStatus({ statusCode: 429 })).toBe(429);
      expect(extractValidHttpStatus(new Error("socket reset"))).toBeUndefined();
      expect(extractValidHttpStatus({ status: 999 })).toBeUndefined();
      expect(extractValidHttpStatus(null)).toBeUndefined();
    });
  });

  describe("isQuotaExhaustedMessage & extractUpstreamWaitHintMs", () => {
    it("mendeteksi kuota habis Gemini/Groq secara akurat tanpa salah menandai rate limit sementara per menit", () => {
      expect(
        isQuotaExhaustedMessage(
          '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details.","status":"RESOURCE_EXHAUSTED"}}'
        )
      ).toBe(true);
      expect(isQuotaExhaustedMessage("Daily limit reached (RPD)")).toBe(true);
      expect(isQuotaExhaustedMessage("insufficient_quota")).toBe(true);

      // Temporary per-minute limits MUST return false
      expect(isQuotaExhaustedMessage("Resource has been exhausted (e.g. check quota).")).toBe(
        false
      );
      expect(
        isQuotaExhaustedMessage(
          "Quota exceeded for quota metric 'Generate Content API requests per minute'"
        )
      ).toBe(false);
      expect(
        isQuotaExhaustedMessage(
          "Rate limit reached on output tokens per minute (OTPM): Limit 1000, Used 570, Requested 794."
        )
      ).toBe(false);
    });

    it("mengurai petunjuk waktu tunggu dari teks pesan error upstream ke milidetik", () => {
      expect(extractUpstreamWaitHintMs("Please try again in 21.84s.")).toBe(21_840);
      expect(extractUpstreamWaitHintMs("Please retry in 3.66s")).toBe(3_660);
      expect(extractUpstreamWaitHintMs("try again in 1m 5s")).toBe(65_000);
      expect(extractUpstreamWaitHintMs("retry in 500ms")).toBe(500);
      expect(extractUpstreamWaitHintMs("No retry wait info here")).toBeUndefined();
    });
  });
});
