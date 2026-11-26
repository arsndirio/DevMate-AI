import { describe, it, expect } from "vitest";
import { serializeMessagesForApi } from "./context-trim";
import {
  ChatRequestSchema,
  MAX_MESSAGES_COUNT,
  MAX_MESSAGE_LENGTH,
  MAX_TOTAL_CONTEXT_CHARS,
} from "@/validations/chat";
import type { ChatMessage } from "@/types/chat";

describe("serializeMessagesForApi (src/lib/ai/context-trim.ts)", () => {
  it("memformat codeSnippet menjadi blok markdown dan menjaga batas panjang per pesan <= 16.000 karakter", () => {
    const messages: ChatMessage[] = [
      {
        id: "m1",
        role: "user",
        content: "Cek error fungsi ini",
        timestamp: "09:00",
        codeSnippet: {
          language: "typescript",
          code: "x".repeat(MAX_MESSAGE_LENGTH + 500),
        },
      },
    ];

    const result = serializeMessagesForApi(messages);
    expect(result).toHaveLength(1);
    expect(result[0]?.content).toContain("Cek error fungsi ini");
    expect(result[0]?.content).toContain("```typescript");
    expect(result[0]?.content.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
  });

  it("memangkas pesan terlama ketika jumlah pesan > 30 atau total karakter melebihi 64.000", () => {
    const longMessages: ChatMessage[] = [];
    for (let i = 0; i < 6; i++) {
      longMessages.push({
        id: `m-${i}`,
        role: i % 2 === 0 ? "user" : "assistant",
        content: `Pesan-${i}-` + "a".repeat(14_990),
        timestamp: "09:05",
      });
    }
    // Tambah pesan user terakhir (indeks 6) -> total 7 * ~15.000 = ~105.000 > 64.000
    longMessages.push({
      id: "m-latest",
      role: "user",
      content: "Pertanyaan user terbaru yang wajib terkirim",
      timestamp: "09:06",
    });

    const serialized = serializeMessagesForApi(longMessages);
    const totalLength = serialized.reduce((sum, item) => sum + item.content.length, 0);

    expect(serialized.length).toBeLessThanOrEqual(MAX_MESSAGES_COUNT);
    expect(totalLength).toBeLessThanOrEqual(MAX_TOTAL_CONTEXT_CHARS);
    expect(serialized[serialized.length - 1]?.role).toBe("user");
    expect(serialized[serialized.length - 1]?.content).toBe(
      "Pertanyaan user terbaru yang wajib terkirim"
    );
    // Pesan paling lama harus terpotong demi memenuhi batas 64.000 karakter
    expect(serialized[0]?.content).not.toContain("Pesan-0-");
    expect(ChatRequestSchema.safeParse({ messages: serialized }).success).toBe(true);
  });
});
