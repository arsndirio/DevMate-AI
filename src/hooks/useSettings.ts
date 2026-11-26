"use client";

/**
 * src/hooks/useSettings.ts
 * Custom hook untuk mengelola pengaturan analisis pengguna dengan persistensi localStorage.
 */

import { useState, useEffect, useCallback } from "react";
import type { AnalysisSettings } from "@/types/chat";
import {
  DEFAULT_ANALYSIS_SETTINGS,
  loadSettings,
  saveSettings,
  resetStoredSettings,
} from "@/lib/storage/settings";

export interface UseSettingsReturn {
  settings: AnalysisSettings;
  isSettingsHydrated: boolean;
  updateSettings: (newSettings: AnalysisSettings) => void;
  resetSettings: () => void;
}

export function useSettings(): UseSettingsReturn {
  const [settings, setSettings] = useState<AnalysisSettings>(DEFAULT_ANALYSIS_SETTINGS);
  const [isSettingsHydrated, setIsSettingsHydrated] = useState(false);

  useEffect(() => {
    const stored = loadSettings();
    setSettings(stored);
    setIsSettingsHydrated(true);
  }, []);

  const updateSettings = useCallback((newSettings: AnalysisSettings) => {
    setSettings(newSettings);
    saveSettings(newSettings);
  }, []);

  const resetSettings = useCallback(() => {
    const defaults = resetStoredSettings();
    setSettings(defaults);
  }, []);

  return {
    settings,
    isSettingsHydrated,
    updateSettings,
    resetSettings,
  };
}

