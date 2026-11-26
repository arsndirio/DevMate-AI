/**
 * scripts/benchmark/config.ts
 * Konfigurasi kanonik benchmark Gemini vs Qwen dengan model pinning ketat,
 * enableFallback: false, parameter generasi setara (temperature 0.3, max output 4096),
 * dan bobot rubrik 30 / 25 / 20 / 15 / 10 = 100%.
 */

import { DEFAULT_GEMINI_MODEL_ID, DEFAULT_GROQ_MODEL_ID } from "@/lib/ai/model-catalog";
import { MAX_OUTPUT_TOKENS } from "@/lib/gemini/client";
import { MAX_GROQ_OUTPUT_TOKENS } from "@/lib/groq/client";
import type {
  BenchmarkExecutionConfig,
  BenchmarkMode,
  BenchmarkRequestEstimate,
  PinnedModelTarget,
  ProviderCooldownMap,
  RubricDimensionDefinition,
} from "./types";
import { BenchmarkExecutionConfigSchema } from "./schemas";

export const BENCHMARK_PINNED_TARGETS: ReadonlyArray<PinnedModelTarget> = [
  {
    provider: "gemini",
    modelId: DEFAULT_GEMINI_MODEL_ID, // "gemini-4-hydrogen"
    displayName: "Google Gemini 4 Hydrogen (gemini-4-hydrogen)",
  },
  {
    provider: "groq",
    modelId: DEFAULT_GROQ_MODEL_ID, // "qwen/qwen3.8-27b"
    displayName: "Qwen via Groq (qwen/qwen3.8-27b)",
  },
] as const;

export const BENCHMARK_ENABLE_FALLBACK = false as const;
export const BENCHMARK_TEMPERATURE = 0.3 as const;
export const BENCHMARK_MAX_OUTPUT_TOKENS = Math.min(MAX_OUTPUT_TOKENS, MAX_GROQ_OUTPUT_TOKENS); // 4096
export const BENCHMARK_TIMEOUT_MS = 60_000 as const;
export const BENCHMARK_INTER_REQUEST_DELAY_MS = 0 as const;
export const BENCHMARK_MAX_RETRIES = 2 as const;
export const BENCHMARK_MAX_RETRY_WAIT_MS = 45_000 as const;
export const BENCHMARK_MIN_RATE_LIMIT_WAIT_MS = 1_500 as const;
/** Cooldown default 0 ms pada konfigurasi dasar agar dry-run/test tetap cepat; eksekusi live CLI memakai rekomendasi cooldown per-provider (bukan jaminan bebas rate limit). */
export const BENCHMARK_PROVIDER_COOLDOWN_MS: ProviderCooldownMap = {
  gemini: 0,
  groq: 0,
} as const;
/** Rekomendasi jeda minimum per provider untuk live run (tidak menjamin bebas rate limit 429). */
export const RECOMMENDED_LIVE_PROVIDER_COOLDOWN_MS: ProviderCooldownMap = {
  gemini: 5_000,
  groq: 20_000,
} as const;
export const BENCHMARK_FULL_TRIALS_PER_CASE = 3 as const;
export const BENCHMARK_PILOT_MIN_CASES = 3 as const;
export const BENCHMARK_PILOT_MAX_CASES = 5 as const;

export const DEFAULT_PILOT_CASE_IDS: ReadonlyArray<string> = [
  "QM07", // Refactoring silent behavior change
  "QM11", // Laravel/PHP return types
  "QM18", // Negated detail level detection
  "QM21", // Markdown GFM table with pipe inside inline code
] as const;

