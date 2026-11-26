/**
 * scripts/benchmark/env.ts
 * Pemuatan file konfigurasi `.env.local` (dan `.env`) berbasis root proyek secara eksplisit
 * untuk CLI benchmark DevMate AI serta pemeriksaan ketersediaan API key provider
 * tanpa pernah mencetak atau membocorkan nilai secret.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as nodeUtil from "node:util";
import { isModelSupportedByProvider } from "@/lib/ai/model-catalog";
import { getGeminiConfig } from "@/lib/gemini/client";
import { getGroqConfig } from "@/lib/groq/client";
import type { AIProviderId } from "@/types/chat";
import { BENCHMARK_PINNED_TARGETS } from "./config";
import type { PinnedModelTarget } from "./types";

const ENV_MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * Root absolut repository DevMate AI diturunkan dari lokasi modul (`scripts/benchmark/env.ts`),
 * sehingga tidak bergantung pada `process.cwd()`.
 */
export const BENCHMARK_PROJECT_ROOT = path.resolve(ENV_MODULE_DIR, "..", "..");

const ENV_FILES_PRIORITY: ReadonlyArray<string> = [".env.local", ".env"] as const;

const PLACEHOLDER_API_KEYS = new Set<string>([
  "your-gemini-api-key-here",
  "your-groq-api-key-here",
  "your_groq_api_key_here",
  "your-api-key-here",
  "your_api_key_here",
  "insert-api-key-here",
  "changeme",
]);

export type ProviderApiKeyEnvVar = "GEMINI_API_KEY" | "GROQ_API_KEY";

export interface BenchmarkEnvLoadOptions {
  readonly projectRoot?: string | undefined;
  readonly env?: NodeJS.Dict<string> | undefined;
}

export interface BenchmarkEnvLoadResult {
  readonly projectRoot: string;
  readonly envLocalPath: string;
  readonly envLocalExists: boolean;
  readonly loadedFiles: ReadonlyArray<string>;
}

export interface ProviderCredentialStatus {
  readonly provider: AIProviderId;
  readonly modelId: string;
  readonly envVarName: ProviderApiKeyEnvVar;
  readonly available: boolean;
  readonly statusLabel: "tersedia" | "tidak tersedia";
}

export interface BenchmarkEnvironmentStatus {
  readonly projectRoot: string;
  readonly envLocalPath: string;
  readonly envLocalExists: boolean;
  readonly loadedFiles: ReadonlyArray<string>;
  readonly providers: ReadonlyArray<ProviderCredentialStatus>;
  readonly allRequiredAvailable: boolean;
  readonly missingEnvVars: ReadonlyArray<ProviderApiKeyEnvVar>;
}

export class BenchmarkEnvironmentError extends Error {
  public readonly code = "BENCHMARK_ENV_CONFIG_ERROR" as const;
  public readonly missingEnvVars: ReadonlyArray<ProviderApiKeyEnvVar>;

  constructor(message: string, missingEnvVars: ReadonlyArray<ProviderApiKeyEnvVar>) {
    super(message);
    this.name = "BenchmarkEnvironmentError";
    this.missingEnvVars = missingEnvVars;
  }
}

/**
 * Fallback parser `.env` ringan untuk Node `<20.12` saat `util.parseEnv` belum tersedia.
 */
function parseEnvLinesFallback(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = content.replace(/\r\n?/g, "\n").split("\n");

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const withoutExport = trimmed.startsWith("export ")
      ? trimmed.slice("export ".length).trimStart()
      : trimmed;
    const eqIndex = withoutExport.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = withoutExport.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) {
      continue;
    }

    let value = withoutExport.slice(eqIndex + 1).trim();
    if (value.length >= 2) {
      const first = value[0];
      const last = value[value.length - 1];
      if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
        value = value.slice(1, -1);
        if (first === '"') {
          value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
        }
        result[key] = value;
        continue;
      }
    }

    const hashIndex = value.search(/\s+#/);
    if (hashIndex !== -1) {
      value = value.slice(0, hashIndex).trimEnd();
    }
    result[key] = value;
  }

  return result;
}

/**
 * Mem-parse isi file `.env*` tanpa pernah membocorkan isi mentah ke error message.
 */
