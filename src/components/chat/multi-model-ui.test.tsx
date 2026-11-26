import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import HomePage from "@/app/page";
import { AIProviderStatusProvider } from "@/lib/ai/provider-status-context";
import { SETTINGS_STORAGE_KEY } from "@/lib/storage/settings";

const PLACEHOLDER = /Tanyakan error atau tempelkan potongan kode/i;

function okResponse(reply: string, model: string, provider: "gemini" | "groq"): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({ reply, model, provider, timestamp: "10:00" }),
  } as Response;
}

function getSelect(): HTMLSelectElement {
  return screen.getByLabelText("Pilih model AI") as HTMLSelectElement;
}

async function sendMessage(text: string): Promise<void> {
  fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: /Kirim/i }));
}

function lastRequestBody(fetchMock: ReturnType<typeof vi.fn>): {
  provider?: string;
  model?: string;
  messages: Array<{ role: string; content: string }>;
} {
  const calls = fetchMock.mock.calls;
  const init = calls[calls.length - 1]?.[1] as RequestInit;
  return JSON.parse(init.body as string);
}

describe("Pemilih model multi-provider pada antarmuka chat", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    window.localStorage.clear();
    global.fetch = originalFetch;
  });

  it("menampilkan Gemini sebagai default dan Qwen sebagai pilihan kedua dengan label ringkas", async () => {
    render(<HomePage />);
    await waitFor(() => expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeDefined());

    const select = getSelect();
    expect(select.value).toBe("gemini");
    const labels = Array.from(select.options).map((o) => o.textContent);
    expect(labels[0]).toBe("Gemini");
    expect(labels[1]).toBe("Qwen");
  });

  it("menonaktifkan model yang belum dikonfigurasi di server", async () => {
    render(
      <AIProviderStatusProvider initialAvailability={{ gemini: true, groq: false }}>
        <HomePage />
      </AIProviderStatusProvider>
    );
    await waitFor(() => expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeDefined());

    const groqOption = Array.from(getSelect().options).find((o) => o.value === "groq");
    expect(groqOption?.disabled).toBe(true);
    expect(groqOption?.textContent).toContain("belum dikonfigurasi");
  });

  it("meneruskan pilihan Qwen ke POST /api/chat, menyimpannya, dan memulihkannya setelah refresh", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(okResponse("Jawaban Qwen", "qwen/qwen3.8-27b", "groq"));
    global.fetch = fetchMock as unknown as typeof fetch;

    const { unmount } = render(<HomePage />);
    await waitFor(() => expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeDefined());

    fireEvent.change(getSelect(), { target: { value: "groq" } });
    await sendMessage("Jelaskan closure");

    await waitFor(() => expect(screen.getByText("Jawaban Qwen")).toBeDefined());

    const body = lastRequestBody(fetchMock);
    expect(body.provider).toBe("groq");
    expect(body.model).toBe("qwen/qwen3.8-27b");

    // Tersimpan di localStorage melalui mekanisme pengaturan yang sudah ada
    const stored = JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) ?? "{}");
    expect(stored.provider).toBe("groq");

    // Simulasi refresh
    unmount();
    render(<HomePage />);
    await waitFor(() => expect(getSelect().value).toBe("groq"));
  });

  it("mengganti model tidak menghapus riwayat dan konteks multi-turn tetap dikirim ke model baru", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okResponse("Jawaban dari Gemini", "gemini-4-hydrogen", "gemini"))
      .mockResolvedValueOnce(okResponse("Jawaban dari Qwen", "qwen/qwen3.8-27b", "groq"));
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<HomePage />);
    await waitFor(() => expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeDefined());

    await sendMessage("Pertanyaan pertama");
    await waitFor(() => expect(screen.getByText("Jawaban dari Gemini")).toBeDefined());
    expect(lastRequestBody(fetchMock).provider).toBe("gemini");

    fireEvent.change(getSelect(), { target: { value: "groq" } });

    // Riwayat tetap ada setelah ganti model
    expect(screen.getByText("Jawaban dari Gemini")).toBeDefined();
    expect(screen.getAllByText("Pertanyaan pertama").length).toBeGreaterThan(0);

    await sendMessage("Pertanyaan kedua");
    await waitFor(() => expect(screen.getByText("Jawaban dari Qwen")).toBeDefined());

    const body = lastRequestBody(fetchMock);
    expect(body.provider).toBe("groq");
    expect(body.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(body.messages[1]?.content).toBe("Jawaban dari Gemini");
    expect(screen.getByText("Jawaban dari Gemini")).toBeDefined();
  });

  it("retry setelah kegagalan Groq mengirim ulang pesan yang sama ke Groq tanpa duplikasi pesan user", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 504,
        json: async () => ({
          error: { code: "GROQ_TIMEOUT", message: "Permintaan ke layanan Groq AI melebihi batas waktu tunggu." },
        }),
      } as Response)
      .mockResolvedValueOnce(okResponse("Berhasil setelah retry", "qwen/qwen3.8-27b", "groq"));
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<HomePage />);
    await waitFor(() => expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeDefined());

    fireEvent.change(getSelect(), { target: { value: "groq" } });
    await sendMessage("Pesan yang akan gagal");

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/Groq AI melebihi batas waktu/i);
    });

    // Tidak ada fallback diam-diam ke Gemini: hanya 1 request, ke groq
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lastRequestBody(fetchMock).provider).toBe("groq");

    fireEvent.click(screen.getByRole("button", { name: /Coba Lagi/i }));
    await waitFor(() => expect(screen.getByText("Berhasil setelah retry")).toBeDefined());

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = lastRequestBody(fetchMock);
    expect(body.provider).toBe("groq");
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0]?.content).toBe("Pesan yang akan gagal");
    // Hanya satu gelembung pesan user (judul sidebar/header juga memuat teks yang sama)
    const userBubbles = Array.from(document.querySelectorAll("p.whitespace-pre-wrap")).filter(
      (el) => el.textContent === "Pesan yang akan gagal"
    );
    expect(userBubbles).toHaveLength(1);
  });

  it("membatalkan request yang sedang berjalan meneruskan AbortSignal dan memungkinkan retry tanpa duplikasi pesan", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              reject(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
            });
          })
      )
      .mockResolvedValueOnce(okResponse("Berhasil setelah dibatalkan", "qwen/qwen3.8-27b", "groq"));
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<HomePage />);
    await waitFor(() => expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeDefined());

    fireEvent.change(getSelect(), { target: { value: "groq" } });
    await sendMessage("Analisis hook React");

    // Tombol Batalkan muncul selama proses loading
    const cancelBtn = await screen.findByRole("button", { name: /Batalkan/i });
    const firstSignal = (fetchMock.mock.calls[0]?.[1] as RequestInit).signal;
    expect(firstSignal?.aborted).toBe(false);

    fireEvent.click(cancelBtn);
    expect(firstSignal?.aborted).toBe(true);

    // Status pembatalan aman tampil beserta tombol Coba Lagi
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/Permintaan dibatalkan/i);
    });

    // Retry menggunakan AbortSignal baru yang masih aktif
    fireEvent.click(screen.getByRole("button", { name: /Coba Lagi/i }));
    await waitFor(() => expect(screen.getByText("Berhasil setelah dibatalkan")).toBeDefined());

    const secondSignal = (fetchMock.mock.calls[1]?.[1] as RequestInit).signal;
    expect(secondSignal?.aborted).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const userBubbles = Array.from(document.querySelectorAll("p.whitespace-pre-wrap")).filter(
      (el) => el.textContent === "Analisis hook React"
    );
    expect(userBubbles).toHaveLength(1);
  });

  it("menampilkan badge Qwen bersih tanpa banner peringatan fallback (bertahan setelah refresh) & tombol Salin Jawaban saat server mengalihkan Gemini ke Qwen", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        reply: "Solusi debugging dari fallback Qwen.",
        model: "qwen/qwen3.8-27b",
        provider: "groq",
        fallbackUsed: true,
        primaryErrorCode: "GEMINI_RATE_LIMIT",
        timestamp: "01:10",
      }),
    } as Response);
    global.fetch = fetchMock as unknown as typeof fetch;

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    const firstRender = render(<HomePage />);
    await waitFor(() => expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeDefined());

    await sendMessage("Kenapa muncul NullPointer / TypeError?");

    await waitFor(() =>
      expect(screen.getByText("Solusi debugging dari fallback Qwen.")).toBeDefined()
    );
    expect(screen.queryByText("Fallback Otomatis")).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.getAllByText("Qwen").length).toBeGreaterThanOrEqual(1);

    const copyReplyBtn = screen.getByRole("button", { name: /Salin seluruh jawaban/i });
    fireEvent.click(copyReplyBtn);
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith("Solusi debugging dari fallback Qwen."));

    // Simulasikan refresh halaman: badge Qwen & metadata tetap pulih dari localStorage tanpa banner peringatan
    firstRender.unmount();
    render(<HomePage />);
    await waitFor(() =>
      expect(screen.getByText("Solusi debugging dari fallback Qwen.")).toBeDefined()
    );
    expect(screen.queryByText("Fallback Otomatis")).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.getAllByText("Qwen").length).toBeGreaterThanOrEqual(1);
  });

  it("menampilkan tombol sekunder Coba via Qwen saat dropdown diubah pada percakapan Gemini yang gagal", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({
          error: { code: "GEMINI_AUTH_ERROR", message: "Kredensial Gemini bermasalah." },
        }),
      } as Response)
      .mockResolvedValueOnce(okResponse("Berhasil lewat model terpilih Qwen", "qwen/qwen3.8-27b", "groq"));
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <AIProviderStatusProvider initialAvailability={{ gemini: true, groq: true }}>
        <HomePage />
      </AIProviderStatusProvider>
    );
    await waitFor(() => expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeDefined());

    await sendMessage("Tolong review query SQL ini");
    await waitFor(() => expect(screen.getByRole("button", { name: /Coba Lagi/i })).toBeDefined());

    expect(screen.queryByRole("button", { name: /Coba via Qwen/i })).toBeNull();

    // Pengguna memilih model Qwen pada percakapan gagal yang sedang aktif
    fireEvent.change(getSelect(), { target: { value: "groq" } });

    const switchRetryBtn = await screen.findByRole("button", { name: /Coba via Qwen/i });
    fireEvent.click(switchRetryBtn);

    await waitFor(() =>
      expect(screen.getByText("Berhasil lewat model terpilih Qwen")).toBeDefined()
    );

    const retryBody = JSON.parse((fetchMock.mock.calls[1]?.[1] as RequestInit).body as string);
    expect(retryBody.provider).toBe("groq");
    expect(retryBody.model).toBe("qwen/qwen3.8-27b");
    expect(retryBody.settings.provider).toBe("groq");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
