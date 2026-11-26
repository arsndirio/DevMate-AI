"use client";

/**
 * src/components/layout/LandingView.tsx
 * Halaman awal (Landing View) DevMate AI yang bersih, langsung bisa dipakai,
 * bebas dari duplikasi CTA, dengan pemilih fokus analisis aktif, prompt siap klik,
 * dan pratinjau output interaktif.
 */

import { useState } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Button } from "@/components/ui/Button";
import { ChatComposer } from "@/components/chat/ChatComposer";
import type {
  AIProviderId,
  AnalysisFocus,
  AnalysisSettings,
  ProviderAvailabilityMap,
} from "@/types/chat";

export interface LandingViewProps {
  prompt: string;
  onPromptChange: (value: string) => void;
  onSubmitPrompt: (text: string) => void;
  onEnterWorkspace: () => void;
  onOpenSampleCase: () => void;
  onOpenSettings: () => void;
  isLoading?: boolean;
  selectedProvider?: AIProviderId;
  onProviderChange?: (provider: AIProviderId) => void;
  providerAvailability?: ProviderAvailabilityMap;
  settings?: AnalysisSettings;
  onSelectFocus?: (focus: AnalysisFocus) => void;
}

interface FocusOption {
  id: AnalysisFocus;
  label: string;
  icon: IconName;
  hint: string;
}

interface StarterPrompt {
  id: string;
  title: string;
  summary: string;
  focus: AnalysisFocus;
  icon: IconName;
  prompt: string;
}

interface PreviewCase {
  id: Exclude<AnalysisFocus, "optimize">;
  tabLabel: string;
  fileContext: string;
  badgeText: string;
  badgeTone: "error" | "review" | "refactor";
  summaryTitle: string;
  summaryText: string;
  highlights: ReadonlyArray<string>;
  code: string;
}

interface CapabilityItem {
  icon: IconName;
  title: string;
  description: string;
}

const FOCUS_OPTIONS: ReadonlyArray<FocusOption> = [
  {
    id: "error",
    label: "Diagnosa Error",
    icon: "bug",
    hint: "Fokus mencari akar masalah dari stack trace atau bug runtime.",
  },
  {
    id: "review",
    label: "Code Review",
    icon: "code",
    hint: "Fokus mengecek celah bug, keamanan, dan kualitas kode.",
  },
  {
    id: "optimize",
    label: "Optimasi",
    icon: "refresh",
    hint: "Fokus mengurangi bottleneck, re-render, dan penggunaan memori.",
  },
  {
    id: "refactor",
    label: "Refactoring",
    icon: "terminal",
    hint: "Fokus menyederhanakan struktur kode agar lebih rapi dan modular.",
  },
];

const STARTER_PROMPTS: ReadonlyArray<StarterPrompt> = [
  {
    id: "starter-typeerror",
    title: "Diagnosa TypeError undefined",
    summary: "Kenapa .map() error saat render awal data fetch di React?",
    focus: "error",
    icon: "bug",
    prompt:
      "Saya mengalami error `TypeError: Cannot read properties of undefined (reading 'map')` saat merender list hasil fetch di React. Apa akar masalahnya dan bagaimana perbaikan yang aman?",
  },
  {
    id: "starter-review-hook",
    title: "Review Custom Hook React",
    summary: "Cek potensi memory leak dan race condition di useEffect.",
    focus: "review",
    icon: "code",
    prompt:
      "Tolong review custom hook data fetching berikut dan cek apakah ada potensi memory leak, race condition, atau re-render berlebih:\n\n```tsx\n// Tempelkan kode hook Anda di sini\n```",
  },
  {
    id: "starter-optimize-list",
    title: "Optimasi Filter Daftar Besar",
    summary: "Cegah lag tiap kali mengetik di kolom pencarian ribuan item.",
    focus: "optimize",
    icon: "refresh",
    prompt:
      "Kolom pencarian saya terasa lag saat memfilter ribuan item di React setiap kali user mengetik. Bagaimana cara mengoptimalkannya dengan debounce dan memoization?",
  },
  {
    id: "starter-refactor-fn",
    title: "Refactor Fungsi Bersarang",
    summary: "Ubah if/else bertingkat jadi kode TypeScript yang mudah dibaca.",
    focus: "refactor",
    icon: "terminal",
    prompt:
      "Tolong bantu refactor fungsi dengan percabangan bersarang agar lebih bersih, modular, dan type-safe di TypeScript:\n\n```typescript\n// Tempelkan fungsi Anda di sini\n```",
  },
];

