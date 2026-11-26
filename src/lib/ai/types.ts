/**
 * src/lib/ai/types.ts
 * Kontrak antarmuka (interface) untuk abstraksi Multi-Provider AI pada DevMate AI.
 * SERVER ONLY — digunakan oleh GeminiProvider, GroqProvider, dan Provider Registry.
 */

import type { AIProviderId } from "@/types/chat";
import type { ChatMessageInput, AnalysisSettingsInput } from "@/validations/chat";

export type TokenNormalizationStatus =
  | "provider_native_separate"
  | "derived_completion_minus_reasoning"
  | "unnormalized_reasoning_unavailable"
  | "unnormalized_reasoning_exceeds_completion";

export interface AIProviderTokenUsage {
  promptTokens?: number | undefined;
  /**
   * Token output non-reasoning bila dapat dihitung secara valid:
   * - Gemini: langsung dari `candidatesTokenCount` (terpisah dari `thoughtsTokenCount`).
   * - Groq: `completion_tokens - reasoning_tokens` bila keduanya valid dan `reasoning_tokens <= completion_tokens`;
   *   `null` bila `completion_tokens` mentah ada namun `reasoning_tokens` tidak tersedia atau melebihi `completion_tokens`.
   */
  outputTokens?: number | null | undefined;
  /** Completion tokens mentah dari provider (`candidatesTokenCount` di Gemini; `completion_tokens` di Groq). */
  completionTokensRaw?: number | undefined;
  thoughtsTokens?: number | undefined;
  /** Total token mentah dari provider tanpa diubah atau dihitung ulang. */
  totalTokens?: number | undefined;
  normalizationStatus?: TokenNormalizationStatus | undefined;
}

export interface AIProviderTruncationTelemetry {
  readonly rawLengthBeforeFinalization: number;
  readonly finalizedLength: number;
  readonly syntheticClosingFenceAdded: boolean;
  readonly syntheticClosingFenceLength: number;
  readonly rawHasUnclosedCodeFence: boolean;
  readonly rawHasUnclosedInlineCode: boolean;
  readonly rawCutMidSentenceHeuristic: boolean;
}

export interface AIProviderResponseTelemetry {
  provider: AIProviderId;
  requestedModel: string;
  executedModel: string;
  upstreamModel?: string | undefined;
  finishReason?: string | undefined;
  truncated: boolean;
  tokenUsage?: AIProviderTokenUsage | undefined;
  truncationTelemetry?: AIProviderTruncationTelemetry | undefined;
}

export interface AIProviderGenerateParams {
  messages: ReadonlyArray<ChatMessageInput>;
  settings?: AnalysisSettingsInput | undefined;
  model?: string | undefined;
  timeoutMs?: number | undefined;
  enableFallback?: boolean | undefined;
  signal?: AbortSignal | undefined;
  onTelemetry?: ((telemetry: AIProviderResponseTelemetry) => void) | undefined;
}

export interface AIProviderGenerateResult {
  reply: string;
  model: string;
  provider: AIProviderId;
  fallbackUsed?: boolean | undefined;
  primaryErrorCode?: string | null | undefined;
}

export interface DispatchChatResult extends AIProviderGenerateResult {
  fallbackUsed: boolean;
  primaryErrorCode: string | null;
}

export interface AIProvider {
  readonly id: AIProviderId;
  readonly name: string;
  readonly defaultModel: string;
  readonly supportedModels: ReadonlyArray<string>;
  isConfigured(): boolean;
  generateReply(params: AIProviderGenerateParams): Promise<AIProviderGenerateResult>;
}

