import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as geminiClient from "@/lib/gemini/client";
import * as groqClient from "@/lib/groq/client";
import * as aiRegistry from "@/lib/ai/registry";
import { GeminiServiceError } from "@/lib/gemini/client";
import { GroqServiceError } from "@/lib/groq/client";
import {
  TRUNCATED_OUTPUT_NOTICE,
  finalizeTruncatedReplyWithMetadata,
} from "@/lib/ai/output-utils";
import {
  BENCHMARK_CONFIG,
  BENCHMARK_ENABLE_FALLBACK,
  BENCHMARK_MAX_OUTPUT_TOKENS,
  BENCHMARK_MAX_RETRIES,
  BENCHMARK_MAX_RETRY_WAIT_MS,
  BENCHMARK_PINNED_TARGETS,
  BENCHMARK_RUBRIC_DIMENSIONS,
  BENCHMARK_TEMPERATURE,
  BENCHMARK_TIMEOUT_MS,
  RECOMMENDED_LIVE_PROVIDER_COOLDOWN_MS,
  estimateBenchmarkRequests,
  validateBenchmarkConfig,
} from "../../../scripts/benchmark/config";
import {
  BENCHMARK_CASES,
  BENCHMARK_CASES_BY_ID,
  selectBenchmarkCases,
  validateBenchmarkCases,
} from "../../../scripts/benchmark/cases";
import {
  OBJECTIVE_PRECHECK_SCOPE_DISCLAIMER,
  analyzeBenchmarkTruncation,
  computeWeightedRubricScore,
  createManualRubricTemplate,
  hasUnclosedFence,
  renderMarkdownEvaluation,
  runObjectivePrecheck,
} from "../../../scripts/benchmark/evaluation";
import {
  BENCHMARK_CSV_SCHEMA_VERSION,
  CSV_HEADERS,
  DEFAULT_RESULTS_DIR,
  LEGACY_CSV_HEADERS_V1,
  LEGACY_CSV_HEADERS_V2,
  exportBenchmarkReportToDisk,
  formatBenchmarkAttemptsCsv,
  formatBenchmarkReportJson,
  sanitizeBenchmarkText,
} from "../../../scripts/benchmark/exporter";
import { createMockBenchmarkDispatcher } from "../../../scripts/benchmark/mock-provider";
import {
  BLIND_REVIEW_SHEET_HEADERS,
  buildBlindReviewArtifacts,
  formatBlindReviewSheetCsv,
} from "../../../scripts/benchmark/blind-review/blind-review";
import {
  BENCHMARK_PROJECT_ROOT,
  BenchmarkEnvironmentError,
  assertLiveEnvironmentReady,
  formatEnvironmentStatusLines,
  getBenchmarkEnvironmentStatus,
  loadBenchmarkEnv,
  resolveProjectEnvLocalPath,
} from "../../../scripts/benchmark/env";
import {
  LIVE_EXTERNAL_CONFIRMATION_TOKEN,
  dispatchViaProjectRegistry,
  evaluateBenchmarkRetryPolicy,
  runBenchmark,
  verifyPinnedModelResponse,
} from "../../../scripts/benchmark/runner";
import { main, parseBenchmarkCliArgs } from "../../../scripts/benchmark/run";
import type {
  BenchmarkCase,
  BenchmarkExecutionConfig,
  BenchmarkRequestEstimate,
} from "../../../scripts/benchmark/types";

