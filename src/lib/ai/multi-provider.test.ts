import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { redactSecrets } from "@/lib/security/sanitize";
import {
  loadSettings,
  saveSettings,
  SETTINGS_STORAGE_KEY,
  DEFAULT_ANALYSIS_SETTINGS,
} from "@/lib/storage/settings";
import {
  isModelSupportedByProvider,
  formatModelDisplayBadge,
  AI_MODEL_CATALOG,
} from "./model-catalog";
import { dispatchChatGeneration } from "./registry";
import * as geminiClient from "@/lib/gemini/client";
import * as groqClient from "@/lib/groq/client";
import { GroqServiceError } from "@/lib/groq/client";
import { RequestCancelledError } from "./cancellation";
import { dispatchViaProjectRegistry } from "../../../scripts/benchmark/runner";

describe("Multi-provider: redaksi, penyimpanan, dan katalog", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("redactSecrets menyensor pola API key Groq (gsk_...)", () => {
    const text = "key=gsk_abcdefghijklmnopqrstuvwxyz0123456789ABCD bocor";
    const redacted = redactSecrets(text);
    expect(redacted).not.toContain("gsk_abcdefghijklmnopqrstuvwxyz");
    expect(redacted).toContain("[REDACTED_API_KEY]");
  });

  it("pengaturan lama tanpa provider/model tetap valid (kompatibel mundur)", () => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(DEFAULT_ANALYSIS_SETTINGS));
    const loaded = loadSettings();
    expect(loaded.provider).toBeUndefined();
    expect(loaded.responseLanguage).toBe("id");
  });

  it("menyimpan dan memuat pilihan provider/model; menolak kombinasi tidak valid", () => {
    expect(
      saveSettings({ ...DEFAULT_ANALYSIS_SETTINGS, provider: "groq", model: "qwen/qwen3.8-27b" })
    ).toBe(true);
    expect(loadSettings().provider).toBe("groq");
    expect(loadSettings().model).toBe("qwen/qwen3.8-27b");

    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_ANALYSIS_SETTINGS, provider: "gemini", model: "qwen/qwen3.8-27b" })
    );
    expect(loadSettings()).toEqual(DEFAULT_ANALYSIS_SETTINGS);

    // Model lama qwen/qwen3-32b yang sudah dihapus ditolak dan kembali ke default aman
    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_ANALYSIS_SETTINGS, provider: "groq", model: "qwen/qwen3-32b" })
    );
    expect(loadSettings()).toEqual(DEFAULT_ANALYSIS_SETTINGS);
  });

  it("katalog: Gemini 4 Hydrogen default pertama, qwen/qwen3-32b & model deprecated ditolak, qwen/qwen3.8-27b aktif", () => {
    expect(AI_MODEL_CATALOG[0]?.provider).toBe("gemini");
    expect(AI_MODEL_CATALOG[0]?.modelId).toBe("gemini-4-hydrogen");
    expect(AI_MODEL_CATALOG[1]?.modelId).toBe("qwen/qwen3.8-27b");
    expect(isModelSupportedByProvider("gemini", "gemini-4-hydrogen")).toBe(true);
    expect(isModelSupportedByProvider("gemini", "gemini-3.6-flash")).toBe(true);
    expect(isModelSupportedByProvider("gemini", "gemini-3.5-flash")).toBe(false);
    expect(isModelSupportedByProvider("gemini", "gemini-flash-lite-latest")).toBe(false);
    expect(isModelSupportedByProvider("groq", "qwen/qwen3.8-27b")).toBe(true);
    expect(isModelSupportedByProvider("groq", "qwen/qwen3-32b")).toBe(false);
    expect(isModelSupportedByProvider("groq", "gemini-4-hydrogen")).toBe(false);
    expect(isModelSupportedByProvider("gemini", "qwen/qwen3.8-27b")).toBe(false);
  });

  it("formatModelDisplayBadge menampilkan label ringkas Qwen dan Gemini", () => {
    expect(formatModelDisplayBadge("qwen/qwen3.8-27b", "groq")).toBe("Qwen");
    expect(formatModelDisplayBadge("gemini-4-hydrogen", "gemini")).toBe("Gemini");
  });

  it("dispatchChatGeneration meneruskan model dan enableFallback ke GeminiProvider", async () => {
    const geminiSpy = vi
      .spyOn(geminiClient, "generateChatReply")
      .mockResolvedValue({ reply: "Pinned OK", model: "gemini-3.5-flash-lite" });

    const result = await dispatchChatGeneration({
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      enableFallback: false,
      messages: [{ role: "user", content: "Halo" }],
    });

    expect(geminiSpy).toHaveBeenCalledTimes(1);
    expect(geminiSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gemini-3.5-flash-lite",
        enableFallback: false,
      })
    );
    expect(result).toEqual({
      reply: "Pinned OK",
      model: "gemini-3.5-flash-lite",
      provider: "gemini",
      fallbackUsed: false,
      primaryErrorCode: null,
    });
  });

  it("dispatchChatGeneration menolak model tidak terdaftar dengan typed provider error tanpa membocorkan input mentah", async () => {
    await expect(
      dispatchChatGeneration({
        provider: "gemini",
        model: "gemini-untrusted-model",
        messages: [{ role: "user", content: "Halo" }],
      })
    ).rejects.toSatisfy((error: unknown) => {
      return (
        error instanceof geminiClient.GeminiServiceError &&
        error.code === "GEMINI_MODEL_NOT_FOUND" &&
        error.statusCode === 503 &&
        !error.message.includes("gemini-untrusted-model")
      );
    });

    await expect(
      dispatchChatGeneration({
        provider: "groq",
        model: "qwen/qwen3-32b",
        messages: [{ role: "user", content: "Halo" }],
      })
    ).rejects.toSatisfy((error: unknown) => {
      return (
        error instanceof GroqServiceError &&
        error.code === "GROQ_MODEL_NOT_FOUND" &&
        error.statusCode === 503 &&
        !error.message.includes("qwen/qwen3-32b")
      );
    });
  });
});