function parseEnvFileSafe(rawContent: string, fileName: string): Record<string, string> {
  const withoutBom = rawContent.replace(/^\uFEFF/, "");

  try {
    const utilParseEnv = (nodeUtil as { parseEnv?: (input: string) => NodeJS.Dict<string> })
      .parseEnv;
    const parsedDict =
      typeof utilParseEnv === "function"
        ? utilParseEnv(withoutBom)
        : parseEnvLinesFallback(withoutBom);

    const normalized: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsedDict)) {
      if (typeof value === "string") {
        normalized[key] = value;
      }
    }
    return normalized;
  } catch {
    // Jangan sertakan error.message mentah karena parser env dapat mengutip baris berisi API key
    throw new Error(
      `Gagal mem-parse file konfigurasi '${fileName}'. Pastikan setiap baris mengikuti format KEY=VALUE yang valid.`
    );
  }
}

/**
 * Mengembalikan path absolut `.env.local` berdasarkan root proyek.
 */
export function resolveProjectEnvLocalPath(projectRoot: string = BENCHMARK_PROJECT_ROOT): string {
  return path.resolve(projectRoot, ".env.local");
}

/**
 * Memuat variabel dari `.env.local` dan `.env` pada root proyek secara eksplisit sebelum provider diinisialisasi.
 * Nilai non-kosong yang sudah ada di environment shell tetap memiliki prioritas tertinggi (setara Next.js),
 * dan `.env.local` memprioritaskan nilainya di atas `.env`.
 */
export function loadBenchmarkEnv(options: BenchmarkEnvLoadOptions = {}): BenchmarkEnvLoadResult {
  const projectRoot = path.resolve(options.projectRoot ?? BENCHMARK_PROJECT_ROOT);
  const envLocalPath = resolveProjectEnvLocalPath(projectRoot);
  const targetEnv = options.env ?? process.env;

  const preExistingShellKeys = new Set<string>();
  for (const [key, val] of Object.entries(targetEnv)) {
    if (typeof val === "string" && val.length > 0) {
      preExistingShellKeys.add(key);
    }
  }

  const assignedFromEnvFiles = new Set<string>();
  const loadedFiles: string[] = [];

  for (const fileName of ENV_FILES_PRIORITY) {
    const candidatePath = path.join(projectRoot, fileName);
    if (!existsSync(candidatePath)) {
      continue;
    }

    let isRegularFile: boolean;
    try {
      const stats = statSync(candidatePath);
      isRegularFile = stats.isFile() || stats.isFIFO();
    } catch {
      throw new Error(
        `Tidak dapat mengakses file konfigurasi '${fileName}' di direktori root proyek.`
      );
    }

    if (!isRegularFile) {
      continue;
    }

    let rawContent: string;
    try {
      rawContent = readFileSync(candidatePath, "utf8");
    } catch {
      throw new Error(
        `Gagal membaca file konfigurasi '${fileName}' di direktori root proyek.`
      );
    }

    const parsed = parseEnvFileSafe(rawContent, fileName);
    loadedFiles.push(fileName);

    for (const [key, value] of Object.entries(parsed)) {
      if (preExistingShellKeys.has(key) || assignedFromEnvFiles.has(key)) {
        continue;
      }
      targetEnv[key] = value;
      assignedFromEnvFiles.add(key);
    }
  }

  return {
    projectRoot,
    envLocalPath,
    envLocalExists: existsSync(envLocalPath),
    loadedFiles,
  };
}

/**
 * Memastikan `.env.local` dimuat otomatis pada eksekusi Node non-Vitest.
 */
export function ensureBenchmarkEnvLoaded(
  options: BenchmarkEnvLoadOptions = {}
): BenchmarkEnvLoadResult {
  return loadBenchmarkEnv(options);
}

function getProviderEnvVarName(provider: AIProviderId): ProviderApiKeyEnvVar {
  return provider === "gemini" ? "GEMINI_API_KEY" : "GROQ_API_KEY";
}

function checkTargetAvailability(
  target: PinnedModelTarget,
  targetEnv: NodeJS.Dict<string>
): boolean {
  if (targetEnv === process.env) {
    try {
      if (target.provider === "gemini") {
        getGeminiConfig(target.modelId);
        return true;
      }
      getGroqConfig(target.modelId);
      return true;
    } catch {
      return false;
    }
  }

  if (!isModelSupportedByProvider(target.provider, target.modelId)) {
    return false;
  }

  const envVarName = getProviderEnvVarName(target.provider);
  const rawKey = targetEnv[envVarName]?.trim();
  if (!rawKey || PLACEHOLDER_API_KEYS.has(rawKey.toLowerCase())) {
    return false;
  }

  return true;
}

