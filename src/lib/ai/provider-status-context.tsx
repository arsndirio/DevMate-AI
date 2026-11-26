"use client";

/**
 * src/lib/ai/provider-status-context.tsx
 * React Context untuk menyuplai status ketersediaan provider AI (apakah API key telah dikonfigurasi di server)
 * dari Server Component (`layout.tsx`) ke Client Components tanpa mengekspos nilai API key.
 */

import { createContext, useContext } from "react";
import type { ProviderAvailabilityMap } from "@/types/chat";

const DEFAULT_AVAILABILITY: ProviderAvailabilityMap = {
  gemini: true,
  groq: true,
};

const AIProviderStatusContext = createContext<ProviderAvailabilityMap>(DEFAULT_AVAILABILITY);

export interface AIProviderStatusProviderProps {
  initialAvailability: ProviderAvailabilityMap;
  children: React.ReactNode;
}

export function AIProviderStatusProvider({
  initialAvailability,
  children,
}: AIProviderStatusProviderProps) {
  return (
    <AIProviderStatusContext.Provider value={initialAvailability}>
      {children}
    </AIProviderStatusContext.Provider>
  );
}

export function useProviderAvailability(): ProviderAvailabilityMap {
  return useContext(AIProviderStatusContext);
}

