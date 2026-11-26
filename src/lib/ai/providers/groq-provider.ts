/**
 * src/lib/ai/providers/groq-provider.ts
 * Implementasi AIProvider untuk Groq API (model Qwen) — SERVER ONLY.
 */

import * as groqClient from "@/lib/groq/client";
import type {
  AIProvider,
  AIProviderGenerateParams,
  AIProviderGenerateResult,
} from "@/lib/ai/types";

export class GroqProvider implements AIProvider {
  public readonly id = "groq" as const;
  public readonly name = "Groq";
  public readonly defaultModel = groqClient.DEFAULT_GROQ_MODEL;
  public readonly supportedModels = groqClient.SUPPORTED_GROQ_MODELS;

  public isConfigured(): boolean {
    return groqClient.isGroqConfigured();
  }

  public async generateReply(
    params: AIProviderGenerateParams
  ): Promise<AIProviderGenerateResult> {
    const result = await groqClient.generateGroqChatReply({
      messages: params.messages,
      settings: params.settings,
      model: params.model,
      timeoutMs: params.timeoutMs,
      signal: params.signal,
      ...(params.onTelemetry !== undefined ? { onTelemetry: params.onTelemetry } : {}),
    });

    return {
      reply: result.reply,
      model: result.model,
      provider: "groq",
    };
  }
}