const PREVIEW_CASES: ReadonlyArray<PreviewCase> = [
  {
    id: "error",
    tabLabel: "Diagnosa Error",
    fileContext: "ProductList.tsx • TypeScript / React",
    badgeText: "TypeError: Cannot read properties of undefined (reading 'map')",
    badgeTone: "error",
    summaryTitle: "Akar Masalah",
    summaryText:
      "State `products` tidak diberi nilai awal sehingga bernilai `undefined` saat render pertama sebelum `fetch()` selesai.",
    highlights: [
      "Inisialisasi state array dengan `[]` agar render awal tetap aman.",
      "Tambahkan fallback `data.items ?? []` serta cleanup saat unmount.",
    ],
    code: `// Perbaikan aman untuk render awal & async fetch
const [products, setProducts] = useState<Product[]>([]);

useEffect(() => {
  const controller = new AbortController();
  fetch("/api/products", { signal: controller.signal })
    .then((res) => res.json())
    .then((data) => setProducts(data.items ?? []));
  return () => controller.abort();
}, []);`,
  },
  {
    id: "review",
    tabLabel: "Code Review",
    fileContext: "auth-handler.ts • Security & Quality",
    badgeText: "Temuan: Input query belum divalidasi & error mentah terekspos",
    badgeTone: "review",
    summaryTitle: "Rekomendasi Perbaikan",
    summaryText:
      "Validasi payload di batas server dengan skema ketat dan kembalikan pesan error aman tanpa membocorkan detail internal.",
    highlights: [
      "Gunakan `safeParse()` sebelum memproses data dari request body.",
      "Log error internal di server, kirim kode error terstruktur ke klien.",
    ],
    code: `const parsed = UpdateProfileSchema.safeParse(body);
if (!parsed.success) {
  return NextResponse.json(
    { error: { code: "INVALID_INPUT", message: "Format data tidak valid." } },
    { status: 400 }
  );
}`,
  },
  {
    id: "refactor",
    tabLabel: "Refactoring",
    fileContext: "order-discount.ts • Clean Architecture",
    badgeText: "Refactoring: Hilangkan nested if/else 4 tingkat",
    badgeTone: "refactor",
    summaryTitle: "Pola Lebih Bersih",
    summaryText:
      "Terapkan guard clause (early return) dan lookup map agar aturan diskon mudah dibaca, diuji, dan diperluas.",
    highlights: [
      "Kurangi kedalaman indentasi dari 4 level menjadi 1 level datar.",
      "Pisahkan konfigurasi persentase diskon dari alur validasi.",
    ],
    code: `const TIER_DISCOUNT: Record<MemberTier, number> = {
  regular: 0,
  silver: 0.05,
  gold: 0.12,
};

export function calculateDiscount(total: number, tier: MemberTier): number {
  if (total <= 0) return 0;
  return Math.round(total * TIER_DISCOUNT[tier]);
}`,
  },
];

