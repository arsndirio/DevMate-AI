import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  generateChatReply,
  GeminiServiceError,
  type GeminiModelsLike,
} from "./client";

describe("Audit & Pengujian Automatic Model Fallback (src/lib/gemini/client.ts)", () => {
  const originalEnv = { ...process.env };
  const FAKE_API_KEY = "AIzaSyTestApiKeyForAudit123456789";

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.GEMINI_API_KEY = FAKE_API_KEY;
    process.env.GEMINI_MODEL = "gemini-4-hydrogen";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("Skenario 1: Model utama gagal 503 (high demand), model cadangan pertama berhasil", async () => {
    const highDemandErr = Object.assign(
      new Error(
        '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
      ),
      { status: 503 }
    );

    const generateSpy = vi
      .fn()
      .mockRejectedValueOnce(highDemandErr)
      .mockResolvedValueOnce({ text: "Solusi berhasil dari gemini-3.6-flash" });

    const mockClient: GeminiModelsLike = {
      generateContent: generateSpy,
    };

    const userMessage = "Bagaimana cara menangani unhandled promise rejection?";
    const result = await generateChatReply(
      {
        messages: [{ role: "user", content: userMessage }],
        settings: {
          responseLanguage: "id",
          experienceLevel: "intermediate",
          programmingLanguage: "typescript",
          analysisFocus: "error",
        },
        enableFallback: true,
      },
      mockClient
    );

    // 1. Verifikasi hasil dan model yang digunakan
    expect(result.reply).toBe("Solusi berhasil dari gemini-3.6-flash");
    expect(result.model).toBe("gemini-3.6-flash");

    // 2. Verifikasi pemanggilan tepat 2 kali
    expect(generateSpy).toHaveBeenCalledTimes(2);

    // 3. Verifikasi model pada tiap pemanggilan
    expect(generateSpy.mock.calls[0]?.[0]?.model).toBe("gemini-4-hydrogen");
    expect(generateSpy.mock.calls[1]?.[0]?.model).toBe("gemini-3.6-flash");

    // 4. Verifikasi systemInstruction, contents, dan perbedaan config Gemini 4 vs fallback
    const firstCallConfig = generateSpy.mock.calls[0]?.[0];
    const secondCallConfig = generateSpy.mock.calls[1]?.[0];

    expect(secondCallConfig?.contents).toEqual(firstCallConfig?.contents);
    expect(secondCallConfig?.config?.systemInstruction).toEqual(
      firstCallConfig?.config?.systemInstruction
    );
    expect(firstCallConfig?.config?.maxOutputTokens).toBe(4096);
    expect(firstCallConfig?.config?.temperature).toBeUndefined();
    expect(firstCallConfig?.config?.thinkingConfig).toEqual({ thinkingLevel: "MEDIUM" });
    expect(secondCallConfig?.config?.maxOutputTokens).toBe(4096);
    expect(secondCallConfig?.config?.temperature).toBe(0.3);
  });

  it("Skenario 2: Seluruh model gagal 503 (seluruh rantai model mengalami gangguan)", async () => {
    const highDemandErr = Object.assign(
      new Error(
        '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
      ),
      { status: 503 }
    );

    const generateSpy = vi.fn().mockRejectedValue(highDemandErr);

    const mockClient: GeminiModelsLike = {
      generateContent: generateSpy,
    };

    try {
      await generateChatReply(
        {
          messages: [{ role: "user", content: "Halo" }],
          enableFallback: true,
        },
        mockClient
      );
      expect.fail("Seharusnya melempar GeminiServiceError");
    } catch (err) {
      expect(err).toBeInstanceOf(GeminiServiceError);
      const serviceErr = err as GeminiServiceError;
      expect(serviceErr.code).toBe("GEMINI_PROVIDER_ERROR");
      expect(serviceErr.statusCode).toBe(503);
      expect(serviceErr.message).toContain("lonjakan beban tinggi");

      // Verifikasi seluruh 3 model stabil non-deprecated dalam rantai dicoba secara berurutan
      expect(generateSpy).toHaveBeenCalledTimes(3);
      expect(generateSpy.mock.calls[0]?.[0]?.model).toBe("gemini-4-hydrogen");
      expect(generateSpy.mock.calls[1]?.[0]?.model).toBe("gemini-3.6-flash");
      expect(generateSpy.mock.calls[2]?.[0]?.model).toBe("gemini-3.5-flash-lite");
    }
  });

  it("Skenario 3: API Key tidak valid (401/403) TIDAK memicu retry ke model cadangan", async () => {
    const authErr = Object.assign(
      new Error(`API key not valid: ${FAKE_API_KEY}`),
      { status: 401 }
    );

    const generateSpy = vi.fn().mockRejectedValue(authErr);

    const mockClient: GeminiModelsLike = {
      generateContent: generateSpy,
    };

    try {
      await generateChatReply(
        {
          messages: [{ role: "user", content: "Cek kredensial" }],
          enableFallback: true,
        },
        mockClient
      );
      expect.fail("Seharusnya melempar GEMINI_AUTH_ERROR");
    } catch (err) {
      expect(err).toBeInstanceOf(GeminiServiceError);
      const serviceErr = err as GeminiServiceError;
      expect(serviceErr.code).toBe("GEMINI_AUTH_ERROR");
      expect(serviceErr.statusCode).toBe(503);
      expect(serviceErr.message).toContain("Kredensial GEMINI_API_KEY di server tidak valid");

      // Verifikasi TIDAK ada retry berlebihan: hanya dipanggil 1 kali
      expect(generateSpy).toHaveBeenCalledTimes(1);
      expect(generateSpy.mock.calls[0]?.[0]?.model).toBe("gemini-4-hydrogen");
    }
  });

  it("Skenario 4: Kuota habis / Rate limit (429) TIDAK memicu retry ke model cadangan", async () => {
    const quotaErr = Object.assign(
      new Error("RESOURCE_EXHAUSTED: Quota exceeded for quota metric 'Generate Content API requests'"),
      { status: 429 }
    );

    const generateSpy = vi.fn().mockRejectedValue(quotaErr);

    const mockClient: GeminiModelsLike = {
      generateContent: generateSpy,
    };

    try {
      await generateChatReply(
        {
          messages: [{ role: "user", content: "Cek kuota" }],
          enableFallback: true,
        },
        mockClient
      );
      expect.fail("Seharusnya melempar GEMINI_RATE_LIMIT");
    } catch (err) {
      expect(err).toBeInstanceOf(GeminiServiceError);
      const serviceErr = err as GeminiServiceError;
      expect(serviceErr.code).toBe("GEMINI_RATE_LIMIT");
      expect(serviceErr.statusCode).toBe(429);
      expect(serviceErr.message).toContain("Kuota atau batas permintaan ke layanan Gemini API sedang penuh");

      // Verifikasi TIDAK ada retry berlebihan yang memperparah limit: hanya dipanggil 1 kali
      expect(generateSpy).toHaveBeenCalledTimes(1);
      expect(generateSpy.mock.calls[0]?.[0]?.model).toBe("gemini-4-hydrogen");
    }
  });

  it("Skenario 5: Tidak ada kebocoran API Key atau detail internal pada pesan error dan respons", async () => {
    // 5a. Kegagalan upstream yang memuat API key mentah
    const leakAttemptErr = Object.assign(
      new Error(`Internal provider failure exposing ${FAKE_API_KEY} and sql query select *`),
      { status: 500 }
    );

    const mockClientFail: GeminiModelsLike = {
      generateContent: vi.fn().mockRejectedValue(leakAttemptErr),
    };

    try {
      await generateChatReply(
        {
          messages: [{ role: "user", content: "Kueri rahasia" }],
          enableFallback: true,
        },
        mockClientFail
      );
      expect.fail("Seharusnya melempar error");
    } catch (err) {
      const serviceErr = err as GeminiServiceError;
      expect(serviceErr.message).not.toContain(FAKE_API_KEY);
      expect(serviceErr.message).not.toContain("sql query");
      expect(serviceErr.message).toBe(
        "Terjadi gangguan saat menghubungi layanan AI. Silakan coba kembali beberapa saat lagi."
      );
    }

    // 5b. Respons sukses yang secara tidak sengaja memuat token API key
    const mockClientSuccessWithKey: GeminiModelsLike = {
      generateContent: vi.fn().mockResolvedValue({
        text: `Berikut adalah contoh kunci: ${FAKE_API_KEY} yang berhasil diredaksi.`,
      }),
    };

    const successResult = await generateChatReply(
      {
        messages: [{ role: "user", content: "Halo" }],
        enableFallback: true,
      },
      mockClientSuccessWithKey
    );

    expect(successResult.reply).not.toContain(FAKE_API_KEY);
    expect(successResult.reply).toContain("[REDACTED");
  });

  it("Skenario 6: Budget waktu global habis menghentikan seluruh percobaan berikutnya dan melempar GEMINI_TIMEOUT (504)", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);

    const highDemandErr = Object.assign(
      new Error("This model is currently experiencing high demand."),
      { status: 503 }
    );

    const generateSpy = vi.fn().mockImplementation(async () => {
      // Majukan waktu sebesar 30.001 ms sehingga menghabiskan seluruh budget global (30.000 ms)
      now += 30_001;
      throw highDemandErr;
    });

    const mockClient: GeminiModelsLike = {
      generateContent: generateSpy,
    };

    try {
      await generateChatReply(
        {
          messages: [{ role: "user", content: "Halo" }],
          timeoutMs: 30_000,
          enableFallback: true,
        },
        mockClient
      );
      expect.fail("Seharusnya melempar GEMINI_TIMEOUT");
    } catch (err) {
      expect(err).toBeInstanceOf(GeminiServiceError);
      const serviceErr = err as GeminiServiceError;
      expect(serviceErr.code).toBe("GEMINI_TIMEOUT");
      expect(serviceErr.statusCode).toBe(504);
      expect(serviceErr.message).toContain("melebihi batas waktu tunggu");

      // Verifikasi penghentian: percobaan TIDAK berlanjut ke model berikutnya karena sisa budget habis
      expect(generateSpy).toHaveBeenCalledTimes(1);
    }
  });

  it("Skenario 7: Timeout pada model pertama berhasil fallback ke model kedua dalam sisa budget", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);

    const timeoutErr = Object.assign(new Error("The operation was aborted due to timeout"), {
      name: "AbortError",
    });

    const generateSpy = vi
      .fn()
      .mockImplementationOnce(async () => {
        // Model 1 mengalami timeout setelah 10 detik
        now += 10_000;
        throw timeoutErr;
      })
      .mockImplementationOnce(async () => {
        // Model 2 berhasil dalam sisa budget (20 detik tersisa)
        now += 2_000;
        return { text: "Jawaban fallback setelah timeout model utama" };
      });

    const mockClient: GeminiModelsLike = {
      generateContent: generateSpy,
    };

    const result = await generateChatReply(
      {
        messages: [{ role: "user", content: "Pertanyaan yang sempat tertahan" }],
        timeoutMs: 30_000,
        enableFallback: true,
      },
      mockClient
    );

    expect(result.reply).toBe("Jawaban fallback setelah timeout model utama");
    expect(result.model).toBe("gemini-3.6-flash");
    expect(generateSpy).toHaveBeenCalledTimes(2);
  });

  it("Skenario 8: Pembersihan timer (clearTimeout) dipanggil pada setiap percobaan model", async () => {
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    const highDemandErr = Object.assign(
      new Error("This model is currently experiencing high demand."),
      { status: 503 }
    );

    const generateSpy = vi
      .fn()
      .mockRejectedValueOnce(highDemandErr)
      .mockResolvedValueOnce({ text: "Sukses pada percobaan kedua" });

    const mockClient: GeminiModelsLike = {
      generateContent: generateSpy,
    };

    await generateChatReply(
      {
        messages: [{ role: "user", content: "Tes timer cleanup" }],
        enableFallback: true,
      },
      mockClient
    );

    // Verifikasi clearTimeout dipanggil untuk model pertama (gagal) dan model kedua (sukses)
    expect(clearTimeoutSpy).toHaveBeenCalledTimes(2);
  });

  it("Skenario 9: Mode no-fallback (enableFallback: false) tidak berpindah model pada error 404/503/timeout", async () => {
    const notFoundErr = Object.assign(new Error("NOT_FOUND: Requested model is not found"), {
      status: 404,
    });
    const generateSpy = vi.fn().mockRejectedValue(notFoundErr);

    const mockClient: GeminiModelsLike = {
      generateContent: generateSpy,
    };

    await expect(
      generateChatReply(
        {
          messages: [{ role: "user", content: "Benchmark pinned model" }],
          model: "gemini-3.5-flash-lite",
          enableFallback: false,
        },
        mockClient
      )
    ).rejects.toMatchObject({
      code: "GEMINI_MODEL_NOT_FOUND",
      statusCode: 503,
    });

    expect(generateSpy).toHaveBeenCalledTimes(1);
    expect(generateSpy.mock.calls[0]?.[0]?.model).toBe("gemini-3.5-flash-lite");
  });
});

