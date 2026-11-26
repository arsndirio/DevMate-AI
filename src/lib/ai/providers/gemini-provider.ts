/**
 * src/lib/ai/providers/gemini-provider.ts
 * Implementasi AIProvider untuk Google Gemini API — SERVER ONLY.
 * Membungkus service `src/lib/gemini/client.ts` yang sudah ada tanpa mengubah perilaku aslinya.
 */

import * as geminiClient from "@/lib/gemini/client";
import type {
  AIProvider,
  AIProviderGenerateParams,
  AIProviderGenerateResult,
} from "@/lib/ai/types";

export class GeminiProvider implements AIProvider {
  public readonly id = "gemini" as const;
  public readonly name = "Google";
  public readonly defaultModel = geminiClient.DEFAULT_GEMINI_MODEL;
  public readonly supportedModels = geminiClient.FALLBACK_GEMINI_MODELS;

  public isConfigured(): boolean {
    return geminiClient.isGeminiConfigured();
  }

  public async generateReply(
    params: AIProviderGenerateParams
  ): Promise<AIProviderGenerateResult> {
    const result = await geminiClient.generateChatReply({
      messages: params.messages,
      settings: params.settings,
      ...(params.model !== undefined ? { model: params.model } : {}),
      ...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
      ...(params.enableFallback !== undefined ? { enableFallback: params.enableFallback } : {}),
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
      ...(params.onTelemetry !== undefined ? { onTelemetry: params.onTelemetry } : {}),
    });

    return {
      reply: result.reply,
      model: result.model,
      provider: "gemini",
    };
  }
}

