import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  generateGroqChatReply,
  getGroqConfig,
  isGroqConfigured,
  formatMessagesForGroq,
  stripThinkingBlocks,
  parseGroqRateLimitDurationMs,
  GroqServiceError,
  GROQ_API_ENDPOINT,
  DEFAULT_GROQ_MODEL,
  SUPPORTED_GROQ_MODELS,
} from "./client";
import { RequestCancelledError } from "@/lib/ai/cancellation";

const FAKE_GROQ_KEY = "gsk_TestGroqKeyForUnitTestingOnly1234567890";

function mockJsonResponse(
  status: number,
  body: unknown,
  headers?: Record<string, string>
): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    ...(headers !== undefined ? { headers: new Headers(headers) } : {}),
    json: async () => body,
  } as Response;
}

describe("Groq client (src/lib/groq/client.ts)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.GROQ_API_KEY = FAKE_GROQ_KEY;
    delete process.env.GROQ_MODEL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  describe("konfigurasi", () => {
    it("isGroqConfigured false jika GROQ_API_KEY kosong atau placeholder", () => {
      delete process.env.GROQ_API_KEY;
      expect(isGroqConfigured()).toBe(false);
      process.env.GROQ_API_KEY = "your-groq-api-key-here";
      expect(isGroqConfigured()).toBe(false);
      process.env.GROQ_API_KEY = FAKE_GROQ_KEY;
      expect(isGroqConfigured()).toBe(true);
    });

    it("melempar GROQ_CONFIG_ERROR (503) jika API key tidak tersedia", () => {
      delete process.env.GROQ_API_KEY;
      try {
        getGroqConfig();
        expect.fail("harus melempar error");
      } catch (err) {
        expect(err).toBeInstanceOf(GroqServiceError);
        expect((err as GroqServiceError).code).toBe("GROQ_CONFIG_ERROR");
        expect((err as GroqServiceError).statusCode).toBe(503);
      }
    });

    it("memakai model default dan menolak model di luar daftar yang didukung (termasuk qwen/qwen3-32b) tanpa membocorkan nilai invalid mentah", () => {
      expect(SUPPORTED_GROQ_MODELS).toEqual(["qwen/qwen3.8-27b"]);
      expect(getGroqConfig().model).toBe(DEFAULT_GROQ_MODEL);
      expect(() => getGroqConfig("qwen/qwen3-32b")).toThrow(GroqServiceError);
      expect(() => getGroqConfig("evil/model-x")).toThrow(GroqServiceError);
      process.env.GROQ_MODEL = "qwen/qwen3-32b";
      expect(() => getGroqConfig()).toThrow(GroqServiceError);
      process.env.GROQ_MODEL = "bukan-model-valid";
      expect(() => getGroqConfig()).toThrow(GroqServiceError);
      process.env.GROQ_MODEL = "gsk_invalid$secret";
      try {
        getGroqConfig();
        expect.fail("harus melempar error");
      } catch (err) {
        expect(err).toBeInstanceOf(GroqServiceError);
        expect((err as GroqServiceError).message).not.toContain("gsk_invalid");
      }
    });
  });

  describe("format pesan", () => {
    it("menyisipkan system instruction dan mempertahankan urutan role multi-turn", () => {
      const formatted = formatMessagesForGroq(
        [
          { role: "user", content: "Pertanyaan 1" },
          { role: "assistant", content: "Jawaban 1" },
          { role: "user", content: "Pertanyaan 2" },
        ],
        "SYSTEM_PROMPT"
      );
      expect(formatted).toEqual([
        { role: "system", content: "SYSTEM_PROMPT" },
        { role: "user", content: "Pertanyaan 1" },
        { role: "assistant", content: "Jawaban 1" },
        { role: "user", content: "Pertanyaan 2" },
      ]);
    });

    it("stripThinkingBlocks hanya membuang <think> di awal serta menjaga kode/konten jawaban tetap utuh", () => {
      expect(stripThinkingBlocks("<think>internal</think>\n\nJawaban akhir")).toBe("Jawaban akhir");
      expect(stripThinkingBlocks("<think>a</think>\n<think>b</think>\nHasil")).toBe("Hasil");
      expect(stripThinkingBlocks("Tanpa think")).toBe("Tanpa think");

      // Tidak membocorkan thinking-only atau <think> yang terpotong
      expect(stripThinkingBlocks("<think>hanya berpikir</think>")).toBe("");
      expect(stripThinkingBlocks("<think>penalaran terpotong tanpa penutup")).toBe("");

      // Menjaga contoh kode dan isi jawaban yang memang membahas tag <think>
      const codeReply =
        "Berikut contohnya:\n```xml\n<think>contoh valid</think>\n```\nSelesai.";
      expect(stripThinkingBlocks(codeReply)).toBe(codeReply);
      expect(stripThinkingBlocks(`<think>internal</think>\n${codeReply}`)).toBe(codeReply);
    });
  });

  describe("generateGroqChatReply", () => {
    it("memproses pesan, memakai endpoint resmi, system instruction DevMate, dan header Authorization", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse(200, {
          model: "qwen/qwen3.8-27b",
          choices: [{ message: { content: "Solusi dari Qwen" } }],
        })
      );

      const result = await generateGroqChatReply(
        {
          messages: [
            { role: "user", content: "Halo" },
            { role: "assistant", content: "Hai" },
            { role: "user", content: "Jelaskan closure" },
          ],
        },
        fetchMock as unknown as typeof fetch
      );

      expect(result).toEqual({ reply: "Solusi dari Qwen", model: "qwen/qwen3.8-27b" });

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(GROQ_API_ENDPOINT);
      expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${FAKE_GROQ_KEY}`);

      const body = JSON.parse(init.body as string) as {
        model: string;
        messages: Array<{ role: string; content: string }>;
      };
      expect(body.model).toBe("qwen/qwen3.8-27b");
      expect(body.messages[0]?.role).toBe("system");
      expect(body.messages[0]?.content).toContain("DevMate AI");
      expect(body.messages.slice(1).map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    });

    it("tidak membocorkan API key pada balasan model", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse(200, {
          choices: [{ message: { content: `Kunci: ${FAKE_GROQ_KEY}` } }],
        })
      );
      const result = await generateGroqChatReply(
        { messages: [{ role: "user", content: "x" }] },
        fetchMock as unknown as typeof fetch
      );
      expect(result.reply).not.toContain(FAKE_GROQ_KEY);
    });

    it("memetakan 401 → 503 auth, 429 → 429, 503 → 503, 404 → 503 model tidak ditemukan", async () => {
      const cases: Array<[number, string, number]> = [
        [401, "GROQ_AUTH_ERROR", 503],
        [429, "GROQ_RATE_LIMIT", 429],
        [503, "GROQ_PROVIDER_ERROR", 503],
        [404, "GROQ_MODEL_NOT_FOUND", 503],
        [500, "GROQ_PROVIDER_ERROR", 502],
      ];

      for (const [upstreamStatus, code, mappedStatus] of cases) {
        const fetchMock = vi
          .fn()
          .mockResolvedValue(
            mockJsonResponse(upstreamStatus, { error: { message: `detail ${FAKE_GROQ_KEY}` } })
          );
        try {
          await generateGroqChatReply(
            { messages: [{ role: "user", content: "x" }] },
            fetchMock as unknown as typeof fetch
          );
          expect.fail("harus melempar error");
        } catch (err) {
          const e = err as GroqServiceError;
          expect(e.code).toBe(code);
          expect(e.statusCode).toBe(mappedStatus);
          expect(e.message).not.toContain(FAKE_GROQ_KEY);
        }
        // Tidak ada retry/fallback diam-diam
        expect(fetchMock).toHaveBeenCalledTimes(1);
      }
    });

    it("melempar GROQ_EMPTY_RESPONSE (502) jika balasan kosong", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(mockJsonResponse(200, { choices: [{ message: { content: "  " } }] }));
      await expect(
        generateGroqChatReply(
          { messages: [{ role: "user", content: "x" }] },
          fetchMock as unknown as typeof fetch
        )
      ).rejects.toMatchObject({ code: "GROQ_EMPTY_RESPONSE", statusCode: 502 });
    });

    it("melempar GROQ_TIMEOUT (504) saat permintaan melewati batas waktu dan membersihkan timer", async () => {
      const clearSpy = vi.spyOn(globalThis, "clearTimeout");
      const fetchMock = vi.fn().mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              reject(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
            });
          })
      );

      await expect(
        generateGroqChatReply(
          { messages: [{ role: "user", content: "x" }], timeoutMs: 20 },
          fetchMock as unknown as typeof fetch
        )
      ).rejects.toMatchObject({ code: "GROQ_TIMEOUT", statusCode: 504 });
      expect(clearSpy).toHaveBeenCalled();
    });

    it("memetakan kegagalan jaringan menjadi GROQ_PROVIDER_ERROR (502) tanpa detail mentah", async () => {
      const fetchMock = vi.fn().mockRejectedValue(new Error(`ECONNRESET ${FAKE_GROQ_KEY}`));
      await expect(
        generateGroqChatReply(
          { messages: [{ role: "user", content: "x" }] },
          fetchMock as unknown as typeof fetch
        )
      ).rejects.toMatchObject({ code: "GROQ_PROVIDER_ERROR", statusCode: 502 });
    });

    it("memetakan HTTP 408 dan 504 upstream menjadi GROQ_TIMEOUT (504)", async () => {
      for (const status of [408, 504]) {
        const fetchMock = vi
          .fn()
          .mockResolvedValue(mockJsonResponse(status, { error: { message: "timeout" } }));
        await expect(
          generateGroqChatReply(
            { messages: [{ role: "user", content: "x" }] },
            fetchMock as unknown as typeof fetch
          )
        ).rejects.toMatchObject({ code: "GROQ_TIMEOUT", statusCode: 504 });
      }
    });

    it("menolak timeoutMs non-positif dengan GROQ_TIMEOUT (504) sebelum memanggil fetch", async () => {
      const fetchMock = vi.fn();
      await expect(
        generateGroqChatReply(
          { messages: [{ role: "user", content: "x" }], timeoutMs: 0 },
          fetchMock as unknown as typeof fetch
        )
      ).rejects.toMatchObject({ code: "GROQ_TIMEOUT", statusCode: 504 });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("menangani finish_reason='length' dengan konten parsial dan menutup code fence menggantung", async () => {
      const groqTelemetry: Array<Record<string, unknown>> = [];
      const rawPartialCode = "Berikut kode:\n```ts\nconst x = 1;";
      const fetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse(200, {
          model: "qwen/qwen3.8-27b",
          choices: [
            {
              finish_reason: "length",
              message: {
                content: rawPartialCode,
              },
            },
          ],
        })
      );

      const result = await generateGroqChatReply(
        {
          messages: [{ role: "user", content: "buat fungsi" }],
          onTelemetry: (t) => groqTelemetry.push({ ...t }),
        },
        fetchMock as unknown as typeof fetch
      );

      expect(result.reply).toContain("```ts\nconst x = 1;\n```");
      expect(result.reply).toContain("Respons terpotong karena mencapai batas panjang token maksimum");
      expect(groqTelemetry[0]).toMatchObject({
        finishReason: "length",
        truncated: true,
        truncationTelemetry: {
          rawLengthBeforeFinalization: rawPartialCode.length,
          finalizedLength: result.reply.length,
          syntheticClosingFenceAdded: true,
          syntheticClosingFenceLength: 4,
          rawHasUnclosedCodeFence: true,
          rawCutMidSentenceHeuristic: true,
        },
      });
    });

    it("melempar error yang jelas saat finish_reason='length' hanya berisi <think> terpotong atau content kosong", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse(200, {
          model: "qwen/qwen3.8-27b",
          choices: [
            {
              finish_reason: "length",
              message: {
                content: "<think>berpikir panjang sekali hingga batas token...",
                reasoning: "internal reasoning",
              },
            },
          ],
        })
      );

      await expect(
        generateGroqChatReply(
          { messages: [{ role: "user", content: "pertanyaan kompleks" }] },
          fetchMock as unknown as typeof fetch
        )
      ).rejects.toMatchObject({
        code: "GROQ_EMPTY_RESPONSE",
        statusCode: 502,
        message: expect.stringContaining("melebihi batas panjang token"),
      });
    });

    it("tidak membocorkan field message.reasoning saat message.content kosong", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse(200, {
          model: "qwen/qwen3.8-27b",
          choices: [
            {
              finish_reason: "content_filter",
              message: {
                content: "",
                reasoning: "internal reasoning only",
              },
            },
          ],
        })
      );

      await expect(
        generateGroqChatReply(
          { messages: [{ role: "user", content: "x" }] },
          fetchMock as unknown as typeof fetch
        )
      ).rejects.toMatchObject({
        code: "GROQ_EMPTY_RESPONSE",
        statusCode: 502,
        message: expect.stringContaining("filter keamanan"),
      });
    });

    it("menghentikan proses sebelum fetch apabila signal pemanggil sudah dibatalkan", async () => {
      const controller = new AbortController();
      controller.abort();
      const fetchMock = vi.fn();

      await expect(
        generateGroqChatReply(
          { messages: [{ role: "user", content: "x" }], signal: controller.signal },
          fetchMock as unknown as typeof fetch
        )
      ).rejects.toBeInstanceOf(RequestCancelledError);

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("meneruskan pembatalan pemanggil ke upstream Groq dan membersihkan timer + listener", async () => {
      const controller = new AbortController();
      const clearSpy = vi.spyOn(globalThis, "clearTimeout");
      const removeSpy = vi.spyOn(controller.signal, "removeEventListener");

      const fetchMock = vi.fn().mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              reject(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
            });
            setTimeout(() => controller.abort(), 10);
          })
      );

      await expect(
        generateGroqChatReply(
          {
            messages: [{ role: "user", content: "x" }],
            timeoutMs: 5000,
            signal: controller.signal,
          },
          fetchMock as unknown as typeof fetch
        )
      ).rejects.toMatchObject({
        code: "REQUEST_CANCELLED",
        statusCode: 499,
      });

      expect(clearSpy).toHaveBeenCalled();
      expect(removeSpy).toHaveBeenCalledTimes(1);
    });

    it("tetap melempar GROQ_TIMEOUT (504) saat timeout internal habis meski signal pemanggil aktif", async () => {
      const controller = new AbortController();
      const fetchMock = vi.fn().mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              reject(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
            });
          })
      );

      await expect(
        generateGroqChatReply(
          {
            messages: [{ role: "user", content: "x" }],
            timeoutMs: 20,
            signal: controller.signal,
          },
          fetchMock as unknown as typeof fetch
        )
      ).rejects.toMatchObject({
        code: "GROQ_TIMEOUT",
        statusCode: 504,
      });
    });

    it("menolak respons dengan finish_reason='content_filter' meskipun terdapat teks parsial", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse(200, {
          model: "qwen/qwen3.8-27b",
          choices: [
            {
              finish_reason: "content_filter",
              message: {
                content: "Potongan teks sebelum terblokir",
              },
            },
          ],
        })
      );

      await expect(
        generateGroqChatReply(
          { messages: [{ role: "user", content: "uji filter" }] },
          fetchMock as unknown as typeof fetch
        )
      ).rejects.toMatchObject({
        code: "GROQ_EMPTY_RESPONSE",
        statusCode: 502,
        message: expect.stringContaining("filter keamanan"),
      });
    });

    it("membedakan HTTP 429 TPM (token_limit), RPM (rate_limit), dan quota_exhausted dengan header Retry-After & x-ratelimit-* tanpa retry berlebih", async () => {
      const tpmFetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse(
          429,
          {
            error: {
              message: "Rate limit reached for model `qwen/qwen3.8-27b`: Limit 6000 tokens per minute (TPM).",
              type: "tokens",
              code: "rate_limit_exceeded",
            },
          },
          {
            "retry-after": "18",
            "x-ratelimit-limit-tokens": "6000",
            "x-ratelimit-remaining-tokens": "0",
            "x-ratelimit-reset-tokens": "18.5s",
          }
        )
      );

      let tpmErr: unknown;
      try {
        await generateGroqChatReply(
          { messages: [{ role: "user", content: "uji tpm" }] },
          tpmFetchMock as unknown as typeof fetch
        );
      } catch (err) {
        tpmErr = err;
      }

      expect(tpmFetchMock).toHaveBeenCalledTimes(1);
      expect(tpmErr).toBeInstanceOf(GroqServiceError);
      const tpmServiceErr = tpmErr as GroqServiceError;
      expect(tpmServiceErr.code).toBe("GROQ_RATE_LIMIT");
      expect(tpmServiceErr.statusCode).toBe(429);
      expect(tpmServiceErr.message).toContain("TPM");
      expect(tpmServiceErr.message).toContain("18 detik");
      expect(tpmServiceErr.rateLimitInfo).toEqual({
        category: "token_limit",
        retryAfterSeconds: 18,
        retryAfterMs: 18_000,
        retryAfterRaw: "18",
        limitTokens: "6000",
        remainingTokens: "0",
        resetTokens: "18.5s",
        resetTokensMs: 18_500,
        upstreamType: "tokens",
        upstreamCode: "rate_limit_exceeded",
        sanitizedUpstreamMessage:
          "Rate limit reached for model `qwen/qwen3.8-27b`: Limit 6000 tokens per minute (TPM).",
      });

      const rpmFetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse(
          429,
          {
            error: {
              message: "Too many requests per minute (RPM).",
              type: "requests",
              code: "rate_limit_exceeded",
            },
          },
          {
            "x-ratelimit-limit-requests": "30",
            "x-ratelimit-remaining-requests": "0",
            "x-ratelimit-reset-requests": "4s",
          }
        )
      );

      let rpmErr: unknown;
      try {
        await generateGroqChatReply(
          { messages: [{ role: "user", content: "uji rpm" }] },
          rpmFetchMock as unknown as typeof fetch
        );
      } catch (err) {
        rpmErr = err;
      }

      expect(rpmFetchMock).toHaveBeenCalledTimes(1);
      const rpmServiceErr = rpmErr as GroqServiceError;
      expect(rpmServiceErr.code).toBe("GROQ_RATE_LIMIT");
      expect(rpmServiceErr.message).toContain("RPM");
      expect(rpmServiceErr.message).toContain("4s");
      expect(rpmServiceErr.rateLimitInfo?.category).toBe("rate_limit");
      expect(rpmServiceErr.rateLimitInfo?.limitRequests).toBe("30");

      const futureHttpDate = new Date(Date.now() + 25_000).toUTCString();
      const quotaFetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse(
          429,
          {
            error: {
              message: "You exceeded your current quota, please check your plan.",
              type: "insufficient_quota",
              code: "insufficient_quota",
            },
          },
          {
            "retry-after": futureHttpDate,
          }
        )
      );

      let quotaErr: unknown;
      try {
        await generateGroqChatReply(
          { messages: [{ role: "user", content: "uji quota" }] },
          quotaFetchMock as unknown as typeof fetch
        );
      } catch (err) {
        quotaErr = err;
      }

      const quotaServiceErr = quotaErr as GroqServiceError;
      expect(quotaServiceErr.code).toBe("GROQ_RATE_LIMIT");
      expect(quotaServiceErr.statusCode).toBe(429);
      expect(quotaServiceErr.rateLimitInfo?.category).toBe("quota_exhausted");
      expect(quotaServiceErr.rateLimitInfo?.retryAfterSeconds).toBeGreaterThanOrEqual(20);
    });

    it("tidak membocorkan secret/header sensitif pada diagnostik HTTP 429 Groq", async () => {
      const secretHeader = FAKE_GROQ_KEY;
      const fetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse(
          429,
          {
            error: {
              message: `Rate limit for Bearer ${FAKE_GROQ_KEY}`,
              type: "tokens",
              code: FAKE_GROQ_KEY,
            },
          },
          {
            "retry-after": secretHeader,
            "x-ratelimit-reset-tokens": `Bearer ${FAKE_GROQ_KEY}`,
          }
        )
      );

      let caught: unknown;
      try {
        await generateGroqChatReply(
          { messages: [{ role: "user", content: "uji sanitasi 429" }] },
          fetchMock as unknown as typeof fetch
        );
      } catch (err) {
        caught = err;
      }

      const err = caught as GroqServiceError;
      expect(err.code).toBe("GROQ_RATE_LIMIT");
      expect(err.message).not.toContain(FAKE_GROQ_KEY);
      expect(JSON.stringify(err.rateLimitInfo)).not.toContain(FAKE_GROQ_KEY);
      expect(err.rateLimitInfo?.retryAfterRaw).toBeUndefined();
      expect(err.rateLimitInfo?.resetTokens).toBeUndefined();
      expect(err.rateLimitInfo?.upstreamCode).toBeUndefined();
    });

    it("menangkap serta menormalisasi usage token Groq (reasoning <= completion, null/tidak valid, overflow, 0, dan usage null) serta emisi telemetry sebelum error", async () => {
      const fetchWithUsage = vi.fn().mockResolvedValue(
        mockJsonResponse(200, {
          model: "qwen/qwen3.8-27b",
          choices: [
            {
              finish_reason: "stop",
              message: { content: "Jawaban ringkas Qwen" },
            },
          ],
          usage: {
            prompt_tokens: 140,
            completion_tokens: 320,
            total_tokens: 460,
            completion_tokens_details: {
              reasoning_tokens: 180,
            },
          },
        })
      );

      const telemetryWithUsage: Array<Record<string, unknown>> = [];
      await generateGroqChatReply(
        {
          messages: [{ role: "user", content: "Halo" }],
          onTelemetry: (t) => telemetryWithUsage.push({ ...t }),
        },
        fetchWithUsage as unknown as typeof fetch
      );

      expect(telemetryWithUsage[0]).toEqual({
        provider: "groq",
        requestedModel: "qwen/qwen3.8-27b",
        executedModel: "qwen/qwen3.8-27b",
        upstreamModel: "qwen/qwen3.8-27b",
        finishReason: "stop",
        truncated: false,
        tokenUsage: {
          promptTokens: 140,
          outputTokens: 140,
          completionTokensRaw: 320,
          thoughtsTokens: 180,
          totalTokens: 460,
          normalizationStatus: "derived_completion_minus_reasoning",
        },
      });

      // reasoning_tokens bernilai null -> tidak mengarang output hasil pengurangan, raw tetap terjaga
      const telemetryNullReasoning: Array<Record<string, unknown>> = [];
      await generateGroqChatReply(
        {
          messages: [{ role: "user", content: "Halo" }],
          onTelemetry: (t) => telemetryNullReasoning.push({ ...t }),
        },
        vi.fn().mockResolvedValue(
          mockJsonResponse(200, {
            model: "qwen/qwen3.8-27b",
            choices: [{ finish_reason: "stop", message: { content: "OK" } }],
            usage: {
              prompt_tokens: 120,
              completion_tokens: 260,
              total_tokens: 380,
              completion_tokens_details: {
                reasoning_tokens: null,
              },
            },
          })
        ) as unknown as typeof fetch
      );

      expect(telemetryNullReasoning[0]?.tokenUsage).toEqual({
        promptTokens: 120,
        outputTokens: null,
        completionTokensRaw: 260,
        totalTokens: 380,
        normalizationStatus: "unnormalized_reasoning_unavailable",
      });

      // reasoning_tokens > completion_tokens -> jangan mengurangi, pertahankan total_tokens mentah
      const telemetryExceedingReasoning: Array<Record<string, unknown>> = [];
      await generateGroqChatReply(
        {
          messages: [{ role: "user", content: "Halo" }],
          onTelemetry: (t) => telemetryExceedingReasoning.push({ ...t }),
        },
        vi.fn().mockResolvedValue(
          mockJsonResponse(200, {
            model: "qwen/qwen3.8-27b",
            choices: [{ finish_reason: "stop", message: { content: "OK" } }],
            usage: {
              prompt_tokens: 50,
              completion_tokens: 100,
              total_tokens: 300,
              completion_tokens_details: {
                reasoning_tokens: 150,
              },
            },
          })
        ) as unknown as typeof fetch
      );

      expect(telemetryExceedingReasoning[0]?.tokenUsage).toEqual({
        promptTokens: 50,
        outputTokens: null,
        completionTokensRaw: 100,
        thoughtsTokens: 150,
        totalTokens: 300,
        normalizationStatus: "unnormalized_reasoning_exceeds_completion",
      });

      // output token bernilai 0 valid (completion_tokens === reasoning_tokens)
      const telemetryZeroOutput: Array<Record<string, unknown>> = [];
      await generateGroqChatReply(
        {
          messages: [{ role: "user", content: "Halo" }],
          onTelemetry: (t) => telemetryZeroOutput.push({ ...t }),
        },
        vi.fn().mockResolvedValue(
          mockJsonResponse(200, {
            model: "qwen/qwen3.8-27b",
            choices: [{ finish_reason: "stop", message: { content: "OK" } }],
            usage: {
              prompt_tokens: 40,
              completion_tokens: 180,
              total_tokens: 220,
              completion_tokens_details: {
                reasoning_tokens: 180,
              },
            },
          })
        ) as unknown as typeof fetch
      );

      expect(telemetryZeroOutput[0]?.tokenUsage).toEqual({
        promptTokens: 40,
        outputTokens: 0,
        completionTokensRaw: 180,
        thoughtsTokens: 180,
        totalTokens: 220,
        normalizationStatus: "derived_completion_minus_reasoning",
      });

      // usage: null dan usage: {} -> tidak ada tokenUsage palsu
      for (const emptyUsage of [null, {}]) {
        const telemetryNoUsage: Array<Record<string, unknown>> = [];
        await generateGroqChatReply(
          {
            messages: [{ role: "user", content: "Halo" }],
            onTelemetry: (t) => telemetryNoUsage.push({ ...t }),
          },
          vi.fn().mockResolvedValue(
            mockJsonResponse(200, {
              model: "qwen/qwen3.8-27b",
              choices: [{ finish_reason: "stop", message: { content: "OK" } }],
              usage: emptyUsage,
            })
          ) as unknown as typeof fetch
        );
        expect(telemetryNoUsage[0]).not.toHaveProperty("tokenUsage");
      }

      // Emisi onTelemetry dengan tokenUsage sebelum GROQ_EMPTY_RESPONSE (length + content_filter)
      const emptyLengthTelemetry: Array<Record<string, unknown>> = [];
      await expect(
        generateGroqChatReply(
          {
            messages: [{ role: "user", content: "Kompleks" }],
            onTelemetry: (t) => emptyLengthTelemetry.push({ ...t }),
          },
          vi.fn().mockResolvedValue(
            mockJsonResponse(200, {
              model: "qwen/qwen3.8-27b",
              choices: [
                {
                  finish_reason: "length",
                  message: { content: "<think>berpikir panjang belum tutup" },
                },
              ],
              usage: {
                prompt_tokens: 100,
                completion_tokens: 4096,
                total_tokens: 4196,
                completion_tokens_details: { reasoning_tokens: 4096 },
              },
            })
          ) as unknown as typeof fetch
        )
      ).rejects.toMatchObject({ code: "GROQ_EMPTY_RESPONSE" });

      expect(emptyLengthTelemetry[0]).toMatchObject({
        finishReason: "length",
        truncated: true,
        tokenUsage: {
          promptTokens: 100,
          outputTokens: 0,
          completionTokensRaw: 4096,
          thoughtsTokens: 4096,
          totalTokens: 4196,
        },
      });
      expect(emptyLengthTelemetry[0]).not.toHaveProperty("truncationTelemetry");

      const contentFilterTelemetry: Array<Record<string, unknown>> = [];
      await expect(
        generateGroqChatReply(
          {
            messages: [{ role: "user", content: "Uji filter" }],
            onTelemetry: (t) => contentFilterTelemetry.push({ ...t }),
          },
          vi.fn().mockResolvedValue(
            mockJsonResponse(200, {
              model: "qwen/qwen3.8-27b",
              choices: [
                {
                  finish_reason: "content_filter",
                  message: { content: "Potongan terblokir" },
                },
              ],
              usage: {
                prompt_tokens: 80,
                completion_tokens: 20,
                total_tokens: 100,
              },
            })
          ) as unknown as typeof fetch
        )
      ).rejects.toMatchObject({ code: "GROQ_EMPTY_RESPONSE" });

      expect(contentFilterTelemetry[0]).toMatchObject({
        finishReason: "content_filter",
        truncated: false,
        tokenUsage: {
          promptTokens: 80,
          outputTokens: null,
          completionTokensRaw: 20,
          totalTokens: 100,
        },
      });
    });

    it("mengurai durasi header Groq 1ms, 32.28s, 2m52.8s serta menangani header kosong/tidak dikenal secara aman", async () => {
      expect(parseGroqRateLimitDurationMs("1ms")).toBe(1);
      expect(parseGroqRateLimitDurationMs("32.28s")).toBe(32_280);
      expect(parseGroqRateLimitDurationMs("2m52.8s")).toBe(172_800);
      expect(parseGroqRateLimitDurationMs("")).toBeUndefined();
      expect(parseGroqRateLimitDurationMs("unknown-format")).toBeUndefined();

      const liveStyleMock = vi.fn().mockResolvedValue(
        mockJsonResponse(
          429,
          {
            error: {
              message: `Limit 8000 TPM, reset in 1ms with x-api-key=${FAKE_GROQ_KEY}`,
              type: "tokens",
              code: "rate_limit_exceeded",
            },
          },
          {
            "x-ratelimit-limit-requests": "1000",
            "x-ratelimit-remaining-requests": "998",
            "x-ratelimit-reset-requests": "2m52.8s",
            "x-ratelimit-limit-tokens": "8000",
            "x-ratelimit-remaining-tokens": "8000",
            "x-ratelimit-reset-tokens": "1ms",
          }
        )
      );

      let liveErr: unknown;
      try {
        await generateGroqChatReply(
          { messages: [{ role: "user", content: "uji QM21 rate limit" }] },
          liveStyleMock as unknown as typeof fetch
        );
      } catch (err) {
        liveErr = err;
      }

      expect(liveErr).toBeInstanceOf(GroqServiceError);
      const rateErr = liveErr as GroqServiceError;
      expect(rateErr.rateLimitInfo).toEqual({
        category: "token_limit",
        limitRequests: "1000",
        remainingRequests: "998",
        resetRequests: "2m52.8s",
        resetRequestsMs: 172_800,
        limitTokens: "8000",
        remainingTokens: "8000",
        resetTokens: "1ms",
        resetTokensMs: 1,
        upstreamType: "tokens",
        upstreamCode: "rate_limit_exceeded",
        sanitizedUpstreamMessage: "Limit 8000 TPM, reset in 1ms with x-api-key=[REDACTED_SECRET]",
      });
      expect(JSON.stringify(rateErr.rateLimitInfo)).not.toContain(FAKE_GROQ_KEY);

      // Header kosong & format tidak dikenal tetap aman (header aman mentah tersimpan, nilai ms undefined)
      const unknownFormatMock = vi.fn().mockResolvedValue(
        mockJsonResponse(
          429,
          {
            error: {
              message: "Rate limit hit.",
              type: "tokens",
              code: "rate_limit_exceeded",
            },
          },
          {
            "x-ratelimit-reset-tokens": "soon",
            "x-ratelimit-reset-requests": "   ",
          }
        )
      );

      let unknownErr: unknown;
      try {
        await generateGroqChatReply(
          { messages: [{ role: "user", content: "uji unknown header" }] },
          unknownFormatMock as unknown as typeof fetch
        );
      } catch (err) {
        unknownErr = err;
      }

      const unknownRateErr = unknownErr as GroqServiceError;
      expect(unknownRateErr.rateLimitInfo?.resetTokens).toBe("soon");
      expect(unknownRateErr.rateLimitInfo?.resetTokensMs).toBeUndefined();
      expect(unknownRateErr.rateLimitInfo?.resetRequests).toBeUndefined();
      expect(unknownRateErr.rateLimitInfo?.resetRequestsMs).toBeUndefined();
    });

    it("menangkap error Groq 429 OTPM Limit 1000 dengan resetTokens 1ms dan sisa pesan try again tanpa membocorkan secret", async () => {
      const otpmFetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse(
          429,
          {
            error: {
              message: `Request too large for model \`qwen/qwen3.8-27b\` on output tokens per minute (OTPM): Limit 1000, Requested 1611. Bearer ${FAKE_GROQ_KEY}`,
              type: "tokens",
              code: "rate_limit_exceeded",
            },
          },
          {
            "x-ratelimit-limit-tokens": "8000",
            "x-ratelimit-remaining-tokens": "8000",
            "x-ratelimit-reset-tokens": "1ms",
            "x-ratelimit-limit-requests": "1000",
            "x-ratelimit-remaining-requests": "962",
            "x-ratelimit-reset-requests": "54m43.2s",
          }
        )
      );

      let caughtOtpm: unknown;
      try {
        await generateGroqChatReply(
          { messages: [{ role: "user", content: "uji OTPM 1000" }] },
          otpmFetchMock as unknown as typeof fetch
        );
      } catch (err) {
        caughtOtpm = err;
      }

      expect(caughtOtpm).toBeInstanceOf(GroqServiceError);
      const otpmErr = caughtOtpm as GroqServiceError;
      expect(otpmErr.code).toBe("GROQ_RATE_LIMIT");
      expect(otpmErr.rateLimitInfo).toMatchObject({
        category: "token_limit",
        limitTokens: "8000",
        remainingTokens: "8000",
        resetTokens: "1ms",
        resetTokensMs: 1,
        upstreamCode: "rate_limit_exceeded",
      });
      expect(otpmErr.rateLimitInfo?.sanitizedUpstreamMessage).toContain(
        "output tokens per minute (OTPM)"
      );
      expect(otpmErr.rateLimitInfo?.sanitizedUpstreamMessage).not.toContain(FAKE_GROQ_KEY);
    });
  });
});

