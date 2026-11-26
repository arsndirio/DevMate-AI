import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import HomePage from "@/app/page";
import { AIProviderStatusProvider } from "@/lib/ai/provider-status-context";
import {
  ACTIVE_CONVERSATION_ID_KEY,
  CONVERSATIONS_STORAGE_KEY,
  WORKSPACE_ENTERED_KEY,
} from "@/lib/storage/chat-history";
import type { ChatConversation } from "@/types/chat";

const PLACEHOLDER = /Tanyakan error atau tempelkan potongan kode/i;

function okResponse(reply: string, model: string, provider: "gemini" | "groq"): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({ reply, model, provider, timestamp: "10:00" }),
  } as Response;
}

function errorResponse(message: string, status = 502): Response {
  return {
    ok: false,
    status,
    json: async () => ({ error: { code: "PROVIDER_ERROR", message } }),
  } as Response;
}

function getSelect(): HTMLSelectElement {
  return screen.getByLabelText("Pilih model AI") as HTMLSelectElement;
}

async function sendMessage(text: string): Promise<void> {
  fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: /Kirim/i }));
}

function getConversationSeed(): ChatConversation[] {
  return [
    {
      id: "conv-1",
      title: "Chat Satu Debug",
      updatedAt: "10:00",
      preview: "Percakapan 1",
      category: "today",
      messages: [
        {
          id: "m1-user-init",
          role: "user",
          content: "Konteks awal Chat 1",
          timestamp: "10:00",
        },
        {
          id: "m1-bot-init",
          role: "assistant",
          content: "Siap, silakan kirim error Chat 1.",
          timestamp: "10:00",
        },
      ],
    },
    {
      id: "conv-2",
      title: "Chat Dua Normal",
      updatedAt: "09:50",
      preview: "Percakapan 2",
      category: "today",
      messages: [
        {
          id: "m2-user-init",
          role: "user",
          content: "Pertanyaan Chat 2",
          timestamp: "09:50",
        },
        {
          id: "m2-bot-init",
          role: "assistant",
          content: "Jawaban awal Chat 2",
          timestamp: "09:50",
        },
      ],
    },
  ];
}

function seedWorkspace(conversations: ChatConversation[], activeId = "conv-1") {
  window.localStorage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(conversations));
  window.localStorage.setItem(ACTIVE_CONVERSATION_ID_KEY, activeId);
  window.localStorage.setItem(WORKSPACE_ENTERED_KEY, "true");
}

function selectSidebarChat(title: string) {
  const buttons = screen.getAllByRole("button", { name: new RegExp(title, "i") });
  fireEvent.click(buttons[0]!);
}

