import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MessageBubble } from "./MessageBubble";
import { CodeBlock } from "./CodeBlock";
import { finalizeTruncatedReply } from "@/lib/ai/output-utils";
import { AnalysisSettingsModal } from "./AnalysisSettingsModal";
import HomePage from "@/app/page";
import ErrorPage from "@/app/error";
import { WorkspaceSkeleton } from "@/components/layout/WorkspaceSkeleton";
import {
  CONVERSATIONS_STORAGE_KEY,
  WORKSPACE_ENTERED_KEY,
  ACTIVE_CONVERSATION_ID_KEY,
} from "@/lib/storage/chat-history";
import { SAMPLE_CONVERSATIONS } from "@/lib/data/sampleConversations";

describe("MessageBubble Security & XSS Protection", () => {
  it("tidak mengeksekusi raw HTML <script> dan memblokir tautan javascript: serta data:", () => {
    const maliciousContent = `
Berikut contoh teks:
<script>window.__xssExecuted = true;</script>
[Tautan Berbahaya](javascript:alert('xss'))
[Tautan Data](data:text/html,<script>alert(1)</script>)
[Tautan Aman](https://developer.mozilla.org)
![Gambar Pelacak](https://evil.example.com/tracker.png)
`;

    const { container } = render(
      <MessageBubble
        message={{
          id: "msg-xss-test",
          role: "assistant",
          content: maliciousContent,
          timestamp: "12:00",
        }}
      />
    );

    // Pastikan tidak ada elemen <script> atau <img> yang dirender ke DOM
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();

    // Pastikan hanya tautan https yang dirender sebagai elemen <a>
    const anchors = container.querySelectorAll("a");
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.getAttribute("href")).toBe("https://developer.mozilla.org/");
    expect(anchors[0]?.getAttribute("rel")).toContain("noopener");
  });

  it("merender tabel Markdown GFM dengan benar dan tidak menampilkan escaped pipe (\\|) secara literal", () => {
    const markdownWithTable = [
      "Berikut perbandingan deklarasi variabel:",
      "| Keyword | Scope | Tipe Union | Keterangan |",
      "| :--- | :---: | :--- | :--- |",
      "| `var` | Function \\| Global | `string \\| number` | Hoisted dengan `undefined` |",
      "| `let` | Block | `boolean \\| null` | Dapat di-reassign |",
      "| `const` | Block | `Readonly<T>` | Binding tidak dapat di-reassign |",
    ].join("\n");

    const { container } = render(
      <MessageBubble
        message={{
          id: "msg-table-test",
          role: "assistant",
          content: markdownWithTable,
          timestamp: "12:10",
        }}
      />
    );

    const table = container.querySelector("table");
    expect(table).not.toBeNull();

    const headers = Array.from(container.querySelectorAll("th")).map((th) => th.textContent);
    expect(headers).toEqual(["Keyword", "Scope", "Tipe Union", "Keterangan"]);

    const rows = container.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(3);

    // Pastikan escaped pipe (\|) telah dinormalkan menjadi | dan tidak tampil literal sebagai \|
    const tableText = table?.textContent ?? "";
    expect(tableText).toContain("Function | Global");
    expect(tableText).toContain("string | number");
    expect(tableText).toContain("boolean | null");
    expect(tableText).not.toContain("\\|");
  });

  it("mempertahankan karakter pipe dan backslash di dalam code block tanpa kerusakan serta merender heading, list, dan link", () => {
    const richMarkdown = [
      "# Judul Utama",
      "## Subjudul Analisis",
      "- Poin pertama dengan `inline | code`",
      "- Poin kedua dengan [Dokumentasi Resmi](https://react.dev)",
      "",
      "```typescript",
      "type Result = { ok: true; data: string } | { ok: false; error: Error };",
      "const pattern = /foo\\|bar\\\\baz\\d+/;",
      "const winPath = 'C:\\\\Users\\\\DevMate\\\\index.ts';",
      "```",
    ].join("\n");

    const { container } = render(
      <MessageBubble
        message={{
          id: "msg-codeblock-test",
          role: "assistant",
          content: richMarkdown,
          timestamp: "12:15",
        }}
      />
    );

    // Heading, list, link
    expect(container.querySelector("h1")?.textContent).toBe("Judul Utama");
    expect(container.querySelector("h2")?.textContent).toBe("Subjudul Analisis");
    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(container.querySelector("a")?.getAttribute("href")).toBe("https://react.dev/");

    // Code block tetap utuh dengan pipe dan backslash aslinya
    const fullText = container.textContent ?? "";
    expect(fullText).toContain("type Result = { ok: true; data: string } | { ok: false; error: Error };");
    expect(fullText).toContain("const pattern = /foo\\|bar\\\\baz\\d+/;");
    expect(fullText).toContain("C:\\\\Users\\\\DevMate\\\\index.ts");
  });
});