describe("Controlled Cross-Provider Fallback (TD-028)", () => {
  const originalEnv = { ...process.env };
  const sampleMessages = [{ role: "user" as const, content: "Jelaskan error TypeError" }];

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.GEMINI_API_KEY = "AIzaSyFallbackPrimarySecret1234567890123";
    process.env.GROQ_API_KEY = "gsk_FallbackSecondarySecret12345678901234";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("1. Gemini sukses → Qwen tidak dipanggil dan metadata mencatat Gemini tanpa fallback", async () => {
    const geminiSpy = vi.spyOn(geminiClient, "generateChatReply").mockResolvedValue({
      reply: "Jawaban dari Gemini",
      model: "gemini-4-hydrogen",
    });
    const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply");

    const result = await dispatchChatGeneration({ messages: sampleMessages });

    expect(geminiSpy).toHaveBeenCalledTimes(1);
    expect(groqSpy).not.toHaveBeenCalled();
    expect(result).toEqual({
      reply: "Jawaban dari Gemini",
      model: "gemini-4-hydrogen",
      provider: "gemini",
      fallbackUsed: false,
      primaryErrorCode: null,
    });
  });

  it("2. Gemini quota exhausted & temporary rate limit → Qwen dipanggil dan metadata fallback tercatat", async () => {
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
        new geminiClient.GeminiServiceError("GEMINI_RATE_LIMIT", "Rate limit sementara", 429, {
          upstreamStatus: 429,
          isTransientOverload: false,
          limitCategory: "rate_limit",
        })
      );
    const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply").mockResolvedValue({
      reply: "Jawaban dari Qwen",
      model: "qwen/qwen3.8-27b",
    });

    const resQuota = await dispatchChatGeneration({
      provider: "gemini",
      model: "gemini-4-hydrogen",
      messages: sampleMessages,
    });
    const resTempLimit = await dispatchChatGeneration({
      messages: sampleMessages,
    });

    expect(geminiSpy).toHaveBeenCalledTimes(2);
    expect(groqSpy).toHaveBeenCalledTimes(2);
    expect(groqSpy).toHaveBeenCalledWith(
      expect.objectContaining({ model: "qwen/qwen3.8-27b" })
    );
    expect(resQuota).toEqual({
      reply: "Jawaban dari Qwen",
      model: "qwen/qwen3.8-27b",
      provider: "groq",
      fallbackUsed: true,
      primaryErrorCode: "GEMINI_RATE_LIMIT",
    });
    expect(resTempLimit).toEqual(resQuota);
  });

  it("3. Gemini 503 overload → Qwen dipanggil dengan metadata transparan", async () => {
    vi.spyOn(geminiClient, "generateChatReply").mockRejectedValue(
      new geminiClient.GeminiServiceError("GEMINI_PROVIDER_ERROR", "Model overloaded", 503, {
        upstreamStatus: 503,
        isTransientOverload: true,
      })
    );
    const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply").mockResolvedValue({
      reply: "Fallback 503 ke Qwen",
      model: "qwen/qwen3.8-27b",
    });

    const result = await dispatchChatGeneration({ messages: sampleMessages });

    expect(groqSpy).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      reply: "Fallback 503 ke Qwen",
      model: "qwen/qwen3.8-27b",
      provider: "groq",
      fallbackUsed: true,
      primaryErrorCode: "GEMINI_PROVIDER_ERROR",
    });
  });

  it("4. Gemini timeout → Qwen dipanggil dengan meneruskan timeout & AbortSignal", async () => {
    const controller = new AbortController();
    vi.spyOn(geminiClient, "generateChatReply").mockRejectedValue(
      new geminiClient.GeminiServiceError("GEMINI_TIMEOUT", "Timeout", 504)
    );
    const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply").mockResolvedValue({
      reply: "Fallback timeout ke Qwen",
      model: "qwen/qwen3.8-27b",
    });

    const result = await dispatchChatGeneration({
      messages: sampleMessages,
      timeoutMs: 15_000,
      signal: controller.signal,
    });

    expect(groqSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "qwen/qwen3.8-27b",
        timeoutMs: 15_000,
        signal: controller.signal,
      })
    );
    expect(result).toEqual({
      reply: "Fallback timeout ke Qwen",
      model: "qwen/qwen3.8-27b",
      provider: "groq",
      fallbackUsed: true,
      primaryErrorCode: "GEMINI_TIMEOUT",
    });
  });

  it("5. Gemini config error / API key tidak tersedia dan Groq tersedia → Qwen dipanggil", async () => {
    delete process.env.GEMINI_API_KEY;
    const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply").mockResolvedValue({
      reply: "Fallback config ke Qwen",
      model: "qwen/qwen3.8-27b",
    });

    const result = await dispatchChatGeneration({ messages: sampleMessages });

    expect(groqSpy).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      reply: "Fallback config ke Qwen",
      model: "qwen/qwen3.8-27b",
      provider: "groq",
      fallbackUsed: true,
      primaryErrorCode: "GEMINI_CONFIG_ERROR",
    });
  });

  it("6. Gemini authentication error → tidak fallback ke Qwen", async () => {
    vi.spyOn(geminiClient, "generateChatReply").mockRejectedValue(
      new geminiClient.GeminiServiceError("GEMINI_AUTH_ERROR", "API key tidak valid", 503)
    );
    const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply");

    await expect(dispatchChatGeneration({ messages: sampleMessages })).rejects.toMatchObject({
      code: "GEMINI_AUTH_ERROR",
      statusCode: 503,
    });
    expect(groqSpy).not.toHaveBeenCalled();
  });

  it("7. Gemini validation error (model tidak valid / upstream 400) → tidak fallback ke Qwen", async () => {
    const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply");

    await expect(
      dispatchChatGeneration({
        provider: "gemini",
        model: "invalid-gemini-model",
        messages: sampleMessages,
      })
    ).rejects.toMatchObject({ code: "GEMINI_MODEL_NOT_FOUND", statusCode: 503 });

    vi.spyOn(geminiClient, "generateChatReply").mockRejectedValueOnce(
      new geminiClient.GeminiServiceError("GEMINI_PROVIDER_ERROR", "Bad request", 502, {
        upstreamStatus: 400,
        isTransientOverload: false,
      })
    );

    await expect(dispatchChatGeneration({ messages: sampleMessages })).rejects.toMatchObject({
      code: "GEMINI_PROVIDER_ERROR",
      statusCode: 502,
    });
    expect(groqSpy).not.toHaveBeenCalled();
  });

  it("8. Gemini safety block / empty response (dan non-allowlist 502) → tidak fallback ke Qwen", async () => {
    const geminiSpy = vi
      .spyOn(geminiClient, "generateChatReply")
      .mockRejectedValueOnce(
        new geminiClient.GeminiServiceError(
          "GEMINI_EMPTY_RESPONSE",
          "Diblokir filter keamanan",
          502
        )
      )
      .mockRejectedValueOnce(
        new geminiClient.GeminiServiceError("GEMINI_PROVIDER_ERROR", "Generic error", 502, {
          upstreamStatus: 502,
          isTransientOverload: false,
        })
      );
    const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply");

    await expect(dispatchChatGeneration({ messages: sampleMessages })).rejects.toMatchObject({
      code: "GEMINI_EMPTY_RESPONSE",
    });
    await expect(dispatchChatGeneration({ messages: sampleMessages })).rejects.toMatchObject({
      code: "GEMINI_PROVIDER_ERROR",
      statusCode: 502,
    });
    expect(geminiSpy).toHaveBeenCalledTimes(2);
    expect(groqSpy).not.toHaveBeenCalled();
  });

  it("9. User cancellation (sebelum/saat Gemini/saat Groq fallback) → tidak fallback dan melempar RequestCancelledError", async () => {
    const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply");

    // 9a. Abort sebelum dimulai
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      dispatchChatGeneration({ messages: sampleMessages, signal: preAborted.signal })
    ).rejects.toBeInstanceOf(RequestCancelledError);

    // 9b. Abort saat Gemini berjalan -> tidak memanggil Qwen
    const duringGemini = new AbortController();
    vi.spyOn(geminiClient, "generateChatReply").mockImplementationOnce(async () => {
      duringGemini.abort();
      throw new RequestCancelledError();
    });
    await expect(
      dispatchChatGeneration({ messages: sampleMessages, signal: duringGemini.signal })
    ).rejects.toBeInstanceOf(RequestCancelledError);
    expect(groqSpy).not.toHaveBeenCalled();

    // 9c. Abort saat fallback Groq berjalan -> tetap melempar RequestCancelledError (tanpa retry ulang)
    const duringGroq = new AbortController();
    vi.spyOn(geminiClient, "generateChatReply").mockRejectedValueOnce(
      new geminiClient.GeminiServiceError("GEMINI_PROVIDER_ERROR", "Overload", 503, {
        upstreamStatus: 503,
        isTransientOverload: true,
      })
    );
    groqSpy.mockImplementationOnce(async () => {
      duringGroq.abort();
      throw new RequestCancelledError();
    });
    await expect(
      dispatchChatGeneration({ messages: sampleMessages, signal: duringGroq.signal })
    ).rejects.toBeInstanceOf(RequestCancelledError);
    expect(groqSpy).toHaveBeenCalledTimes(1);
  });

  it("10. Gemini gagal dan Qwen gagal → error aman tanpa secret/detail mentah dikembalikan (tanpa retry loop)", async () => {
    vi.spyOn(geminiClient, "generateChatReply").mockRejectedValueOnce(
      new geminiClient.GeminiServiceError("GEMINI_RATE_LIMIT", "Kuota habis", 429)
    );
    const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply").mockRejectedValueOnce(
      new GroqServiceError(
        "GROQ_RATE_LIMIT",
        `Raw upstream failure ${process.env.GROQ_API_KEY} ${process.env.GEMINI_API_KEY}`,
        429
      )
    );

    await expect(dispatchChatGeneration({ messages: sampleMessages })).rejects.toSatisfy(
      (err: unknown) => {
        return (
          err instanceof GroqServiceError &&
          err.code === "GROQ_RATE_LIMIT" &&
          err.statusCode === 429 &&
          !err.message.includes("gsk_FallbackSecondarySecret") &&
          !err.message.includes("AIzaSyFallbackPrimarySecret") &&
          !err.message.includes("Raw upstream failure") &&
          err.message.includes("Gemini") &&
          err.message.includes("Qwen")
        );
      }
    );
    expect(groqSpy).toHaveBeenCalledTimes(1);
  });

  it("11. Mode benchmark dengan enableFallback=false tidak pernah melakukan cross-provider fallback", async () => {
    vi.spyOn(geminiClient, "generateChatReply").mockRejectedValue(
      new geminiClient.GeminiServiceError("GEMINI_RATE_LIMIT", "Kuota habis", 429, {
        upstreamStatus: 429,
        isTransientOverload: false,
        limitCategory: "quota_exhausted",
      })
    );
    const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply");

    await expect(
      dispatchChatGeneration({
        provider: "gemini",
        model: "gemini-4-hydrogen",
        enableFallback: false,
        messages: sampleMessages,
      })
    ).rejects.toMatchObject({ code: "GEMINI_RATE_LIMIT", statusCode: 429 });

    await expect(
      dispatchViaProjectRegistry({
        provider: "gemini",
        model: "gemini-4-hydrogen",
        settings: DEFAULT_ANALYSIS_SETTINGS,
        enableFallback: false,
        timeoutMs: 60_000,
        messages: sampleMessages,
      })
    ).rejects.toMatchObject({ code: "GEMINI_RATE_LIMIT", statusCode: 429 });

    expect(groqSpy).not.toHaveBeenCalled();
  });
});

