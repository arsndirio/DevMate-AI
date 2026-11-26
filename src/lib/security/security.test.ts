import { describe, it, expect, beforeEach } from "vitest";
import { sanitizeUrl, redactSecrets } from "./sanitize";
import { validateRequestOrigin } from "./origin-check";
import { checkRateLimit, resolveClientIdentifier, resetRateLimiter } from "./rate-limiter";

describe("Security Utilities", () => {
  describe("sanitizeUrl", () => {
    it("mengizinkan URL http, https, mailto, anchor, dan path relatif yang aman", () => {
      expect(sanitizeUrl("https://nextjs.org/docs")).toBe("https://nextjs.org/docs");
      expect(sanitizeUrl("http://localhost:3000/test")).toBe("http://localhost:3000/test");
      expect(sanitizeUrl("mailto:dev@example.com")).toBe("mailto:dev@example.com");
      expect(sanitizeUrl("#solusi")).toBe("#solusi");
      expect(sanitizeUrl("/docs/guide")).toBe("/docs/guide");
    });

    it("memblokir skema berbahaya seperti javascript:, data:, vbscript:, dan protocol-relative //", () => {
      expect(sanitizeUrl("javascript:alert(1)")).toBeNull();
      expect(sanitizeUrl("JAVASCRIPT:alert(document.cookie)")).toBeNull();
      expect(sanitizeUrl("   javascript:alert(1) ")).toBeNull();
      expect(sanitizeUrl("j\u0000avascript:alert(1)")).toBeNull();
      expect(sanitizeUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
      expect(sanitizeUrl("vbscript:msgbox(1)")).toBeNull();
      expect(sanitizeUrl("//evil.example.com/payload.js")).toBeNull();
      expect(sanitizeUrl("")).toBeNull();
      expect(sanitizeUrl(undefined)).toBeNull();
    });
  });

  describe("redactSecrets", () => {
    it("menyensor nilai secret yang diketahui dan pola Google API key (AIza...)", () => {
      const fakeKey = "AIzaSyD9876543210abcdefghijklmnopqrstuv";
      const customSecret = "my-super-secret-token-12345";
      const rawText = `Error calling API with key=${fakeKey} and token=${customSecret}`;

      const sanitized = redactSecrets(rawText, [customSecret]);
      expect(sanitized).not.toContain(fakeKey);
      expect(sanitized).not.toContain(customSecret);
      expect(sanitized).toContain("[REDACTED_API_KEY]");
      expect(sanitized).toContain("[REDACTED_SECRET]");
    });
  });

  describe("validateRequestOrigin", () => {
    it("mengizinkan request same-origin", () => {
      const req = new Request("http://localhost:3000/api/chat", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          host: "localhost:3000",
          "sec-fetch-site": "same-origin",
        },
      });

      expect(validateRequestOrigin(req).valid).toBe(true);
    });

    it("menolak request dengan Sec-Fetch-Site: cross-site", () => {
      const req = new Request("http://localhost:3000/api/chat", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          host: "localhost:3000",
          "sec-fetch-site": "cross-site",
        },
      });

      expect(validateRequestOrigin(req).valid).toBe(false);
    });

    it("menolak request dengan Origin berbeda dari Host", () => {
      const req = new Request("http://localhost:3000/api/chat", {
        method: "POST",
        headers: {
          origin: "https://malicious-site.example.com",
          host: "localhost:3000",
        },
      });

      expect(validateRequestOrigin(req).valid).toBe(false);
    });
  });

  describe("Rate Limiter", () => {
    beforeEach(() => {
      resetRateLimiter();
      delete process.env.TRUST_PROXY;
    });

    it("mengizinkan request di bawah batas dan menolak saat batas terlampaui", () => {
      const config = { windowMs: 60_000, maxRequests: 3 };
      const now = 1_000_000;

      expect(checkRateLimit("client-1", config, now).allowed).toBe(true);
      expect(checkRateLimit("client-1", config, now + 100).allowed).toBe(true);
      expect(checkRateLimit("client-1", config, now + 200).allowed).toBe(true);

      const fourth = checkRateLimit("client-1", config, now + 300);
      expect(fourth.allowed).toBe(false);
      expect(fourth.retryAfterSeconds).toBeGreaterThan(0);

      // Setelah window berlalu, diizinkan kembali
      const afterWindow = checkRateLimit("client-1", config, now + 61_000);
      expect(afterWindow.allowed).toBe(true);
    });

    it("tidak mempercayai header X-Forwarded-For palsu jika TRUST_PROXY tidak aktif", () => {
      const req1 = new Request("http://localhost:3000/api/chat", {
        headers: {
          host: "localhost:3000",
          "user-agent": "TestBrowser",
          "x-forwarded-for": "1.2.3.4",
        },
      });
      const req2 = new Request("http://localhost:3000/api/chat", {
        headers: {
          host: "localhost:3000",
          "user-agent": "TestBrowser",
          "x-forwarded-for": "5.6.7.8",
        },
      });

      // Keduanya harus dipetakan ke kunci klien lokal yang sama sehingga X-Forwarded-For spoofing tidak dapat mem-bypass rate limit
      expect(resolveClientIdentifier(req1)).toBe(resolveClientIdentifier(req2));
    });
  });
});