/**
 * Memeriksa status ketersediaan API key setiap provider target tanpa mengembalikan nilai rahasia apapun.
 */
export function getBenchmarkEnvironmentStatus(options: {
  readonly targets?: ReadonlyArray<PinnedModelTarget> | undefined;
  readonly projectRoot?: string | undefined;
  readonly env?: NodeJS.Dict<string> | undefined;
  readonly preloadedEnvResult?: BenchmarkEnvLoadResult | undefined;
} = {}): BenchmarkEnvironmentStatus {
  const targets = options.targets ?? BENCHMARK_PINNED_TARGETS;
  const projectRoot = path.resolve(
    options.preloadedEnvResult?.projectRoot ?? options.projectRoot ?? BENCHMARK_PROJECT_ROOT
  );
  const envLocalPath =
    options.preloadedEnvResult?.envLocalPath ?? resolveProjectEnvLocalPath(projectRoot);
  const envLocalExists =
    options.preloadedEnvResult?.envLocalExists ?? existsSync(envLocalPath);
  const loadedFiles = options.preloadedEnvResult?.loadedFiles ?? [];
  const targetEnv = options.env ?? process.env;

  const providers: ProviderCredentialStatus[] = targets.map((target) => {
    const available = checkTargetAvailability(target, targetEnv);
    return {
      provider: target.provider,
      modelId: target.modelId,
      envVarName: getProviderEnvVarName(target.provider),
      available,
      statusLabel: available ? "tersedia" : "tidak tersedia",
    };
  });

  const missingEnvVars = providers
    .filter((item) => !item.available)
    .map((item) => item.envVarName);

  return {
    projectRoot,
    envLocalPath,
    envLocalExists,
    loadedFiles,
    providers,
    allRequiredAvailable: missingEnvVars.length === 0,
    missingEnvVars,
  };
}

/**
 * Membentuk baris ringkasan status konfigurasi provider untuk terminal tanpa membocorkan nilai key.
 */
export function formatEnvironmentStatusLines(
  status: BenchmarkEnvironmentStatus
): ReadonlyArray<string> {
  const lines: string[] = [
    "=== STATUS KONFIGURASI PROVIDER ===",
    `Root proyek        : ${status.projectRoot}`,
    `File .env.local    : ${status.envLocalExists ? `ditemukan (${status.envLocalPath})` : `tidak ditemukan (${status.envLocalPath})`}`,
    `Env dimuat         : ${status.loadedFiles.length > 0 ? status.loadedFiles.join(", ") : "menggunakan environment shell aktif"}`,
  ];

  for (const item of status.providers) {
    lines.push(
      `- ${item.provider.padEnd(6, " ")} (${item.modelId}) [${item.envVarName}] : ${item.statusLabel}`
    );
  }

  lines.push("===================================");
  return lines;
}

/**
 * Memastikan seluruh API key provider tersedia sebelum eksekusi benchmark live dijalankan.
 * Melempar error yang jelas dan bebas secret jika ada konfigurasi yang belum terisi.
 */
export function assertLiveEnvironmentReady(options: {
  readonly targets?: ReadonlyArray<PinnedModelTarget> | undefined;
  readonly projectRoot?: string | undefined;
  readonly env?: NodeJS.Dict<string> | undefined;
} = {}): BenchmarkEnvironmentStatus {
  const status = getBenchmarkEnvironmentStatus(options);
  if (status.allRequiredAvailable) {
    return status;
  }

  const missingSummary = status.providers
    .filter((item) => !item.available)
    .map((item) => `${item.provider} (${item.envVarName}: ${item.statusLabel})`)
    .join(", ");

  throw new BenchmarkEnvironmentError(
    `Konfigurasi API key live benchmark belum lengkap: ${missingSummary}. Pastikan variabel tersebut terisi dengan key aktif pada ${status.envLocalPath} (bukan nilai placeholder) atau environment shell.`,
    status.missingEnvVars
  );
}
