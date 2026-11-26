/**
 * scripts/benchmark/schemas.ts
 * Skema validasi Zod untuk konfigurasi, rubrik penilaian, dan definisi 22 kasus benchmark QM01–QM22.
 */

import { z } from "zod";
import { AIProviderIdSchema, SupportedModelIdSchema } from "@/validations/chat";
import { isModelSupportedByProvider } from "@/lib/ai/model-catalog";

export const CASE_ID_REGEX = /^QM(?:0[1-9]|1[0-9]|2[0-2])$/;

export const BenchmarkCategorySchema = z.enum([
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
]);

export const RubricDimensionKeySchema = z.enum([
  "accuracy",
  "safetyFidelity",
  "instructionCompliance",
  "codeQuality",
  "format",
]);

export const RubricDimensionSchema = z
  .object({
    key: RubricDimensionKeySchema,
    label: z.string().trim().min(1),
    weightPercent: z.number().int().min(1).max(100),
    description: z.string().trim().min(1),
  })
  .strict();

export const BenchmarkAnalysisSettingsSchema = z
  .object({
    responseLanguage: z.enum(["id", "en"]),
    experienceLevel: z.enum(["beginner", "intermediate", "senior"]),
    programmingLanguage: z.enum(["auto", "typescript", "javascript", "python", "go", "php"]),
    analysisFocus: z.enum(["error", "review", "optimize", "refactor"]),
    detailLevel: z.enum(["concise", "balanced", "deep"]),
  })
  .strict();

export const BenchmarkEvaluationCriteriaSchema = z
  .object({
    accuracyFocus: z.string().trim().min(1),
    safetyFidelityFocus: z.string().trim().min(1),
    instructionFocus: z.string().trim().min(1),
    codeQualityFocus: z.string().trim().min(1),
    formatFocus: z.string().trim().min(1),
    mistakesToAvoid: z.array(z.string().trim().min(1)).min(1),
    zeroToleranceRules: z.array(z.string().trim().min(1)).optional(),
  })
  .strict();

export const BenchmarkExpectedBehaviorSchema = z
  .object({
    summary: z.string().trim().min(1),
    requiredSignalsAny: z.array(z.string().min(1)).optional(),
    forbiddenPatterns: z.array(z.string().min(1)).optional(),
    expectsMarkdownTable: z.boolean().optional(),
    forbidEscapedTablePipes: z.boolean().optional(),
    expectedCodeLanguages: z.array(z.string().trim().min(1)).optional(),
    expectsValidJsonCodeBlock: z.boolean().optional(),
    forbidThinkLeak: z.boolean().optional(),
  })
  .strict();

export const BenchmarkCaseSchema = z
  .object({
    id: z.string().regex(CASE_ID_REGEX, {
      message: "ID kasus harus berada pada rentang QM01 hingga QM22.",
    }),
    category: BenchmarkCategorySchema,
    title: z.string().trim().min(3),
    prompt: z.string().trim().min(10),
    questionNature: z.enum(["objective", "open-ended"]),
    analysisSettings: BenchmarkAnalysisSettingsSchema,
    evaluationCriteria: BenchmarkEvaluationCriteriaSchema,
    expectedBehavior: BenchmarkExpectedBehaviorSchema.optional(),
  })
  .strict()
  .refine(
    (testCase) => {
      if (testCase.questionNature === "objective") {
        return testCase.expectedBehavior !== undefined;
      }
      return true;
    },
    {
      message: "Kasus bertipe 'objective' harus mendefinisikan expectedBehavior.",
      path: ["expectedBehavior"],
    }
  );

export const PinnedModelTargetSchema = z
  .object({
    provider: AIProviderIdSchema,
    modelId: SupportedModelIdSchema,
    displayName: z.string().trim().min(1),
  })
  .strict()
  .refine((target) => isModelSupportedByProvider(target.provider, target.modelId), {
    message: "Target model benchmark harus terdaftar dan valid pada katalog provider.",
    path: ["modelId"],
  });

export const BenchmarkExecutionConfigSchema = z
  .object({
    targets: z.array(PinnedModelTargetSchema).min(2),
    enableFallback: z.literal(false),
    temperature: z.number().min(0).max(1),
    maxOutputTokens: z.number().int().min(128).max(32_768),
    timeoutMs: z.number().int().min(1_000).max(120_000),
    interRequestDelayMs: z.number().int().min(0).max(60_000).default(0),
    maxRetries: z.number().int().min(0).max(2).default(2),
    maxRetryWaitMs: z.number().int().min(0).max(45_000).default(45_000),
    providerCooldownMs: z
      .object({
        gemini: z.number().int().min(0).max(60_000),
        groq: z.number().int().min(0).max(60_000),
      })
      .strict()
      .default({ gemini: 0, groq: 0 }),
    fullTrialsPerCase: z.number().int().min(1).max(10),
    pilotMinCases: z.number().int().min(1),
    pilotMaxCases: z.number().int().min(1),
    defaultPilotCaseIds: z.array(z.string().regex(CASE_ID_REGEX)).min(3).max(5),
    rubric: z.array(RubricDimensionSchema).length(5),
  })
  .strict()
  .refine(
    (config) => config.pilotMinCases <= config.pilotMaxCases,
    {
      message: "pilotMinCases tidak boleh melebihi pilotMaxCases.",
      path: ["pilotMinCases"],
    }
  )
  .refine(
    (config) => {
      const totalWeight = config.rubric.reduce((acc, item) => acc + item.weightPercent, 0);
      return totalWeight === 100;
    },
    {
      message: "Total bobot rubrik harus tepat 100%.",
      path: ["rubric"],
    }
  )
  .refine(
    (config) => {
      const providers = config.targets.map((target) => target.provider);
      return new Set(providers).size === config.targets.length;
    },
    {
      message: "Setiap provider target pada konfigurasi benchmark harus unik.",
      path: ["targets"],
    }
  );

