/**
 * src/lib/ai/context-trim.ts
 * Utilitas pemformatan dan pemangkasan konteks percakapan di sisi klien sebelum dikirim ke POST /api/chat.
 */

import type { ChatMessage } from "@/types/chat";
import {
  MAX_MESSAGES_COUNT,
  MAX_MESSAGE_LENGTH,
  MAX_TOTAL_CONTEXT_CHARS,
  type ChatMessageInput,
} from "@/validations/chat";

function formatChatMessageContent(msg: ChatMessage): string {
  let fullContent = msg.content.trim();
  if (msg.codeSnippet?.code) {
    const lang = msg.codeSnippet.language || "text";
    fullContent = `${fullContent}\n\n\`\`\`${lang}\n${msg.codeSnippet.code}\n\`\`\``;
  }
  return fullContent.slice(0, MAX_MESSAGE_LENGTH).trim();
}

/**
 * Mengonversi riwayat ChatMessage UI menjadi payload ChatMessageInput untuk dikirim ke /api/chat
 * sambil memastikan jumlah pesan (<= 30), panjang per pesan (<= 16.000), dan total panjang konteks
 * (<= 64.000 karakter) tetap terpenuhi dengan mempertahankan pesan terbaru.
 */
export function serializeMessagesForApi(messages: ReadonlyArray<ChatMessage>): ChatMessageInput[] {
  const recentMessages = messages.slice(-MAX_MESSAGES_COUNT);
  const formatted = recentMessages
    .map((msg) => ({
      role: msg.role,
      content: formatChatMessageContent(msg),
    }))
    .filter((msg) => msg.content.length > 0);

  const selectedReversed: ChatMessageInput[] = [];
  let totalChars = 0;

  for (let i = formatted.length - 1; i >= 0; i--) {
    const item = formatted[i];
    if (!item) continue;

    if (selectedReversed.length === 0) {
      const maxSingle = Math.min(MAX_MESSAGE_LENGTH, MAX_TOTAL_CONTEXT_CHARS);
      const trimmedContent = item.content.slice(0, maxSingle);
      selectedReversed.push({ role: item.role, content: trimmedContent });
      totalChars += trimmedContent.length;
      continue;
    }

    if (totalChars + item.content.length > MAX_TOTAL_CONTEXT_CHARS) {
      break;
    }

    selectedReversed.push(item);
    totalChars += item.content.length;
  }

  return selectedReversed.reverse();
}
