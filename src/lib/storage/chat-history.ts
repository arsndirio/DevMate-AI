/**
 * src/lib/storage/chat-history.ts
 * Abstraksi penyimpanan riwayat percakapan di localStorage browser.
 * Dilengkapi validasi skema Zod (self-healing storage), batas kuota (auto-pruning),
 * dan perlindungan terhadap kegagalan akses storage di lingkungan SSR/private mode.
 */

import { z } from "zod";
import type { ChatConversation, ConversationRequestState } from "@/types/chat";
import { SAMPLE_CONVERSATIONS } from "@/lib/data/sampleConversations";
import { redactSecrets } from "@/lib/security/sanitize";

export const CONVERSATIONS_STORAGE_KEY = "devmate_conversations_v1";
export const ACTIVE_CONVERSATION_ID_KEY = "devmate_active_conversation_id_v1";
export const WORKSPACE_ENTERED_KEY = "devmate_workspace_entered_v1";
export const MAX_STORED_CONVERSATIONS = 50;

const NO_ACTIVE_CONVERSATION_SENTINEL = "__NONE__";
const INTERRUPTED_REQUEST_MESSAGE =
  "Permintaan sebelumnya terhenti sebelum selesai. Klik Coba Lagi untuk mengirim ulang.";

const StoredRequestStateSchema = z.object({
  status: z.enum(["sending", "success", "error", "cancelled"]),
  errorMessage: z.string().optional(),
  provider: z.enum(["gemini", "groq"]).optional(),
  model: z.string().optional(),
  failedMessageId: z.string().optional(),
});

function normalizeRequestStateForStorage(
  rawState:
    | {
        status: "sending" | "success" | "error" | "cancelled";
        errorMessage?: string | undefined;
        provider?: "gemini" | "groq" | undefined;
        model?: string | undefined;
        failedMessageId?: string | undefined;
      }
    | undefined,
  messages: ReadonlyArray<ChatConversation["messages"][number]>
): ConversationRequestState | undefined {
  if (!rawState) {
    return undefined;
  }

  const lastMessage = messages[messages.length - 1];

  // Jangan pernah menyimpan atau memulihkan status "sending" aktif di/dari localStorage
  if (rawState.status === "sending") {
    if (lastMessage?.role !== "user") {
      return undefined;
    }

    const interruptedState: ConversationRequestState = {
      status: "cancelled",
      errorMessage: INTERRUPTED_REQUEST_MESSAGE,
      failedMessageId: rawState.failedMessageId ?? lastMessage.id,
    };
    if (rawState.provider !== undefined) {
      interruptedState.provider = rawState.provider;
    }
    if (rawState.model !== undefined && rawState.model.trim()) {
      interruptedState.model = rawState.model;
    }
    return interruptedState;
  }

  if (
    (rawState.status === "error" || rawState.status === "cancelled") &&
    lastMessage?.role !== "user"
  ) {
    return undefined;
  }

  const normalized: ConversationRequestState = {
    status: rawState.status,
  };
  if (rawState.errorMessage !== undefined && rawState.errorMessage.trim()) {
    normalized.errorMessage = redactSecrets(rawState.errorMessage);
  }
  if (rawState.provider !== undefined) {
    normalized.provider = rawState.provider;
  }
  if (rawState.model !== undefined && rawState.model.trim()) {
    normalized.model = rawState.model;
  }
  if (rawState.failedMessageId !== undefined && rawState.failedMessageId.trim()) {
    normalized.failedMessageId = rawState.failedMessageId;
  }
  return normalized;
}

const StoredCodeSnippetSchema = z
  .object({
    language: z.string(),
    code: z.string(),
    filename: z.string().optional(),
  })
  .transform((val) => {
    const snippet: { language: string; code: string; filename?: string } = {
      language: val.language,
      code: val.code,
    };
    if (val.filename !== undefined) {
      snippet.filename = val.filename;
    }
    return snippet;
  });

const StoredChatMessageSchema = z
  .object({
    id: z.string().min(1),
    role: z.enum(["user", "assistant"]),
    content: z.string(),
    timestamp: z.string(),
    codeSnippet: StoredCodeSnippetSchema.optional(),
    isSample: z.boolean().optional(),
    provider: z.enum(["gemini", "groq"]).optional(),
    model: z.string().optional(),
    fallbackUsed: z.boolean().optional(),
    primaryErrorCode: z.string().nullable().optional(),
  })
  .transform((val) => {
    const msg: ChatConversation["messages"][number] = {
      id: val.id,
      role: val.role,
      content: val.content,
      timestamp: val.timestamp,
    };
    if (val.codeSnippet !== undefined) {
      msg.codeSnippet = val.codeSnippet;
    }
    if (val.isSample !== undefined) {
      msg.isSample = val.isSample;
    }
    if (val.provider !== undefined) {
      msg.provider = val.provider;
    }
    if (val.model !== undefined) {
      msg.model = val.model;
    }
    if (val.fallbackUsed !== undefined) {
      msg.fallbackUsed = val.fallbackUsed;
    }
    if (val.primaryErrorCode !== undefined) {
      msg.primaryErrorCode = val.primaryErrorCode;
    }
    return msg;
  });

const StoredChatConversationSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    updatedAt: z.string(),
    preview: z.string(),
    category: z.enum(["today", "yesterday", "earlier"]),
    messages: z.array(StoredChatMessageSchema),
    requestState: StoredRequestStateSchema.optional(),
  })
  .transform((val) => {
    const conv: ChatConversation = {
      id: val.id,
      title: val.title,
      updatedAt: val.updatedAt,
      preview: val.preview,
      category: val.category,
      messages: val.messages,
    };
    const normalizedState = normalizeRequestStateForStorage(val.requestState, val.messages);
    if (normalizedState !== undefined) {
      conv.requestState = normalizedState;
    }
    return conv;
  });

const StoredConversationsListSchema = z.array(StoredChatConversationSchema);

function isBrowserStorageAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

/**
 * Membaca daftar percakapan dari localStorage dan memvalidasi strukturnya dengan Zod.
 * Jika kunci belum ada atau data rusak, mengembalikan fallback (default: SAMPLE_CONVERSATIONS).
 */
export function loadConversations(
  fallback: ChatConversation[] = SAMPLE_CONVERSATIONS
): ChatConversation[] {
  if (!isBrowserStorageAvailable()) {
    return fallback;
  }

  try {
    const raw = window.localStorage.getItem(CONVERSATIONS_STORAGE_KEY);
    if (raw === null) {
      return fallback;
    }

    const parsed: unknown = JSON.parse(raw);
    const result = StoredConversationsListSchema.safeParse(parsed);

    if (!result.success) {
      return fallback;
    }

    return result.data.slice(0, MAX_STORED_CONVERSATIONS);
  } catch {
    return fallback;
  }
}

/**
 * Menyimpan daftar percakapan ke localStorage dengan batas maksimum percakapan (auto-pruning).
 */
export function saveConversations(
  conversations: ReadonlyArray<ChatConversation>
): boolean {
  if (!isBrowserStorageAvailable()) {
    return false;
  }

  try {
    const sanitized = conversations.slice(0, MAX_STORED_CONVERSATIONS).map((conv) => {
      const normalizedState = normalizeRequestStateForStorage(conv.requestState, conv.messages);
      const storedConv: ChatConversation = {
        id: conv.id,
        title: conv.title,
        updatedAt: conv.updatedAt,
        preview: conv.preview,
        category: conv.category,
        messages: conv.messages,
      };
      if (normalizedState !== undefined) {
        storedConv.requestState = normalizedState;
      }
      return storedConv;
    });
    window.localStorage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(sanitized));
    return true;
  } catch {
    return false;
  }
}

/**
 * Membaca ID percakapan aktif dari localStorage.
 */
export function loadActiveConversationId(
  fallbackId: string | null = null
): string | null {
  if (!isBrowserStorageAvailable()) {
    return fallbackId;
  }

  try {
    const raw = window.localStorage.getItem(ACTIVE_CONVERSATION_ID_KEY);
    if (raw === null) {
      return fallbackId;
    }
    if (raw === NO_ACTIVE_CONVERSATION_SENTINEL) {
      return null;
    }
    return raw;
  } catch {
    return fallbackId;
  }
}

/**
 * Menyimpan ID percakapan aktif ke localStorage.
 */
export function saveActiveConversationId(activeId: string | null): boolean {
  if (!isBrowserStorageAvailable()) {
    return false;
  }

  try {
    const valueToStore = activeId ?? NO_ACTIVE_CONVERSATION_SENTINEL;
    window.localStorage.setItem(ACTIVE_CONVERSATION_ID_KEY, valueToStore);
    return true;
  } catch {
    return false;
  }
}

/**
 * Membaca status apakah pengguna sudah masuk ke dalam Workspace.
 */
export function loadWorkspaceEntered(fallback = false): boolean {
  if (!isBrowserStorageAvailable()) {
    return fallback;
  }

  try {
    return window.localStorage.getItem(WORKSPACE_ENTERED_KEY) === "true";
  } catch {
    return fallback;
  }
}

/**
 * Menyimpan status apakah pengguna sedang berada di dalam Workspace.
 */
export function saveWorkspaceEntered(entered: boolean): boolean {
  if (!isBrowserStorageAvailable()) {
    return false;
  }

  try {
    window.localStorage.setItem(WORKSPACE_ENTERED_KEY, entered ? "true" : "false");
    return true;
  } catch {
    return false;
  }
}

/**
 * Menghapus data riwayat percakapan dari localStorage.
 */
export function clearStoredChatHistory(): boolean {
  if (!isBrowserStorageAvailable()) {
    return false;
  }

  try {
    window.localStorage.removeItem(CONVERSATIONS_STORAGE_KEY);
    window.localStorage.removeItem(ACTIVE_CONVERSATION_ID_KEY);
    return true;
  } catch {
    return false;
  }
}
