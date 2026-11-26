"use client";

/**
 * src/components/chat/ModelSelector.tsx
 * Pemilih model AI sederhana (select native) yang menampilkan nama model beserta providernya.
 * Provider yang belum dikonfigurasi di server ditandai tidak tersedia dan tidak dapat dipilih.
 */

import { AI_MODEL_CATALOG } from "@/lib/ai/model-catalog";
import type { AIProviderId, ProviderAvailabilityMap } from "@/types/chat";

export interface ModelSelectorProps {
  value: AIProviderId;
  onChange: (provider: AIProviderId) => void;
  availability: ProviderAvailabilityMap;
  disabled?: boolean;
}

export function ModelSelector({
  value,
  onChange,
  availability,
  disabled = false,
}: ModelSelectorProps) {
  return (
    <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500 min-w-0">
      <span className="sr-only sm:not-sr-only shrink-0">Model:</span>
      <select
        aria-label="Pilih model AI"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as AIProviderId)}
        className="max-w-[160px] sm:max-w-[200px] truncate rounded-md border border-zinc-200 bg-zinc-50/80 hover:bg-white hover:border-zinc-300 px-2 py-1 text-[11px] font-medium text-zinc-700 outline-none focus:outline-none focus-visible:outline-none focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/5 disabled:opacity-60 transition-colors cursor-pointer"
      >
        {AI_MODEL_CATALOG.map((option) => {
          const isAvailable = availability[option.provider];
          return (
            <option key={option.id} value={option.provider} disabled={!isAvailable}>
              {option.label}
              {isAvailable ? "" : " (belum dikonfigurasi)"}
            </option>
          );
        })}
      </select>
    </label>
  );
}

