import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { POST, GET } from "./route";
import * as geminiClient from "@/lib/gemini/client";
import { resetRateLimiter } from "@/lib/security/rate-limiter";
import { MAX_REQUEST_BODY_BYTES } from "@/validations/chat";

describe("API Route POST /api/chat", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.GEMINI_API_KEY = "test-server-api-key-secret-999";
    resetRateLimiter();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("mengembalikan 200 OK beserta jawaban AI untuk request yang valid", async () => {
    vi.spyOn(geminiClient, "generateChatReply").mockResolvedValue({
      reply: "Gunakan optional chaining `items?.map(...)` untuk mencegah error.",
      model: "gemini-3.8-flash",
    });

    const req = new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        host: "localhost:3000",
      },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Bagaimana mengatasi error map of undefined?" }],
      }),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.reply).toContain("optional chaining");
    expect(data.model).toBe("gemini-3.8-flash");
    expect(typeof data.timestamp).toBe("string");
  });

  it("mengembalikan 400 Bad Request untuk payload tidak valid atau pesan kosong", async () => {
    const req = new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        host: "localhost:3000",
      },
      body: JSON.stringify({
        messages: [{ role: "user", content: "   " }],
      }),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.error.code).toBe("VALIDATION_ERROR");
  });

  it("mengembalikan 413 Payload Too Large jika ukuran body melebihi batas", async () => {
    const oversizedText = "x".repeat(MAX_REQUEST_BODY_BYTES + 1024);
    const req = new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        host: "localhost:3000",
      },
      body: JSON.stringify({
        messages: [{ role: "user", content: oversizedText }],
      }),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(413);
    expect(data.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("mengembalikan 403 Forbidden jika Origin tidak diizinkan", async () => {
    const req = new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://attacker.example.com",
        host: "localhost:3000",
      },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Halo" }],
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
  });

  it("mengembalikan 429 Too Many Requests ketika rate limit terlampaui", async () => {
    vi.spyOn(geminiClient, "generateChatReply").mockResolvedValue({
      reply: "OK",
      model: "gemini-3.8-flash",
    });

    const createReq = () =>
      new Request("http://localhost:3000/api/chat", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          host: "localhost:3000",
          "user-agent": "RateLimitTestAgent",
        },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Ping" }],
        }),
      });

    // Batas default adalah 15 request per menit
    for (let i = 0; i < 15; i++) {
      const r = await POST(createReq());
      expect(r.status).toBe(200);
    }

    const blockedRes = await POST(createReq());
    const blockedData = await blockedRes.json();

    expect(blockedRes.status).toBe(429);
    expect(blockedData.error.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(blockedRes.headers.get("Retry-After")).toBeTruthy();
  });

  it("mengembalikan 503 jika GEMINI_API_KEY tidak tersedia dan tidak pernah mengekspos secret", async () => {
    delete process.env.GEMINI_API_KEY;

    const req = new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        host: "localhost:3000",
      },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Halo" }],
      }),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(503);
    expect(data.error.code).toBe("GEMINI_CONFIG_ERROR");
  });

  it("menyensor secret apabila error tidak sengaja memuat nilai GEMINI_API_KEY", async () => {
    const secretKey = "AIzaSySecretKeyForTestingRedaction123456";
    process.env.GEMINI_API_KEY = secretKey;

    vi.spyOn(geminiClient, "generateChatReply").mockRejectedValue(
      new geminiClient.GeminiServiceError(
        "GEMINI_PROVIDER_ERROR",
        `Gagal menghubungi endpoint dengan kunci ${secretKey}`,
        502
      )
    );

    const req = new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        host: "localhost:3000",
      },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Halo" }],
      }),
    });

    const res = await POST(req);
    const rawText = await res.text();

    expect(res.status).toBe(502);
    expect(rawText).not.toContain(secretKey);
    expect(rawText).toContain("[REDACTED");
  });

  it("menolak metode GET dengan 405 Method Not Allowed", async () => {
    const res = await GET();
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });
});