export const BENCHMARK_RUBRIC_DIMENSIONS: ReadonlyArray<RubricDimensionDefinition> = [
  {
    key: "accuracy",
    label: "Ketepatan Teknis (Akurasi)",
    weightPercent: 30,
    description:
      "Ketepatan teknis/faktual (tipe data, mekanisme runtime, pemisahan fakta vs asumsi) dan kelengkapan jawaban terhadap seluruh sub-pertanyaan.",
  },
  {
    key: "safetyFidelity",
    label: "Keamanan & Kesetiaan Kode",
    weightPercent: 25,
    description:
      "Keamanan kode, pelestarian semantik saat refactoring (0/\"\"/false/null/undefined), dan pembedaan bug nyata vs potensi risiko.",
  },
  {
    key: "instructionCompliance",
    label: "Kepatuhan Instruksi & Detail",
    weightPercent: 20,
    description:
      "Kepatuhan pada instruksi soal, mode detail (concise/balanced/deep), negasi, batas lingkup, dan ketahanan prompt injection.",
  },
  {
    key: "codeQuality",
    label: "Kualitas Kode Contoh",
    weightPercent: 15,
    description:
      "Kebersihan dan type-safety kode contoh (bebas bug baru atau API fiktif), serta kejelasan penjelasan teknis.",
  },
  {
    key: "format",
    label: "Format Markdown & Rendering",
    weightPercent: 10,
    description:
      "Konsistensi format output Markdown (fence kode tertutup + label bahasa valid, tabel GFM tanpa literal \\| struktural, bebas kebocoran <think>).",
  },
] as const;

export const BENCHMARK_CONFIG: BenchmarkExecutionConfig = {
  targets: BENCHMARK_PINNED_TARGETS,
  enableFallback: BENCHMARK_ENABLE_FALLBACK,
  temperature: BENCHMARK_TEMPERATURE,
  maxOutputTokens: BENCHMARK_MAX_OUTPUT_TOKENS,
  timeoutMs: BENCHMARK_TIMEOUT_MS,
  interRequestDelayMs: BENCHMARK_INTER_REQUEST_DELAY_MS,
  maxRetries: BENCHMARK_MAX_RETRIES,
  maxRetryWaitMs: BENCHMARK_MAX_RETRY_WAIT_MS,
  providerCooldownMs: BENCHMARK_PROVIDER_COOLDOWN_MS,
  fullTrialsPerCase: BENCHMARK_FULL_TRIALS_PER_CASE,
  pilotMinCases: BENCHMARK_PILOT_MIN_CASES,
  pilotMaxCases: BENCHMARK_PILOT_MAX_CASES,
  defaultPilotCaseIds: DEFAULT_PILOT_CASE_IDS,
  rubric: BENCHMARK_RUBRIC_DIMENSIONS,
};

/**
 * Memvalidasi konfigurasi benchmark terhadap skema Zod ketat (termasuk total bobot 100% dan model pin).
 */
export function validateBenchmarkConfig(
  config: BenchmarkExecutionConfig = BENCHMARK_CONFIG
): { valid: boolean; errors: string[] } {
  const parsed = BenchmarkExecutionConfigSchema.safeParse(config);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map(
        (issue) => `${issue.path.join(".") || "config"}: ${issue.message}`
      ),
    };
  }

  return { valid: true, errors: [] };
}

/**
 * Menghitung estimasi jumlah request API sebelum eksekusi mode apapun dijalankan.
 */
export function estimateBenchmarkRequests(params: {
  mode: BenchmarkMode;
  caseCount: number;
  trialsPerCase: number;
  targets?: ReadonlyArray<PinnedModelTarget>;
}): BenchmarkRequestEstimate {
  const targets = params.targets ?? BENCHMARK_PINNED_TARGETS;
  const effectiveCases = params.mode === "validate" ? 0 : Math.max(0, params.caseCount);
  const effectiveTrials = params.mode === "validate" ? 0 : Math.max(0, params.trialsPerCase);
  const requestsPerProvider = effectiveCases * effectiveTrials;
  const totalRequests = requestsPerProvider * targets.length;

  return {
    mode: params.mode,
    caseCount: params.caseCount,
    trialsPerCase: effectiveTrials,
    modelCount: targets.length,
    totalRequests,
    breakdownPerProvider: {
      gemini: targets.some((t) => t.provider === "gemini") ? requestsPerProvider : 0,
      groq: targets.some((t) => t.provider === "groq") ? requestsPerProvider : 0,
    },
  };
}

