"use client";

/**
 * src/hooks/useChatHistory.ts
 * Custom hook untuk mengelola state riwayat percakapan dan percakapan aktif
 * dengan sinkronisasi otomatis ke localStorage (SSR Hydration Safe).
 */

import { useState, useEffect, useCallback, type Dispatch, type SetStateAction } from "react";
import type { ChatConversation } from "@/types/chat";
import { SAMPLE_CONVERSATIONS } from "@/lib/data/sampleConversations";
import {
  loadConversations,
  saveConversations,
  loadActiveConversationId,
  saveActiveConversationId,
  loadWorkspaceEntered,
  saveWorkspaceEntered,
  clearStoredChatHistory,
} from "@/lib/storage/chat-history";

export interface UseChatHistoryReturn {
  conversations: ChatConversation[];
  activeConversationId: string | null;
  isWorkspaceEntered: boolean;
  isHydrated: boolean;
  setConversations: Dispatch<SetStateAction<ChatConversation[]>>;
  setActiveConversationId: Dispatch<SetStateAction<string | null>>;
  setIsWorkspaceEntered: Dispatch<SetStateAction<boolean>>;
  deleteConversation: (id: string) => void;
  clearAllConversations: () => void;
  resetToSampleConversations: () => void;
}

export function useChatHistory(): UseChatHistoryReturn {
  const [conversations, setConversations] = useState<ChatConversation[]>(SAMPLE_CONVERSATIONS);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [isWorkspaceEntered, setIsWorkspaceEntered] = useState<boolean>(false);
  const [isHydrated, setIsHydrated] = useState(false);

  // 1. Hydrate dari localStorage setelah komponen terpasang di browser
  useEffect(() => {
    const storedConversations = loadConversations(SAMPLE_CONVERSATIONS);
    const storedActiveId = loadActiveConversationId(null);
    const storedEntered = loadWorkspaceEntered(false);

    let resolvedActiveId: string | null = storedActiveId;
    if (
      storedActiveId !== null &&
      !storedConversations.some((conv) => conv.id === storedActiveId)
    ) {
      resolvedActiveId = null;
    }

    setConversations(storedConversations);
    setActiveConversationId(resolvedActiveId);
    setIsWorkspaceEntered(storedEntered);
    setIsHydrated(true);
  }, []);

  // 2. Simpan perubahan daftar percakapan ke localStorage setelah proses hidrasi selesai
  useEffect(() => {
    if (!isHydrated) return;
    saveConversations(conversations);
  }, [conversations, isHydrated]);

  // 3. Simpan perubahan ID percakapan aktif ke localStorage setelah proses hidrasi selesai
  useEffect(() => {
    if (!isHydrated) return;
    saveActiveConversationId(activeConversationId);
  }, [activeConversationId, isHydrated]);

  // 4. Simpan status navigasi Workspace vs Landing Page
  useEffect(() => {
    if (!isHydrated) return;
    saveWorkspaceEntered(isWorkspaceEntered);
  }, [isWorkspaceEntered, isHydrated]);

  const deleteConversation = useCallback((id: string) => {
    setConversations((prev) => {
      const remaining = prev.filter((conv) => conv.id !== id);
      setActiveConversationId((currentActiveId) => {
        if (currentActiveId !== id) {
          return currentActiveId;
        }
        return remaining[0]?.id ?? null;
      });
      return remaining;
    });
  }, []);

  const clearAllConversations = useCallback(() => {
    setConversations([]);
    setActiveConversationId(null);
  }, []);

  const resetToSampleConversations = useCallback(() => {
    clearStoredChatHistory();
    setConversations(SAMPLE_CONVERSATIONS);
    setActiveConversationId(null);
  }, []);

  return {
    conversations,
    activeConversationId,
    isWorkspaceEntered,
    isHydrated,
    setConversations,
    setActiveConversationId,
    setIsWorkspaceEntered,
    deleteConversation,
    clearAllConversations,
    resetToSampleConversations,
  };
}

