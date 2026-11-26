/**
 * src/lib/storage/settings.ts
 * Abstraksi penyimpanan pengaturan analisis pengguna di localStorage browser.
 * Menggunakan validasi Zod agar selalu mengembalikan konfigurasi AnalysisSettings yang valid.
 */

import type { AnalysisSettings } from "@/types/chat";
import { AnalysisSettingsInputSchema } from "@/validations/chat";

export const SETTINGS_STORAGE_KEY = "devmate_analysis_settings_v1";

export const DEFAULT_ANALYSIS_SETTINGS: AnalysisSettings = {
  responseLanguage: "id",
  experienceLevel: "intermediate",
  programmingLanguage: "auto",
  analysisFocus: "error",
  detailLevel: "balanced",
};

function isBrowserStorageAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

/**
 * Membaca pengaturan analisis dari localStorage.
 * Jika belum tersimpan atau tidak valid, mengembalikan DEFAULT_ANALYSIS_SETTINGS.
 */
export function loadSettings(): AnalysisSettings {
  if (!isBrowserStorageAvailable()) {
    return DEFAULT_ANALYSIS_SETTINGS;
  }

  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_ANALYSIS_SETTINGS;
    }

    const parsed: unknown = JSON.parse(raw);
    const validation = AnalysisSettingsInputSchema.safeParse(parsed);

    if (!validation.success) {
      return DEFAULT_ANALYSIS_SETTINGS;
    }

    return validation.data;
  } catch {
    return DEFAULT_ANALYSIS_SETTINGS;
  }
}

/**
 * Menyimpan pengaturan analisis ke localStorage setelah divalidasi dengan Zod.
 */
export function saveSettings(settings: AnalysisSettings): boolean {
  if (!isBrowserStorageAvailable()) {
    return false;
  }

  const validation = AnalysisSettingsInputSchema.safeParse(settings);
  if (!validation.success) {
    return false;
  }

  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(validation.data));
    return true;
  } catch {
    return false;
  }
}

/**
 * Menghapus pengaturan analisis dari localStorage dan mengembalikan nilai default.
 */
export function resetStoredSettings(): AnalysisSettings {
  if (isBrowserStorageAvailable()) {
    try {
      window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
    } catch {
      // Abaikan jika akses storage diblokir
    }
  }
  return DEFAULT_ANALYSIS_SETTINGS;
}

