import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { POST } from "./route";
import * as geminiClient from "@/lib/gemini/client";
import { resetRateLimiter } from "@/lib/security/rate-limiter";
import { getProviderAvailabilityMap } from "@/lib/ai/registry";
import { ChatRequestSchema } from "@/validations/chat";

const GROQ_KEY = "gsk_RouteTestGroqKeySecretValue1234567890";
const GEMINI_KEY = "route-test-gemini-key-secret-999";

function buildRequest(body: unknown): Request {
  return new Request("http://localhost:3000/api/chat", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
      host: "localhost:3000",
    },
    body: JSON.stringify(body),
  });
}

function groqOkResponse(text: string): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({ model: "qwen/qwen3.8-27b", choices: [{ message: { content: text } }] }),
  } as Response;
}

describe("POST /api/chat — Multi-Provider (Gemini + Groq/Qwen)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.GEMINI_API_KEY = GEMINI_KEY;
    process.env.GROQ_API_KEY = GROQ_KEY;
    resetRateLimiter();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("Gemini tetap berfungsi sebagai default tanpa field provider", async () => {
    const spy = vi
      .spyOn(geminiClient, "generateChatReply")
      .mockResolvedValue({ reply: "Jawaban Gemini", model: "gemini-4-hydrogen" });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const res = await POST(buildRequest({ messages: [{ role: "user", content: "Halo" }] }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toMatchObject({ reply: "Jawaban Gemini", provider: "gemini", model: "gemini-4-hydrogen" });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("memilih Groq/Qwen saat provider 'groq' dikirim dan meneruskan model + multi-turn", async () => {
    const geminiSpy = vi.spyOn(geminiClient, "generateChatReply");
    const fetchMock = vi.fn().mockResolvedValue(groqOkResponse("Jawaban Qwen"));
    vi.stubGlobal("fetch", fetchMock);

    const res = await POST(
      buildRequest({
        provider: "groq",
        model: "qwen/qwen3.8-27b",
        messages: [
          { role: "user", content: "Pertanyaan 1" },
          { role: "assistant", content: "Jawaban 1" },
          { role: "user", content: "Pertanyaan 2" },
        ],
      })
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toMatchObject({ reply: "Jawaban Qwen", provider: "groq", model: "qwen/qwen3.8-27b" });
    expect(geminiSpy).not.toHaveBeenCalled();

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const sent = JSON.parse(init.body as string) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
    };
    expect(sent.model).toBe("qwen/qwen3.8-27b");
    expect(sent.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(sent.messages[0]?.content).toContain("DevMate AI");
  });

  it("menolak provider tidak dikenal dengan 400 tanpa memanggil provider mana pun", async () => {
    const geminiSpy = vi.spyOn(geminiClient, "generateChatReply");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const res = await POST(
      buildRequest({ provider: "openai", messages: [{ role: "user", content: "Halo" }] })
    );
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.error.code).toBe("VALIDATION_ERROR");
    expect(geminiSpy).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("menolak model yang tidak didukung dan kombinasi provider/model yang tidak cocok", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const unsupported = await POST(
      buildRequest({
        provider: "groq",
        model: "llama-3.3-70b-versatile",
        messages: [{ role: "user", content: "Halo" }],
      })
    );
    expect(unsupported.status).toBe(400);

    const unsupportedGeminiDeprecated = await POST(
      buildRequest({
        provider: "gemini",
        model: "gemini-3.5-flash",
        messages: [{ role: "user", content: "Halo" }],
      })
    );
    expect(unsupportedGeminiDeprecated.status).toBe(400);

    const mismatch = await POST(
      buildRequest({
        provider: "gemini",
        model: "qwen/qwen3.8-27b",
        messages: [{ role: "user", content: "Halo" }],
      })
    );
    expect(mismatch.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("menolak URL endpoint atau konfigurasi provider bebas dari frontend (strict schema)", async () => {
    const res = await POST(
      buildRequest({
        provider: "groq",
        baseUrl: "https://evil.example.com/v1",
        messages: [{ role: "user", content: "Halo" }],
      })
    );
    expect(res.status).toBe(400);
  });

  it("GROQ_API_KEY tidak tersedia → Groq 503 GROQ_CONFIG_ERROR, Gemini tetap berfungsi", async () => {
    delete process.env.GROQ_API_KEY;
    vi.spyOn(geminiClient, "generateChatReply").mockResolvedValue({
      reply: "Gemini masih hidup",
      model: "gemini-4-hydrogen",
    });

    const groqRes = await POST(
      buildRequest({ provider: "groq", messages: [{ role: "user", content: "Halo" }] })
    );
    const groqData = await groqRes.json();
    expect(groqRes.status).toBe(503);
    expect(groqData.error.code).toBe("GROQ_CONFIG_ERROR");

    const geminiRes = await POST(
      buildRequest({ provider: "gemini", messages: [{ role: "user", content: "Halo" }] })
    );
    expect(geminiRes.status).toBe(200);

    expect(getProviderAvailabilityMap()).toEqual({ gemini: true, groq: false });
  });

  it("kegagalan Groq (429/timeout/5xx) tidak fallback diam-diam ke Gemini", async () => {
    const geminiSpy = vi.spyOn(geminiClient, "generateChatReply");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        json: async () => ({ error: { message: "rate_limit_exceeded" } }),
      } as Response)
    );

    const res = await POST(
      buildRequest({ provider: "groq", messages: [{ role: "user", content: "Halo" }] })
    );
    const data = await res.json();
    expect(res.status).toBe(429);
    expect(data.error.code).toBe("GROQ_RATE_LIMIT");
    expect(geminiSpy).not.toHaveBeenCalled();
  });

  it("kegagalan Gemini non-fallback (auth/safety) tidak memicu fallback dan tidak mengganggu Groq pada request manual berikutnya", async () => {
    vi.spyOn(geminiClient, "generateChatReply").mockRejectedValue(
      new geminiClient.GeminiServiceError("GEMINI_AUTH_ERROR", "Kredensial tidak valid", 503)
    );
    const fetchMock = vi.fn().mockResolvedValue(groqOkResponse("Qwen aman"));
    vi.stubGlobal("fetch", fetchMock);

    const failed = await POST(
      buildRequest({ provider: "gemini", messages: [{ role: "user", content: "Halo" }] })
    );
    expect(failed.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();

    const ok = await POST(
      buildRequest({ provider: "groq", messages: [{ role: "user", content: "Halo" }] })
    );
    const okData = await ok.json();
    expect(ok.status).toBe(200);
    expect(okData).toMatchObject({
      reply: "Qwen aman",
      provider: "groq",
      model: "qwen/qwen3.8-27b",
      fallbackUsed: false,
      primaryErrorCode: null,
    });
  });

  it("POST /api/chat otomatis fallback ke Qwen (Groq) saat Gemini quota_exhausted/503/timeout dan mengembalikan metadata transparan", async () => {
    const geminiSpy = vi
      .spyOn(geminiClient, "generateChatReply")
      .mockRejectedValueOnce(
        new geminiClient.GeminiServiceError("GEMINI_RATE_LIMIT", "Kuota habis", 429, {
          upstreamStatus: 429,
          isTransientOverload: false,
          limitCategory: "quota_exhausted",
        })
      )
      .mockRejectedValueOnce(
        new geminiClient.GeminiServiceError("GEMINI_PROVIDER_ERROR", "Server sibuk", 503, {
          upstreamStatus: 503,
          isTransientOverload: true,
        })
      )
      .mockRejectedValueOnce(
        new geminiClient.GeminiServiceError("GEMINI_TIMEOUT", "Timeout", 504)
      );

    const fetchMock = vi.fn().mockResolvedValue(groqOkResponse("Jawaban fallback Qwen"));
    vi.stubGlobal("fetch", fetchMock);

    for (const expectedPrimaryCode of [
      "GEMINI_RATE_LIMIT",
      "GEMINI_PROVIDER_ERROR",
      "GEMINI_TIMEOUT",
    ]) {
      const res = await POST(buildRequest({ messages: [{ role: "user", content: "Halo" }] }));
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(data).toMatchObject({
        reply: "Jawaban fallback Qwen",
        provider: "groq",
        model: "qwen/qwen3.8-27b",
        fallbackUsed: true,
        primaryErrorCode: expectedPrimaryCode,
      });
      expect(typeof data.timestamp).toBe("string");
    }

    expect(geminiSpy).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("POST /api/chat tidak fallback untuk safety block maupun validation error, serta mengembalikan error aman jika Gemini & Qwen sama-sama gagal", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // Validation error 400 -> tidak menyentuh provider
    const invalidRes = await POST(buildRequest({ messages: [{ role: "user", content: "   " }] }));
    expect(invalidRes.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();

    // Safety block Gemini -> tidak fallback ke Qwen
    vi.spyOn(geminiClient, "generateChatReply").mockRejectedValueOnce(
      new geminiClient.GeminiServiceError("GEMINI_EMPTY_RESPONSE", "Safety block", 502)
    );
    const safetyRes = await POST(buildRequest({ messages: [{ role: "user", content: "Halo" }] }));
    expect(safetyRes.status).toBe(502);
    expect(fetchMock).not.toHaveBeenCalled();

    // Gemini 503 + Groq 429 mengandung secret -> error aman & secret tersensor
    vi.spyOn(geminiClient, "generateChatReply").mockRejectedValueOnce(
      new geminiClient.GeminiServiceError("GEMINI_PROVIDER_ERROR", "Overload", 503, {
        upstreamStatus: 503,
        isTransientOverload: true,
      })
    );
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 429,
      json: async () => ({ error: { message: `limit leak ${GROQ_KEY} ${GEMINI_KEY}` } }),
    } as Response);

    const dualFailRes = await POST(buildRequest({ messages: [{ role: "user", content: "Halo" }] }));
    const dualFailRaw = await dualFailRes.text();
    const dualFailJson = JSON.parse(dualFailRaw) as { error: { code: string; message: string } };

    expect(dualFailRes.status).toBe(429);
    expect(dualFailJson.error.code).toBe("GROQ_RATE_LIMIT");
    expect(dualFailRaw).not.toContain(GROQ_KEY);
    expect(dualFailRaw).not.toContain(GEMINI_KEY);
    expect(dualFailJson.error.message).toContain("Gemini");
    expect(dualFailJson.error.message).toContain("Qwen");
  });

  it("POST /api/chat menolak pertanyaan di luar pemrograman lewat Lapis 2 tanpa memanggil Gemini/Groq, sementara sapaan Halo tetap diteruskan ke AI", async () => {
    const geminiSpy = vi.spyOn(geminiClient, "generateChatReply").mockResolvedValue({
      reply: "Halo! Ada bug, pesan error, atau kode yang ingin dibantu?",
      model: "gemini-4-hydrogen",
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // 1. Off-topic non-programming -> ditolak lokal oleh Lapis 2 tanpa memanggil Gemini/Groq
    const offTopicRes = await POST(
      buildRequest({ messages: [{ role: "user", content: "Buatkan resep nasi goreng enak" }] })
    );
    const offTopicData = await offTopicRes.json();

    expect(offTopicRes.status).toBe(200);
    expect(offTopicData.domainFiltered).toBe(true);
    expect(offTopicData.fallbackUsed).toBe(false);
    expect(offTopicData.reply).toContain("khusus untuk membantu pemecahan masalah pemrograman");
    expect(geminiSpy).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    // 2. Sapaan "Halo" -> tetap diteruskan ke AI agar dijawab ramah dalam konteks programming
    const greetingRes = await POST(buildRequest({ messages: [{ role: "user", content: "Halo" }] }));
    const greetingData = await greetingRes.json();

    expect(greetingRes.status).toBe(200);
    expect(greetingData.domainFiltered).toBeUndefined();
    expect(greetingData.reply).toContain("bug");
    expect(geminiSpy).toHaveBeenCalledTimes(1);
  });

  it("tidak pernah membocorkan GROQ_API_KEY / GEMINI_API_KEY pada respons sukses maupun error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ error: { message: `internal ${GROQ_KEY}` } }),
      } as Response)
    );

    const errRes = await POST(
      buildRequest({ provider: "groq", messages: [{ role: "user", content: "Halo" }] })
    );
    const errText = await errRes.text();
    expect(errText).not.toContain(GROQ_KEY);
    expect(errText).not.toContain(GEMINI_KEY);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(groqOkResponse(`bocor ${GROQ_KEY}`)));
    const okRes = await POST(
      buildRequest({ provider: "groq", messages: [{ role: "user", content: "Halo" }] })
    );
    expect(await okRes.text()).not.toContain(GROQ_KEY);
  });

  it("rate limiting lama tetap berlaku untuk provider Groq", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(groqOkResponse("OK")));
    const make = () =>
      new Request("http://localhost:3000/api/chat", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          host: "localhost:3000",
          "user-agent": "MultiProviderRateAgent",
        },
        body: JSON.stringify({ provider: "groq", messages: [{ role: "user", content: "Ping" }] }),
      });

    for (let i = 0; i < 15; i++) {
      expect((await POST(make())).status).toBe(200);
    }
    const blocked = await POST(make());
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error.code).toBe("RATE_LIMIT_EXCEEDED");
  });
});