describe("Persistensi status error, retry, dan isolasi antar percakapan (A-J)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    window.localStorage.clear();
    global.fetch = originalFetch;
  });

  it("A-G: memulihkan tombol Coba Lagi saat pindah ke Chat 2 dan kembali ke Chat 1, tanpa mengganggu Chat 2, serta mendukung retry berulang tanpa duplikasi", async () => {
    seedWorkspace(getConversationSeed(), "conv-1");

    const fetchMock = vi
      .fn()
      // 1. Chat 1 gagal pertama kali
      .mockResolvedValueOnce(errorResponse("Layanan AI sibuk sementara."))
      // 2. Chat 2 berjalan normal
      .mockResolvedValueOnce(okResponse("Respons normal Chat 2", "gemini-4-hydrogen", "gemini"))
      // 3. Retry Chat 1 gagal lagi
      .mockResolvedValueOnce(errorResponse("Masih timeout pada provider."))
      // 4. Retry Chat 1 berhasil
      .mockResolvedValueOnce(okResponse("Solusi sukses untuk Chat 1", "gemini-4-hydrogen", "gemini"));

    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <AIProviderStatusProvider initialAvailability={{ gemini: true, groq: true }}>
        <HomePage />
      </AIProviderStatusProvider>
    );

    await waitFor(() => expect(screen.getByText("Siap, silakan kirim error Chat 1.")).toBeDefined());

    // A: Kirim pesan di Chat 1 -> API gagal -> error & Coba Lagi tampil
    await sendMessage("Error null pointer Chat 1");
    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.getAttribute("data-request-status")).toBe("error");
      expect(alert.textContent).toContain("Layanan AI sibuk sementara.");
    });
    expect(screen.getByRole("button", { name: /Coba Lagi/i })).toBeDefined();

    // B & G: Pindah ke Chat 2 -> tidak ada error Chat 1 dan Chat 2 tetap bisa chat normal
    selectSidebarChat("Chat Dua Normal");
    await waitFor(() => expect(screen.getByText("Jawaban awal Chat 2")).toBeDefined());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: /Coba Lagi/i })).toBeNull();

    await sendMessage("Pertanyaan baru di Chat 2");
    await waitFor(() => expect(screen.getByText("Respons normal Chat 2")).toBeDefined());
    expect(screen.queryByRole("alert")).toBeNull();

    // C & D: Kembali ke Chat 1 -> pesan gagal, pesan error, dan tombol Coba Lagi tetap muncul
    selectSidebarChat("Chat Satu Debug");
    await waitFor(() => expect(screen.getByText("Error null pointer Chat 1")).toBeDefined());
    expect(screen.getByRole("alert").textContent).toContain("Layanan AI sibuk sementara.");
    const retryBtn = screen.getByRole("button", { name: /Coba Lagi/i });

    // F: Retry pertama gagal lagi -> pesan error baru & tombol Coba Lagi tetap tersedia tanpa duplikat pesan
    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Masih timeout pada provider.");
    });
    expect(screen.getByRole("button", { name: /Coba Lagi/i })).toBeDefined();

    // E: Retry kedua berhasil -> balasan AI tampil, error hilang, konteks utuh, pesan user tidak duplikat
    fireEvent.click(screen.getByRole("button", { name: /Coba Lagi/i }));
    await waitFor(() => expect(screen.getByText("Solusi sukses untuk Chat 1")).toBeDefined());
    expect(screen.queryByRole("alert")).toBeNull();

    const retryBody = JSON.parse((fetchMock.mock.calls[3]?.[1] as RequestInit).body as string);
    expect(retryBody.messages.map((m: { content: string }) => m.content)).toEqual([
      "Konteks awal Chat 1",
      "Siap, silakan kirim error Chat 1.",
      "Error null pointer Chat 1",
    ]);

    const userCopies = Array.from(document.querySelectorAll("p.whitespace-pre-wrap")).filter(
      (el) => el.textContent === "Error null pointer Chat 1"
    );
    expect(userCopies).toHaveLength(1);
  });

  it("H: memulihkan error & tombol Coba Lagi setelah reload dan tidak pernah memulihkan status sending sebagai loading aktif", async () => {
    seedWorkspace(getConversationSeed(), "conv-1");

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errorResponse("Server AI gagal sementara."))
      .mockResolvedValueOnce(okResponse("Berhasil setelah reload", "gemini-4-hydrogen", "gemini"));
    global.fetch = fetchMock as unknown as typeof fetch;

    const firstMount = render(
      <AIProviderStatusProvider initialAvailability={{ gemini: true, groq: true }}>
        <HomePage />
      </AIProviderStatusProvider>
    );

    await waitFor(() => expect(screen.getByText("Siap, silakan kirim error Chat 1.")).toBeDefined());
    await sendMessage("Pertanyaan sebelum F5");
    await waitFor(() => expect(screen.getByRole("button", { name: /Coba Lagi/i })).toBeDefined());

    // Simulasi F5 reload (unmount lalu mount baru dari localStorage)
    firstMount.unmount();

    const secondMount = render(
      <AIProviderStatusProvider initialAvailability={{ gemini: true, groq: true }}>
        <HomePage />
      </AIProviderStatusProvider>
    );

    await waitFor(() => expect(screen.getByText("Pertanyaan sebelum F5")).toBeDefined());
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("alert").getAttribute("data-request-status")).toBe("error");
    expect(screen.getByRole("button", { name: /Coba Lagi/i })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Coba Lagi/i }));
    await waitFor(() => expect(screen.getByText("Berhasil setelah reload")).toBeDefined());
    secondMount.unmount();

    // Simulasi status sending tertinggal di localStorage sebelum browser ditutup
    const staleSendingSeed = getConversationSeed();
    staleSendingSeed[0] = {
      ...staleSendingSeed[0]!,
      messages: [
        ...staleSendingSeed[0]!.messages,
        {
          id: "msg-stale",
          role: "user",
          content: "Pesan saat reload mendadak",
          timestamp: "10:12",
        },
      ],
      requestState: {
        status: "sending",
        provider: "groq",
        model: "qwen/qwen3.8-27b",
        failedMessageId: "msg-stale",
      },
    };
    seedWorkspace(staleSendingSeed, "conv-1");

    render(
      <AIProviderStatusProvider initialAvailability={{ gemini: true, groq: true }}>
        <HomePage />
      </AIProviderStatusProvider>
    );

    await waitFor(() => expect(screen.getByText("Pesan saat reload mendadak")).toBeDefined());
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("alert").getAttribute("data-request-status")).toBe("cancelled");
    expect(screen.getByRole("button", { name: /Coba Lagi/i })).toBeDefined();
  });

  it("I: mempertahankan provider dan model asli dari request gagal saat user mengubah dropdown di Chat 2 lalu retry di Chat 1 (kedua arah)", async () => {
    // Arah 1: Gagal di Groq (qwen/qwen3.8-27b) -> user ubah ke Gemini di Chat 2 -> kembali Chat 1 -> retry tetap pakai Groq
    seedWorkspace(getConversationSeed(), "conv-1");

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errorResponse("Groq timeout."))
      .mockResolvedValueOnce(okResponse("Groq pulih setelah retry", "qwen/qwen3.8-27b", "groq"))
      // Arah 2: Chat 1 sekarang gagal lagi pakai Gemini, lalu global diubah ke Groq di Chat 2
      .mockResolvedValueOnce(errorResponse("Gemini overload."))
      .mockResolvedValueOnce(okResponse("Gemini pulih setelah retry", "gemini-4-hydrogen", "gemini"));

    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <AIProviderStatusProvider initialAvailability={{ gemini: true, groq: true }}>
        <HomePage />
      </AIProviderStatusProvider>
    );

    await waitFor(() => expect(screen.getByText("Siap, silakan kirim error Chat 1.")).toBeDefined());

    fireEvent.change(getSelect(), { target: { value: "groq" } });
    await sendMessage("Pertanyaan Groq di Chat 1");
    await waitFor(() => expect(screen.getByRole("button", { name: /Coba Lagi/i })).toBeDefined());

    // Pindah ke Chat 2 dan ubah dropdown model global ke Gemini
    selectSidebarChat("Chat Dua Normal");
    await waitFor(() => expect(screen.getByText("Jawaban awal Chat 2")).toBeDefined());
    fireEvent.change(getSelect(), { target: { value: "gemini" } });
    expect(getSelect().value).toBe("gemini");

    // Kembali ke Chat 1 & klik Coba Lagi -> payload harus tetap pakai groq + qwen/qwen3.8-27b
    selectSidebarChat("Chat Satu Debug");
    await waitFor(() => expect(screen.getByRole("button", { name: /Coba Lagi/i })).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: /Coba Lagi/i }));

    await waitFor(() => expect(screen.getByText("Groq pulih setelah retry")).toBeDefined());
    const groqRetryBody = JSON.parse((fetchMock.mock.calls[1]?.[1] as RequestInit).body as string);
    expect(groqRetryBody.provider).toBe("groq");
    expect(groqRetryBody.model).toBe("qwen/qwen3.8-27b");
    expect(groqRetryBody.settings.provider).toBe("groq");
    expect(groqRetryBody.settings.model).toBe("qwen/qwen3.8-27b");

    // Arah 2: Gagal dengan Gemini, pindah Chat 2, ubah dropdown ke Groq, kembali Chat 1 -> retry harus pakai Gemini tanpa bocor model Groq
    expect(getSelect().value).toBe("gemini");
    await sendMessage("Pertanyaan Gemini di Chat 1");
    await waitFor(() => expect(screen.getByRole("button", { name: /Coba Lagi/i })).toBeDefined());

    selectSidebarChat("Chat Dua Normal");
    await waitFor(() => expect(screen.getByText("Jawaban awal Chat 2")).toBeDefined());
    fireEvent.change(getSelect(), { target: { value: "groq" } });

    selectSidebarChat("Chat Satu Debug");
    await waitFor(() => expect(screen.getByRole("button", { name: /Coba Lagi/i })).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: /Coba Lagi/i }));

    await waitFor(() => expect(screen.getByText("Gemini pulih setelah retry")).toBeDefined());
    const geminiRetryBody = JSON.parse((fetchMock.mock.calls[3]?.[1] as RequestInit).body as string);
    expect(geminiRetryBody.provider).toBe("gemini");
    expect(geminiRetryBody.model).toBeUndefined();
    expect(geminiRetryBody.settings.provider).toBe("gemini");
    expect(geminiRetryBody.settings.model).toBeUndefined();
  });

  it("J: membatalkan request menandai status cancelled (bukan error provider), bertahan saat pindah chat, dan mendukung Coba Lagi dengan AbortSignal baru", async () => {
    seedWorkspace(getConversationSeed(), "conv-1");

    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
            });
          })
      )
      .mockResolvedValueOnce(okResponse("Sukses pasca pembatalan", "qwen/qwen3.8-27b", "groq"));

    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <AIProviderStatusProvider initialAvailability={{ gemini: true, groq: true }}>
        <HomePage />
      </AIProviderStatusProvider>
    );

    await waitFor(() => expect(screen.getByText("Siap, silakan kirim error Chat 1.")).toBeDefined());

    fireEvent.change(getSelect(), { target: { value: "groq" } });
    await sendMessage("Request akan dibatalkan");

    const cancelBtn = await screen.findByRole("button", { name: /Batalkan/i });
    fireEvent.click(cancelBtn);

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.getAttribute("data-request-status")).toBe("cancelled");
      expect(alert.textContent).toMatch(/Permintaan dibatalkan/i);
    });

    // Pindah ke Chat 2 lalu kembali ke Chat 1 -> status cancelled & tombol Coba Lagi tetap terjaga
    selectSidebarChat("Chat Dua Normal");
    await waitFor(() => expect(screen.getByText("Jawaban awal Chat 2")).toBeDefined());
    expect(screen.queryByRole("alert")).toBeNull();

    selectSidebarChat("Chat Satu Debug");
    await waitFor(() => {
      expect(screen.getByRole("alert").getAttribute("data-request-status")).toBe("cancelled");
    });

    fireEvent.click(screen.getByRole("button", { name: /Coba Lagi/i }));
    await waitFor(() => expect(screen.getByText("Sukses pasca pembatalan")).toBeDefined());

    const retryBody = JSON.parse((fetchMock.mock.calls[1]?.[1] as RequestInit).body as string);
    expect(retryBody.provider).toBe("groq");
    expect(retryBody.model).toBe("qwen/qwen3.8-27b");
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).signal?.aborted).toBe(false);
  });
});

