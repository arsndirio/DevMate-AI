/**
 * src/validations/chat.ts
 * Skema validasi Zod untuk endpoint POST /api/chat.
 * Menerapkan pembatasan ukuran input, jumlah pesan, total konteks, validasi provider/model,
 * dan strict object schema.
 */

import { z } from "zod";
import { isModelSupportedByProvider } from "@/lib/ai/model-catalog";

export const MAX_REQUEST_BODY_BYTES = 100 * 1024; // 100 KB
export const MAX_MESSAGES_COUNT = 30;
export const MAX_MESSAGE_LENGTH = 16_000;
export const MAX_TOTAL_CONTEXT_CHARS = 64_000;

export const MessageRoleSchema = z.enum(["user", "assistant"], {
  message: "Role pesan harus berupa 'user' atau 'assistant'.",
});

export const AIProviderIdSchema = z.enum(["gemini", "groq"], {
  message: "Provider AI tidak dikenal. Pilih 'gemini' atau 'groq'.",
});

export const SupportedModelIdSchema = z.enum(
  [
    "gemini-4-hydrogen",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "qwen/qwen3.8-27b",
  ],
  {
    message: "Model AI yang dipilih tidak didukung oleh sistem.",
  }
);

export const ChatMessageInputSchema = z
  .object({
    role: MessageRoleSchema,
    content: z
      .string({ message: "Konten pesan harus berupa teks." })
      .trim()
      .min(1, { message: "Pesan tidak boleh kosong." })
      .max(MAX_MESSAGE_LENGTH, {
        message: `Panjang pesan melebihi batas maksimum (${MAX_MESSAGE_LENGTH} karakter).`,
      }),
  })
  .strict();

export const AnalysisSettingsInputSchema = z
  .object({
    responseLanguage: z.enum(["id", "en"]),
    experienceLevel: z.enum(["beginner", "intermediate", "senior"]),
    programmingLanguage: z.enum(["auto", "typescript", "javascript", "python", "go", "php"]),
    analysisFocus: z.enum(["error", "review", "optimize", "refactor"]),
    detailLevel: z.enum(["concise", "balanced", "deep"]).optional(),
    provider: AIProviderIdSchema.optional(),
    model: SupportedModelIdSchema.optional(),
  })
  .strict()
  .refine(
    (settings) => {
      if (settings.provider && settings.model) {
        return isModelSupportedByProvider(settings.provider, settings.model);
      }
      return true;
    },
    {
      message: "Kombinasi provider dan model AI pada pengaturan tidak sesuai.",
      path: ["model"],
    }
  );

export const ChatRequestSchema = z
  .object({
    messages: z
      .array(ChatMessageInputSchema, {
        message: "Daftar pesan percakapan wajib disertakan.",
      })
      .min(1, { message: "Percakapan harus memiliki minimal satu pesan." })
      .max(MAX_MESSAGES_COUNT, {
        message: `Jumlah pesan dalam satu percakapan melebihi batas maksimum (${MAX_MESSAGES_COUNT} pesan).`,
      }),
    settings: AnalysisSettingsInputSchema.optional(),
    provider: AIProviderIdSchema.optional(),
    model: SupportedModelIdSchema.optional(),
  })
  .strict()
  .refine(
    (data) => {
      const lastMessage = data.messages[data.messages.length - 1];
      return lastMessage !== undefined && lastMessage.role === "user";
    },
    {
      message: "Pesan terakhir dalam percakapan harus berasal dari pengguna ('user').",
      path: ["messages"],
    }
  )
  .refine(
    (data) => {
      const totalChars = data.messages.reduce((sum, msg) => sum + msg.content.length, 0);
      return totalChars <= MAX_TOTAL_CONTEXT_CHARS;
    },
    {
      message: `Total panjang konteks percakapan melebihi batas maksimum (${MAX_TOTAL_CONTEXT_CHARS} karakter).`,
      path: ["messages"],
    }
  )
  .refine(
    (data) => {
      const effectiveProvider = data.provider ?? data.settings?.provider ?? "gemini";
      const effectiveModel = data.model ?? data.settings?.model;
      if (effectiveModel) {
        return isModelSupportedByProvider(effectiveProvider, effectiveModel);
      }
      return true;
    },
    {
      message: "Kombinasi provider dan model AI yang dipilih tidak sesuai.",
      path: ["model"],
    }
  );

export type ChatMessageInput = z.infer<typeof ChatMessageInputSchema>;
export type AnalysisSettingsInput = z.infer<typeof AnalysisSettingsInputSchema>;
export type ChatRequestInput = z.infer<typeof ChatRequestSchema>;