describe("ChatRequestSchema — provider & model", () => {
  const base = { messages: [{ role: "user" as const, content: "Halo" }] };

  it("menerima kombinasi valid dan field opsional", () => {
    expect(ChatRequestSchema.safeParse(base).success).toBe(true);
    expect(ChatRequestSchema.safeParse({ ...base, provider: "gemini" }).success).toBe(true);
    expect(
      ChatRequestSchema.safeParse({ ...base, provider: "groq", model: "qwen/qwen3.8-27b" }).success
    ).toBe(true);
  });

  it("menolak provider/model tidak valid (termasuk qwen/qwen3-32b)", () => {
    expect(ChatRequestSchema.safeParse({ ...base, provider: "x" }).success).toBe(false);
    expect(ChatRequestSchema.safeParse({ ...base, provider: "groq", model: "gpt-4" }).success).toBe(false);
    expect(
      ChatRequestSchema.safeParse({ ...base, provider: "groq", model: "qwen/qwen3-32b" }).success
    ).toBe(false);
    expect(
      ChatRequestSchema.safeParse({ ...base, provider: "gemini", model: "qwen/qwen3.8-27b" }).success
    ).toBe(false);
  });
});

describe("POST /api/chat — Request Cancellation & Model Cleanup", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.GEMINI_API_KEY = GEMINI_KEY;
    process.env.GROQ_API_KEY = GROQ_KEY;
    resetRateLimiter();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("menolak model qwen/qwen3-32b lewat POST /api/chat dengan 400 tanpa memanggil provider", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const res = await POST(
      buildRequest({
        provider: "groq",
        model: "qwen/qwen3-32b",
        messages: [{ role: "user", content: "Halo" }],
      })
    );
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.error.code).toBe("VALIDATION_ERROR");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("mengembalikan 499 REQUEST_CANCELLED jika request sudah dibatalkan sebelum diproses dan tidak memicu provider/rate limit", async () => {
    const geminiSpy = vi.spyOn(geminiClient, "generateChatReply");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    controller.abort();

    const cancelledReq = new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        host: "localhost:3000",
      },
      body: JSON.stringify({ provider: "gemini", messages: [{ role: "user", content: "Halo" }] }),
      signal: controller.signal,
    });

    const res = await POST(cancelledReq);
    const data = await res.json();

    expect(res.status).toBe(499);
    expect(res.status).not.toBe(500);
    expect(data.error.code).toBe("REQUEST_CANCELLED");
    expect(geminiSpy).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("meneruskan AbortSignal ke Gemini, tidak memicu fallback atau 500 saat dibatalkan, lalu retry berhasil", async () => {
    const geminiSpy = vi
      .spyOn(geminiClient, "generateChatReply")
      .mockImplementationOnce(async ({ signal }) => {
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(new geminiClient.GeminiServiceError("GEMINI_PROVIDER_ERROR", "Aborted", 502));
          });
        });
      })
      .mockResolvedValueOnce({ reply: "Sukses retry Gemini", model: "gemini-4-hydrogen" });

    const controller = new AbortController();
    const req1 = new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        host: "localhost:3000",
      },
      body: JSON.stringify({ provider: "gemini", messages: [{ role: "user", content: "Halo" }] }),
      signal: controller.signal,
    });

    const pendingRes = POST(req1);
    setTimeout(() => controller.abort(), 10);
    const cancelledRes = await pendingRes;
    const cancelledData = await cancelledRes.json();

    expect(cancelledRes.status).toBe(499);
    expect(cancelledRes.status).not.toBe(500);
    expect(cancelledData.error.code).toBe("REQUEST_CANCELLED");
    expect(geminiSpy).toHaveBeenCalledTimes(1);
    expect(geminiSpy.mock.calls[0]?.[0]?.signal).toBeDefined();

    // Retry setelah pembatalan berhasil
    const retryRes = await POST(
      buildRequest({ provider: "gemini", messages: [{ role: "user", content: "Halo" }] })
    );
    const retryData = await retryRes.json();
    expect(retryRes.status).toBe(200);
    expect(retryData.reply).toBe("Sukses retry Gemini");
    expect(retryData.provider).toBe("gemini");
  });

  it("meneruskan AbortSignal ke Groq upstream, tidak mengembalikan 500 saat dibatalkan, lalu retry berhasil", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce((_url: string, init: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            reject(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
          });
        });
      })
      .mockResolvedValueOnce(groqOkResponse("Sukses retry Groq"));
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    const req1 = new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        host: "localhost:3000",
      },
      body: JSON.stringify({
        provider: "groq",
        model: "qwen/qwen3.8-27b",
        messages: [{ role: "user", content: "Halo Qwen" }],
      }),
      signal: controller.signal,
    });

    const pendingRes = POST(req1);
    setTimeout(() => controller.abort(), 10);
    const cancelledRes = await pendingRes;
    const cancelledData = await cancelledRes.json();

    expect(cancelledRes.status).toBe(499);
    expect(cancelledRes.status).not.toBe(500);
    expect(cancelledData.error.code).toBe("REQUEST_CANCELLED");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Retry setelah pembatalan pada Groq berhasil
    const retryRes = await POST(
      buildRequest({
        provider: "groq",
        model: "qwen/qwen3.8-27b",
        messages: [{ role: "user", content: "Halo Qwen" }],
      })
    );
    const retryData = await retryRes.json();
    expect(retryRes.status).toBe(200);
    expect(retryData.reply).toBe("Sukses retry Groq");
    expect(retryData.provider).toBe("groq");
  });

  it("meneruskan pilihan model Gemini tanpa membuka parameter internal enableFallback ke publik", async () => {
    const geminiSpy = vi
      .spyOn(geminiClient, "generateChatReply")
      .mockResolvedValue({ reply: "Jawaban flash lite", model: "gemini-3.5-flash-lite" });

    const validRes = await POST(
      buildRequest({
        provider: "gemini",
        model: "gemini-3.5-flash-lite",
        messages: [{ role: "user", content: "Halo Gemini Lite" }],
      })
    );
    const validData = await validRes.json();

    expect(validRes.status).toBe(200);
    expect(validData.model).toBe("gemini-3.5-flash-lite");
    expect(geminiSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gemini-3.5-flash-lite",
      })
    );
    expect(geminiSpy.mock.calls[0]?.[0]?.enableFallback).toBeUndefined();

    // Request publik yang mencoba menyisipkan field internal enableFallback ditolak oleh ChatRequestSchema.strict()
    const rejectedRes = await POST(
      buildRequest({
        provider: "gemini",
        model: "gemini-3.5-flash-lite",
        enableFallback: false,
        messages: [{ role: "user", content: "Uji field internal" }],
      })
    );
    const rejectedData = await rejectedRes.json();

    expect(rejectedRes.status).toBe(400);
    expect(rejectedData.error.code).toBe("VALIDATION_ERROR");
  });
});