describe("HomePage Chat Integration & Error Handling", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    window.localStorage.clear();
    global.fetch = originalFetch;
  });

  it("menampilkan pesan pengguna, memanggil /api/chat, dan merender jawaban AI dengan timestamp lokal", async () => {
    const isoServerTimestamp = "2026-11-26T16:25:00.000Z";
    const expectedLocalTime = new Date(isoServerTimestamp).toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
    });

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        reply: "Untuk mengatasi bug tersebut, pastikan state memiliki nilai awal.",
        model: "gemini-3.8-flash",
        timestamp: isoServerTimestamp,
      }),
    } as Response);

    render(<HomePage />);

    const textarea = screen.getByPlaceholderText(/Tanyakan error atau tempelkan potongan kode/i);
    fireEvent.change(textarea, {
      target: { value: "Bagaimana cara mengatasi state undefined?" },
    });

    const sendButton = screen.getByRole("button", { name: /Kirim/i });
    fireEvent.click(sendButton);

    // Pesan pengguna langsung tampil
    expect(screen.getByText("Bagaimana cara mengatasi state undefined?")).toBeDefined();

    // Jawaban AI tampil dengan format waktu lokal browser (bukan string ISO mentah)
    await waitFor(() => {
      expect(
        screen.getByText(/Untuk mengatasi bug tersebut, pastikan state memiliki nilai awal/i)
      ).toBeDefined();
    });
    expect(screen.getAllByText(expectedLocalTime).length).toBeGreaterThan(0);
    expect(screen.queryByText(isoServerTimestamp)).toBeNull();
  });

  it("mempertahankan pesan pengguna saat API gagal, menampilkan pesan error, dan mendukung tombol Coba Lagi", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({
          error: {
            code: "GEMINI_CONFIG_ERROR",
            message: "Layanan AI belum dikonfigurasi. Pastikan GEMINI_API_KEY telah diisi.",
          },
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          reply: "Jawaban berhasil setelah dicoba kembali.",
          model: "gemini-2.5-flash",
          timestamp: "12:06",
        }),
      } as Response);

    global.fetch = fetchMock;

    render(<HomePage />);

    const textarea = screen.getByPlaceholderText(/Tanyakan error atau tempelkan potongan kode/i);
    fireEvent.change(textarea, {
      target: { value: "Pertanyaan saat API gagal" },
    });

    const sendButton = screen.getByRole("button", { name: /Kirim/i });
    fireEvent.click(sendButton);

    // Pesan pengguna tetap ada di layar
    expect(screen.getAllByText("Pertanyaan saat API gagal").length).toBeGreaterThan(0);

    // Banner error muncul
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/Layanan AI belum dikonfigurasi/i);
    });

    // Klik tombol Coba Lagi
    const retryButton = screen.getByRole("button", { name: /Coba Lagi/i });
    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(screen.getByText("Jawaban berhasil setelah dicoba kembali.")).toBeDefined();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("mempertahankan riwayat percakapan di localStorage setelah halaman di-refresh (unmount & remount)", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        reply: "Solusi ini telah tersimpan di localStorage.",
        model: "gemini-4-hydrogen",
        timestamp: "20:20",
      }),
    } as Response);

    const { unmount } = render(<HomePage />);

    // Klik Masuk ke Workspace untuk memulai percakapan baru
    const enterWorkspaceBtn = screen.getByRole("button", { name: /Masuk ke Workspace/i });
    fireEvent.click(enterWorkspaceBtn);

    const textarea = screen.getByPlaceholderText(/Tanyakan error atau tempelkan potongan kode/i);
    fireEvent.change(textarea, {
      target: { value: "Bagaimana cara menyimpan state di browser?" },
    });

    const sendButton = screen.getByRole("button", { name: /Kirim/i });
    fireEvent.click(sendButton);

    await waitFor(() => {
      expect(screen.getByText("Solusi ini telah tersimpan di localStorage.")).toBeDefined();
    });

    // Simulasikan browser refresh (unmount lalu render ulang HomePage)
    unmount();
    render(<HomePage />);

    await waitFor(() => {
      expect(screen.getByText("Bagaimana cara menyimpan state di browser?")).toBeDefined();
      expect(screen.getByText("Solusi ini telah tersimpan di localStorage.")).toBeDefined();
    });
  });

  it("menampilkan Landing Page saat pertama kali dibuka dan masuk ke Workspace Welcome Hub saat klik Masuk ke Workspace", async () => {
    render(<HomePage />);

    // Landing Page tampil di awal
    expect(
      screen.getByText(/Analisis error, review kode, dan temukan solusi teknis secara terstruktur/i)
    ).toBeDefined();

    // Klik Masuk ke Workspace
    const enterBtn = screen.getByRole("button", { name: /Masuk ke Workspace/i });
    fireEvent.click(enterBtn);

    // Tampil Workspace Welcome Hub yang bersih (bukan langsung membuka isi chat lama)
    await waitFor(() => {
      expect(screen.getByText(/Apa yang ingin Anda analisis hari ini\?/i)).toBeDefined();
    });
  });

  it("mendukung pemilih fokus analisis, contoh prompt siap klik, dan tab pratinjau interaktif di Landing Page", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        reply: "Hasil review custom hook Anda sudah siap.",
        model: "gemini-4-hydrogen",
        timestamp: "16:40",
      }),
    } as Response);
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<HomePage />);

    // Beralih tab pratinjau output interaktif
    const refactorTab = screen.getByRole("tab", { name: /Refactoring/i });
    fireEvent.click(refactorTab);
    expect(screen.getByText(/Hilangkan nested if\/else 4 tingkat/i)).toBeDefined();

    // Klik starter prompt Review Custom Hook React -> mengisi komposer & memilih fokus Code Review
    const reviewStarter = screen.getByRole("button", { name: /Review Custom Hook React/i });
    fireEvent.click(reviewStarter);

    const textarea = screen.getByPlaceholderText(
      /Tanyakan error atau tempelkan potongan kode/i
    ) as HTMLTextAreaElement;
    expect(textarea.value).toMatch(/review custom hook data fetching/i);

    const reviewRadio = screen.getByRole("radio", { name: /Code Review/i });
    expect(reviewRadio.getAttribute("aria-checked")).toBe("true");

    // Kirim prompt -> pastikan analysisFocus "review" ikut terkirim ke /api/chat
    fireEvent.click(screen.getByRole("button", { name: /Kirim/i }));

    await waitFor(() => {
      expect(screen.getByText("Hasil review custom hook Anda sudah siap.")).toBeDefined();
    });

    const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(requestInit.body as string) as {
      settings: { analysisFocus: string };
    };
    expect(body.settings.analysisFocus).toBe("review");
  });

  it("memulai percakapan baru saat mengirim prompt dari Landing Page setelah kembali dari percakapan lama", async () => {
    window.localStorage.setItem(
      CONVERSATIONS_STORAGE_KEY,
      JSON.stringify(SAMPLE_CONVERSATIONS)
    );
    window.localStorage.setItem(WORKSPACE_ENTERED_KEY, "true");
    window.localStorage.setItem(ACTIVE_CONVERSATION_ID_KEY, "conv-1");

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        reply: "Ini percakapan baru terpisah.",
        model: "gemini-4-hydrogen",
        timestamp: "16:45",
      }),
    } as Response);
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<HomePage />);

    await waitFor(() => {
      expect(
        screen.getAllByText("TypeError: Cannot read properties of undefined").length
      ).toBeGreaterThan(0);
    });

    // Kembali ke Halaman Pengenalan
    fireEvent.click(screen.getByRole("button", { name: /Halaman Pengenalan/i }));

    const textarea = await screen.findByPlaceholderText(
      /Tanyakan error atau tempelkan potongan kode/i
    );
    fireEvent.change(textarea, {
      target: { value: "Pertanyaan baru dari landing page" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Kirim/i }));

    await waitFor(() => {
      expect(screen.getByText("Ini percakapan baru terpisah.")).toBeDefined();
    });

    const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(requestInit.body as string) as {
      messages: Array<{ role: string; content: string }>;
    };
    // Pastikan tidak menempel ke histori conv-1
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0]?.content).toBe("Pertanyaan baru dari landing page");
  });
});

