"use client";

/**
 * src/components/chat/ChatComposer.tsx
 * Kolom input pertanyaan bersih dengan textarea yang nyaman,
 * kontrol sisipkan kode, pembuka modal pengaturan, dan tombol kirim presisi.
 */

import { useEffect, useRef } from "react";
import { Icon } from "@/components/ui/Icon";
import { Button } from "@/components/ui/Button";
import { ModelSelector } from "@/components/chat/ModelSelector";
import type { AIProviderId, ProviderAvailabilityMap } from "@/types/chat";

export interface ChatComposerProps {
  prompt: string;
  onPromptChange: (value: string) => void;
  onSubmit: (prompt: string) => void;
  onOpenSettings: () => void;
  isLoading?: boolean;
  selectedProvider?: AIProviderId;
  onProviderChange?: (provider: AIProviderId) => void;
  providerAvailability?: ProviderAvailabilityMap;
  wrapperClassName?: string;
  focusSignal?: number;
}

export function ChatComposer({
  prompt,
  onPromptChange,
  onSubmit,
  onOpenSettings,
  isLoading = false,
  selectedProvider = "gemini",
  onProviderChange,
  providerAvailability = { gemini: true, groq: true },
  wrapperClassName = "w-full max-w-3xl mx-auto px-4 pb-4 select-none",
  focusSignal = 0,
}: ChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [prompt]);

  useEffect(() => {
    if (focusSignal <= 0) return;
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, [focusSignal]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (prompt.trim() && !isLoading) {
        onSubmit(prompt);
      }
    }
  };

  const handleInsertCodeSnippet = () => {
    const codeTemplate = `\n\`\`\`typescript\n// Tempelkan kode atau error trace di sini\n\n\`\`\`\n`;
    onPromptChange(prompt + codeTemplate);
    setTimeout(() => {
      textareaRef.current?.focus();
    }, 50);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (prompt.trim() && !isLoading) {
      onSubmit(prompt);
    }
  };

  return (
    <div className={wrapperClassName}>
      <div className="flex flex-col bg-white border border-zinc-200/95 rounded-xl shadow-xs hover:border-zinc-300 focus-within:border-zinc-400 focus-within:ring-2 focus-within:ring-zinc-900/5 focus-within:shadow-sm transition-all p-3">
        <form onSubmit={handleSubmit} className="flex flex-col">
          <textarea
            ref={textareaRef}
            value={prompt}
            onChange={(e) => onPromptChange(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder="Tanyakan error atau tempelkan potongan kode di sini... (Enter kirim, Shift+Enter baris baru)"
            className="w-full resize-none border-0 bg-transparent text-[13px] sm:text-sm text-zinc-900 placeholder:text-zinc-400 outline-none focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 leading-relaxed min-h-[52px] max-h-[200px] overflow-y-auto"
          />

          {/* Bottom toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 mt-1 border-t border-zinc-100">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {onProviderChange ? (
                <ModelSelector
                  value={selectedProvider}
                  onChange={onProviderChange}
                  availability={providerAvailability}
                  disabled={isLoading}
                />
              ) : null}

              <button
                type="button"
                onClick={handleInsertCodeSnippet}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100/90 transition-colors cursor-pointer"
                title="Sisipkan format blok kode markdown"
              >
                <Icon name="code" size={13} className="text-zinc-500" />
                <span className="text-[11px] font-medium">Sisipkan Kode</span>
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100/90 transition-colors cursor-pointer"
                title="Buka pengaturan parameter analisis"
              >
                <Icon name="sliders" size={13} className="text-zinc-500" />
                <span className="text-[11px] font-medium">Pengaturan</span>
              </button>
            </div>

            <div className="flex items-center gap-2.5">
              {prompt.length >= 500 ? (
                <span className="text-[10px] font-mono text-zinc-400 tabular-nums">
                  {prompt.length.toLocaleString("id-ID")} karakter
                </span>
              ) : null}
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={!prompt.trim() || isLoading}
                isLoading={isLoading}
                icon="arrow-up"
                className="rounded-lg px-3.5 py-1.5 cursor-pointer"
                title="Kirim pesan"
              >
                <span>Kirim</span>
              </Button>
            </div>
          </div>
        </form>
      </div>

      <p className="text-[11px] text-zinc-400 text-center mt-2">
        Jangan masukkan secret atau kredensial rahasia.
      </p>
    </div>
  );
}