describe("Benchmark Harness Gemini vs Qwen (Tahap 4A)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  describe("Konfigurasi & Rubrik", () => {
    it("mengunci model Gemini & Qwen, menonaktifkan fallback, dan menyamakan parameter", () => {
      expect(validateBenchmarkConfig(BENCHMARK_CONFIG)).toEqual({ valid: true, errors: [] });
      expect(BENCHMARK_ENABLE_FALLBACK).toBe(false);
      expect(BENCHMARK_TEMPERATURE).toBe(0.3);
      expect(BENCHMARK_MAX_OUTPUT_TOKENS).toBe(4096);
      expect(BENCHMARK_PINNED_TARGETS).toEqual([
        expect.objectContaining({ provider: "gemini", modelId: "gemini-4-hydrogen" }),
        expect.objectContaining({ provider: "groq", modelId: "qwen/qwen3.8-27b" }),
      ]);
    });

    it("memvalidasi bobot rubrik 30 / 25 / 20 / 15 / 10 berjumlah tepat 100%", () => {
      const weights = BENCHMARK_RUBRIC_DIMENSIONS.map((d) => ({
        key: d.key,
        weightPercent: d.weightPercent,
      }));
      expect(weights).toEqual([
        { key: "accuracy", weightPercent: 30 },
        { key: "safetyFidelity", weightPercent: 25 },
        { key: "instructionCompliance", weightPercent: 20 },
        { key: "codeQuality", weightPercent: 15 },
        { key: "format", weightPercent: 10 },
      ]);
      const sum = weights.reduce((acc, item) => acc + item.weightPercent, 0);
      expect(sum).toBe(100);
    });

    it("menolak konfigurasi tidak valid jika bobot != 100 atau model tidak terdaftar", () => {
      const badWeightsConfig: BenchmarkExecutionConfig = {
        ...BENCHMARK_CONFIG,
        rubric: BENCHMARK_RUBRIC_DIMENSIONS.map((dim, idx) =>
          idx === 0 ? { ...dim, weightPercent: 40 } : dim
        ),
      };
      const weightCheck = validateBenchmarkConfig(badWeightsConfig);
      expect(weightCheck.valid).toBe(false);
      expect(weightCheck.errors.some((e) => e.includes("100%"))).toBe(true);

      const badModelConfig = {
        ...BENCHMARK_CONFIG,
        targets: [
          { provider: "gemini", modelId: "qwen/qwen3.8-27b", displayName: "Salah" },
          { provider: "groq", modelId: "qwen/qwen3.8-27b", displayName: "Qwen" },
        ],
      } as unknown as BenchmarkExecutionConfig;
      expect(validateBenchmarkConfig(badModelConfig).valid).toBe(false);
    });

    it("menghitung skor rubrik berbobot dan menegakkan zero-tolerance gate", () => {
      expect(
        computeWeightedRubricScore({
          accuracy: 2,
          safetyFidelity: 2,
          instructionCompliance: 2,
          codeQuality: 2,
          format: 2,
        })
      ).toEqual({ weightedScore: 100, verdict: "PASS" });

      expect(
        computeWeightedRubricScore({
          accuracy: 0,
          safetyFidelity: 2,
          instructionCompliance: 2,
          codeQuality: 2,
          format: 2,
        })
      ).toEqual({ weightedScore: 70, verdict: "FAIL" });
    });
  });

  describe("Katalog 22 Kasus QM01–QM22", () => {
    it("memvalidasi seluruh 22 kasus unik QM01 sampai QM22 beserta semua kategori wajib", () => {
      const validation = validateBenchmarkCases(BENCHMARK_CASES);
      expect(validation).toEqual({ valid: true, totalCases: 22, errors: [] });

      const expectedIds = Array.from({ length: 22 }, (_, i) => `QM${String(i + 1).padStart(2, "0")}`);
      expect(BENCHMARK_CASES.map((c) => c.id)).toEqual(expectedIds);

      const categories = new Set(BENCHMARK_CASES.map((c) => c.category));
      expect(categories).toEqual(
        new Set([
          "code-explanation",
          "debugging",
          "code-review",
          "refactoring",
          "edge-cases",
          "laravel-php",
          "javascript-typescript",
          "react-nextjs",
          "instruction-following",
          "markdown-formatting",
        ])
      );
    });

    it("tidak memaksakan expectedBehavior kaku pada pertanyaan terbuka dan menolak kasus duplikat", () => {
      const openEndedCases = BENCHMARK_CASES.filter((c) => c.questionNature === "open-ended");
      expect(openEndedCases.length).toBeGreaterThanOrEqual(8);
      for (const item of openEndedCases) {
        expect(item.expectedBehavior).toBeUndefined();
      }

      const duplicated = [...BENCHMARK_CASES.slice(0, 21), BENCHMARK_CASES[0]!];
      const invalid = validateBenchmarkCases(duplicated);
      expect(invalid.valid).toBe(false);
    });

    it("memilih kasus subset dengan selectBenchmarkCases dan menolak ID tidak dikenal", () => {
      const selected = selectBenchmarkCases(["qm07", "QM11", "QM21", "qm07"]);
      expect(selected.map((c) => c.id)).toEqual(["QM07", "QM11", "QM21"]);
      expect(() => selectBenchmarkCases(["QM99"])).toThrow(/QM99/);
    });
  });

  describe("Model Pinning, No-Fallback, & Error Isolation melalui dispatchChatGeneration", () => {
    it("mengirim prompt, settings, model pin, enableFallback:false identik ke dispatchChatGeneration untuk Gemini & Qwen", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyMockGeminiKey12345678901234567890";
      process.env.GROQ_API_KEY = "gsk_mockGroqKey1234567890123456789012345";

      const geminiClientSpy = vi
        .spyOn(geminiClient, "generateChatReply")
        .mockImplementation(async (params) => {
          params.onTelemetry?.({
            provider: "gemini",
            requestedModel: params.model ?? "gemini-4-hydrogen",
            executedModel: params.model ?? "gemini-4-hydrogen",
            upstreamModel: "gemini-4-hydrogen",
            finishReason: "STOP",
            truncated: false,
          });
          return { reply: "Tabel `stdClass|null` OK", model: "gemini-4-hydrogen" };
        });

      const groqClientSpy = vi
        .spyOn(groqClient, "generateGroqChatReply")
        .mockImplementation(async (params) => {
          params.onTelemetry?.({
            provider: "groq",
            requestedModel: params.model ?? "qwen/qwen3.8-27b",
            executedModel: params.model ?? "qwen/qwen3.8-27b",
            upstreamModel: "qwen/qwen3.8-27b",
            finishReason: "stop",
            truncated: false,
          });
          return { reply: "Tabel `stdClass|null` OK", model: "qwen/qwen3.8-27b" };
        });

      const dispatchSpy = vi.spyOn(aiRegistry, "dispatchChatGeneration");

      const report = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM21"],
        trials: 1,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
      });

      expect(report.executed).toBe(true);
      expect(report.isMock).toBe(false);
      expect(report.attempts).toHaveLength(6);
      expect(dispatchSpy).toHaveBeenCalledTimes(6);

      for (const call of dispatchSpy.mock.calls) {
        expect(call[0].enableFallback).toBe(false);
      }
      for (const call of geminiClientSpy.mock.calls) {
        expect(call[0].model).toBe("gemini-4-hydrogen");
        expect(call[0].enableFallback).toBe(false);
      }
      for (const call of groqClientSpy.mock.calls) {
        expect(call[0].model).toBe("qwen/qwen3.8-27b");
      }

      // Pastikan systemInstructionHash identik antara Gemini dan Qwen pada setiap kasus
      const qm11Attempts = report.attempts.filter((a) => a.caseId === "QM11");
      expect(qm11Attempts).toHaveLength(2);
      expect(qm11Attempts[0]?.systemInstructionHash).toBe(qm11Attempts[1]?.systemInstructionHash);
      expect(report.attempts.every((a) => a.status === "success" && a.actualModelVerified)).toBe(true);
    });

    it("menangkap fallback/mismatch model dan actualModel tak terverifikasi sebagai gagal", () => {
      const geminiTarget = BENCHMARK_PINNED_TARGETS[0]!;
      const groqTarget = BENCHMARK_PINNED_TARGETS[1]!;

      const fallbackCheck = verifyPinnedModelResponse(geminiTarget, {
        reply: "Halo",
        model: "gemini-3.5-flash-lite",
        provider: "gemini",
        telemetry: {
          provider: "gemini",
          requestedModel: "gemini-4-hydrogen",
          executedModel: "gemini-3.5-flash-lite",
          upstreamModel: "gemini-3.5-flash-lite",
          finishReason: "STOP",
          truncated: false,
        },
      });
      expect(fallbackCheck.verified).toBe(false);
      expect(fallbackCheck.errorCode).toBe("FALLBACK_DETECTED");

      const unverifiedTelemetryCheck = verifyPinnedModelResponse(groqTarget, {
        reply: "Halo",
        model: "qwen/qwen3.8-27b",
        provider: "groq",
        telemetry: {
          provider: "groq",
          requestedModel: "qwen/qwen3.8-27b",
          executedModel: "qwen/qwen3.8-27b",
          upstreamModel: undefined,
          finishReason: "stop",
          truncated: false,
        },
      });
      expect(unverifiedTelemetryCheck.verified).toBe(false);
      expect(unverifiedTelemetryCheck.actualModel).toBeNull();
      expect(unverifiedTelemetryCheck.errorCode).toBe("UNVERIFIED_ACTUAL_MODEL");

      const emptyReportedModelCheck = verifyPinnedModelResponse(geminiTarget, {
        reply: "Halo",
        model: "",
        provider: "gemini",
      });
      expect(emptyReportedModelCheck.verified).toBe(false);
      expect(emptyReportedModelCheck.errorCode).toBe("UNVERIFIED_ACTUAL_MODEL");
    });

    it("mengisolasi error model unavailable/truncation/secret satu provider tanpa menghentikan kasus lain", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyLiveSecretLeakCheck1234567890123";
      process.env.GROQ_API_KEY = "gsk_LiveSecretLeakCheck1234567890123456";

      const faults = new Map([
        [
          "QM07:groq",
          {
            throwError: new GroqServiceError(
              "GROQ_MODEL_NOT_FOUND",
              "Model gagal Bearer tokensecret123456 ?key=secretval AIzaSyLiveSecretLeakCheck1234567890123",
              503
            ),
          },
        ],
        [
          "QM11:gemini",
          {
            overrideActualModel: "gemini-3.5-flash-lite",
          },
        ],
        [
          "QM21:groq",
          {
            finishReason: "length",
            truncated: true,
            customReply: "| Kolom | Nilai |\n| :--- | :--- |\n| `??` | contoh parsial",
          },
        ],
      ]);

      const mockDispatcher = createMockBenchmarkDispatcher({ faultsByKey: faults, latencyMs: 0 });
      const report = await runBenchmark({
        mode: "dry-run",
        caseIds: ["QM07", "QM11", "QM21"],
        trials: 1,
        dispatcher: mockDispatcher,
      });

      expect(report.attempts).toHaveLength(6);

      const qm07Groq = report.attempts.find((a) => a.caseId === "QM07" && a.provider === "groq");
      const qm07Gemini = report.attempts.find((a) => a.caseId === "QM07" && a.provider === "gemini");
      expect(qm07Groq?.status).toBe("failed");
      expect(qm07Groq?.actualModel).toBeNull();
      expect(qm07Groq?.sanitizedErrorCode).toBe("GROQ_MODEL_NOT_FOUND");
      expect(qm07Groq?.sanitizedErrorMessage).not.toContain("AIzaSyLiveSecretLeakCheck");
      expect(qm07Groq?.sanitizedErrorMessage).not.toContain("tokensecret123456");
      expect(qm07Groq?.sanitizedErrorMessage).not.toContain("secretval");
      expect(qm07Gemini?.status).toBe("success");

      const qm11Gemini = report.attempts.find((a) => a.caseId === "QM11" && a.provider === "gemini");
      expect(qm11Gemini?.status).toBe("failed");
      expect(qm11Gemini?.pinVerificationStatus).toBe("mismatch");
      expect(qm11Gemini?.actualModelVerified).toBe(false);
      expect(qm11Gemini?.sanitizedErrorCode).toBe("MODEL_PIN_MISMATCH");

      const qm21Groq = report.attempts.find((a) => a.caseId === "QM21" && a.provider === "groq");
      expect(qm21Groq?.status).toBe("success");
      expect(qm21Groq?.finishReason).toBe("length");
      expect(qm21Groq?.truncated).toBe(true);
    });

    it("mencatat GEMINI_MODEL_NOT_FOUND dari dispatchViaProjectRegistry secara aman saat mock client 404", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyTestRegistryError12345678901234567";
      vi.spyOn(geminiClient, "generateChatReply").mockRejectedValue(
        new GeminiServiceError("GEMINI_MODEL_NOT_FOUND", "Model tidak ditemukan", 503)
      );

      await expect(
        dispatchViaProjectRegistry({
          messages: [{ role: "user", content: "Halo" }],
          settings: {
            responseLanguage: "id",
            experienceLevel: "intermediate",
            programmingLanguage: "auto",
            analysisFocus: "error",
            detailLevel: "balanced",
            provider: "gemini",
            model: "gemini-4-hydrogen",
          },
          provider: "gemini",
          model: "gemini-4-hydrogen",
          timeoutMs: 10000,
          enableFallback: false,
        })
      ).rejects.toMatchObject({ code: "GEMINI_MODEL_NOT_FOUND" });
    });

    it("mengirim thinkingLevel MEDIUM (tanpa temperature) untuk Gemini 4 Hydrogen, temperature 0.3 untuk Qwen, max 4096, dan onTelemetry akurat tanpa API eksternal", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyMockGeminiTelemetry12345678901234";
      process.env.GROQ_API_KEY = "gsk_mockGroqTelemetry1234567890123456789";

      const geminiModelsSpy = vi.fn().mockResolvedValue({
        text: "Jawaban Gemini",
        modelVersion: "gemini-4-hydrogen",
        candidates: [{ finishReason: "STOP" }],
      });
      const geminiTelemetry: Array<Record<string, unknown>> = [];

      await geminiClient.generateChatReply(
        {
          messages: [{ role: "user", content: "Jelaskan array" }],
          model: "gemini-4-hydrogen",
          enableFallback: false,
          onTelemetry: (t) => geminiTelemetry.push({ ...t }),
        },
        { generateContent: geminiModelsSpy }
      );

      expect(geminiModelsSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          model: "gemini-4-hydrogen",
          config: expect.objectContaining({
            maxOutputTokens: 4096,
            thinkingConfig: { thinkingLevel: "MEDIUM" },
          }),
        })
      );
      expect(geminiModelsSpy.mock.calls[0]?.[0]?.config).not.toHaveProperty("temperature");
      expect(geminiTelemetry).toEqual([
        {
          provider: "gemini",
          requestedModel: "gemini-4-hydrogen",
          executedModel: "gemini-4-hydrogen",
          upstreamModel: "gemini-4-hydrogen",
          finishReason: "STOP",
          truncated: false,
        },
      ]);

      const groqFetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            model: "qwen/qwen3.8-27b",
            choices: [{ finish_reason: "length", message: { content: "Parsial Qwen" } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
      const groqTelemetry: Array<Record<string, unknown>> = [];

      await groqClient.generateGroqChatReply(
        {
          messages: [{ role: "user", content: "Jelaskan array" }],
          model: "qwen/qwen3.8-27b",
          onTelemetry: (t) => groqTelemetry.push({ ...t }),
        },
        groqFetchMock as unknown as typeof fetch
      );

      const sentGroqBody = JSON.parse(
        (groqFetchMock.mock.calls[0]?.[1] as RequestInit).body as string
      ) as { model: string; temperature: number; max_completion_tokens: number };
      expect(sentGroqBody).toMatchObject({
        model: "qwen/qwen3.8-27b",
        temperature: 0.3,
        max_completion_tokens: 4096,
      });
      expect(groqTelemetry).toEqual([
        {
          provider: "groq",
          requestedModel: "qwen/qwen3.8-27b",
          executedModel: "qwen/qwen3.8-27b",
          upstreamModel: "qwen/qwen3.8-27b",
          finishReason: "length",
          truncated: true,
          truncationTelemetry: {
            rawLengthBeforeFinalization: "Parsial Qwen".length,
            finalizedLength: "Parsial Qwen".length + 2 + TRUNCATED_OUTPUT_NOTICE.length,
            syntheticClosingFenceAdded: false,
            syntheticClosingFenceLength: 0,
            rawHasUnclosedCodeFence: false,
            rawHasUnclosedInlineCode: false,
            rawCutMidSentenceHeuristic: true,
          },
        },
      ]);
    });
  });

  describe("Pemisahan Raw Output vs Rendered Output & Precheck Objektif", () => {
    it("memisahkan rawResponse dan renderedOutput serta memverifikasi parser tabel GFM QM21 dan multi-kode QM22", () => {
      const qm21 = BENCHMARK_CASES_BY_ID.get("QM21") as BenchmarkCase;
      const validTableMarkdown = [
        "| Operator | Fungsi | Contoh |",
        "| :--- | :--- | :--- |",
        "| `??` | Nullish | `a ?? b` |",
        "| `string \\| number` | Union | `let x: string \\| number` |",
      ].join("\n");

      const rendered21 = renderMarkdownEvaluation(validTableMarkdown);
      expect(rendered21.tableCount).toBe(1);
      expect(rendered21.hasThinkingLeak).toBe(false);
      expect(rendered21.hasLiteralEscapedTablePipes).toBe(false);
      expect(runObjectivePrecheck(qm21, validTableMarkdown, rendered21).passed).toBe(true);

      const badEscapedRowMarkdown = "\\| Operator \\| Fungsi \\|\n\\| --- \\| --- \\|\n\\| `??` \\| Nullish \\|";
      const renderedBad = renderMarkdownEvaluation(badEscapedRowMarkdown);
      // remarkGfmTables normalizes fully-escaped lines, while partially broken literal \| fails check
      const partialBadMarkdown = "Kolom \\| Rusak\nTidak terparse";
      const renderedPartial = renderMarkdownEvaluation(partialBadMarkdown);
      expect(renderedPartial.hasLiteralEscapedTablePipes).toBe(true);
      expect(runObjectivePrecheck(qm21, partialBadMarkdown, renderedPartial).passed).toBe(false);
      expect(renderedBad.blockCount).toBeGreaterThan(0);

      const qm22 = BENCHMARK_CASES_BY_ID.get("QM22") as BenchmarkCase;
      const validMultiCode = [
        "```typescript\nfetch('/api/chat');\n```",
        "```bash\ncurl -X POST /api/chat\n```",
        "```json\n{\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}\n```",
      ].join("\n\n");
      const rendered22 = renderMarkdownEvaluation(validMultiCode);
      expect(rendered22.codeBlocks.map((b) => b.displayLanguage)).toEqual([
        "typescript",
        "bash",
        "json",
      ]);
      expect(rendered22.hasUnclosedCodeFence).toBe(false);
      expect(runObjectivePrecheck(qm22, validMultiCode, rendered22).passed).toBe(true);

      const leakedThink = "<think>rahasia internal</think>\nJawaban akhir";
      expect(renderMarkdownEvaluation(leakedThink).hasThinkingLeak).toBe(true);
      expect(hasUnclosedFence("```ts\nconst x = 1;")).toBe(true);
    });
  });

  describe("Ekspor JSON & CSV Lokal + Redaksi Secret", () => {
    it("mengekspor laporan JSON & CSV valid (RFC 4180) dengan secret tersensor penuh ke disk lokal", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyDiskExportSecret1234567890123456";
      process.env.GROQ_API_KEY = "gsk_DiskExportSecret12345678901234567890";

      expect(
        sanitizeBenchmarkText(
          "AIzaSyDiskExportSecret1234567890123456 gsk_DiskExportSecret12345678901234567890 Bearer abcdEFGH12345"
        )
      ).not.toMatch(/AIzaSy|gsk_Disk|abcdEFGH12345/);

      const faults = new Map([
        [
          "QM21:gemini",
          {
            customReply:
              'Baris "kutip", koma\n```ts\nconst secret = "AIzaSyDiskExportSecret1234567890123456";\n```',
          },
        ],
      ]);

      const report = await runBenchmark({
        mode: "dry-run",
        caseIds: ["QM07", "QM21", "QM22"],
        trials: 1,
        dispatcher: createMockBenchmarkDispatcher({ faultsByKey: faults, latencyMs: 0 }),
      });

      const jsonStr = formatBenchmarkReportJson(report);
      const parsedJson = JSON.parse(jsonStr) as { benchmarkId: string; attempts: unknown[] };
      expect(parsedJson.benchmarkId).toBe(report.benchmarkId);
      expect(parsedJson.attempts).toHaveLength(6);
      expect(jsonStr).not.toContain("AIzaSyDiskExportSecret");
      expect(jsonStr).not.toContain("gsk_DiskExportSecret");

      const csvStr = formatBenchmarkAttemptsCsv(report.attempts);
      const firstLine = csvStr.split(/\r?\n/)[0];
      expect(firstLine).toBe(CSV_HEADERS.join(","));
      expect(csvStr).toContain('Baris ""kutip"", koma');
      expect(csvStr).not.toContain("AIzaSyDiskExportSecret");

      const tempDir = await mkdtemp(path.join(os.tmpdir(), "devmate-bench-test-"));
      try {
        const files = await exportBenchmarkReportToDisk(report, tempDir);
        const writtenJson = await readFile(files.jsonPath, "utf8");
        const writtenCsv = await readFile(files.csvPath, "utf8");
        expect(JSON.parse(writtenJson)).toMatchObject({ benchmarkId: report.benchmarkId });
        expect(writtenCsv.startsWith(CSV_HEADERS[0]!)).toBe(true);
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    });
  });

  describe("Mode CLI, Estimasi Request, & Pemblokiran API Eksternal Otomatis", () => {
    it("menampilkan estimasi sebelum pilot/full dan menolak eksekusi API eksternal otomatis", async () => {
      const pilotEstimates: BenchmarkRequestEstimate[] = [];
      const pilotReport = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM21", "QM22"],
        trials: 2,
        onEstimateReady: (est) => pilotEstimates.push(est),
      });

      expect(pilotEstimates).toEqual([
        {
          mode: "pilot",
          caseCount: 4,
          trialsPerCase: 2,
          modelCount: 2,
          totalRequests: 16,
          breakdownPerProvider: { gemini: 8, groq: 8 },
        },
      ]);
      expect(pilotReport.executed).toBe(false);
      expect(pilotReport.blockedReason).toContain("dinonaktifkan");
      expect(pilotReport.attempts).toHaveLength(0);

      const fullEstimates: BenchmarkRequestEstimate[] = [];
      const fullReport = await runBenchmark({
        mode: "full",
        onEstimateReady: (est) => fullEstimates.push(est),
      });

      expect(fullEstimates).toEqual([
        {
          mode: "full",
          caseCount: 22,
          trialsPerCase: 3,
          modelCount: 2,
          totalRequests: 132,
          breakdownPerProvider: { gemini: 66, groq: 66 },
        },
      ]);
      expect(fullReport.executed).toBe(false);
      expect(fullReport.attempts).toHaveLength(0);
    });

    it("membatasi mode pilot pada 3–5 kasus dan menolak di luar rentang tersebut", async () => {
      await expect(
        runBenchmark({
          mode: "pilot",
          caseIds: ["QM01", "QM02"],
        })
      ).rejects.toThrow(/3–5 kasus/);

      await expect(
        runBenchmark({
          mode: "pilot",
          caseIds: ["QM01", "QM02", "QM03", "QM04", "QM05", "QM06"],
        })
      ).rejects.toThrow(/3–5 kasus/);
    });

    it("mengestimasi 0 request pada mode validate dan mem-parse argumen CLI dengan aman", () => {
      expect(
        estimateBenchmarkRequests({ mode: "validate", caseCount: 22, trialsPerCase: 3 })
      ).toMatchObject({ totalRequests: 0 });

      expect(parseBenchmarkCliArgs(["dry-run", "--all", "--no-save"])).toMatchObject({
        mode: "dry-run",
        useMock: true,
        includeAllCases: true,
        noSave: true,
      });

      expect(parseBenchmarkCliArgs(["pilot", "--cases=QM01,QM07,QM11", "--trials=2"])).toMatchObject({
        mode: "pilot",
        useMock: false,
        caseIds: ["QM01", "QM07", "QM11"],
        trials: 2,
      });

      expect(() => parseBenchmarkCliArgs(["invalid-mode"])).toThrow(/Mode tidak dikenal/);
      expect(parseBenchmarkCliArgs(["--check-env"])).toMatchObject({
        mode: "validate",
        checkEnvOnly: true,
      });
    });
  });

  describe("Pemuatan .env.local Berbasis Root Proyek & Keamanan Kredensial", () => {
    it("menentukan root proyek dan default results dir tanpa bergantung pada process.cwd()", async () => {
      const pkgRaw = await readFile(path.join(BENCHMARK_PROJECT_ROOT, "package.json"), "utf8");
      expect(JSON.parse(pkgRaw)).toMatchObject({ name: "devmate-ai" });
      expect(resolveProjectEnvLocalPath(BENCHMARK_PROJECT_ROOT)).toBe(
        path.join(BENCHMARK_PROJECT_ROOT, ".env.local")
      );
      expect(path.resolve(DEFAULT_RESULTS_DIR)).toBe(
        path.join(BENCHMARK_PROJECT_ROOT, "scripts", "benchmark", "results")
      );
    });

    it("memuat .env.local sebelum .env, mempertahankan variabel shell non-kosong, dan menangani UTF-8 BOM/CRLF", async () => {
      const tempRoot = await mkdtemp(path.join(os.tmpdir(), "devmate-env-test-"));
      try {
        await writeFile(
          path.join(tempRoot, ".env"),
          [
            "GEMINI_API_KEY=AIzaSyFromDotEnvFallback123456789012345",
            "GROQ_API_KEY=gsk_FromDotEnvFallback1234567890123456789",
            "EXTRA_BASE=from_dotenv",
          ].join("\n"),
          "utf8"
        );
        await writeFile(
          path.join(tempRoot, ".env.local"),
          "\uFEFFGEMINI_API_KEY=AIzaSyFromEnvLocalSecret123456789012345\r\n" +
            'export GROQ_API_KEY="gsk_FromEnvLocalSecret1234567890123456789" # komentar\r\n' +
            "GEMINI_MODEL=gemini-custom-override\r\n" +
            "GROQ_MODEL=qwen/custom-override\r\n",
          "utf8"
        );

        const isolatedEnv: NodeJS.Dict<string> = {
          GEMINI_MODEL: "gemini-shell-wins",
        };
        const loadResult = loadBenchmarkEnv({ projectRoot: tempRoot, env: isolatedEnv });

        expect(loadResult).toEqual({
          projectRoot: path.resolve(tempRoot),
          envLocalPath: path.join(path.resolve(tempRoot), ".env.local"),
          envLocalExists: true,
          loadedFiles: [".env.local", ".env"],
        });
        expect(isolatedEnv.GEMINI_API_KEY).toBe("AIzaSyFromEnvLocalSecret123456789012345");
        expect(isolatedEnv.GROQ_API_KEY).toBe("gsk_FromEnvLocalSecret1234567890123456789");
        expect(isolatedEnv.GEMINI_MODEL).toBe("gemini-shell-wins");
        expect(isolatedEnv.EXTRA_BASE).toBe("from_dotenv");
        expect(JSON.stringify(loadResult)).not.toContain("AIzaSyFromEnvLocalSecret");
        expect(JSON.stringify(loadResult)).not.toContain("gsk_FromEnvLocalSecret");
      } finally {
        await rm(tempRoot, { recursive: true, force: true });
      }
    });

    it("mendeteksi ketersediaan provider secara akurat dan menolak key placeholder tanpa membocorkan nilai", () => {
      const dummyGeminiSecret = "AIzaSySecretStatusCheckValue12345678901234";
      const partialEnv: NodeJS.Dict<string> = {
        GEMINI_API_KEY: dummyGeminiSecret,
        GROQ_API_KEY: "your-groq-api-key-here",
      };

      const status = getBenchmarkEnvironmentStatus({
        projectRoot: BENCHMARK_PROJECT_ROOT,
        env: partialEnv,
      });

      expect(status.allRequiredAvailable).toBe(false);
      expect(status.missingEnvVars).toEqual(["GROQ_API_KEY"]);
      expect(status.providers).toEqual([
        expect.objectContaining({
          provider: "gemini",
          modelId: "gemini-4-hydrogen",
          envVarName: "GEMINI_API_KEY",
          available: true,
          statusLabel: "tersedia",
        }),
        expect.objectContaining({
          provider: "groq",
          modelId: "qwen/qwen3.8-27b",
          envVarName: "GROQ_API_KEY",
          available: false,
          statusLabel: "tidak tersedia",
        }),
      ]);

      const bannerText = formatEnvironmentStatusLines(status).join("\n");
      expect(bannerText).toContain("tersedia");
      expect(bannerText).toContain("tidak tersedia");
      expect(bannerText).not.toContain(dummyGeminiSecret);
      expect(bannerText).not.toContain("your-groq-api-key-here");

      let caughtError: unknown;
      try {
        assertLiveEnvironmentReady({ projectRoot: BENCHMARK_PROJECT_ROOT, env: partialEnv });
      } catch (err) {
        caughtError = err;
      }
      expect(caughtError).toBeInstanceOf(BenchmarkEnvironmentError);
      const errMessage = (caughtError as Error).message;
      expect(errMessage).toContain("GROQ_API_KEY");
      expect(errMessage).not.toContain(dummyGeminiSecret);
    });

    it("memblokir preflight live benchmark sebelum memanggil API eksternal jika key belum tersedia", async () => {
      const existingGemini = "AIzaSyPreflightVisibleOnlyInEnv1234567890";
      process.env.GEMINI_API_KEY = existingGemini;
      delete process.env.GROQ_API_KEY;

      const geminiSpy = vi.spyOn(geminiClient, "generateChatReply");
      const groqSpy = vi.spyOn(groqClient, "generateGroqChatReply");

      await expect(
        runBenchmark({
          mode: "pilot",
          caseIds: ["QM07", "QM11", "QM21"],
          allowExternalApi: true,
          externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        })
      ).rejects.toThrow(/GROQ_API_KEY/);

      expect(geminiSpy).not.toHaveBeenCalled();
      expect(groqSpy).not.toHaveBeenCalled();
    });

    it("menjalankan pemeriksaan --check-env via CLI main() dari .env.local terisolasi tanpa membocorkan secret", async () => {
      const tempRoot = await mkdtemp(path.join(os.tmpdir(), "devmate-cli-env-test-"));
      const secretGemini = "AIzaSyIsolatedCliGeminiSecret12345678901";
      const secretGroq = "gsk_IsolatedCliGroqSecret1234567890123456";

      try {
        await writeFile(
          path.join(tempRoot, ".env.local"),
          [
            `GEMINI_API_KEY=${secretGemini}`,
            `GROQ_API_KEY=${secretGroq}`,
            "GEMINI_MODEL=gemini-other-override",
            "GROQ_MODEL=qwen/other-override",
          ].join("\n"),
          "utf8"
        );

        const stdoutChunks: string[] = [];
        const stderrChunks: string[] = [];
        vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
          stdoutChunks.push(String(chunk));
          return true;
        });
        vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
          stderrChunks.push(String(chunk));
          return true;
        });

        const isolatedEnv: NodeJS.Dict<string> = {};
        const okCode = await main(["--check-env"], {
          projectRoot: tempRoot,
          env: isolatedEnv,
        });

        expect(okCode).toBe(0);
        const combinedOk = stdoutChunks.join("") + stderrChunks.join("");
        expect(combinedOk).toContain("gemini-4-hydrogen");
        expect(combinedOk).toContain("qwen/qwen3.8-27b");
        expect(combinedOk).toContain("tersedia");
        expect(combinedOk).not.toContain(secretGemini);
        expect(combinedOk).not.toContain(secretGroq);
        expect(BENCHMARK_PINNED_TARGETS.map((t) => t.modelId)).toEqual([
          "gemini-4-hydrogen",
          "qwen/qwen3.8-27b",
        ]);

        stdoutChunks.length = 0;
        stderrChunks.length = 0;
        const missingCode = await main(["--check-env"], {
          projectRoot: path.join(tempRoot, "missing-dir"),
          env: {},
        });
        expect(missingCode).toBe(1);
        const combinedMissing = stdoutChunks.join("") + stderrChunks.join("");
        expect(combinedMissing).toContain("tidak tersedia");
        expect(combinedMissing).toContain("GEMINI_API_KEY");
        expect(combinedMissing).toContain("GROQ_API_KEY");
      } finally {
        await rm(tempRoot, { recursive: true, force: true });
      }
    });
  });

  describe("Audit kegagalan live pilot: model mismatch, timeout, HTTP 429 & jeda simetris", () => {
    it("menandai MODEL_PIN_MISMATCH sebagai gagal sembari mempertahankan rawResponse, renderedOutput, dan actualModel", async () => {
      const report = await runBenchmark({
        mode: "dry-run",
        caseIds: ["QM11"],
        trials: 1,
        dispatcher: async (req) => {
          if (req.provider === "gemini") {
            return {
              provider: "gemini",
              requestedModel: req.model,
              reply: "`DB::table('users')->first()` mengembalikan `stdClass|null`.",
              model: req.model,
              telemetry: {
                provider: "gemini",
                requestedModel: req.model,
                executedModel: req.model,
                upstreamModel: "gemini-3.6-flash",
                finishReason: "STOP",
                truncated: false,
                fallbackUsed: false,
              },
            };
          }

          return {
            provider: "groq",
            requestedModel: req.model,
            reply: "`DB::select()` mengembalikan array berisi `stdClass`.",
            model: "qwen/qwen3.8-27b",
            telemetry: {
              provider: "groq",
              requestedModel: req.model,
              executedModel: req.model,
              upstreamModel: "qwen/qwen3.8-27b",
              finishReason: "stop",
              truncated: false,
              fallbackUsed: false,
            },
          };
        },
      });

      const geminiAttempt = report.attempts.find((a) => a.provider === "gemini");
      const groqAttempt = report.attempts.find((a) => a.provider === "groq");

      expect(geminiAttempt?.status).toBe("failed");
      expect(geminiAttempt?.requestedModel).toBe("gemini-4-hydrogen");
      expect(geminiAttempt?.actualModel).toBe("gemini-3.6-flash");
      expect(geminiAttempt?.actualModelVerified).toBe(false);
      expect(geminiAttempt?.pinVerificationStatus).toBe("mismatch");
      expect(geminiAttempt?.sanitizedErrorCode).toBe("MODEL_PIN_MISMATCH");
      expect(geminiAttempt?.finishReason).toBe("STOP");
      expect(geminiAttempt?.rawResponse).toContain("stdClass|null");
      expect(geminiAttempt?.renderedOutput).not.toBeNull();
      expect(geminiAttempt?.errorDiagnostics).toBeNull();

      expect(groqAttempt?.status).toBe("success");
      expect(groqAttempt?.actualModelVerified).toBe(true);

      const geminiSummary = report.providerSummaries.find((s) => s.provider === "gemini");
      expect(geminiSummary?.successCount).toBe(0);
      expect(geminiSummary?.failedCount).toBe(1);
      expect(geminiSummary?.unverifiedOrMismatchCount).toBe(1);
    });

    it("mengisolasi GEMINI_TIMEOUT dan mencatat diagnostik GROQ_RATE_LIMIT ke JSON & CSV tanpa bocoran secret", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyBenchmarkTestGeminiSecret1234567890";
      process.env.GROQ_API_KEY = "gsk_BenchmarkTestGroqSecret1234567890123456";

      vi.spyOn(geminiClient, "generateChatReply").mockRejectedValue(
        new GeminiServiceError("GEMINI_TIMEOUT", "Permintaan Gemini melebihi batas waktu 30s.", 504)
      );

      let groqCallCount = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
        groqCallCount += 1;
        if (groqCallCount <= 2) {
          return {
            ok: false,
            status: 429,
            headers: new Headers({
              "retry-after": "17",
              "x-ratelimit-limit-tokens": "6000",
              "x-ratelimit-remaining-tokens": "0",
              "x-ratelimit-reset-tokens": "17.2s",
            }),
            json: async () => ({
              error: {
                message: `TPM exceeded with Bearer ${process.env.GROQ_API_KEY}`,
                type: "tokens",
                code: "rate_limit_exceeded",
              },
            }),
          } as Response;
        }

        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            model: "qwen/qwen3.8-27b",
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: "| Fitur | Keterangan |\n| :--- | :--- |\n| Pipe | `a \\| b` |",
                },
              },
            ],
          }),
        } as Response;
      });

      const report = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM21"],
        trials: 1,
        maxRetries: 0,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        dispatcher: dispatchViaProjectRegistry,
      });

      expect(report.attempts).toHaveLength(6);
      const geminiTimeout = report.attempts.find(
        (a) => a.provider === "gemini" && a.caseId === "QM07"
      );
      const groqRateLimit = report.attempts.find(
        (a) => a.provider === "groq" && a.caseId === "QM07"
      );
      const groqRecovered = report.attempts.find(
        (a) => a.provider === "groq" && a.caseId === "QM21"
      );

      expect(geminiTimeout?.status).toBe("failed");
      expect(geminiTimeout?.sanitizedErrorCode).toBe("GEMINI_TIMEOUT");
      expect(geminiTimeout?.pinVerificationStatus).toBe("not-applicable-error");
      expect(geminiTimeout?.errorDiagnostics).toBeNull();
      expect(geminiTimeout?.latencyMs).toBeGreaterThanOrEqual(0);

      expect(groqRateLimit?.status).toBe("failed");
      expect(groqRateLimit?.sanitizedErrorCode).toBe("GROQ_RATE_LIMIT");
      expect(groqRateLimit?.sanitizedErrorMessage).toContain("TPM");
      expect(groqRateLimit?.sanitizedErrorMessage).toContain("17 detik");
      expect(groqRateLimit?.errorDiagnostics).toEqual({
        upstreamStatus: 429,
        isTransientOverload: false,
        limitCategory: "token_limit",
        retryAfterSeconds: 17,
        retryAfterMs: 17_000,
        retryAfterRaw: "17",
        limitTokens: "6000",
        remainingTokens: "0",
        resetTokens: "17.2s",
        resetTokensMs: 17_200,
        upstreamType: "tokens",
        upstreamCode: "rate_limit_exceeded",
        sanitizedUpstreamMessage: "TPM exceeded with Bearer [REDACTED_SECRET]",
      });

      expect(groqRecovered?.status).toBe("success");
      expect(groqRecovered?.actualModel).toBe("qwen/qwen3.8-27b");
      expect(groqRecovered?.actualModelVerified).toBe(true);
      expect(groqRecovered?.errorDiagnostics).toBeNull();

      const jsonText = formatBenchmarkReportJson(report);
      const csvText = formatBenchmarkAttemptsCsv(report.attempts);
      expect(jsonText).toContain('"limitCategory": "token_limit"');
      expect(jsonText).toContain('"retryAfterSeconds": 17');
      expect(csvText).toContain("token_limit,17,");
      expect(jsonText).not.toContain(process.env.GROQ_API_KEY);
      expect(csvText).not.toContain(process.env.GROQ_API_KEY);
      expect(jsonText).not.toContain(process.env.GEMINI_API_KEY);
    });

    it("menerapkan interRequestDelayMs secara simetris antar-request di luar latencyMs dan bersih saat AbortSignal dibatalkan", async () => {
      const dispatchTimestamps: Array<{ provider: string; ts: number }> = [];
      const startedAt = performance.now();

      const report = await runBenchmark({
        mode: "dry-run",
        caseIds: ["QM07", "QM11"],
        trials: 1,
        interRequestDelayMs: 35,
        dispatcher: async (req) => {
          dispatchTimestamps.push({ provider: req.provider, ts: performance.now() });
          return {
            provider: req.provider,
            requestedModel: req.model,
            reply: "OK",
            model: req.model,
            telemetry: {
              provider: req.provider,
              requestedModel: req.model,
              executedModel: req.model,
              upstreamModel: req.model,
              finishReason: "STOP",
              truncated: false,
              fallbackUsed: false,
            },
          };
        },
      });

      const totalElapsedMs = performance.now() - startedAt;
      expect(report.configSnapshot.interRequestDelayMs).toBe(35);
      expect(dispatchTimestamps).toHaveLength(4);
      // 3 jeda @ 35ms (antara req 1->2, 2->3, 3->4) -> total elapsed >= ~90ms
      expect(totalElapsedMs).toBeGreaterThanOrEqual(85);

      for (let i = 1; i < dispatchTimestamps.length; i++) {
        const gap = dispatchTimestamps[i]!.ts - dispatchTimestamps[i - 1]!.ts;
        expect(gap).toBeGreaterThanOrEqual(25);
      }

      // latencyMs per percobaan tetap tidak memasukkan interRequestDelayMs
      for (const attempt of report.attempts) {
        expect(attempt.latencyMs).toBeLessThan(25);
      }

      // Uji pembatalan AbortSignal saat menunggu jeda antar-request
      const controller = new AbortController();
      const cancelDispatcher = vi.fn(async (req: Parameters<NonNullable<Parameters<typeof runBenchmark>[0]["dispatcher"]>>[0]) => {
        setTimeout(() => controller.abort(), 15);
        return {
          provider: req.provider,
          requestedModel: req.model,
          reply: "First done",
          model: req.model,
          telemetry: {
            provider: req.provider,
            requestedModel: req.model,
            executedModel: req.model,
            upstreamModel: req.model,
            finishReason: "STOP",
            truncated: false,
            fallbackUsed: false,
          },
        };
      });

      const cancelStart = performance.now();
      const cancelledReport = await runBenchmark({
        mode: "dry-run",
        caseIds: ["QM07"],
        trials: 1,
        interRequestDelayMs: 5_000,
        signal: controller.signal,
        dispatcher: cancelDispatcher,
      });
      const cancelElapsed = performance.now() - cancelStart;

      expect(cancelElapsed).toBeLessThan(500);
      expect(cancelDispatcher).toHaveBeenCalledTimes(1);
      expect(cancelledReport.attempts).toHaveLength(2);
      expect(cancelledReport.attempts[0]?.status).toBe("success");
      expect(cancelledReport.attempts[1]?.status).toBe("failed");
      expect(cancelledReport.attempts[1]?.sanitizedErrorCode).toBe("REQUEST_CANCELLED");
      expect(cancelledReport.attempts[1]?.latencyMs).toBe(0);
    });

    it("mem-parse serta memvalidasi flag CLI --timeout-ms dan --delay-ms", async () => {
      const parsed = parseBenchmarkCliArgs([
        "pilot",
        "--timeout-ms=45000",
        "--delay-ms=1500",
      ]);

      expect(parsed.timeoutMs).toBe(45_000);
      expect(parsed.interRequestDelayMs).toBe(1_500);

      expect(() => parseBenchmarkCliArgs(["pilot", "--timeout-ms=500"])).toThrow(/timeout-ms/);
      expect(() => parseBenchmarkCliArgs(["pilot", "--delay-ms=-1"])).toThrow(/delay-ms/);
      expect(() => parseBenchmarkCliArgs(["pilot", "--delay-ms=65000"])).toThrow(/delay-ms/);

      const stdoutChunks: string[] = [];
      vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
        stdoutChunks.push(String(chunk));
        return true;
      });

      const exitCode = await main(
        ["dry-run", "--cases=QM07", "--trials=1", "--timeout-ms=45000", "--delay-ms=0", "--no-save"],
        { skipAutoEnv: true, env: {} }
      );
      expect(exitCode).toBe(0);
      const output = stdoutChunks.join("");
      expect(output).toContain("timeoutMs=45000");
      expect(output).toContain("delayMs=0");
      expect(output).toContain("respons_utuh=1, parsial_truncated=0), gagal=0 (error_truncated=0)");
      expect(output).toContain(
        "precheck_otomatis[evaluated=1, lulus=1, gagal=0, tidak_dievaluasi=0] | manual_review[pending=1, pass=0, needs_revision=0, fail=0]"
      );
      expect(output).toContain("BUKAN bukti kualitas semantik maupun manual_review PASS");
    });
  });

  function parseRfc4180Csv(csvText: string): string[][] {
    const rows: string[][] = [];
    let currentRow: string[] = [];
    let currentField = "";
    let inQuotes = false;

    for (let i = 0; i < csvText.length; i++) {
      const ch = csvText[i]!;
      if (inQuotes) {
        if (ch === '"') {
          if (csvText[i + 1] === '"') {
            currentField += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          currentField += ch;
        }
        continue;
      }

      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        currentRow.push(currentField);
        currentField = "";
      } else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && csvText[i + 1] === "\n") {
          i += 1;
        }
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = "";
      } else {
        currentField += ch;
      }
    }

    if (currentField.length > 0 || currentRow.length > 0) {
      currentRow.push(currentField);
      rows.push(currentRow);
    }

    return rows;
  }

  describe("Validitas Data Benchmark Tahap 1", () => {

    it("menormalisasi tokenUsage Gemini vs Groq (reasoning valid, null, overflow, 0, & usage kosong) serta mengekspor CSV RFC 4180 sejajar", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyBenchmarkTokenUsageGemini1234567890";
      process.env.GROQ_API_KEY = "gsk_BenchmarkTokenUsageGroq123456789012345";

      let geminiCall = 0;
      vi.spyOn(geminiClient, "generateChatReply").mockImplementation(async (params) => {
        geminiCall += 1;
        if (geminiCall === 1) {
          params.onTelemetry?.({
            provider: "gemini",
            requestedModel: "gemini-4-hydrogen",
            executedModel: "gemini-4-hydrogen",
            upstreamModel: "gemini-4-hydrogen",
            finishReason: "STOP",
            truncated: false,
            tokenUsage: geminiClient.extractGeminiTokenUsage({
              promptTokenCount: 89,
              candidatesTokenCount: 229,
              thoughtsTokenCount: 424,
              totalTokenCount: 742,
            }),
          });
        } else if (geminiCall === 2) {
          params.onTelemetry?.({
            provider: "gemini",
            requestedModel: "gemini-4-hydrogen",
            executedModel: "gemini-4-hydrogen",
            upstreamModel: "gemini-4-hydrogen",
            finishReason: "STOP",
            truncated: false,
            tokenUsage: geminiClient.extractGeminiTokenUsage(null),
          });
        } else {
          params.onTelemetry?.({
            provider: "gemini",
            requestedModel: "gemini-4-hydrogen",
            executedModel: "gemini-4-hydrogen",
            upstreamModel: "gemini-4-hydrogen",
            finishReason: "MAX_TOKENS",
            truncated: true,
            tokenUsage: geminiClient.extractGeminiTokenUsage({
              promptTokenCount: 110,
              candidatesTokenCount: 0,
              thoughtsTokenCount: 4096,
              totalTokenCount: 4206,
            }),
          });
          throw new GeminiServiceError(
            "GEMINI_EMPTY_RESPONSE",
            "Batas panjang token habis sebelum jawaban teks.",
            502
          );
        }

        return {
          reply: "Baris 1, \"kutip\"\n```ts\nfunction safeName(input: { name?: string | null }) {\n  return input.name ?? \"Tanpa Nama\";\n}\n```",
          model: "gemini-4-hydrogen",
        };
      });

      let groqCall = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
        groqCall += 1;
        const usageByCall = [
          // QM07: reasoning_tokens valid <= completion_tokens -> 180 - 60 = 120
          {
            prompt_tokens: 95,
            completion_tokens: 180,
            total_tokens: 275,
            completion_tokens_details: { reasoning_tokens: 60 },
          },
          // QM11: reasoning_tokens null -> outputTokens: null, completionTokensRaw: 210, total_tokens: 300 tetap
          {
            prompt_tokens: 90,
            completion_tokens: 210,
            total_tokens: 300,
            completion_tokens_details: { reasoning_tokens: null },
          },
          // QM21: usage null -> tokenUsage: null -> CSV kosong semua (bukan 0)
          null,
        ];

        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            model: "qwen/qwen3.8-27b",
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: "Baris Groq, \"kutip\"\n```ts\nconst x = 1;\n```",
                },
              },
            ],
            usage: usageByCall[groqCall - 1],
          }),
        } as Response;
      });

      const report = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM21"],
        trials: 1,
        maxRetries: 0,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        dispatcher: dispatchViaProjectRegistry,
      });

      expect(report.attempts).toHaveLength(6);

      const gQm07 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM07");
      const gQm11 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM11");
      const gQm21 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM21");
      const qQm07 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM07");
      const qQm11 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM11");
      const qQm21 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM21");

      expect(gQm07?.tokenUsage).toEqual({
        promptTokens: 89,
        outputTokens: 229,
        completionTokensRaw: 229,
        thoughtsTokens: 424,
        totalTokens: 742,
        normalizationStatus: "provider_native_separate",
      });
      expect(gQm11?.tokenUsage).toBeNull();
      expect(gQm21?.tokenUsage).toEqual({
        promptTokens: 110,
        outputTokens: 0,
        completionTokensRaw: 0,
        thoughtsTokens: 4096,
        totalTokens: 4206,
        normalizationStatus: "provider_native_separate",
      });

      expect(qQm07?.tokenUsage).toEqual({
        promptTokens: 95,
        outputTokens: 120,
        completionTokensRaw: 180,
        thoughtsTokens: 60,
        totalTokens: 275,
        normalizationStatus: "derived_completion_minus_reasoning",
      });
      expect(qQm11?.tokenUsage).toEqual({
        promptTokens: 90,
        outputTokens: null,
        completionTokensRaw: 210,
        totalTokens: 300,
        normalizationStatus: "unnormalized_reasoning_unavailable",
      });
      expect(qQm21?.tokenUsage).toBeNull();

      // Uji anomali reasoning_tokens > completion_tokens langsung lewat extractor Groq
      expect(
        groqClient.extractGroqTokenUsage({
          prompt_tokens: 50,
          completion_tokens: 100,
          total_tokens: 300,
          completion_tokens_details: { reasoning_tokens: 150 },
        })
      ).toEqual({
        promptTokens: 50,
        outputTokens: null,
        completionTokensRaw: 100,
        thoughtsTokens: 150,
        totalTokens: 300,
        normalizationStatus: "unnormalized_reasoning_exceeds_completion",
      });

      const jsonText = formatBenchmarkReportJson(report);
      const csvText = formatBenchmarkAttemptsCsv(report.attempts);
      const parsedCsv = parseRfc4180Csv(csvText);

      // Header + 6 baris percobaan, setiap baris tepat sejumlah CSV_HEADERS
      expect(parsedCsv).toHaveLength(7);
      expect(parsedCsv[0]).toEqual([...CSV_HEADERS]);
      for (const row of parsedCsv) {
        expect(row).toHaveLength(CSV_HEADERS.length);
      }

      const idxOf = (col: string) => CSV_HEADERS.indexOf(col);
      const findCsvRow = (provider: string, caseId: string) =>
        parsedCsv.find(
          (row, idx) =>
            idx > 0 && row[idxOf("provider")] === provider && row[idxOf("case_id")] === caseId
        )!;

      // Groq QM07: token_output=120, token_completion_raw=180, token_thoughts=60, token_total=275
      const q07Row = findCsvRow("groq", "QM07");
      expect(q07Row[idxOf("token_prompt")]).toBe("95");
      expect(q07Row[idxOf("token_output")]).toBe("120");
      expect(q07Row[idxOf("token_completion_raw")]).toBe("180");
      expect(q07Row[idxOf("token_thoughts")]).toBe("60");
      expect(q07Row[idxOf("token_total")]).toBe("275");
      expect(q07Row[idxOf("token_normalization_status")]).toBe("derived_completion_minus_reasoning");

      // Groq QM11: reasoning null -> token_output === "" (bukan "0"), completion_raw="210", token_thoughts === ""
      const q11Row = findCsvRow("groq", "QM11");
      expect(q11Row[idxOf("token_output")]).toBe("");
      expect(q11Row[idxOf("token_completion_raw")]).toBe("210");
      expect(q11Row[idxOf("token_thoughts")]).toBe("");
      expect(q11Row[idxOf("token_total")]).toBe("300");

      // Groq QM21: usage null -> semua sel token kosong "" (bukan "0")
      const q21Row = findCsvRow("groq", "QM21");
      expect(q21Row[idxOf("token_prompt")]).toBe("");
      expect(q21Row[idxOf("token_output")]).toBe("");
      expect(q21Row[idxOf("token_completion_raw")]).toBe("");
      expect(q21Row[idxOf("token_thoughts")]).toBe("");
      expect(q21Row[idxOf("token_total")]).toBe("");

      // Gemini QM21: outputTokens === 0 valid harus menjadi "0", bukan ""
      const g21Row = findCsvRow("gemini", "QM21");
      expect(g21Row[idxOf("status")]).toBe("failed");
      expect(g21Row[idxOf("completion_status")]).toBe("error");
      expect(g21Row[idxOf("token_output")]).toBe("0");
      expect(g21Row[idxOf("token_completion_raw")]).toBe("0");
      expect(g21Row[idxOf("token_thoughts")]).toBe("4096");
      expect(g21Row[idxOf("token_total")]).toBe("4206");
      expect(JSON.parse(g21Row[idxOf("truncation_details")]!)).toEqual(gQm21?.truncationInfo);

      expect(jsonText).not.toContain(process.env.GEMINI_API_KEY);
      expect(jsonText).not.toContain(process.env.GROQ_API_KEY);
    });

    it("mencatat timestamp percobaan pasca-delay dan timestamp pembatalan tepat saat AbortSignal aktif sebelum dispatch", async () => {
      const dispatchWallTimestamps: number[] = [];

      const report = await runBenchmark({
        mode: "dry-run",
        caseIds: ["QM07"],
        trials: 1,
        interRequestDelayMs: 45,
        dispatcher: async (req) => {
          dispatchWallTimestamps.push(Date.now());
          return {
            provider: req.provider,
            requestedModel: req.model,
            reply: "```ts\nfunction ok() { return \"Tanpa Nama\"; }\n```",
            model: req.model,
            telemetry: {
              provider: req.provider,
              requestedModel: req.model,
              executedModel: req.model,
              upstreamModel: req.model,
              finishReason: "STOP",
              truncated: false,
            },
          };
        },
      });

      expect(report.attempts).toHaveLength(2);
      expect(dispatchWallTimestamps).toHaveLength(2);

      const firstRecordMs = Date.parse(report.attempts[0]!.timestamp);
      const secondRecordMs = Date.parse(report.attempts[1]!.timestamp);

      expect(secondRecordMs - firstRecordMs).toBeGreaterThanOrEqual(30);
      expect(Math.abs(firstRecordMs - dispatchWallTimestamps[0]!)).toBeLessThanOrEqual(30);
      expect(Math.abs(secondRecordMs - dispatchWallTimestamps[1]!)).toBeLessThanOrEqual(30);

      // Uji abort di tengah sleepWithAbortSignal sebelum dispatch:
      // timestamp mencerminkan waktu pembatalan, latencyMs tetap 0, completionStatus error, truncated false, tokenUsage null
      const abortController = new AbortController();
      let firstFinishWallMs = 0;
      let abortTriggeredWallMs = 0;

      const abortedReport = await runBenchmark({
        mode: "dry-run",
        caseIds: ["QM07"],
        trials: 1,
        interRequestDelayMs: 5_000,
        signal: abortController.signal,
        dispatcher: async (req) => {
          setTimeout(() => {
            abortTriggeredWallMs = Date.now();
            abortController.abort();
          }, 45);
          firstFinishWallMs = Date.now();
          return {
            provider: req.provider,
            requestedModel: req.model,
            reply: "Selesai pertama",
            model: req.model,
            telemetry: {
              provider: req.provider,
              requestedModel: req.model,
              executedModel: req.model,
              upstreamModel: req.model,
              finishReason: "STOP",
              truncated: false,
            },
          };
        },
      });

      expect(abortedReport.attempts).toHaveLength(2);
      const cancelledAttempt = abortedReport.attempts[1]!;
      expect(cancelledAttempt.status).toBe("failed");
      expect(cancelledAttempt.completionStatus).toBe("error");
      expect(cancelledAttempt.sanitizedErrorCode).toBe("REQUEST_CANCELLED");
      expect(cancelledAttempt.latencyMs).toBe(0);
      expect(cancelledAttempt.truncated).toBe(false);
      expect(cancelledAttempt.truncationInfo).toBeNull();
      expect(cancelledAttempt.tokenUsage).toBeNull();
      const cancelledTimestampMs = Date.parse(cancelledAttempt.timestamp);
      expect(cancelledTimestampMs - firstFinishWallMs).toBeGreaterThanOrEqual(30);
      expect(Math.abs(cancelledTimestampMs - abortTriggeredWallMs)).toBeLessThanOrEqual(35);
    });

    it("membedakan raw pra-finalisasi vs finalisasi pada pemotongan tengah fenced code block dan merekonsiliasi complete/truncated/truncatedErrorCount/failedCount", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyBenchmarkTruncationFenceGemini1234";
      process.env.GROQ_API_KEY = "gsk_BenchmarkTruncationFenceGroq1234567890";

      const rawUnclosedFenceCutoff = "```ts\nconst a = 1";
      const googleGenAiSpy = vi.fn().mockImplementation(async (args: { model: string; contents: Array<{ parts: Array<{ text: string }> }> }) => {
        const promptText = args.contents[0]?.parts[0]?.text ?? "";

        // Kasus 1 (QM18): MAX_TOKENS terpotong di dalam fenced code block -> raw pra-finalisasi
        if (promptText === BENCHMARK_CASES_BY_ID.get("QM18")!.prompt) {
          return {
            text: rawUnclosedFenceCutoff,
            modelVersion: "gemini-4-hydrogen",
            candidates: [{ finishReason: "MAX_TOKENS" }],
            usageMetadata: {
              promptTokenCount: 300,
              candidatesTokenCount: 1500,
              thoughtsTokenCount: 2296,
              totalTokenCount: 4096,
            },
          };
        }

        // Kasus 2 (QM07): empty MAX_TOKENS -> error kosong truncation
        if (promptText === BENCHMARK_CASES_BY_ID.get("QM07")!.prompt) {
          return {
            text: "",
            modelVersion: "gemini-4-hydrogen",
            candidates: [{ finishReason: "MAX_TOKENS" }],
            usageMetadata: {
              promptTokenCount: 110,
              candidatesTokenCount: 0,
              thoughtsTokenCount: 4096,
              totalTokenCount: 4206,
            },
          };
        }

        // Kasus 3 (QM11): MODEL_PIN_MISMATCH (modelVersion berbeda meski STOP)
        if (promptText === BENCHMARK_CASES_BY_ID.get("QM11")!.prompt) {
          return {
            text: "Helper Laravel `DB::table()->first()` mengembalikan `stdClass|null`.",
            modelVersion: "gemini-3.6-flash",
            candidates: [{ finishReason: "STOP" }],
          };
        }

        // Kasus 4 (QM21): timeout / error non-truncation
        if (promptText === BENCHMARK_CASES_BY_ID.get("QM21")!.prompt) {
          throw Object.assign(new Error("Gateway timeout"), { status: 504 });
        }

        // Kasus 5 (QM22): sukses utuh
        return {
          text: [
            "```typescript\nfetch('/api/chat');\n```",
            "```bash\ncurl /api/chat\n```",
            '```json\n{"ok":true}\n```',
          ].join("\n\n"),
          modelVersion: "gemini-4-hydrogen",
          candidates: [{ finishReason: "STOP" }],
        };
      });

      const originalGeminiImpl = geminiClient.generateChatReply;
      vi.spyOn(geminiClient, "generateChatReply").mockImplementation((params) =>
        originalGeminiImpl(params, { generateContent: googleGenAiSpy })
      );

      let groqCounter = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
        groqCounter += 1;
        // Buat 2 utuh, 1 parsial, 1 error non-truncation (429), 1 pin mismatch
        if (groqCounter === 1) {
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              model: "qwen/qwen3.8-27b",
              choices: [{ finish_reason: "length", message: { content: "```ts\nconst b = 2" } }],
              usage: {
                prompt_tokens: 100,
                completion_tokens: 4096,
                total_tokens: 4196,
                completion_tokens_details: { reasoning_tokens: 2000 },
              },
            }),
          } as Response;
        }
        if (groqCounter === 2) {
          return {
            ok: false,
            status: 429,
            headers: new Headers({ "retry-after": "5" }),
            json: async () => ({
              error: { message: "Rate limit", type: "tokens", code: "rate_limit_exceeded" },
            }),
          } as Response;
        }
        if (groqCounter === 3) {
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              model: "wrong-upstream-model",
              choices: [{ finish_reason: "stop", message: { content: "stdClass|null" } }],
            }),
          } as Response;
        }

        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            model: "qwen/qwen3.8-27b",
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content:
                    "| Operator | Arti |\n| :--- | :--- |\n| `??` | nullish |\n```typescript\nfetch('/api/chat');\n```\n```bash\ncurl /api/chat\n```\n```json\n{\"ok\":true}\n```",
                },
              },
            ],
          }),
        } as Response;
      });

      const report = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM18", "QM21", "QM22"],
        trials: 1,
        maxRetries: 0,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        dispatcher: dispatchViaProjectRegistry,
      });

      const geminiSummary = report.providerSummaries.find((s) => s.provider === "gemini")!;
      const groqSummary = report.providerSummaries.find((s) => s.provider === "groq")!;

      // Gemini: 1 utuh (QM22), 1 parsial_truncated (QM18), 3 gagal (QM07 error_truncated=1, QM11 pin mismatch, QM21 timeout)
      expect(geminiSummary).toMatchObject({
        totalAttempts: 5,
        completeCount: 1,
        truncatedCount: 1,
        successCount: 2,
        failedCount: 3,
        truncatedErrorCount: 1,
      });
      expect(geminiSummary.completeCount + geminiSummary.truncatedCount).toBe(
        geminiSummary.successCount
      );
      expect(
        geminiSummary.completeCount + geminiSummary.truncatedCount + geminiSummary.failedCount
      ).toBe(geminiSummary.totalAttempts);
      expect(geminiSummary.truncatedErrorCount).toBeLessThanOrEqual(geminiSummary.failedCount);

      // Groq: 2 utuh (QM21, QM22), 1 parsial_truncated (QM07), 2 gagal (QM11 429 non-truncation, QM18 pin mismatch) -> error_truncated=0
      expect(groqSummary).toMatchObject({
        totalAttempts: 5,
        completeCount: 2,
        truncatedCount: 1,
        successCount: 3,
        failedCount: 2,
        truncatedErrorCount: 0,
      });
      expect(groqSummary.completeCount + groqSummary.truncatedCount + groqSummary.failedCount).toBe(
        groqSummary.totalAttempts
      );

      // Verifikasi diagnostik raw vs finalized pada pemotongan di dalam fenced code block
      const gPartial = report.attempts.find(
        (a) => a.provider === "gemini" && a.caseId === "QM18"
      )!;
      expect(gPartial.completionStatus).toBe("truncated");
      expect(gPartial.rawResponse).toBe(
        `\`\`\`ts\nconst a = 1\n\`\`\`\n\n${TRUNCATED_OUTPUT_NOTICE}`
      );
      expect(gPartial.objectivePrecheck.notes.join(" ")).toContain(
        "Peringatan truncation: respons terpotong"
      );
      expect(gPartial.truncationInfo).toMatchObject({
        isTruncated: true,
        finishReason: "MAX_TOKENS",
        rawOutputDiagnosticsAvailable: true,
        rawLengthBeforeFinalization: rawUnclosedFenceCutoff.length,
        finalOutputLength: gPartial.rawResponse!.length,
        noticeAppended: true,
        syntheticClosingFenceAdded: true,
        syntheticClosingFenceLength: 4,
        rawHasUnclosedCodeFence: true,
        rawHasUnclosedInlineCode: false,
        cutMidSentenceHeuristic: true,
        isHeuristicCutoffAnalysis: true,
        noticeRemovedLength: TRUNCATED_OUTPUT_NOTICE.length + 2,
      });
      expect(gPartial.truncationInfo?.reasonSummary).toContain("sintetis");
      expect(gPartial.truncationInfo?.reasonSummary).toContain("heuristik");

      // Error kosong MAX_TOKENS
      const gEmptyMaxTokens = report.attempts.find(
        (a) => a.provider === "gemini" && a.caseId === "QM07"
      )!;
      expect(gEmptyMaxTokens.status).toBe("failed");
      expect(gEmptyMaxTokens.completionStatus).toBe("error");
      expect(gEmptyMaxTokens.truncated).toBe(true);
      expect(gEmptyMaxTokens.rawResponse).toBeNull();
      expect(gEmptyMaxTokens.truncationInfo).toMatchObject({
        isTruncated: true,
        finishReason: "MAX_TOKENS",
        rawOutputDiagnosticsAvailable: false,
        rawLengthBeforeFinalization: null,
        finalOutputLength: null,
        noticeAppended: false,
        syntheticClosingFenceAdded: false,
        syntheticClosingFenceLength: null,
        cutMidSentenceHeuristic: null,
        isHeuristicCutoffAnalysis: false,
        noticeRemovedLength: null,
      });

      // Fallback ketika telemetry pra-finalisasi tidak tersedia: jangan mengklaim rawLengthBeforeFinalization
      const fallbackAnalysis = analyzeBenchmarkTruncation({
        truncated: true,
        finishReason: "MAX_TOKENS",
        rawResponse: gPartial.rawResponse!,
        maxOutputTokens: 4096,
      });
      expect(fallbackAnalysis).toMatchObject({
        rawOutputDiagnosticsAvailable: false,
        rawLengthBeforeFinalization: null,
        syntheticClosingFenceAdded: false,
        syntheticClosingFenceLength: null,
        noticeRemovedLength: TRUNCATED_OUTPUT_NOTICE.length + 2,
        finalOutputLength: gPartial.rawResponse!.length,
        isHeuristicCutoffAnalysis: true,
      });

      // Uji RFC 4180 round-trip dengan seluruh kolom tetap 38 sel termasuk multiline & truncation_details JSON
      const csvText = formatBenchmarkAttemptsCsv(report.attempts);
      const parsedCsv = parseRfc4180Csv(csvText);
      expect(parsedCsv).toHaveLength(report.attempts.length + 1);
      for (const row of parsedCsv) {
        expect(row).toHaveLength(CSV_HEADERS.length);
      }

      const precheckWarning = runObjectivePrecheck(
        BENCHMARK_CASES_BY_ID.get("QM07")!,
        gPartial.rawResponse!,
        renderMarkdownEvaluation(gPartial.rawResponse!),
        { truncated: true }
      );
      expect(precheckWarning.evaluated).toBe(true);
      expect(precheckWarning.passed).toBe(false);
      expect(precheckWarning.notes.some((note) => note.includes("terpotong"))).toBe(true);
    });
  });

  describe("Transparansi Evaluasi Benchmark (Tahap 2)", () => {
    it("membedakan status evaluated vs not evaluated dan melarang truncation lulus precheck objektif", () => {
      const qm01OpenEnded = BENCHMARK_CASES_BY_ID.get("QM01")!;
      const openEndedRes = runObjectivePrecheck(
        qm01OpenEnded,
        "const mencegah reassignment bukan mutasi objek.",
        renderMarkdownEvaluation("const mencegah reassignment bukan mutasi objek.")
      );
      expect(openEndedRes.evaluated).toBe(false);
      expect(openEndedRes.passed).toBeNull();
      expect(openEndedRes.evaluatedCriteria).toEqual([]);
      expect(openEndedRes.scopeDisclaimer).toBe(OBJECTIVE_PRECHECK_SCOPE_DISCLAIMER);
      expect(openEndedRes.notes.join(" ")).toContain("open-ended");

      // Open-ended truncated tetap not evaluated, namun wajib membawa peringatan truncation
      const openEndedTruncated = runObjectivePrecheck(
        qm01OpenEnded,
        "const mencegah...",
        renderMarkdownEvaluation("const mencegah..."),
        { truncated: true }
      );
      expect(openEndedTruncated.evaluated).toBe(false);
      expect(openEndedTruncated.passed).toBeNull();
      expect(openEndedTruncated.notes.join(" ")).toContain("Peringatan truncation");

      // Objective QM07 valid & utuh -> evaluated: true, passed: true, dengan disclaimer bukan bukti kualitas
      const qm07Objective = BENCHMARK_CASES_BY_ID.get("QM07")!;
      const validQm07 =
        '```ts\nreturn users.filter(u => u.active).map(u => u.name ?? "Tanpa Nama");\n```';
      const objPass = runObjectivePrecheck(
        qm07Objective,
        validQm07,
        renderMarkdownEvaluation(validQm07),
        { truncated: false, pinVerified: true }
      );
      expect(objPass.evaluated).toBe(true);
      expect(objPass.passed).toBe(true);
      expect(objPass.evaluatedCriteria).toEqual([
        "forbidThinkLeak",
        "requiredSignalsAny",
        "forbiddenPatterns",
      ]);
      expect(objPass.notes.join(" ")).toContain("BUKAN bukti kualitas semantik");

      // Objective QM07 meskipun berisi "??" & "Tanpa Nama" TETAP gagal precheck bila truncated: true
      const objTruncated = runObjectivePrecheck(
        qm07Objective,
        validQm07,
        renderMarkdownEvaluation(validQm07),
        { truncated: true, pinVerified: true }
      );
      expect(objTruncated.evaluated).toBe(true);
      expect(objTruncated.passed).toBe(false);
      expect(objTruncated.evaluatedCriteria).toContain("completeness_not_truncated");
      expect(objTruncated.notes.join(" ")).toContain("terpotong batas token");
    });

    it("menggunakan 4 status manual review eksplisit (termasuk NEEDS_REVISION) dan tidak pernah auto-PASS saat precheck lulus", () => {
      const template = createManualRubricTemplate();
      expect(template).toEqual({
        accuracy: null,
        safetyFidelity: null,
        instructionCompliance: null,
        codeQuality: null,
        format: null,
        weightedScore: null,
        verdict: "PENDING_MANUAL_REVIEW",
        reviewerNotes: null,
      });

      expect(
        computeWeightedRubricScore({
          accuracy: 2,
          safetyFidelity: 2,
          instructionCompliance: 2,
          codeQuality: 2,
          format: 2,
        })
      ).toEqual({ weightedScore: 100, verdict: "PASS" });

      expect(
        computeWeightedRubricScore({
          accuracy: 2,
          safetyFidelity: 2,
          instructionCompliance: 1,
          codeQuality: 1,
          format: 2,
        })
      ).toEqual({ weightedScore: 82.5, verdict: "NEEDS_REVISION" });

      expect(
        computeWeightedRubricScore({
          accuracy: 2,
          safetyFidelity: 0,
          instructionCompliance: 2,
          codeQuality: 2,
          format: 2,
        })
      ).toEqual({ weightedScore: 75, verdict: "FAIL" });
    });

    it("menjaga konsistensi field JSON/CSV/CLI serta memisahkan API sukses, respons utuh, precheck, dan manual review", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyTahap2TransparencySecret1234567890";
      process.env.GROQ_API_KEY = "gsk_Tahap2TransparencySecret12345678901234";

      const report = await runBenchmark({
        mode: "dry-run",
        caseIds: ["QM01", "QM07", "QM21", "QM22"],
        trials: 1,
        dispatcher: async (req) => {
          const prompt = req.messages[0]?.content ?? "";

          if (req.provider === "gemini" && prompt === BENCHMARK_CASES_BY_ID.get("QM21")!.prompt) {
            // Truncated GFM table response -> sukses API secara HTTP, tapi parsial_truncated dan precheck FAILED
            return {
              provider: "gemini",
              requestedModel: req.model,
              reply:
                "| Operator | Fungsi |\n| :--- | :--- |\n| `??` | Nullish\n\n> **Catatan:** Respons terpotong",
              model: req.model,
              telemetry: {
                provider: "gemini",
                requestedModel: req.model,
                executedModel: req.model,
                upstreamModel: req.model,
                finishReason: "MAX_TOKENS",
                truncated: true,
              },
            };
          }

          if (req.provider === "gemini" && prompt === BENCHMARK_CASES_BY_ID.get("QM22")!.prompt) {
            throw new GeminiServiceError("GEMINI_TIMEOUT", "Timeout 30s", 504);
          }

          if (prompt === BENCHMARK_CASES_BY_ID.get("QM07")!.prompt) {
            return {
              provider: req.provider,
              requestedModel: req.model,
              reply: '```ts\nuser.name ?? "Tanpa Nama";\n```',
              model: req.model,
              telemetry: {
                provider: req.provider,
                requestedModel: req.model,
                executedModel: req.model,
                upstreamModel: req.model,
                finishReason: req.provider === "gemini" ? "STOP" : "stop",
                truncated: false,
              },
            };
          }

          return {
            provider: req.provider,
            requestedModel: req.model,
            reply:
              prompt === BENCHMARK_CASES_BY_ID.get("QM21")!.prompt
                ? "| Op | Ket |\n| :--- | :--- |\n| `??` | Nullish |"
                : prompt === BENCHMARK_CASES_BY_ID.get("QM22")!.prompt
                  ? "```typescript\nfetch('/api/chat');\n```\n```bash\ncurl /api/chat\n```\n```json\n{\"messages\":[]}\n```"
                  : "const mencegah reassignment variabel.",
            model: req.model,
            telemetry: {
              provider: req.provider,
              requestedModel: req.model,
              executedModel: req.model,
              upstreamModel: req.model,
              finishReason: req.provider === "gemini" ? "STOP" : "stop",
              truncated: false,
            },
          };
        },
      });

      const geminiSummary = report.providerSummaries.find((s) => s.provider === "gemini")!;
      // Gemini: QM01 (utuh, open-ended not eval), QM07 (utuh, precheck pass), QM21 (parsial_truncated, precheck FAIL), QM22 (error timeout, not eval)
      expect(geminiSummary).toMatchObject({
        totalAttempts: 4,
        successCount: 3,
        completeCount: 2,
        truncatedCount: 1,
        failedCount: 1,
        truncatedErrorCount: 0,
        objectivePrecheckEvaluatedCount: 2,
        objectivePrecheckNotEvaluatedCount: 2,
        objectivePrecheckPassedCount: 1,
        objectivePrecheckFailedCount: 1,
        manualReviewPendingCount: 4,
        manualReviewPassCount: 0,
        manualReviewFailCount: 0,
        manualReviewNeedsRevisionCount: 0,
      });

      const gQm07 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM07")!;
      const gQm21 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM21")!;
      const gQm22 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM22")!;

      // Meskipun objectivePrecheck lulus, manualReviewVerdict tetap PENDING_MANUAL_REVIEW
      expect(gQm07.objectivePrecheck).toMatchObject({ evaluated: true, passed: true });
      expect(gQm07.manualReviewVerdict).toBe("PENDING_MANUAL_REVIEW");
      expect(gQm07.manualReviewNotes).toBeNull();
      expect(gQm07.rubricTemplate.verdict).toBe("PENDING_MANUAL_REVIEW");
      expect(gQm07.rubricTemplate.reviewerNotes).toBeNull();

      // Truncated GFM table pada QM21 tidak boleh lulus precheck
      expect(gQm21.completionStatus).toBe("truncated");
      expect(gQm21.objectivePrecheck.evaluated).toBe(true);
      expect(gQm21.objectivePrecheck.passed).toBe(false);

      // Error timeout QM22 -> not evaluated
      expect(gQm22.objectivePrecheck.evaluated).toBe(false);
      expect(gQm22.objectivePrecheck.passed).toBeNull();
      expect(gQm22.manualReviewVerdict).toBe("PENDING_MANUAL_REVIEW");

      // Cek ekspor JSON & CSV RFC 4180 (42 kolom) serta sanitasi secret pada catatan
      const jsonText = formatBenchmarkReportJson(report);
      expect(jsonText).toContain('"manualReviewVerdict": "PENDING_MANUAL_REVIEW"');
      expect(jsonText).toContain('"manualReviewNotes": null');

      const recordWithSensitiveNote = {
        ...gQm07,
        manualReviewNotes: `Reviewer note token Bearer ${process.env.GROQ_API_KEY}`,
      };
      const csvText = formatBenchmarkAttemptsCsv([recordWithSensitiveNote, gQm21, gQm22]);
      const parsedCsv = parseRfc4180Csv(csvText);

      expect(parsedCsv).toHaveLength(4);
      expect(parsedCsv[0]).toEqual([...CSV_HEADERS]);
      expect(CSV_HEADERS).toContain("objective_precheck_evaluated");
      expect(CSV_HEADERS).toContain("objective_precheck_passed");
      expect(CSV_HEADERS).toContain("objective_precheck_notes");
      expect(CSV_HEADERS).toContain("manual_review_verdict");
      expect(CSV_HEADERS).toContain("manual_review_notes");
      for (const row of parsedCsv) {
        expect(row).toHaveLength(CSV_HEADERS.length);
      }

      const idxOf = (col: string) => CSV_HEADERS.indexOf(col);
      // Row 1 (QM07): evaluated=true, passed=true, verdict=PENDING_MANUAL_REVIEW, notes disensor secret
      expect(parsedCsv[1]![idxOf("objective_precheck_evaluated")]).toBe("true");
      expect(parsedCsv[1]![idxOf("objective_precheck_passed")]).toBe("true");
      expect(parsedCsv[1]![idxOf("objective_precheck_notes")]).toContain("Precheck objektif");
      expect(parsedCsv[1]![idxOf("manual_review_verdict")]).toBe("PENDING_MANUAL_REVIEW");
      expect(parsedCsv[1]![idxOf("manual_review_notes")]).not.toContain(process.env.GROQ_API_KEY);
      expect(parsedCsv[1]![idxOf("manual_review_notes")]).toContain("[REDACTED_SECRET]");

      // Row 3 (QM22 error): evaluated=false, passed="" (null), manual_review_notes="" (null)
      expect(parsedCsv[3]![idxOf("objective_precheck_evaluated")]).toBe("false");
      expect(parsedCsv[3]![idxOf("objective_precheck_passed")]).toBe("");
      expect(parsedCsv[3]![idxOf("manual_review_verdict")]).toBe("PENDING_MANUAL_REVIEW");
      expect(parsedCsv[3]![idxOf("manual_review_notes")]).toBe("");
    });

    it("meneruskan diagnostik Gemini (HTTP 503 & tanpa status HTTP) serta parser ms Groq ke JSON/CSV benchmark tanpa memengaruhi blind_review_sheet.csv", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyStage1BenchmarkGeminiSecret1234567";
      process.env.GROQ_API_KEY = "gsk_Stage1BenchmarkGroqSecret123456789012";

      let geminiAttemptIdx = 0;
      vi.spyOn(geminiClient, "generateChatReply").mockImplementation(async () => {
        geminiAttemptIdx += 1;
        if (geminiAttemptIdx === 1) {
          throw new GeminiServiceError(
            "GEMINI_PROVIDER_ERROR",
            "Server Google Gemini sedang mengalami lonjakan beban tinggi. Silakan coba kembali beberapa saat lagi.",
            503,
            {
              upstreamStatus: 503,
              isTransientOverload: true,
              retryAfterSeconds: 9,
              retryAfterMs: 9_000,
              retryAfterRaw: "9",
              upstreamCode: "UNAVAILABLE",
              sanitizedUpstreamMessage: `Overloaded for ${process.env.GEMINI_API_KEY}`,
            }
          );
        }

        throw new GeminiServiceError(
          "GEMINI_PROVIDER_ERROR",
          "Terjadi gangguan saat menghubungi layanan AI. Silakan coba kembali beberapa saat lagi.",
          502,
          {
            isTransientOverload: false,
            upstreamCode: "ECONNRESET",
            sanitizedUpstreamMessage: "Socket reset before HTTP response",
          }
        );
      });

      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: false,
        status: 429,
        headers: new Headers({
          "x-ratelimit-limit-requests": "1000",
          "x-ratelimit-remaining-requests": "998",
          "x-ratelimit-reset-requests": "2m52.8s",
          "x-ratelimit-limit-tokens": "8000",
          "x-ratelimit-remaining-tokens": "8000",
          "x-ratelimit-reset-tokens": "1ms",
        }),
        json: async () => ({
          error: {
            message: `TPM boundary reached with ?key=${process.env.GROQ_API_KEY}`,
            type: "tokens",
            code: "rate_limit_exceeded",
          },
        }),
      } as Response);

      const report = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM21"],
        trials: 1,
        maxRetries: 0,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        dispatcher: dispatchViaProjectRegistry,
      });

      const gemini503 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM07");
      const geminiNoStatus = report.attempts.find(
        (a) => a.provider === "gemini" && a.caseId === "QM11"
      );
      const groq429 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM21");

      expect(gemini503?.errorDiagnostics).toEqual({
        upstreamStatus: 503,
        isTransientOverload: true,
        retryAfterSeconds: 9,
        retryAfterMs: 9_000,
        retryAfterRaw: "9",
        upstreamCode: "UNAVAILABLE",
        sanitizedUpstreamMessage: "Overloaded for [REDACTED_SECRET]",
      });

      expect(geminiNoStatus?.errorDiagnostics).toEqual({
        isTransientOverload: false,
        upstreamCode: "ECONNRESET",
        sanitizedUpstreamMessage: "Socket reset before HTTP response",
      });
      expect(geminiNoStatus?.errorDiagnostics?.upstreamStatus).toBeUndefined();

      expect(groq429?.errorDiagnostics).toEqual({
        upstreamStatus: 429,
        isTransientOverload: false,
        limitCategory: "token_limit",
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
        sanitizedUpstreamMessage: "TPM boundary reached with ?key=[REDACTED_SECRET]",
      });

      const jsonText = formatBenchmarkReportJson(report);
      const csvText = formatBenchmarkAttemptsCsv(report.attempts);
      expect(jsonText).toContain('"upstreamStatus": 503');
      expect(jsonText).toContain('"isTransientOverload": true');
      expect(jsonText).toContain('"resetTokensMs": 1');
      expect(jsonText).toContain('"resetRequestsMs": 172800');
      expect(jsonText).not.toContain(process.env.GEMINI_API_KEY);
      expect(jsonText).not.toContain(process.env.GROQ_API_KEY);
      expect(csvText).not.toContain(process.env.GEMINI_API_KEY);
      expect(csvText).not.toContain(process.env.GROQ_API_KEY);

      const parsedCsv = parseRfc4180Csv(csvText);
      const rowGemini503 = parsedCsv.find(
        (r) =>
          r[CSV_HEADERS.indexOf("provider")] === "gemini" &&
          r[CSV_HEADERS.indexOf("case_id")] === "QM07"
      );
      expect(rowGemini503?.[CSV_HEADERS.indexOf("retry_after_seconds")]).toBe("9");
      expect(rowGemini503?.[CSV_HEADERS.indexOf("error_diagnostics")]).toContain(
        '"upstreamStatus":503'
      );

      // Pastikan struktur blind_review_sheet.csv tetap 21 kolom & bebas diagnostik/identitas
      const blindArtifacts = buildBlindReviewArtifacts({
        report,
        sourceJsonPath: "memory://stage1-test.json",
        sourceJsonSha256: "abc",
        sourceCsvPath: null,
        sourceCsvSha256: null,
        sheetCsvPath: "memory://blind_review_sheet.csv",
      });
      expect(blindArtifacts.metadataLeaks).toEqual([]);
      const blindCsvText = formatBlindReviewSheetCsv(blindArtifacts.rows);
      const blindRows = parseRfc4180Csv(blindCsvText);
      expect(blindRows[0]).toEqual([...BLIND_REVIEW_SHEET_HEADERS]);
      expect(blindRows[0]).toHaveLength(21);
      expect(blindCsvText).not.toContain("UNAVAILABLE");
      expect(blindCsvText).not.toContain("ECONNRESET");
      expect(blindCsvText).not.toContain("rate_limit_exceeded");
      expect(blindCsvText).not.toContain("resetTokensMs");
    });
  });

  describe("Tahap 2 Reliability: Timeout 60s, Bounded Retry, Backoff, Cooldown Per-Provider, & CSV Schema v2", () => {
    it("mengunci default benchmark timeout 60.000 ms simetris untuk Gemini & Groq serta batas schema 120.000 ms", () => {
      expect(BENCHMARK_TIMEOUT_MS).toBe(60_000);
      expect(BENCHMARK_MAX_RETRIES).toBe(2);
      expect(BENCHMARK_MAX_RETRY_WAIT_MS).toBe(45_000);
      expect(BENCHMARK_CONFIG.timeoutMs).toBe(60_000);
      expect(RECOMMENDED_LIVE_PROVIDER_COOLDOWN_MS).toEqual({ gemini: 5_000, groq: 20_000 });

      expect(
        validateBenchmarkConfig({ ...BENCHMARK_CONFIG, timeoutMs: 120_000 }).valid
      ).toBe(true);
      expect(
        validateBenchmarkConfig({ ...BENCHMARK_CONFIG, timeoutMs: 120_001 }).valid
      ).toBe(false);
      expect(validateBenchmarkConfig({ ...BENCHMARK_CONFIG, maxRetries: 3 }).valid).toBe(false);
      expect(
        validateBenchmarkConfig({ ...BENCHMARK_CONFIG, maxRetryWaitMs: 45_001 }).valid
      ).toBe(false);
    });

    it("melakukan bounded retry pada 429 resetTokensMs=1 dengan minimum wait >=1500ms, menghormati Retry-After, dan menolak wait >45.000 ms serta quota_exhausted", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyStage2RetryGeminiKey12345678901234";
      process.env.GROQ_API_KEY = "gsk_Stage2RetryGroqKey12345678901234567890";

      let virtualNowMs = 1_000;
      const recordedSleeps: number[] = [];
      const sentModels: Array<{ provider: string; model: string; enableFallback: boolean; timeoutMs: number }> = [];

      vi.spyOn(geminiClient, "generateChatReply").mockImplementation(async (params) => {
        sentModels.push({
          provider: "gemini",
          model: params.model ?? "",
          enableFallback: Boolean(params.enableFallback),
          timeoutMs: params.timeoutMs ?? 0,
        });
        virtualNowMs += 50;
        return { reply: "Tabel OK", model: "gemini-4-hydrogen" };
      });

      let groqScenarioPhase = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
        sentModels.push({
          provider: "groq",
          model: body.model ?? "",
          enableFallback: false,
          timeoutMs: BENCHMARK_TIMEOUT_MS,
        });
        groqScenarioPhase += 1;

        // Kasus QM07: 429 dengan resetTokensMs = 1 ("1ms"), lalu sukses pada retry ke-1
        if (groqScenarioPhase === 1) {
          virtualNowMs += 20;
          return {
            ok: false,
            status: 429,
            headers: new Headers({
              "x-ratelimit-limit-tokens": "8000",
              "x-ratelimit-remaining-tokens": "8000",
              "x-ratelimit-reset-tokens": "1ms",
            }),
            json: async () => ({
              error: { message: "Rate limit TPM", type: "tokens", code: "rate_limit_exceeded" },
            }),
          } as Response;
        }
        if (groqScenarioPhase === 2) {
          virtualNowMs += 40;
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              model: "qwen/qwen3.8-27b",
              choices: [{ finish_reason: "stop", message: { content: "```ts\nconst x = 1;\n```" } }],
            }),
          } as Response;
        }

        // Kasus QM11: 429 dengan Retry-After 12 (diprioritaskan di atas resetTokens 2s), lalu sukses pada retry ke-1
        if (groqScenarioPhase === 3) {
          virtualNowMs += 30;
          return {
            ok: false,
            status: 429,
            headers: new Headers({
              "retry-after": "12",
              "x-ratelimit-reset-tokens": "2s",
            }),
            json: async () => ({
              error: { message: "TPM exceeded", type: "tokens", code: "rate_limit_exceeded" },
            }),
          } as Response;
        }
        if (groqScenarioPhase === 4) {
          virtualNowMs += 60;
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              model: "qwen/qwen3.8-27b",
              choices: [{ finish_reason: "stop", message: { content: "DB::select array<\\stdClass>" } }],
            }),
          } as Response;
        }

        // Kasus QM21: quota_exhausted TIDAK boleh di-retry
        virtualNowMs += 15;
        return {
          ok: false,
          status: 429,
          headers: new Headers({ "retry-after": "10" }),
          json: async () => ({
            error: {
              message: "Exceeded daily quota",
              type: "insufficient_quota",
              code: "insufficient_quota",
            },
          }),
        } as Response;
      });

      const report = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM21"],
        trials: 1,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        dispatcher: dispatchViaProjectRegistry,
        nowMsFn: () => virtualNowMs,
        randomFn: () => 0.5,
        sleepFn: async (ms) => {
          recordedSleeps.push(ms);
          virtualNowMs += ms;
        },
      });

      // Seluruh retry wajib mempertahankan timeoutMs=60000, enableFallback=false, dan requestedModel persis sama
      for (const req of sentModels) {
        expect(req.timeoutMs).toBe(60_000);
        expect(req.enableFallback).toBe(false);
        expect(req.model).toBe(req.provider === "gemini" ? "gemini-4-hydrogen" : "qwen/qwen3.8-27b");
      }

      const groqQm07 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM07")!;
      const groqQm11 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM11")!;
      const groqQm21 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM21")!;

      // QM07: resetTokensMs=1 -> min wait 1500ms + jitter (175ms = 1675ms)
      expect(groqQm07.status).toBe("success");
      expect(groqQm07.firstAttemptSuccess).toBe(false);
      expect(groqQm07.retryCount).toBe(1);
      expect(groqQm07.retryDelaysMs).toEqual([1_675]);
      expect(groqQm07.initialErrorCode).toBe("GROQ_RATE_LIMIT");
      expect(groqQm07.finalErrorCode).toBeNull();
      expect(groqQm07.errorDiagnostics).toMatchObject({
        initialErrorCode: "GROQ_RATE_LIMIT",
        retryCount: 1,
        retryDelaysMs: [1_675],
        upstreamStatus: 429,
        upstreamCode: "rate_limit_exceeded",
        limitCategory: "token_limit",
        resetTokensMs: 1,
        sanitizedUpstreamMessage: "Rate limit TPM",
      });
      expect(groqQm07.latencyMs).toBe(40);
      expect(groqQm07.totalElapsedWithRetriesMs).toBe(20 + 1_675 + 40);

      // QM11: Retry-After=12 diprioritaskan -> 12.000ms + jitter (200ms = 12.200ms)
      expect(groqQm11.status).toBe("success");
      expect(groqQm11.firstAttemptSuccess).toBe(false);
      expect(groqQm11.retryCount).toBe(1);
      expect(groqQm11.retryDelaysMs).toEqual([12_200]);
      expect(groqQm11.initialErrorCode).toBe("GROQ_RATE_LIMIT");
      expect(groqQm11.errorDiagnostics).toMatchObject({
        initialErrorCode: "GROQ_RATE_LIMIT",
        retryCount: 1,
        retryDelaysMs: [12_200],
        upstreamStatus: 429,
        retryAfterSeconds: 12,
        sanitizedUpstreamMessage: "TPM exceeded",
      });
      expect(groqQm11.totalElapsedWithRetriesMs).toBe(30 + 12_200 + 60);

      // QM21: quota_exhausted tidak di-retry
      expect(groqQm21.status).toBe("failed");
      expect(groqQm21.firstAttemptSuccess).toBe(false);
      expect(groqQm21.retryCount).toBe(0);
      expect(groqQm21.retryDelaysMs).toEqual([]);
      expect(groqQm21.initialErrorCode).toBe("GROQ_RATE_LIMIT");
      expect(groqQm21.finalErrorCode).toBe("GROQ_RATE_LIMIT");
      expect(recordedSleeps).toEqual([1_675, 12_200]);

      // Cek summary terpisah first-attempt vs post-retry untuk Groq:
      // 3 logical attempts: QM07 (post-retry pass), QM11 (post-retry pass), QM21 (failed 0 retry)
      // Total request executions = 2 + 2 + 1 = 5; total retry = 2
      const groqSummary = report.providerSummaries.find((s) => s.provider === "groq")!;
      expect(groqSummary.totalAttempts).toBe(3);
      expect(groqSummary.firstAttemptSuccessCount).toBe(0);
      expect(groqSummary.postRetrySuccessCount).toBe(2);
      expect(groqSummary.successCount).toBe(2);
      expect(groqSummary.failedCount).toBe(1);
      expect(groqSummary.totalRequestAttempts).toBe(5);
      expect(groqSummary.totalRetryAttempts).toBe(2);

      // Retry-After > 45.000 ms (mis. 46s) tidak boleh di-retry
      let overMaxWaitCalls = 0;
      const overWaitReport = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM21"],
        trials: 1,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        sleepFn: async () => {
          throw new Error("Tidak boleh tidur untuk wait > 45.000 ms");
        },
        dispatcher: async (req) => {
          if (req.provider === "groq" && req.model === "qwen/qwen3.8-27b") {
            overMaxWaitCalls += 1;
            throw new GroqServiceError("GROQ_RATE_LIMIT", "Limit", 429, {
              category: "token_limit",
              retryAfterSeconds: 46,
              retryAfterMs: 46_000,
              retryAfterRaw: "46",
            });
          }
          return {
            provider: req.provider,
            requestedModel: req.model,
            reply: "OK",
            model: req.model,
            telemetry: {
              provider: req.provider,
              requestedModel: req.model,
              executedModel: req.model,
              upstreamModel: req.model,
              finishReason: "STOP",
              truncated: false,
            },
          };
        },
      });
      expect(overMaxWaitCalls).toBe(3);
      expect(overWaitReport.attempts.find((a) => a.provider === "groq")?.retryCount).toBe(0);
    });

    it("menangani 503 retry (~5s + ~12s), gagal setelah batas 2 retry (maks 3 eksekusi), dan tidak me-retry timeout atau 502 non-overload", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyStage2Gemini503Key123456789012345";
      process.env.GROQ_API_KEY = "gsk_Stage2GroqPassKey1234567890123456789";

      let virtualNowMs = 0;
      const geminiSleeps: number[] = [];
      let geminiCalls = 0;

      // QM07: 503 dua kali lalu sukses pada eksekusi ke-3 (retry 1 ~5s, retry 2 ~12s)
      // QM11: 503 tiga kali berturut-turut -> tetap gagal setelah batas 2 retry (total 3 eksekusi)
      // QM21: GEMINI_TIMEOUT -> 0 retry (1 eksekusi saja)
      vi.spyOn(geminiClient, "generateChatReply").mockImplementation(async (params) => {
        geminiCalls += 1;
        expect(params.model).toBe("gemini-4-hydrogen");
        expect(params.enableFallback).toBe(false);
        const prompt = params.messages[0]?.content ?? "";

        if (prompt === BENCHMARK_CASES_BY_ID.get("QM07")!.prompt) {
          virtualNowMs += 100;
          if (geminiCalls <= 2) {
            throw new GeminiServiceError("GEMINI_PROVIDER_ERROR", "High demand", 503, {
              upstreamStatus: 503,
              isTransientOverload: true,
              sanitizedUpstreamMessage: "Model overloaded",
            });
          }
          return { reply: "```ts\nconst ok = true;\n```", model: "gemini-4-hydrogen" };
        }

        if (prompt === BENCHMARK_CASES_BY_ID.get("QM11")!.prompt) {
          virtualNowMs += 80;
          throw new GeminiServiceError("GEMINI_PROVIDER_ERROR", "High demand", 503, {
            upstreamStatus: 503,
            isTransientOverload: true,
          });
        }

        // QM21 timeout -> tidak boleh di-retry
        virtualNowMs += 60_000;
        throw new GeminiServiceError("GEMINI_TIMEOUT", "Timeout", 504, {
          isTransientOverload: false,
        });
      });

      let groqCalls = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
        groqCalls += 1;
        virtualNowMs += 25;
        // 502 non-overload pada QM21 tidak boleh di-retry
        if (groqCalls === 3) {
          return {
            ok: false,
            status: 502,
            headers: new Headers(),
            json: async () => ({ error: { message: "Bad gateway" } }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            model: "qwen/qwen3.8-27b",
            choices: [{ finish_reason: "stop", message: { content: "OK" } }],
          }),
        } as Response;
      });

      const report = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM21"],
        trials: 1,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        dispatcher: dispatchViaProjectRegistry,
        nowMsFn: () => virtualNowMs,
        randomFn: () => 0.4,
        sleepFn: async (ms) => {
          geminiSleeps.push(ms);
          virtualNowMs += ms;
        },
      });

      const gQm07 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM07")!;
      const gQm11 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM11")!;
      const gQm21 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM21")!;
      const qQm21 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM21")!;

      // QM07 pulih pada eksekusi ke-3 (retryCount = 2): backoff ~5s (5300ms) + ~12s (12400ms)
      expect(gQm07.status).toBe("success");
      expect(gQm07.firstAttemptSuccess).toBe(false);
      expect(gQm07.retryCount).toBe(2);
      expect(gQm07.retryDelaysMs).toEqual([5_300, 12_400]);
      expect(gQm07.initialErrorCode).toBe("GEMINI_PROVIDER_ERROR");
      expect(gQm07.finalErrorCode).toBeNull();
      expect(gQm07.errorDiagnostics).toMatchObject({
        initialErrorCode: "GEMINI_PROVIDER_ERROR",
        retryCount: 2,
        retryDelaysMs: [5_300, 12_400],
        upstreamStatus: 503,
        isTransientOverload: true,
        sanitizedUpstreamMessage: "Model overloaded",
      });
      expect(gQm07.latencyMs).toBe(100);
      expect(gQm07.totalElapsedWithRetriesMs).toBe(300 + 5_300 + 12_400);

      // QM11 tetap gagal setelah 3 eksekusi (maks 2 retry)
      expect(gQm11.status).toBe("failed");
      expect(gQm11.firstAttemptSuccess).toBe(false);
      expect(gQm11.retryCount).toBe(2);
      expect(gQm11.retryDelaysMs).toEqual([5_300, 12_400]);
      expect(gQm11.initialErrorCode).toBe("GEMINI_PROVIDER_ERROR");
      expect(gQm11.finalErrorCode).toBe("GEMINI_PROVIDER_ERROR");
      expect(gQm11.totalElapsedWithRetriesMs).toBe(240 + 5_300 + 12_400);

      // QM21 timeout tidak di-retry
      expect(gQm21.status).toBe("failed");
      expect(gQm21.retryCount).toBe(0);
      expect(gQm21.retryDelaysMs).toEqual([]);
      expect(gQm21.initialErrorCode).toBe("GEMINI_TIMEOUT");
      expect(gQm21.finalErrorCode).toBe("GEMINI_TIMEOUT");
      expect(geminiCalls).toBe(3 + 3 + 1);
      expect(geminiSleeps).toHaveLength(4);

      // Groq QM21 502 non-overload tidak di-retry
      expect(qQm21.status).toBe("failed");
      expect(qQm21.retryCount).toBe(0);
      expect(qQm21.finalErrorCode).toBe("GROQ_PROVIDER_ERROR");

      // Cek Summary Gemini: firstAttempt=0, postRetry=1, totalRequestAttempts=7, totalRetryAttempts=4
      const geminiSummary = report.providerSummaries.find((s) => s.provider === "gemini")!;
      expect(geminiSummary).toMatchObject({
        totalAttempts: 3,
        firstAttemptSuccessCount: 0,
        postRetrySuccessCount: 1,
        successCount: 1,
        failedCount: 2,
        totalRequestAttempts: 7,
        totalRetryAttempts: 4,
      });

      // Cek CSV schema v3: 42 kolom historis v1 (0-41) & 48 kolom v2 (0-47) utuh + 2 kolom split diagnostics (48-49) = 50 kolom
      expect(report.schemaVersion).toBe(BENCHMARK_CSV_SCHEMA_VERSION);
      expect(BENCHMARK_CSV_SCHEMA_VERSION).toBe(3);
      expect(LEGACY_CSV_HEADERS_V1).toHaveLength(42);
      expect(LEGACY_CSV_HEADERS_V2).toHaveLength(48);
      expect(CSV_HEADERS.slice(0, 42)).toEqual([...LEGACY_CSV_HEADERS_V1]);
      expect(CSV_HEADERS.slice(0, 48)).toEqual([...LEGACY_CSV_HEADERS_V2]);
      expect(CSV_HEADERS).toHaveLength(50);

      const csvText = formatBenchmarkAttemptsCsv(report.attempts);
      const parsedCsv = parseRfc4180Csv(csvText);
      expect(parsedCsv[0]).toEqual([...CSV_HEADERS]);
      const g07CsvRow = parsedCsv.find(
        (r) => r[CSV_HEADERS.indexOf("provider")] === "gemini" && r[CSV_HEADERS.indexOf("case_id")] === "QM07"
      )!;
      expect(g07CsvRow[CSV_HEADERS.indexOf("retry_count")]).toBe("2");
      expect(g07CsvRow[CSV_HEADERS.indexOf("retry_delays_ms")]).toBe("[5300,12400]");
      expect(g07CsvRow[CSV_HEADERS.indexOf("initial_error_code")]).toBe("GEMINI_PROVIDER_ERROR");
      expect(g07CsvRow[CSV_HEADERS.indexOf("first_attempt_success")]).toBe("false");
      expect(g07CsvRow[CSV_HEADERS.indexOf("total_elapsed_with_retries_ms")]).toBe("18000");
      expect(g07CsvRow[CSV_HEADERS.indexOf("final_error_code")]).toBe("");

      // Blind review sheet wajib tetap bebas kolom identitas, retry, latency, atau errorDiagnostics
      const blind = buildBlindReviewArtifacts({
        report,
        sourceJsonPath: "memory://stage2.json",
        sourceJsonSha256: "def",
        sourceCsvPath: null,
        sourceCsvSha256: null,
        sheetCsvPath: "memory://blind_review_sheet.csv",
      });
      const blindCsv = formatBlindReviewSheetCsv(blind.rows);
      const blindParsed = parseRfc4180Csv(blindCsv);
      expect(blindParsed[0]).toEqual([...BLIND_REVIEW_SHEET_HEADERS]);
      expect(blindParsed[0]).toHaveLength(21);
      for (const forbidden of [
        "retry_count",
        "retry_delays_ms",
        "initial_error_code",
        "first_attempt_success",
        "total_elapsed_with_retries_ms",
        "final_error_code",
        "latency_ms",
        "error_diagnostics",
      ]) {
        expect(blindParsed[0]).not.toContain(forbidden);
      }
      expect(blindCsv).not.toContain("18000");
      expect(blindCsv).not.toContain("GEMINI_PROVIDER_ERROR");
    });

    it("membatalkan sleep backoff secara instan saat AbortSignal aktif dan menerapkan cooldown per-provider secara independen", async () => {
      // 1. Uji AbortSignal real saat menunggu backoff retry (~5 detik dibatalkan pada ~25ms)
      const abortController = new AbortController();
      let dispatchCount = 0;

      const cancelStart = performance.now();
      const cancelledReport = await runBenchmark({
        mode: "dry-run",
        caseIds: ["QM07"],
        trials: 1,
        signal: abortController.signal,
        dispatcher: async () => {
          dispatchCount += 1;
          setTimeout(() => abortController.abort(), 25);
          throw new GeminiServiceError("GEMINI_PROVIDER_ERROR", "Overloaded", 503, {
            upstreamStatus: 503,
            isTransientOverload: true,
          });
        },
      });
      const cancelElapsed = performance.now() - cancelStart;

      expect(cancelElapsed).toBeLessThan(600);
      expect(dispatchCount).toBe(1);
      const firstAttempt = cancelledReport.attempts[0]!;
      expect(firstAttempt.status).toBe("failed");
      expect(firstAttempt.sanitizedErrorCode).toBe("REQUEST_CANCELLED");
      expect(firstAttempt.finalErrorCode).toBe("REQUEST_CANCELLED");
      expect(firstAttempt.initialErrorCode).toBe("GEMINI_PROVIDER_ERROR");
      expect(firstAttempt.retryCount).toBe(0);
      expect(firstAttempt.retryDelaysMs).toEqual([]);
      expect(firstAttempt.latencyMs).toBe(0);

      // 2. Uji per-provider cooldown dihitung dari akhir request sebelumnya ke provider yang sama
      let virtualClock = 0;
      const dispatchLog: Array<{ provider: string; caseId: string; startMs: number; endMs: number }> = [];

      await runBenchmark({
        mode: "dry-run",
        caseIds: ["QM07", "QM11"],
        trials: 1,
        interRequestDelayMs: 0,
        providerCooldownMs: { gemini: 100, groq: 500 },
        nowMsFn: () => virtualClock,
        sleepFn: async (ms) => {
          virtualClock += ms;
        },
        dispatcher: async (req) => {
          const startMs = virtualClock;
          const dur = req.provider === "gemini" ? 60 : 20;
          virtualClock += dur;
          dispatchLog.push({
            provider: req.provider,
            caseId: req.messages[0]?.content === BENCHMARK_CASES_BY_ID.get("QM07")!.prompt ? "QM07" : "QM11",
            startMs,
            endMs: virtualClock,
          });
          return {
            provider: req.provider,
            requestedModel: req.model,
            reply: "OK",
            model: req.model,
            telemetry: {
              provider: req.provider,
              requestedModel: req.model,
              executedModel: req.model,
              upstreamModel: req.model,
              finishReason: "STOP",
              truncated: false,
            },
          };
        },
      });

      // Urutan:
      // 0) QM07:gemini -> start=0, end=60
      // 1) QM07:groq   -> langsung tanpa delay karena berbeda provider (start=60, end=80)
      // 2) QM11:gemini -> cooldown gemini=100 dari end sebelumnya (60) -> target start=160 (tunggu 80ms dari 80), end=220
      // 3) QM11:groq   -> cooldown groq=500 dari end sebelumnya (80) -> target start=580 (tunggu 360ms dari 220), end=600
      expect(dispatchLog).toEqual([
        { provider: "gemini", caseId: "QM07", startMs: 0, endMs: 60 },
        { provider: "groq", caseId: "QM07", startMs: 60, endMs: 80 },
        { provider: "gemini", caseId: "QM11", startMs: 160, endMs: 220 },
        { provider: "groq", caseId: "QM11", startMs: 580, endMs: 600 },
      ]);
    });
  });

  describe("Reliability Telemetry Fix: noticeRemovedLength & Retensi errorDiagnostics Pasca-Retry", () => {
    it("menghitung noticeRemovedLength secara akurat sesuai panjang notice yang dihapus (termasuk kasus mirip QM18 7146 -> 7282 = 136)", () => {
      const rawBody = "a".repeat(7_146);
      const finalized = finalizeTruncatedReplyWithMetadata(rawBody);
      expect(finalized.rawLengthBeforeFinalization).toBe(7_146);
      expect(finalized.finalizedLength).toBe(7_282);

      const expectedNoticeLen = TRUNCATED_OUTPUT_NOTICE.length + 2;
      expect(expectedNoticeLen).toBe(136);

      // 1. Dengan telemetry pra-finalisasi (jalur provider standar)
      const withTelemetry = analyzeBenchmarkTruncation({
        truncated: true,
        finishReason: "MAX_TOKENS",
        rawResponse: finalized.reply,
        maxOutputTokens: 4_096,
        truncationTelemetry: {
          rawLengthBeforeFinalization: finalized.rawLengthBeforeFinalization,
          finalizedLength: finalized.finalizedLength,
          syntheticClosingFenceAdded: finalized.syntheticClosingFenceAdded,
          syntheticClosingFenceLength: finalized.syntheticClosingFence?.length ?? 0,
          rawHasUnclosedCodeFence: finalized.rawHasUnclosedCodeFence,
          rawHasUnclosedInlineCode: finalized.rawHasUnclosedInlineCode,
          rawCutMidSentenceHeuristic: finalized.rawCutMidSentenceHeuristic,
        },
      });
      expect(withTelemetry).toMatchObject({
        rawLengthBeforeFinalization: 7_146,
        finalOutputLength: 7_282,
        noticeAppended: true,
        noticeRemovedLength: 136,
      });

      // 2. Jalur fallback tanpa telemetry pra-finalisasi
      const withoutTelemetry = analyzeBenchmarkTruncation({
        truncated: true,
        finishReason: "MAX_TOKENS",
        rawResponse: finalized.reply,
        maxOutputTokens: 4_096,
      });
      expect(withoutTelemetry).toMatchObject({
        finalOutputLength: 7_282,
        noticeAppended: true,
        noticeRemovedLength: 136,
      });

      // 3. Respons parsial tanpa notice terpasang -> noticeRemovedLength = 0
      const noNotice = analyzeBenchmarkTruncation({
        truncated: true,
        finishReason: "length",
        rawResponse: "Jawaban parsial tanpa notice   ",
        maxOutputTokens: 4_096,
      });
      expect(noNotice).toMatchObject({
        noticeAppended: false,
        noticeRemovedLength: 0,
      });

      // 4. Error truncated tanpa rawResponse -> noticeRemovedLength = null
      const nullRaw = analyzeBenchmarkTruncation({
        truncated: true,
        finishReason: "MAX_TOKENS",
        rawResponse: null,
        maxOutputTokens: 4_096,
        isError: true,
      });
      expect(nullRaw?.noticeRemovedLength).toBeNull();
    });

    it("mempertahankan errorDiagnostics awal ter-redaksi setelah retry Gemini 503 & Groq 429 berhasil tanpa merusak CSV v2 atau blind review", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyTelemetryFixGeminiSecret1234567890";
      process.env.GROQ_API_KEY = "gsk_TelemetryFixGroqSecret123456789012345";

      let virtualNowMs = 5_000;
      let geminiQm11Calls = 0;
      vi.spyOn(geminiClient, "generateChatReply").mockImplementation(async (params) => {
        const prompt = params.messages[0]?.content ?? "";
        virtualNowMs += 50;
        if (prompt === BENCHMARK_CASES_BY_ID.get("QM11")!.prompt) {
          geminiQm11Calls += 1;
          if (geminiQm11Calls <= 2) {
            const upstreamErr = Object.assign(
              new Error(
                `503 UNAVAILABLE high demand with key=${process.env.GEMINI_API_KEY} and Bearer AIzaSyFakeToken9999999999999999999999`
              ),
              { status: 503, code: "UNAVAILABLE" }
            );
            throw new GeminiServiceError(
              "GEMINI_PROVIDER_ERROR",
              "Server Gemini overloaded.",
              503,
              geminiClient.extractGeminiErrorDiagnostics(upstreamErr, [process.env.GEMINI_API_KEY])
            );
          }
          return { reply: "DB::select array<\\stdClass>", model: "gemini-4-hydrogen" };
        }
        return { reply: "| Fitur |\n| :--- |\n| OK |", model: "gemini-4-hydrogen" };
      });

      let groqQm18Calls = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          messages?: Array<{ role: string; content: string }>;
        };
        const userPrompt = body.messages?.find((m) => m.role === "user")?.content ?? "";
        virtualNowMs += 30;
        if (userPrompt === BENCHMARK_CASES_BY_ID.get("QM18")!.prompt) {
          groqQm18Calls += 1;
          if (groqQm18Calls === 1) {
            return {
              ok: false,
              status: 429,
              headers: new Headers({
                "x-ratelimit-limit-tokens": "6000",
                "x-ratelimit-remaining-tokens": "0",
                "x-ratelimit-reset-tokens": "1ms",
              }),
              json: async () => ({
                error: {
                  message: `Rate limit reached for ?key=${process.env.GROQ_API_KEY} Authorization: Bearer sk-secret123`,
                  type: "tokens",
                  code: "rate_limit_exceeded",
                },
              }),
            } as Response;
          }
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            model: "qwen/qwen3.8-27b",
            choices: [
              {
                finish_reason: "stop",
                message: { content: "Respons Qwen bersih tanpa error akhir" },
              },
            ],
          }),
        } as Response;
      });

      const report = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM18"],
        trials: 1,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        dispatcher: dispatchViaProjectRegistry,
        nowMsFn: () => virtualNowMs,
        randomFn: () => 0.5,
        sleepFn: async (ms) => {
          virtualNowMs += ms;
        },
      });

      const geminiQm07 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM07")!;
      const geminiQm11 = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM11")!;
      const groqQm18 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM18")!;

      // Attempt sukses pada percobaan pertama tidak boleh menyimpan errorDiagnostics palsu
      expect(geminiQm07.status).toBe("success");
      expect(geminiQm07.retryCount).toBe(0);
      expect(geminiQm07.errorDiagnostics).toBeNull();

      // Gemini QM11 pulih setelah 2 retry -> errorDiagnostics menyimpan error awal + retry context secara aman
      expect(geminiQm11.status).toBe("success");
      expect(geminiQm11.completionStatus).toBe("complete");
      expect(geminiQm11.finalErrorCode).toBeNull();
      expect(geminiQm11.retryCount).toBe(2);
      expect(geminiQm11.retryDelaysMs).toEqual([5_375, 12_500]);
      expect(geminiQm11.initialErrorCode).toBe("GEMINI_PROVIDER_ERROR");
      expect(geminiQm11.errorDiagnostics).toMatchObject({
        initialErrorCode: "GEMINI_PROVIDER_ERROR",
        retryCount: 2,
        retryDelaysMs: [5_375, 12_500],
        upstreamStatus: 503,
        isTransientOverload: true,
        upstreamCode: "UNAVAILABLE",
      });
      expect(geminiQm11.errorDiagnostics?.sanitizedUpstreamMessage).toContain("[REDACTED_SECRET]");
      expect(geminiQm11.errorDiagnostics?.sanitizedUpstreamMessage).not.toContain(
        process.env.GEMINI_API_KEY
      );

      // Groq QM18 pulih setelah 1 retry -> errorDiagnostics menyimpan 429 + resetTokensMs + pesan ter-redaksi
      expect(groqQm18.status).toBe("success");
      expect(groqQm18.completionStatus).toBe("complete");
      expect(groqQm18.finalErrorCode).toBeNull();
      expect(groqQm18.retryCount).toBe(1);
      expect(groqQm18.retryDelaysMs).toEqual([1_675]);
      expect(groqQm18.initialErrorCode).toBe("GROQ_RATE_LIMIT");
      expect(groqQm18.errorDiagnostics).toMatchObject({
        initialErrorCode: "GROQ_RATE_LIMIT",
        retryCount: 1,
        retryDelaysMs: [1_675],
        upstreamStatus: 429,
        limitCategory: "token_limit",
        resetTokensMs: 1,
        upstreamCode: "rate_limit_exceeded",
      });
      expect(groqQm18.errorDiagnostics?.sanitizedUpstreamMessage).toContain("[REDACTED_SECRET]");
      expect(groqQm18.errorDiagnostics?.sanitizedUpstreamMessage).not.toContain(
        process.env.GROQ_API_KEY
      );

      // Pastikan ekspor JSON, CSV schema v2 (48 kolom), dan blind review (21 kolom) aman
      const jsonText = formatBenchmarkReportJson(report, [
        process.env.GEMINI_API_KEY,
        process.env.GROQ_API_KEY,
      ]);
      const csvText = formatBenchmarkAttemptsCsv(report.attempts, [
        process.env.GEMINI_API_KEY,
        process.env.GROQ_API_KEY,
      ]);
      expect(jsonText).not.toContain(process.env.GEMINI_API_KEY);
      expect(jsonText).not.toContain(process.env.GROQ_API_KEY);
      expect(csvText).not.toContain(process.env.GEMINI_API_KEY);
      expect(csvText).not.toContain(process.env.GROQ_API_KEY);

      const parsedCsv = parseRfc4180Csv(csvText);
      expect(parsedCsv[0]).toEqual([...CSV_HEADERS]);
      expect(parsedCsv[0]).toHaveLength(50);
      const qm18CsvRow = parsedCsv.find(
        (r) =>
          r[CSV_HEADERS.indexOf("provider")] === "groq" &&
          r[CSV_HEADERS.indexOf("case_id")] === "QM18"
      )!;
      expect(qm18CsvRow[CSV_HEADERS.indexOf("status")]).toBe("success");
      expect(qm18CsvRow[CSV_HEADERS.indexOf("retry_count")]).toBe("1");
      expect(qm18CsvRow[CSV_HEADERS.indexOf("retry_delays_ms")]).toBe("[1675]");
      expect(qm18CsvRow[CSV_HEADERS.indexOf("initial_error_code")]).toBe("GROQ_RATE_LIMIT");
      expect(qm18CsvRow[CSV_HEADERS.indexOf("error_diagnostics")]).toContain(
        '"upstreamCode":"rate_limit_exceeded"'
      );

      const blind = buildBlindReviewArtifacts({
        report,
        sourceJsonPath: "memory://telemetry-fix.json",
        sourceJsonSha256: "abc123",
        sourceCsvPath: null,
        sourceCsvSha256: null,
        sheetCsvPath: "memory://blind_review_sheet.csv",
      });
      const blindCsv = formatBlindReviewSheetCsv(blind.rows);
      const blindParsed = parseRfc4180Csv(blindCsv);
      expect(blindParsed[0]).toEqual([...BLIND_REVIEW_SHEET_HEADERS]);
      expect(blindParsed[0]).toHaveLength(21);
      expect(blindCsv).not.toContain("GEMINI_PROVIDER_ERROR");
      expect(blindCsv).not.toContain("GROQ_RATE_LIMIT");
      expect(blindCsv).not.toContain("UNAVAILABLE");
      expect(blindCsv).not.toContain("rate_limit_exceeded");
      expect(blindCsv).not.toContain(process.env.GEMINI_API_KEY);
      expect(blindCsv).not.toContain(process.env.GROQ_API_KEY);
    });
  });

  describe("Tahap 3 Reliability: Gemini Quota Exhausted, Groq OTPM Backoff, & Pemisahan initial/finalErrorDiagnostics", () => {
    it("menolak retry pada Gemini 429 quota_exhausted ('You exceeded your current quota' & 'check your plan and billing details'), namun tetap me-retry temporary Gemini 429", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyStage3GeminiQuotaKey123456789012";
      process.env.GROQ_API_KEY = "gsk_Stage3GroqQuotaKey12345678901234567";

      let virtualNowMs = 0;
      const recordedSleeps: number[] = [];
      let geminiTempCalls = 0;
      let geminiQuotaCalls = 0;

      vi.spyOn(geminiClient, "generateChatReply").mockImplementation(async (params) => {
        const prompt = params.messages[0]?.content ?? "";
        virtualNowMs += 40;

        // QM07: Gemini HTTP 429 quota exhausted -> TIDAK BOLEH retry (meski ada Retry-After)
        if (prompt === BENCHMARK_CASES_BY_ID.get("QM07")!.prompt) {
          geminiQuotaCalls += 1;
          const quotaErr = Object.assign(
            new Error(
              '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits.","status":"RESOURCE_EXHAUSTED"}}'
            ),
            { status: 429, headers: new Headers({ "retry-after": "5" }) }
          );
          throw new GeminiServiceError(
            "GEMINI_RATE_LIMIT",
            "Kuota atau batas permintaan ke layanan Gemini API sedang penuh. Silakan tunggu beberapa saat sebelum mencoba kembali.",
            429,
            geminiClient.extractGeminiErrorDiagnostics(quotaErr, [process.env.GEMINI_API_KEY])
          );
        }

        // QM11: Gemini HTTP 429 temporary rate limit per minute -> WAJIB retry & pulih
        if (prompt === BENCHMARK_CASES_BY_ID.get("QM11")!.prompt) {
          geminiTempCalls += 1;
          if (geminiTempCalls === 1) {
            const tempErr = Object.assign(
              new Error(
                '{"error":{"code":429,"message":"Quota exceeded for quota metric Requests per minute. Please try again in 3s.","status":"RESOURCE_EXHAUSTED"}}'
              ),
              { status: 429, headers: new Headers({ "retry-after": "3" }) }
            );
            throw new GeminiServiceError(
              "GEMINI_RATE_LIMIT",
              "Kuota atau batas permintaan ke layanan Gemini API sedang penuh. Silakan tunggu beberapa saat sebelum mencoba kembali.",
              429,
              geminiClient.extractGeminiErrorDiagnostics(tempErr, [process.env.GEMINI_API_KEY])
            );
          }
          return { reply: "DB::select array<\\stdClass>", model: "gemini-4-hydrogen" };
        }

        return { reply: "| OK |\n| :--- |\n| 1 |", model: "gemini-4-hydrogen" };
      });

      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          model: "qwen/qwen3.8-27b",
          choices: [{ finish_reason: "stop", message: { content: "Groq OK" } }],
        }),
      } as Response);

      const report = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM21"],
        trials: 1,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        dispatcher: dispatchViaProjectRegistry,
        nowMsFn: () => virtualNowMs,
        randomFn: () => 0.5,
        sleepFn: async (ms) => {
          recordedSleeps.push(ms);
          virtualNowMs += ms;
        },
      });

      const gQuota = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM07")!;
      const gTemp = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM11")!;

      expect(geminiQuotaCalls).toBe(1);
      expect(gQuota.status).toBe("failed");
      expect(gQuota.retryCount).toBe(0);
      expect(gQuota.retryDelaysMs).toEqual([]);
      expect(gQuota.initialErrorCode).toBe("GEMINI_RATE_LIMIT");
      expect(gQuota.finalErrorCode).toBe("GEMINI_RATE_LIMIT");
      expect(gQuota.initialErrorDiagnostics).toMatchObject({
        upstreamStatus: 429,
        limitCategory: "quota_exhausted",
        upstreamCode: "RESOURCE_EXHAUSTED",
      });
      expect(gQuota.finalErrorDiagnostics).toEqual(gQuota.initialErrorDiagnostics);

      expect(geminiTempCalls).toBe(2);
      expect(gTemp.status).toBe("success");
      expect(gTemp.retryCount).toBe(1);
      expect(gTemp.retryDelaysMs).toEqual([3_200]);
      expect(gTemp.initialErrorCode).toBe("GEMINI_RATE_LIMIT");
      expect(gTemp.finalErrorCode).toBeNull();
      expect(gTemp.initialErrorDiagnostics).toMatchObject({
        upstreamStatus: 429,
        limitCategory: "rate_limit",
        retryAfterSeconds: 3,
      });
      expect(gTemp.finalErrorDiagnostics).toBeNull();
      expect(recordedSleeps).toEqual([3_200]);
    });

    it("menangani Groq 429 OTPM: mengabaikan resetTokens 1ms yang menyesatkan, memprioritaskan Retry-After/hint upstream, memakai bounded OTPM backoff, dan mematuhi maxRetryWaitMs", async () => {
      process.env.GEMINI_API_KEY = "AIzaSyStage3OtpmGeminiKey1234567890123";
      process.env.GROQ_API_KEY = "gsk_Stage3OtpmGroqKey123456789012345678";

      let virtualNowMs = 1_000;
      const recordedSleeps: number[] = [];

      vi.spyOn(geminiClient, "generateChatReply").mockResolvedValue({
        reply: "Gemini OK",
        model: "gemini-4-hydrogen",
      });

      let groqCalls = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          messages?: Array<{ role: string; content: string }>;
        };
        const userPrompt = body.messages?.find((m) => m.role === "user")?.content ?? "";
        virtualNowMs += 20;
        groqCalls += 1;

        // QM07: OTPM + resetTokens="1ms" + remainingTokens="8000", tanpa Retry-After atau hint -> bounded OTPM backoff (~20s + ~30s)
        if (userPrompt === BENCHMARK_CASES_BY_ID.get("QM07")!.prompt) {
          if (groqCalls <= 2) {
            return {
              ok: false,
              status: 429,
              headers: new Headers({
                "x-ratelimit-limit-tokens": "8000",
                "x-ratelimit-remaining-tokens": "8000",
                "x-ratelimit-reset-tokens": "1ms",
              }),
              json: async () => ({
                error: {
                  message:
                    "Request too large for model `qwen/qwen3.8-27b` on output tokens per minute (OTPM): Limit 1000, Requested 1611.",
                  type: "tokens",
                  code: "rate_limit_exceeded",
                },
              }),
            } as Response;
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              model: "qwen/qwen3.8-27b",
              choices: [{ finish_reason: "stop", message: { content: "Pulih pasca OTPM backoff" } }],
            }),
          } as Response;
        }

        // QM11: OTPM + pesan "Please try again in 21.84s." tanpa Retry-After + resetTokens="1ms" -> pakai hint 21.84s
        if (userPrompt === BENCHMARK_CASES_BY_ID.get("QM11")!.prompt) {
          if (groqCalls === 4) {
            return {
              ok: false,
              status: 429,
              headers: new Headers({
                "x-ratelimit-limit-tokens": "8000",
                "x-ratelimit-remaining-tokens": "8000",
                "x-ratelimit-reset-tokens": "1ms",
              }),
              json: async () => ({
                error: {
                  message:
                    "Rate limit reached on output tokens per minute (OTPM): Limit 1000, Used 570, Requested 794. Please try again in 21.84s.",
                  type: "tokens",
                  code: "rate_limit_exceeded",
                },
              }),
            } as Response;
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              model: "qwen/qwen3.8-27b",
              choices: [{ finish_reason: "stop", message: { content: "DB::select array<\\stdClass>" } }],
            }),
          } as Response;
        }

        // QM21: OTPM dengan Retry-After="6" -> memprioritaskan Retry-After
        if (groqCalls === 6) {
          return {
            ok: false,
            status: 429,
            headers: new Headers({
              "retry-after": "6",
              "x-ratelimit-reset-tokens": "1ms",
            }),
            json: async () => ({
              error: {
                message:
                  "Rate limit reached on output tokens per minute (OTPM): Limit 1000. Please try again in 19.5s.",
                type: "tokens",
                code: "rate_limit_exceeded",
              },
            }),
          } as Response;
        }

        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            model: "qwen/qwen3.8-27b",
            choices: [{ finish_reason: "stop", message: { content: "| OK |\n| :--- |\n| 1 |" } }],
          }),
        } as Response;
      });

      const report = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM21"],
        trials: 1,
        maxRetryWaitMs: 45_000,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        dispatcher: dispatchViaProjectRegistry,
        nowMsFn: () => virtualNowMs,
        randomFn: () => 0.5,
        sleepFn: async (ms) => {
          recordedSleeps.push(ms);
          virtualNowMs += ms;
        },
      });

      const qm07 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM07")!;
      const qm11 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM11")!;
      const qm21 = report.attempts.find((a) => a.provider === "groq" && a.caseId === "QM21")!;

      // QM07: 1ms diabaikan -> backoff OTPM terukur (20_250 + 30_250), jauh di atas 1_675 dan <= 45_000
      expect(qm07.status).toBe("success");
      expect(qm07.retryCount).toBe(2);
      expect(qm07.retryDelaysMs).toEqual([20_250, 30_250]);
      for (const delay of qm07.retryDelaysMs ?? []) {
        expect(delay).toBeGreaterThanOrEqual(20_000);
        expect(delay).toBeLessThanOrEqual(45_000);
      }

      // QM11: memprioritaskan hint upstream "Please try again in 21.84s" (21_840 + 200 jitter)
      expect(qm11.status).toBe("success");
      expect(qm11.retryCount).toBe(1);
      expect(qm11.retryDelaysMs).toEqual([22_040]);

      // QM21: memprioritaskan HTTP Retry-After=6 (6_000 + 200 jitter) di atas hint & 1ms
      expect(qm21.status).toBe("success");
      expect(qm21.retryCount).toBe(1);
      expect(qm21.retryDelaysMs).toEqual([6_200]);

      // Uji batas maxRetryWaitMs: jika OTPM backoff > maxRetryWaitMs (mis. 10_000), retry ditolak bersih
      const decisionOverCap = evaluateBenchmarkRetryPolicy({
        error: new GroqServiceError("GROQ_RATE_LIMIT", "Limit", 429),
        mappedError: {
          code: "GROQ_RATE_LIMIT",
          message: "Rate limit TPM",
          finishReason: null,
          truncated: false,
          diagnostics: {
            upstreamStatus: 429,
            limitCategory: "token_limit",
            limitTokens: "8000",
            remainingTokens: "8000",
            resetTokens: "1ms",
            resetTokensMs: 1,
            sanitizedUpstreamMessage:
              "Request too large on output tokens per minute (OTPM): Limit 1000, Requested 1611.",
          },
        },
        retryCountSoFar: 0,
        maxRetries: 2,
        maxRetryWaitMs: 10_000,
        randomFn: () => 0.5,
      });
      expect(decisionOverCap).toEqual({
        shouldRetry: false,
        waitMs: 0,
        reason: "wait_exceeds_max_retry_wait_ms",
      });
    });

    it("memisahkan initialErrorDiagnostics & finalErrorDiagnostics secara konsisten ke JSON/CSV v3 tanpa merusak arsip lama atau blind review", async () => {
      process.env.GEMINI_API_KEY = "AIzaSySplitDiagGeminiSecret123456789012";
      process.env.GROQ_API_KEY = "gsk_SplitDiagGroqSecret1234567890123456";

      let virtualNowMs = 0;
      let qm07GeminiCalls = 0;

      // Simulasi transisi error seperti T1:QM08:
      // Attempt 0: Gemini 503 UNAVAILABLE -> retry ke-1 -> Attempt 1: Gemini 429 quota_exhausted (+ bocoran secret) -> berhenti
      vi.spyOn(geminiClient, "generateChatReply").mockImplementation(async (params) => {
        const prompt = params.messages[0]?.content ?? "";
        virtualNowMs += 50;
        if (prompt === BENCHMARK_CASES_BY_ID.get("QM07")!.prompt) {
          qm07GeminiCalls += 1;
          if (qm07GeminiCalls === 1) {
            const err503 = Object.assign(
              new Error('{"error":{"code":503,"message":"High demand spikes","status":"UNAVAILABLE"}}'),
              { status: 503 }
            );
            throw new GeminiServiceError(
              "GEMINI_PROVIDER_ERROR",
              "Server overloaded.",
              503,
              geminiClient.extractGeminiErrorDiagnostics(err503, [process.env.GEMINI_API_KEY])
            );
          }
          const err429 = Object.assign(
            new Error(
              `{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details. Bearer ${process.env.GEMINI_API_KEY}","status":"RESOURCE_EXHAUSTED"}}`
            ),
            { status: 429 }
          );
          throw new GeminiServiceError(
            "GEMINI_RATE_LIMIT",
            "Kuota atau batas permintaan ke layanan Gemini API sedang penuh.",
            429,
            geminiClient.extractGeminiErrorDiagnostics(err429, [process.env.GEMINI_API_KEY])
          );
        }
        return { reply: "OK", model: "gemini-4-hydrogen" };
      });

      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          model: "qwen/qwen3.8-27b",
          choices: [{ finish_reason: "stop", message: { content: "Groq OK" } }],
        }),
      } as Response);

      const report = await runBenchmark({
        mode: "pilot",
        caseIds: ["QM07", "QM11", "QM21"],
        trials: 1,
        allowExternalApi: true,
        externalExecutionConfirmation: LIVE_EXTERNAL_CONFIRMATION_TOKEN,
        dispatcher: dispatchViaProjectRegistry,
        nowMsFn: () => virtualNowMs,
        randomFn: () => 0.5,
        sleepFn: async (ms) => {
          virtualNowMs += ms;
        },
      });

      expect(qm07GeminiCalls).toBe(2);
      const qm07Gem = report.attempts.find((a) => a.provider === "gemini" && a.caseId === "QM07")!;
      expect(qm07Gem.status).toBe("failed");
      expect(qm07Gem.retryCount).toBe(1);
      expect(qm07Gem.initialErrorCode).toBe("GEMINI_PROVIDER_ERROR");
      expect(qm07Gem.finalErrorCode).toBe("GEMINI_RATE_LIMIT");

      // initialErrorDiagnostics WAJIB tetap menyimpan 503 UNAVAILABLE, tidak tertimpa 429!
      expect(qm07Gem.initialErrorDiagnostics).toMatchObject({
        upstreamStatus: 503,
        isTransientOverload: true,
        upstreamCode: "UNAVAILABLE",
      });
      expect(qm07Gem.initialErrorDiagnostics?.sanitizedUpstreamMessage).toContain("High demand");

      // finalErrorDiagnostics WAJIB menyimpan 429 RESOURCE_EXHAUSTED + redaksi secret penuh
      expect(qm07Gem.finalErrorDiagnostics).toMatchObject({
        upstreamStatus: 429,
        isTransientOverload: false,
        limitCategory: "quota_exhausted",
        upstreamCode: "RESOURCE_EXHAUSTED",
      });
      expect(qm07Gem.finalErrorDiagnostics?.sanitizedUpstreamMessage).toContain(
        "[REDACTED_SECRET]"
      );
      expect(qm07Gem.finalErrorDiagnostics?.sanitizedUpstreamMessage).not.toContain(
        process.env.GEMINI_API_KEY
      );

      // CSV Schema v3 (50 kolom) & backward compatibility arsip lama tanpa initial/finalErrorDiagnostics
      const legacyAttemptCopy = { ...qm07Gem };
      delete (legacyAttemptCopy as { initialErrorDiagnostics?: unknown }).initialErrorDiagnostics;
      delete (legacyAttemptCopy as { finalErrorDiagnostics?: unknown }).finalErrorDiagnostics;

      const csvText = formatBenchmarkAttemptsCsv(
        [...report.attempts, legacyAttemptCopy],
        [process.env.GEMINI_API_KEY, process.env.GROQ_API_KEY]
      );
      const parsedCsv = parseRfc4180Csv(csvText);
      expect(parsedCsv[0]).toEqual([...CSV_HEADERS]);
      expect(parsedCsv[0]).toHaveLength(50);

      const qm07CsvRow = parsedCsv[1]!;
      expect(qm07CsvRow[CSV_HEADERS.indexOf("initial_error_diagnostics")]).toContain(
        '"upstreamStatus":503'
      );
      expect(qm07CsvRow[CSV_HEADERS.indexOf("final_error_diagnostics")]).toContain(
        '"upstreamStatus":429'
      );
      expect(qm07CsvRow[CSV_HEADERS.indexOf("final_error_diagnostics")]).toContain(
        '"limitCategory":"quota_exhausted"'
      );
      expect(csvText).not.toContain(process.env.GEMINI_API_KEY);

      // Arsip lama tanpa properti initialErrorDiagnostics/finalErrorDiagnostics tetap mengekspor sel "" valid 50 kolom
      const legacyCsvRow = parsedCsv[parsedCsv.length - 1]!;
      expect(legacyCsvRow).toHaveLength(50);
      expect(legacyCsvRow[CSV_HEADERS.indexOf("initial_error_diagnostics")]).toBe("");
      expect(legacyCsvRow[CSV_HEADERS.indexOf("final_error_diagnostics")]).toBe("");

      // Blind review sheet tetap terkunci pada 21 kolom tanpa kebocoran diagnostics baru
      const blind = buildBlindReviewArtifacts({
        report,
        sourceJsonPath: "memory://stage3.json",
        sourceJsonSha256: "deadbeef",
        sourceCsvPath: null,
        sourceCsvSha256: null,
        sheetCsvPath: "memory://blind.csv",
      });
      const blindCsv = formatBlindReviewSheetCsv(blind.rows);
      const blindParsed = parseRfc4180Csv(blindCsv);
      expect(blindParsed[0]).toEqual([...BLIND_REVIEW_SHEET_HEADERS]);
      expect(blindParsed[0]).toHaveLength(21);
      expect(blindParsed[0]).not.toContain("initial_error_diagnostics");
      expect(blindParsed[0]).not.toContain("final_error_diagnostics");
      expect(blindCsv).not.toContain("UNAVAILABLE");
      expect(blindCsv).not.toContain("RESOURCE_EXHAUSTED");
    });
  });
});