describe("ErrorBoundary Crash Recovery (src/app/error.tsx)", () => {
  it("menampilkan tampilan pemulihan ramah pengguna tanpa membocorkan stack trace mentah dan menjalankan reset()", () => {
    const resetSpy = vi.fn();
    const internalError = new Error("Database connection string secret://xyz leaked");

    render(<ErrorPage error={internalError} reset={resetSpy} />);

    expect(screen.getByRole("alert").textContent).toMatch(
      /Terjadi Gangguan pada Antarmuka Aplikasi/i
    );
    expect(screen.getByRole("alert").textContent).not.toContain("secret://xyz");

    const retryBtn = screen.getByRole("button", { name: /Coba Muat Ulang/i });
    fireEvent.click(retryBtn);
    expect(resetSpy).toHaveBeenCalledTimes(1);
  });
});

describe("Hydration & State Recovery (Anti-Flicker)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("1. Initial hydration: merender WorkspaceSkeleton saat status hidrasi belum selesai", () => {
    render(<WorkspaceSkeleton />);
    const skeleton = screen.getByRole("status", { name: /Memuat ruang kerja DevMate AI/i });
    expect(skeleton).toBeDefined();
  });

  it("memulai workspace dengan riwayat percakapan kosong saat pertama kali dibuka tanpa data tersimpan", async () => {
    render(<HomePage />);

    fireEvent.click(screen.getByRole("button", { name: /Masuk ke Workspace/i }));

    await waitFor(() => {
      expect(screen.getByText(/Belum ada riwayat percakapan\./i)).toBeDefined();
    });
    const sidebar = document.querySelector("aside");
    expect(sidebar?.textContent).not.toContain("TypeError: Cannot read properties of undefined");
    expect(sidebar?.textContent).not.toContain("Optimasi Re-render & Custom Hook");
    expect(sidebar?.textContent).not.toContain("Validasi Form dengan Zod v4");
  });

  it("tetap dapat membuka contoh analisis dari Landing Page meskipun riwayat awal masih kosong", async () => {
    render(<HomePage />);

    fireEvent.click(screen.getByRole("button", { name: /Lihat Contoh Analisis/i }));

    await waitFor(() => {
      expect(
        screen.getAllByText("TypeError: Cannot read properties of undefined").length
      ).toBeGreaterThan(0);
    });
  });

  it("2. Refresh ketika Workspace aktif: memulihkan Workspace tanpa memunculkan Landing Page", async () => {
    // Simulasikan pengguna sedang berada di Workspace dengan ID percakapan conv-1
    window.localStorage.setItem(
      CONVERSATIONS_STORAGE_KEY,
      JSON.stringify(SAMPLE_CONVERSATIONS)
    );
    window.localStorage.setItem(WORKSPACE_ENTERED_KEY, "true");
    window.localStorage.setItem(ACTIVE_CONVERSATION_ID_KEY, "conv-1");

    render(<HomePage />);

    // Harus langsung berada di Workspace dengan judul percakapan aktif
    await waitFor(() => {
      expect(
        screen.getAllByText("TypeError: Cannot read properties of undefined").length
      ).toBeGreaterThan(0);
    });

    // Pastikan Landing Page sama sekali TIDAK dirender
    expect(
      screen.queryByText(/Analisis error, review kode, dan temukan solusi teknis secara terstruktur/i)
    ).toBeNull();
  });

  it("3. Refresh ketika Landing View aktif: memulihkan tampilan Landing Page", async () => {
    // Simulasikan pengguna sebelumnya berada di Landing View
    window.localStorage.setItem(WORKSPACE_ENTERED_KEY, "false");

    render(<HomePage />);

    await waitFor(() => {
      expect(
        screen.getByText(/Analisis error, review kode, dan temukan solusi teknis secara terstruktur/i)
      ).toBeDefined();
    });

    // Pastikan Workspace Sidebar tidak dirender
    expect(screen.queryByLabelText("Toggle Sidebar")).toBeNull();
  });

  it("4. Pemulihan activeConversationId: mengarahkan ke percakapan yang tepat dan menangani ID tidak valid", async () => {
    // 4a. Pemulihan ID percakapan valid
    window.localStorage.setItem(
      CONVERSATIONS_STORAGE_KEY,
      JSON.stringify(SAMPLE_CONVERSATIONS)
    );
    window.localStorage.setItem(WORKSPACE_ENTERED_KEY, "true");
    window.localStorage.setItem(ACTIVE_CONVERSATION_ID_KEY, "conv-2");

    const { unmount } = render(<HomePage />);

    await waitFor(() => {
      expect(
        screen.getAllByText("Optimasi Re-render & Custom Hook").length
      ).toBeGreaterThan(0);
    });

    unmount();

    // 4b. Pemulihan dengan ID tidak valid (misal percakapan sudah dihapus dari storage)
    window.localStorage.setItem(WORKSPACE_ENTERED_KEY, "true");
    window.localStorage.setItem(ACTIVE_CONVERSATION_ID_KEY, "non-existent-id-999");

    render(<HomePage />);

    // Harusnya aman kembali ke Welcome State tanpa crash
    await waitFor(() => {
      expect(screen.getByText(/Apa yang ingin Anda analisis hari ini\?/i)).toBeDefined();
    });
  });

  it("AnalysisSettingsModal Reset Default mengembalikan programmingLanguage ke 'auto' dan mempertahankan provider/model", () => {
    const onSave = vi.fn();
    const onClose = vi.fn();

    render(
      <AnalysisSettingsModal
        isOpen={true}
        onClose={onClose}
        onSave={onSave}
        settings={{
          responseLanguage: "en",
          experienceLevel: "senior",
          programmingLanguage: "php",
          analysisFocus: "refactor",
          detailLevel: "deep",
          provider: "groq",
          model: "qwen/qwen3.8-27b",
        }}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Reset Default/i }));
    fireEvent.click(screen.getByRole("button", { name: /Terapkan/i }));

    expect(onSave).toHaveBeenCalledWith({
      responseLanguage: "id",
      experienceLevel: "intermediate",
      programmingLanguage: "auto",
      analysisFocus: "error",
      detailLevel: "balanced",
      provider: "groq",
      model: "qwen/qwen3.8-27b",
    });
  });
});

