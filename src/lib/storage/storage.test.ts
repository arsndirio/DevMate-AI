import { describe, it, expect, beforeEach } from "vitest";
import {
  CONVERSATIONS_STORAGE_KEY,
  ACTIVE_CONVERSATION_ID_KEY,
  MAX_STORED_CONVERSATIONS,
  loadConversations,
  saveConversations,
  loadActiveConversationId,
  saveActiveConversationId,
  loadWorkspaceEntered,
  saveWorkspaceEntered,
  clearStoredChatHistory,
} from "./chat-history";
import {
  SETTINGS_STORAGE_KEY,
  DEFAULT_ANALYSIS_SETTINGS,
  loadSettings,
  saveSettings,
  resetStoredSettings,
} from "./settings";
import { SAMPLE_CONVERSATIONS } from "@/lib/data/sampleConversations";
import type { ChatConversation } from "@/types/chat";

describe("Storage Layer (chat-history & settings)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  describe("chat-history storage", () => {
    it("mengembalikan array kosong [] jika localStorage masih kosong dan mendukung fallback opsional", () => {
      expect(loadConversations()).toEqual([]);
      expect(loadConversations(SAMPLE_CONVERSATIONS)).toEqual(SAMPLE_CONVERSATIONS);
    });

    it("menyimpan dan memuat kembali daftar percakapan dengan akurat", () => {
      const customConversations: ChatConversation[] = [
        {
          id: "conv-custom-1",
          title: "Debugging Async Hook",
          updatedAt: "20.15",
          preview: "Kenapa useEffect dipanggil dua kali?",
          category: "today",
          messages: [
            {
              id: "msg-1",
              role: "user",
              content: "Kenapa useEffect dipanggil dua kali di React 19?",
              timestamp: "20.15",
            },
            {
              id: "msg-2",
              role: "assistant",
              content: "Hal itu disebabkan oleh React StrictMode pada mode development.",
              timestamp: "20.15",
            },
          ],
        },
      ];

      expect(saveConversations(customConversations)).toBe(true);
      expect(loadConversations()).toEqual(customConversations);
    });

    it("melakukan fallback aman ke array kosong [] jika JSON di localStorage rusak (corrupted)", () => {
      window.localStorage.setItem(CONVERSATIONS_STORAGE_KEY, "{broken-json-data");
      expect(loadConversations()).toEqual([]);

      window.localStorage.setItem(
        CONVERSATIONS_STORAGE_KEY,
        JSON.stringify([{ invalidField: 123 }])
      );
      expect(loadConversations()).toEqual([]);
    });

    it("membatasi jumlah percakapan yang disimpan sesuai MAX_STORED_CONVERSATIONS", () => {
      const manyConversations: ChatConversation[] = Array.from({ length: 65 }, (_, idx) => ({
        id: `conv-${idx}`,
        title: `Percakapan ${idx}`,
        updatedAt: "Baru saja",
        preview: "Ringkasan",
        category: "today",
        messages: [],
      }));

      saveConversations(manyConversations);
      const loaded = loadConversations();
      expect(loaded).toHaveLength(MAX_STORED_CONVERSATIONS);
      expect(loaded[0]?.id).toBe("conv-0");
    });

    it("menyimpan dan memuat activeConversationId termasuk state null (Percakapan Baru)", () => {
      expect(loadActiveConversationId()).toBeNull();
      expect(loadActiveConversationId("conv-1")).toBe("conv-1");

      saveActiveConversationId("conv-custom-99");
      expect(loadActiveConversationId()).toBe("conv-custom-99");

      saveActiveConversationId(null);
      expect(loadActiveConversationId("conv-1")).toBeNull();
    });

    it("menyimpan dan memuat status navigasi Workspace (isWorkspaceEntered)", () => {
      expect(loadWorkspaceEntered()).toBe(false);

      saveWorkspaceEntered(true);
      expect(loadWorkspaceEntered()).toBe(true);

      saveWorkspaceEntered(false);
      expect(loadWorkspaceEntered()).toBe(false);
    });

    it("menghapus riwayat percakapan saat clearStoredChatHistory dipanggil", () => {
      saveConversations([]);
      saveActiveConversationId("conv-2");

      clearStoredChatHistory();

      expect(window.localStorage.getItem(CONVERSATIONS_STORAGE_KEY)).toBeNull();
      expect(window.localStorage.getItem(ACTIVE_CONVERSATION_ID_KEY)).toBeNull();
    });

    it("menyimpan dan memuat requestState error/cancelled secara serializable dengan sensor secret", () => {
      const conversations: ChatConversation[] = [
        {
          id: "conv-err",
          title: "Error Chat",
          updatedAt: "Baru saja",
          preview: "Ringkasan",
          category: "today",
          messages: [
            {
              id: "msg-u1",
              role: "user",
              content: "Tolong debug fungsi ini",
              timestamp: "10:00",
            },
          ],
          requestState: {
            status: "error",
            errorMessage: "Provider gagal dengan key gsk_1234567890abcdefghij123456",
            provider: "groq",
            model: "qwen/qwen3.8-27b",
            failedMessageId: "msg-u1",
          },
        },
        {
          id: "conv-ok",
          title: "Success Chat",
          updatedAt: "Baru saja",
          preview: "Berhasil",
          category: "today",
          messages: [
            { id: "m1", role: "user", content: "Hai", timestamp: "09:58" },
            { id: "m2", role: "assistant", content: "Halo!", timestamp: "09:59" },
          ],
          requestState: {
            status: "success",
            provider: "gemini",
          },
        },
      ];

      expect(saveConversations(conversations)).toBe(true);
      const loaded = loadConversations();
      expect(loaded).toHaveLength(2);
      expect(loaded[0]?.requestState).toEqual({
        status: "error",
        errorMessage: "Provider gagal dengan key [REDACTED_API_KEY]",
        provider: "groq",
        model: "qwen/qwen3.8-27b",
        failedMessageId: "msg-u1",
      });
      expect(loaded[1]?.requestState).toEqual({
        status: "success",
        provider: "gemini",
      });
    });

    it("tidak pernah menyimpan atau memulihkan status sending sebagai loading aktif setelah reload", () => {
      const sendingConversation: ChatConversation = {
        id: "conv-sending",
        title: "Sedang Mengirim",
        updatedAt: "Baru saja",
        preview: "Sedang dikirim",
        category: "today",
        messages: [
          {
            id: "msg-u-sending",
            role: "user",
            content: "Pesan terhenti saat refresh",
            timestamp: "10:05",
          },
        ],
        requestState: {
          status: "sending",
          provider: "groq",
          model: "qwen/qwen3.8-27b",
          failedMessageId: "msg-u-sending",
        },
      };

      saveConversations([sendingConversation]);
      const loadedFromSave = loadConversations();
      expect(loadedFromSave[0]?.requestState?.status).toBe("cancelled");
      expect(loadedFromSave[0]?.requestState?.provider).toBe("groq");
      expect(loadedFromSave[0]?.requestState?.model).toBe("qwen/qwen3.8-27b");
      expect(loadedFromSave[0]?.requestState?.failedMessageId).toBe("msg-u-sending");

      // Simulasi raw storage korup/tertinggal dengan status sending saat tab ditutup
      window.localStorage.setItem(
        CONVERSATIONS_STORAGE_KEY,
        JSON.stringify([sendingConversation])
      );
      const reloaded = loadConversations();
      expect(reloaded[0]?.requestState?.status).toBe("cancelled");
    });
  });

  describe("settings storage", () => {
    it("menggunakan programmingLanguage 'auto' dan detailLevel 'balanced' sebagai DEFAULT_ANALYSIS_SETTINGS", () => {
      expect(DEFAULT_ANALYSIS_SETTINGS.programmingLanguage).toBe("auto");
      expect(DEFAULT_ANALYSIS_SETTINGS.detailLevel).toBe("balanced");
    });

    it("mengembalikan DEFAULT_ANALYSIS_SETTINGS jika belum ada data tersimpan", () => {
      expect(loadSettings()).toEqual(DEFAULT_ANALYSIS_SETTINGS);
    });

    it("mempertahankan pengaturan localStorage lama yang valid tanpa mereset pilihan bahasa eksplisit", () => {
      // Simulasi format localStorage lama sebelum detailLevel/provider/model ditambahkan
      window.localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({
          responseLanguage: "en",
          experienceLevel: "beginner",
          programmingLanguage: "typescript",
          analysisFocus: "review",
        })
      );

      expect(loadSettings()).toEqual({
        responseLanguage: "en",
        experienceLevel: "beginner",
        programmingLanguage: "typescript",
        analysisFocus: "review",
      });
    });

    it("menyimpan dan memuat pengaturan analisis yang valid", () => {
      const customSettings = {
        responseLanguage: "en" as const,
        experienceLevel: "senior" as const,
        programmingLanguage: "python" as const,
        analysisFocus: "optimize" as const,
      };

      expect(saveSettings(customSettings)).toBe(true);
      expect(loadSettings()).toEqual(customSettings);
    });

    it("mengembalikan DEFAULT_ANALYSIS_SETTINGS jika data di localStorage tidak sesuai skema Zod", () => {
      window.localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({ responseLanguage: "invalid-lang" })
      );
      expect(loadSettings()).toEqual(DEFAULT_ANALYSIS_SETTINGS);
    });

    it("mereset pengaturan kembali ke DEFAULT_ANALYSIS_SETTINGS", () => {
      saveSettings({
        responseLanguage: "en",
        experienceLevel: "beginner",
        programmingLanguage: "go",
        analysisFocus: "refactor",
      });

      const reset = resetStoredSettings();
      expect(reset).toEqual(DEFAULT_ANALYSIS_SETTINGS);
      expect(window.localStorage.getItem(SETTINGS_STORAGE_KEY)).toBeNull();
    });
  });
});