const CAPABILITIES: ReadonlyArray<CapabilityItem> = [
  {
    icon: "bug",
    title: "Diagnosa Root Cause",
    description:
      "Telusuri pesan error dan stack trace hingga akar penyebab beserta kode perbaikan yang siap pakai.",
  },
  {
    icon: "code",
    title: "Code Review & Refactor",
    description:
      "Temukan celah logika, edge case, dan rapikan struktur kode agar lebih mudah dirawat.",
  },
  {
    icon: "sliders",
    title: "Preferensi Fleksibel",
    description:
      "Atur level penjelasan (Pemula hingga Senior), bahasa pemrograman, dan tingkat detail jawaban.",
  },
  {
    icon: "terminal",
    title: "Langsung Pakai",
    description:
      "Tanpa registrasi atau login. Riwayat percakapan tersimpan otomatis secara lokal di browser Anda.",
  },
];

const BADGE_TONE_CLASSES: Record<PreviewCase["badgeTone"], string> = {
  error: "text-red-300 bg-red-950/50 border-red-900/60",
  review: "text-amber-200 bg-amber-950/40 border-amber-900/60",
  refactor: "text-sky-200 bg-sky-950/40 border-sky-900/60",
};

export function LandingView({
  prompt,
  onPromptChange,
  onSubmitPrompt,
  onEnterWorkspace,
  onOpenSampleCase,
  onOpenSettings,
  isLoading = false,
  selectedProvider,
  onProviderChange,
  providerAvailability,
  settings,
  onSelectFocus,
}: LandingViewProps) {
  const [localFocus, setLocalFocus] = useState<AnalysisFocus>(
    settings?.analysisFocus ?? "error"
  );
  const [activePreviewId, setActivePreviewId] =
    useState<PreviewCase["id"]>("error");
  const [focusSignal, setFocusSignal] = useState(0);

  const activeFocus: AnalysisFocus = settings?.analysisFocus ?? localFocus;
  const activeFocusMeta =
    FOCUS_OPTIONS.find((item) => item.id === activeFocus) ?? FOCUS_OPTIONS[0];
  const activePreview =
    PREVIEW_CASES.find((item) => item.id === activePreviewId) ?? PREVIEW_CASES[0];

  const handleSelectFocus = (focus: AnalysisFocus) => {
    setLocalFocus(focus);
    onSelectFocus?.(focus);
  };

  const handlePickStarter = (starter: StarterPrompt) => {
    handleSelectFocus(starter.focus);
    onPromptChange(starter.prompt);
    setFocusSignal((prev) => prev + 1);
  };

  return (
    <div className="min-h-screen w-full bg-white text-zinc-900 font-sans antialiased flex flex-col">
      {/* Top Navigation Bar */}
      <header className="h-14 border-b border-zinc-200/80 bg-white/90 backdrop-blur-sm sticky top-0 z-20 px-4 sm:px-8 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-7 w-7 rounded-lg bg-zinc-900 text-white flex items-center justify-center shadow-2xs">
            <Icon name="terminal" size={14} />
          </div>
          <span className="text-sm font-semibold tracking-tight font-mono text-zinc-900">
            DevMate AI
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            icon="sliders"
            onClick={onOpenSettings}
            aria-label="Pengaturan Analisis"
            className="text-xs text-zinc-600"
          >
            <span className="hidden sm:inline">Pengaturan</span>
          </Button>

          <Button
            type="button"
            variant="primary"
            size="sm"
            icon="chevron-right"
            iconPosition="right"
            onClick={onEnterWorkspace}
            className="text-xs"
          >
            <span>Masuk ke Workspace</span>
          </Button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {/* Hero + Direct Composer Section */}
        <section className="relative overflow-hidden border-b border-zinc-200/70 bg-gradient-to-b from-zinc-50/90 via-white to-white">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(#d4d4d8_1px,transparent_1px)] [background-size:24px_24px] [mask-image:radial-gradient(ellipse_75%_65%_at_50%_15%,#000_35%,transparent_100%)] opacity-55"
          />

          <div className="relative max-w-3xl mx-auto px-4 sm:px-6 pt-10 pb-12 sm:pt-14 sm:pb-16">
            {/* Hero Header */}
            <div className="text-center space-y-3.5 mb-7">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white border border-zinc-200/90 shadow-2xs text-[11px] font-mono tracking-wide text-zinc-600">
                <span>AI CODING ASSISTANT</span>
              </div>

              <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-zinc-950 leading-[1.18]">
                Pecahkan bug &amp; review kode lebih terarah.
              </h1>

              <p className="text-xs sm:text-[15px] text-zinc-600 leading-relaxed max-w-xl mx-auto">
                Analisis error, review kode, dan temukan solusi teknis secara terstruktur —
                langsung dari browser tanpa perlu login.
              </p>
            </div>

            {/* Interactive Focus Selector */}
            <div className="mb-3 space-y-1.5">
              <div
                role="radiogroup"
                aria-label="Pilih fokus analisis"
                className="flex flex-wrap items-center justify-center gap-1.5"
              >
                {FOCUS_OPTIONS.map((option) => {
                  const isSelected = activeFocus === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => handleSelectFocus(option.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-all cursor-pointer ${
                        isSelected
                          ? "bg-zinc-900 text-white border-zinc-900 shadow-2xs"
                          : "bg-white text-zinc-600 border-zinc-200/90 hover:border-zinc-300 hover:text-zinc-900 hover:bg-zinc-50"
                      }`}
                    >
                      <Icon
                        name={option.icon}
                        size={13}
                        className={isSelected ? "text-zinc-200" : "text-zinc-400"}
                      />
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>

              {activeFocusMeta ? (
                <p className="text-center text-[11px] text-zinc-500">
                  {activeFocusMeta.hint}
                </p>
              ) : null}
            </div>

            {/* Quick-Start Composer */}
            <div aria-label="Mulai Cepat">
              <ChatComposer
                prompt={prompt}
                onPromptChange={onPromptChange}
                onSubmit={onSubmitPrompt}
                onOpenSettings={onOpenSettings}
                isLoading={isLoading}
                wrapperClassName="w-full select-none"
                focusSignal={focusSignal}
                {...(selectedProvider ? { selectedProvider } : {})}
                {...(onProviderChange ? { onProviderChange } : {})}
                {...(providerAvailability ? { providerAvailability } : {})}
              />
            </div>

            {/* 1-Click Starter Prompts + Sample Case Link */}
            <div className="mt-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                <span className="text-[11px] font-medium text-zinc-500">
                  Atau klik salah satu contoh untuk langsung mengisi komposer:
                </span>
                <button
                  type="button"
                  onClick={onOpenSampleCase}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-700 hover:text-zinc-950 transition-colors cursor-pointer"
                >
                  <span>Lihat Contoh Analisis</span>
                  <Icon name="chevron-right" size={12} />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {STARTER_PROMPTS.map((starter) => (
                  <button
                    key={starter.id}
                    type="button"
                    onClick={() => handlePickStarter(starter)}
                    className="group flex items-start gap-2.5 p-3 rounded-xl border border-zinc-200/85 bg-white/90 hover:border-zinc-300 hover:bg-zinc-50/90 hover:shadow-2xs transition-all text-left cursor-pointer"
                  >
                    <div className="mt-0.5 p-1.5 rounded-lg bg-zinc-100 text-zinc-600 group-hover:bg-zinc-900 group-hover:text-white transition-colors shrink-0">
                      <Icon name={starter.icon} size={13} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-zinc-900 truncate">
                        {starter.title}
                      </span>
                      <span className="block text-[11px] text-zinc-500 mt-0.5 line-clamp-1">
                        {starter.summary}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Below-the-Fold Content */}
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-12">
          {/* Interactive Diagnostic Preview */}
          {activePreview ? (
            <section aria-label="Contoh Output Analisis" className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div className="space-y-1">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                    Pratinjau Jawaban
                  </span>
                  <h2 className="text-base sm:text-lg font-semibold tracking-tight text-zinc-900">
                    Hasil analisis ringkas, terstruktur, dan langsung bisa diterapkan
                  </h2>
                </div>

                {/* Preview Tabs */}
                <div
                  role="tablist"
                  aria-label="Pilih contoh output"
                  className="inline-flex items-center p-1 rounded-lg bg-zinc-100 border border-zinc-200/80 self-start sm:self-auto"
                >
                  {PREVIEW_CASES.map((item) => {
                    const isActive = item.id === activePreview.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => setActivePreviewId(item.id)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all cursor-pointer ${
                          isActive
                            ? "bg-white text-zinc-900 shadow-2xs"
                            : "text-zinc-500 hover:text-zinc-800"
                        }`}
                      >
                        {item.tabLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-zinc-200/90 bg-zinc-950 text-zinc-100 shadow-sm overflow-hidden">
                {/* Window Header */}
                <div className="px-4 py-2.5 bg-zinc-900/95 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex items-center gap-1.5" aria-hidden="true">
                      <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
                      <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
                      <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
                    </div>
                    <span className="text-[11px] font-mono text-zinc-400 truncate">
                      {activePreview.fileContext}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={onOpenSampleCase}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
                  >
                    <span>Buka contoh lengkap</span>
                    <Icon name="chevron-right" size={12} />
                  </button>
                </div>

                {/* Window Body */}
                <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  <div className="lg:col-span-5 space-y-3.5">
                    <div
                      className={`border rounded-lg px-3 py-2 font-mono text-[11px] leading-relaxed ${
                        BADGE_TONE_CLASSES[activePreview.badgeTone]
                      }`}
                    >
                      {activePreview.badgeText}
                    </div>

                    <div className="space-y-1.5">
                      <h3 className="text-xs font-semibold text-white">
                        {activePreview.summaryTitle}
                      </h3>
                      <p className="text-xs text-zinc-300 leading-relaxed">
                        {activePreview.summaryText}
                      </p>
                    </div>

                    <ul className="space-y-1.5 pt-0.5">
                      {activePreview.highlights.map((point) => (
                        <li
                          key={point}
                          className="flex items-start gap-2 text-xs text-zinc-400 leading-relaxed"
                        >
                          <Icon
                            name="check"
                            size={13}
                            className="text-emerald-400 shrink-0 mt-0.5"
                          />
                          <span>{point}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="lg:col-span-7">
                    <pre className="p-3.5 sm:p-4 rounded-lg bg-zinc-900/85 border border-zinc-800/90 text-emerald-300 overflow-x-auto font-mono text-[11px] sm:text-xs leading-relaxed">
                      <code>{activePreview.code}</code>
                    </pre>
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {/* Capabilities Strip */}
          <section aria-label="Kapabilitas Utama" className="space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-200/80 pb-2.5">
              <h2 className="text-xs font-mono uppercase tracking-wider text-zinc-500">
                Kenapa DevMate AI
              </h2>
              <span className="text-[11px] text-zinc-400">
                Fokus untuk alur kerja developer
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {CAPABILITIES.map((item) => (
                <div
                  key={item.title}
                  className="p-4 rounded-xl border border-zinc-200/85 bg-zinc-50/45 hover:bg-zinc-50 hover:border-zinc-300/90 transition-colors space-y-2.5"
                >
                  <div className="h-8 w-8 rounded-lg bg-white border border-zinc-200/90 text-zinc-700 flex items-center justify-center shadow-2xs">
                    <Icon name={item.icon} size={15} />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-xs font-semibold text-zinc-900">
                      {item.title}
                    </h3>
                    <p className="text-xs text-zinc-600 leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-zinc-200/80 bg-zinc-50/40 py-5 px-4 sm:px-6 text-center text-[11px] text-zinc-400">
        <a
          href="https://arsndirio.my.id"
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono hover:text-zinc-700 transition-colors"
        >
          © arsndirio.my.id
        </a>
      </footer>
    </div>
  );
}