describe("Tahap 3 — Regression Markdown GFM, CodeBlock & MessageBubble Rendering", () => {
  it("merender tabel GFM tanpa leading pipe yang berisi '-', '1.', '>', '#', escaped/inline pipe, <br/>, dan alignment tanpa rehype-raw", () => {
    const md = [
      "Simbol | Contoh Pipe | Multiline | Nilai",
      ":--- | :--- | :---: | ---:",
      "- | `a \\| b` & ``x | y`` | Baris 1<br>Baris 2<br />Baris 3 | ~10ms",
      "1. | Escaped \\| text | Cell `<br>` | 100",
      "> | Kutip | Cek <script>alert(1)</script><br onclick='x()'> | 200",
      "# | Heading cell | Biasa | 300",
    ].join("\n");

    const { container } = render(
      <MessageBubble
        message={{
          id: "msg-gfm-nopipe",
          role: "assistant",
          content: md,
          timestamp: "21:20",
        }}
      />
    );

    const tables = container.querySelectorAll("table");
    expect(tables).toHaveLength(1);
    expect(container.querySelectorAll("ul, ol, blockquote, h1")).toHaveLength(0);

    const headers = Array.from(container.querySelectorAll("th"));
    expect(headers.map((th) => th.textContent)).toEqual([
      "Simbol",
      "Contoh Pipe",
      "Multiline",
      "Nilai",
    ]);
    expect(headers[0]?.className).toContain("text-left");
    expect(headers[2]?.className).toContain("text-center");
    expect(headers[3]?.className).toContain("text-right");

    const rows = container.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(4);
    expect(rows[0]?.querySelectorAll("td")[3]?.className).toContain("text-right");

    // <br> dan <br /> diubah aman menjadi <br />, bukan teks mentah, dan tanpa <script>
    expect(container.querySelector("script")).toBeNull();
    expect(rows[0]?.querySelectorAll("br").length).toBeGreaterThanOrEqual(2);
    // Inline `<br>` dan tag berbahaya `<br onclick=...>` tidak dirender sebagai elemen <br> berisiko
    const row2Breaks = rows[2]?.querySelectorAll("br") ?? [];
    expect(row2Breaks).toHaveLength(0);

    const tableText = tables[0]?.textContent ?? "";
    expect(tableText).toContain("a | b");
    expect(tableText).toContain("x | y");
    expect(tableText).toContain("Escaped | text");
    expect(tableText).not.toContain("\\|");
  });

  it("merender strikethrough, task list, autolink aman, sambil memblokir tautan berbahaya", () => {
    const md = [
      "Hapus ~~fungsi lama~~ dan baca https://nextjs.org/docs (atau [XSS](javascript:alert(1))).",
      "",
      "- [ ] Audit tabel GFM",
      "- [x] Perbaiki regex **CodeBlock**",
    ].join("\n");

    const { container } = render(
      <MessageBubble
        message={{
          id: "msg-gfm-extras",
          role: "assistant",
          content: md,
          timestamp: "21:22",
        }}
      />
    );

    const del = container.querySelector("del");
    expect(del?.textContent).toBe("fungsi lama");

    const checkboxes = container.querySelectorAll('input[type="checkbox"]');
    expect(checkboxes).toHaveLength(2);
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(false);
    expect((checkboxes[1] as HTMLInputElement).checked).toBe(true);

    const anchors = container.querySelectorAll("a");
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.getAttribute("href")).toBe("https://nextjs.org/docs");
    expect(anchors[0]?.getAttribute("rel")).toContain("noopener");
  });

  it("mendukung bahasa c++, c#, objective-c, fallback bahasa tak dikenal, blok satu baris tanpa bahasa, dan nesting HTML <pre> valid", () => {
    const md = [
      "```c++",
      "int main() { return 0; }",
      "```",
      "",
      "```c#",
      "Console.WriteLine(1);",
      "```",
      "",
      "```objective-c",
      "@interface Foo : NSObject",
      "@end",
      "```",
      "",
      "```",
      "echo 'satu baris tanpa bahasa'",
      "```",
      "",
      "```",
      "baris pertama",
      "baris kedua",
      "```",
      "",
      "```bahasatidakdikenal",
      "token x = 1",
      "```",
    ].join("\n");

    const { container } = render(
      <MessageBubble
        message={{
          id: "msg-langs-and-nesting",
          role: "assistant",
          content: md,
          timestamp: "21:24",
        }}
      />
    );

    // Valid HTML nesting: tidak ada <pre> di dalam <pre> atau <div> di dalam <pre>
    expect(container.querySelectorAll("pre pre")).toHaveLength(0);
    expect(container.querySelectorAll("pre div")).toHaveLength(0);

    // Semua 6 fenced blocks dirender sebagai CodeBlock (<pre>), termasuk blok satu baris tanpa bahasa
    const preBlocks = container.querySelectorAll("pre");
    expect(preBlocks).toHaveLength(6);

    expect(container.querySelector("code.language-cpp")).not.toBeNull();
    expect(container.querySelector("code.language-csharp")).not.toBeNull();
    expect(container.querySelector("code.language-objectivec")).not.toBeNull();
    expect(container.querySelector("code.language-text")).not.toBeNull();
    expect(container.querySelector("code.language-bahasatidakdikenal")).not.toBeNull();

    // Header menampilkan label asli yang akrab bagi developer
    expect(container.textContent).toContain("c++");
    expect(container.textContent).toContain("c#");
    expect(container.textContent).toContain("objective-c");
    expect(container.textContent).toContain("echo 'satu baris tanpa bahasa'");
    expect(container.textContent).toContain("token x = 1");
  });

  it("mempertahankan indentasi bermakna di CodeBlock termasuk saat disalin ke clipboard", async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    const indentedCode = "    def compute(x):\n        return x * 2";
    const { container } = render(<CodeBlock language="python" code={`\n${indentedCode}\n`} />);

    const codeEl = container.querySelector("code.language-python");
    expect(codeEl?.textContent).toContain("    def compute(x):");

    const copyBtn = screen.getByRole("button", { name: /Salin/i });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith(indentedCode);
    });
  });

  it("merender output truncation Tahap 2 (pagar kode ditutup otomatis + catatan blockquote) secara valid", () => {
    const truncated = finalizeTruncatedReply("Penjelasan:\n```ts\nconst hasil = 42;");

    const { container } = render(
      <MessageBubble
        message={{
          id: "msg-truncated-tahap2",
          role: "assistant",
          content: truncated,
          timestamp: "21:25",
        }}
      />
    );

    expect(container.querySelector("code.language-typescript")).not.toBeNull();
    expect(container.querySelectorAll("pre pre")).toHaveLength(0);
    const quote = container.querySelector("blockquote");
    expect(quote).not.toBeNull();
    expect(quote?.textContent).toContain(
      "Respons terpotong karena mencapai batas panjang token maksimum"
    );
  });
});


