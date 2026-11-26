/**
 * src/lib/ai/model-catalog.ts
 * Katalog terpusat untuk pilihan model dan provider AI pada DevMate AI.
 * Aman diimpor oleh Server maupun Client karena hanya berisi metadata statis (tanpa secret).
 */

import type { AIModelOption, AIProviderId, SupportedAIModelId } from "@/types/chat";

export const DEFAULT_AI_PROVIDER: AIProviderId = "gemini";
export const DEFAULT_GEMINI_MODEL_ID: SupportedAIModelId = "gemini-4-hydrogen";
export const DEFAULT_GROQ_MODEL_ID: SupportedAIModelId = "qwen/qwen3.8-27b";

export const AI_MODEL_CATALOG: ReadonlyArray<AIModelOption> = [
  {
    id: "gemini",
    provider: "gemini",
    modelId: DEFAULT_GEMINI_MODEL_ID,
    label: "Gemini",
    shortLabel: "Gemini",
    providerName: "Google",
  },
  {
    id: "groq",
    provider: "groq",
    modelId: DEFAULT_GROQ_MODEL_ID,
    label: "Qwen",
    shortLabel: "Qwen",
    providerName: "Groq",
  },
] as const;

export const PROVIDER_SUPPORTED_MODELS: Readonly<
  Record<AIProviderId, ReadonlyArray<SupportedAIModelId>>
> = {
  gemini: [
    "gemini-4-hydrogen",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
  ],
  groq: ["qwen/qwen3.8-27b"],
};

/**
 * Memeriksa apakah kombinasi provider dan model ID terdaftar serta diizinkan di dalam sistem.
 */
export function isModelSupportedByProvider(
  provider: AIProviderId,
  modelId: string
): modelId is SupportedAIModelId {
  const allowed = PROVIDER_SUPPORTED_MODELS[provider];
  return allowed.includes(modelId as SupportedAIModelId);
}

/**
 * Mengambil opsi katalog model utama berdasarkan ID provider.
 */
export function getModelOptionByProvider(provider: AIProviderId): AIModelOption {
  const found = AI_MODEL_CATALOG.find((opt) => opt.provider === provider);
  return found ?? AI_MODEL_CATALOG[0]!;
}

/**
 * Menghasilkan label ringkas untuk indikator model pada UI (Header / MessageBubble).
 */
export function formatModelDisplayBadge(
  modelId?: string,
  provider?: AIProviderId
): string {
  if (provider === "groq" || (modelId && modelId.toLowerCase().startsWith("qwen/"))) {
    return "Qwen";
  }
  return "Gemini";
}

