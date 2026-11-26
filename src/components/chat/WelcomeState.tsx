"use client";

/**
 * src/components/chat/WelcomeState.tsx
 * Tampilan pembuka yang tenang, fungsional, dan bebas dari ornamen marketing.
 */

import type { SuggestionCard, AnalysisSettings } from "@/types/chat";
import { SUGGESTION_CARDS } from "@/lib/data/sampleConversations";
import { Icon } from "@/components/ui/Icon";

export interface WelcomeStateProps {
  onSelectSuggestion: (suggestion: SuggestionCard) => void;
  settings?: AnalysisSettings;
  onOpenSettings?: () => void;
}

const FOCUS_LABELS: Record<AnalysisSettings["analysisFocus"], string> = {
  error: "Diagnosa Error",
  review: "Code Review",
  optimize: "Optimasi Performa",
  refactor: "Refactoring",
};

const LEVEL_LABELS: Record<AnalysisSettings["experienceLevel"], string> = {
  beginner: "Pemula",
  intermediate: "Menengah",
  senior: "Senior",
};

export function WelcomeState({
  onSelectSuggestion,
  settings,
  onOpenSettings,
}: WelcomeStateProps) {
  return (
    <div className="flex flex-col items-center justify-center max-w-2xl mx-auto py-12 sm:py-16 px-4 text-center select-none">
      {/* Title & Description */}
      <div className="mb-7 space-y-2.5">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-zinc-100 border border-zinc-200/80 text-[11px] font-mono text-zinc-600">
          <Icon name="terminal" size={12} />
          <span>Ruang Kerja Analisis Kode</span>
        </div>

        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-900">
          Apa yang ingin Anda analisis hari ini?
        </h1>
        <p className="text-xs sm:text-sm text-zinc-500 leading-relaxed max-w-md mx-auto">
          Tempelkan potongan kode, pesan error, atau pilih salah satu skenario di bawah untuk
          memulai percakapan baru.
        </p>

        {settings && onOpenSettings ? (
          <div className="pt-1">
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md border border-zinc-200 bg-white hover:bg-zinc-50 text-[11px] text-zinc-600 transition-colors cursor-pointer"
              title="Ubah preferensi analisis"
            >
              <Icon name="sliders" size={12} className="text-zinc-400" />
              <span>Fokus: <strong>{FOCUS_LABELS[settings.analysisFocus]}</strong></span>
              <span className="text-zinc-300">•</span>
              <span>Level: <strong>{LEVEL_LABELS[settings.experienceLevel]}</strong></span>
              <span className="text-zinc-300">•</span>
              <span>Bahasa: <strong>{settings.responseLanguage.toUpperCase()}</strong></span>
            </button>
          </div>
        ) : null}
      </div>

      {/* Suggested Actions Grid */}
      <div className="w-full text-left">
        <p className="text-[11px] font-medium text-zinc-400 mb-2.5 px-0.5">
          Mulai Cepat & Studi Kasus
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {SUGGESTION_CARDS.map((card) => (
            <button
              key={card.id}
              onClick={() => onSelectSuggestion(card)}
              type="button"
              className="group flex flex-col justify-between p-4 rounded-xl border border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50/70 hover:shadow-xs transition-all text-left cursor-pointer"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 bg-zinc-100/90 px-2 py-0.5 rounded-md">
                    {FOCUS_LABELS[card.category]}
                  </span>
                  <Icon
                    name="arrow-up"
                    size={12}
                    className="text-zinc-300 rotate-45 group-hover:text-zinc-600 transition-colors"
                  />
                </div>
                <span className="text-xs font-semibold text-zinc-900 block">{card.title}</span>
                <span className="text-[11px] text-zinc-500 mt-1 line-clamp-2 leading-relaxed block">
                  {card.description}
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>

      <p className="text-[11px] text-zinc-400 mt-7">
        Pilih salah satu kartu di atas atau ketik pertanyaan teknis pada komposer di bawah.
      </p>
    </div>
  );
}
