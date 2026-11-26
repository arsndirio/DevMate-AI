/**
 * scripts/benchmark/run.ts
 * Entrypoint CLI benchmark DevMate AI (validate, dry-run, pilot, full).
 * Mode pilot dan full menampilkan estimasi request sebelum eksekusi
 * dan tidak memanggil API eksternal secara otomatis.
 */

import path from "node:path";
import {
  BENCHMARK_CONFIG,
  BENCHMARK_PINNED_TARGETS,
  DEFAULT_PILOT_CASE_IDS,
  RECOMMENDED_LIVE_PROVIDER_COOLDOWN_MS,
  validateBenchmarkConfig,
} from "./config";
import { BENCHMARK_CASES, validateBenchmarkCases } from "./cases";
import {
  formatEnvironmentStatusLines,
  getBenchmarkEnvironmentStatus,
  loadBenchmarkEnv,
  type BenchmarkEnvLoadResult,
} from "./env";
import {
  DEFAULT_RESULTS_DIR,
  exportBenchmarkReportToDisk,
  sanitizeBenchmarkText,
} from "./exporter";
import { LIVE_EXTERNAL_CONFIRMATION_TOKEN, runBenchmark } from "./runner";
import type {
  BenchmarkMode,
  BenchmarkRequestEstimate,
  BenchmarkRunReport,
  ProviderCooldownMap,
} from "./types";

export interface ParsedCliArgs {
  readonly mode: BenchmarkMode;
  readonly caseIds?: ReadonlyArray<string> | undefined;
  readonly trials?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly interRequestDelayMs?: number | undefined;
  readonly maxRetries?: number | undefined;
  readonly maxRetryWaitMs?: number | undefined;
  readonly geminiCooldownMs?: number | undefined;
  readonly groqCooldownMs?: number | undefined;
  readonly useMock: boolean;
  readonly includeAllCases: boolean;
  readonly noSave: boolean;
  readonly outputDir?: string | undefined;
  readonly allowExternalApi: boolean;
  readonly externalExecutionConfirmation?: string | undefined;
  readonly checkEnvOnly: boolean;
}

export interface RunBenchmarkCliOptions {
  readonly projectRoot?: string | undefined;
  readonly env?: NodeJS.Dict<string> | undefined;
  readonly preloadedEnvResult?: BenchmarkEnvLoadResult | undefined;
  readonly skipAutoEnv?: boolean | undefined;
}

function writeLine(line: string = ""): void {
  process.stdout.write(`${line}\n`);
}

function writeErrorLine(line: string): void {
  process.stderr.write(`${line}\n`);
}

/**
 * Mem-parse argumen baris perintah menjadi konfigurasi eksekusi yang tervalidasi.
 */
export function parseBenchmarkCliArgs(argv: ReadonlyArray<string>): ParsedCliArgs {
  const firstPositional = argv.find((arg) => !arg.startsWith("--"));
  const modeCandidate = firstPositional ?? "validate";

  if (
    modeCandidate !== "validate" &&
    modeCandidate !== "dry-run" &&
    modeCandidate !== "pilot" &&
    modeCandidate !== "full"
  ) {
    throw new Error(
      `Mode tidak dikenal: '${modeCandidate}'. Gunakan salah satu dari: validate, dry-run, pilot, full.`
    );
  }

  let caseIds: ReadonlyArray<string> | undefined;
  let trials: number | undefined;
  let timeoutMs: number | undefined;
  let interRequestDelayMs: number | undefined;
  let maxRetries: number | undefined;
  let maxRetryWaitMs: number | undefined;
  let geminiCooldownMs: number | undefined;
  let groqCooldownMs: number | undefined;
  let useMock = modeCandidate === "dry-run";
  let includeAllCases = false;
  let noSave = false;
  let outputDir: string | undefined;
  let allowExternalApi = false;
  let externalExecutionConfirmation: string | undefined;
  let checkEnvOnly = false;

  for (const arg of argv) {
    if (arg === "--mock") {
      useMock = true;
    } else if (arg === "--all") {
      includeAllCases = true;
    } else if (arg === "--no-save") {
      noSave = true;
    } else if (arg === "--execute-live") {
      allowExternalApi = true;
    } else if (arg === "--check-env") {
      checkEnvOnly = true;
    } else if (arg.startsWith("--confirm=")) {
      externalExecutionConfirmation = arg.slice("--confirm=".length).trim();
    } else if (arg.startsWith("--cases=")) {
      const rawList = arg.slice("--cases=".length);
      caseIds = rawList
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id.length > 0);
    } else if (arg.startsWith("--trials=")) {
      const parsedTrials = Number(arg.slice("--trials=".length));
      if (!Number.isInteger(parsedTrials) || parsedTrials < 1 || parsedTrials > 10) {
        throw new Error("Nilai --trials harus berupa bilangan bulat antara 1 hingga 10.");
      }
      trials = parsedTrials;
    } else if (arg.startsWith("--timeout-ms=")) {
      const parsedTimeout = Number(arg.slice("--timeout-ms=".length));
      if (!Number.isInteger(parsedTimeout) || parsedTimeout < 1_000 || parsedTimeout > 120_000) {
        throw new Error(
          "Nilai --timeout-ms harus berupa bilangan bulat antara 1000 hingga 120000 ms."
        );
      }
      timeoutMs = parsedTimeout;
    } else if (arg.startsWith("--delay-ms=")) {
      const parsedDelay = Number(arg.slice("--delay-ms=".length));
      if (!Number.isInteger(parsedDelay) || parsedDelay < 0 || parsedDelay > 60_000) {
        throw new Error("Nilai --delay-ms harus berupa bilangan bulat antara 0 hingga 60000 ms.");
      }
      interRequestDelayMs = parsedDelay;
    } else if (arg.startsWith("--max-retries=")) {
      const parsedRetries = Number(arg.slice("--max-retries=".length));
      if (!Number.isInteger(parsedRetries) || parsedRetries < 0 || parsedRetries > 2) {
        throw new Error("Nilai --max-retries harus berupa bilangan bulat antara 0 hingga 2.");
      }
      maxRetries = parsedRetries;
    } else if (arg.startsWith("--max-retry-wait-ms=")) {
      const parsedWait = Number(arg.slice("--max-retry-wait-ms=".length));
      if (!Number.isInteger(parsedWait) || parsedWait < 0 || parsedWait > 45_000) {
        throw new Error(
          "Nilai --max-retry-wait-ms harus berupa bilangan bulat antara 0 hingga 45000 ms."
        );
      }
      maxRetryWaitMs = parsedWait;
    } else if (arg.startsWith("--gemini-cooldown-ms=")) {
      const parsedCooldown = Number(arg.slice("--gemini-cooldown-ms=".length));
      if (!Number.isInteger(parsedCooldown) || parsedCooldown < 0 || parsedCooldown > 60_000) {
        throw new Error(
          "Nilai --gemini-cooldown-ms harus berupa bilangan bulat antara 0 hingga 60000 ms."
        );
      }
      geminiCooldownMs = parsedCooldown;
    } else if (arg.startsWith("--groq-cooldown-ms=")) {
      const parsedCooldown = Number(arg.slice("--groq-cooldown-ms=".length));
      if (!Number.isInteger(parsedCooldown) || parsedCooldown < 0 || parsedCooldown > 60_000) {
        throw new Error(
          "Nilai --groq-cooldown-ms harus berupa bilangan bulat antara 0 hingga 60000 ms."
        );
      }
      groqCooldownMs = parsedCooldown;
    } else if (arg.startsWith("--out=")) {
      const rawOut = arg.slice("--out=".length).trim();
      if (rawOut) {
        outputDir = path.resolve(rawOut);
      }
    }
  }

  return {
    mode: modeCandidate,
    caseIds,
    trials,
    timeoutMs,
    interRequestDelayMs,
    maxRetries,
    maxRetryWaitMs,
    geminiCooldownMs,
    groqCooldownMs,
    useMock,
    includeAllCases,
    noSave,
    outputDir,
    allowExternalApi,
    externalExecutionConfirmation,
    checkEnvOnly,
  };
}

/**
 * Menampilkan estimasi jumlah request API sebelum eksekusi dijalankan.
 */
export function printEstimateBanner(estimate: BenchmarkRequestEstimate): void {
  writeLine("=== ESTIMASI REQUEST BENCHMARK ===");
  writeLine(`Mode               : ${estimate.mode}`);
  writeLine(`Jumlah kasus       : ${estimate.caseCount}`);
  writeLine(`Percobaan/kasus    : ${estimate.trialsPerCase}`);
  const pinnedModelSummary = BENCHMARK_PINNED_TARGETS.map((target) => target.modelId).join(" & ");
  writeLine(`Model terpin       : ${estimate.modelCount} (${pinnedModelSummary})`);
  writeLine(`Total estimasi req : ${estimate.totalRequests} request`);
  writeLine(
    `Rincian provider   : gemini=${estimate.breakdownPerProvider.gemini}, groq=${estimate.breakdownPerProvider.groq}`
  );
  writeLine("==================================");
}

function printEnvironmentStatusBanner(
  status: ReturnType<typeof getBenchmarkEnvironmentStatus>
): void {
  for (const line of formatEnvironmentStatusLines(status)) {
    writeLine(line);
  }
}

function printReportSummary(report: BenchmarkRunReport): void {
  writeLine("");
  writeLine(`Benchmark ID       : ${report.benchmarkId}`);
  writeLine(`Status simulasi    : ${report.isMock ? "MOCK / SIMULASI LOKAL (bukan hasil API nyata)" : "NON-MOCK"}`);
  writeLine(`Dieksekusi         : ${report.executed ? "YA" : "TIDAK"}`);
  writeLine(
    `Konfigurasi adil   : enableFallback=${String(report.configSnapshot.enableFallback)}, temperature=${report.configSnapshot.temperature}, maxOutputTokens=${report.configSnapshot.maxOutputTokens}, timeoutMs=${report.configSnapshot.timeoutMs}, delayMs=${report.configSnapshot.interRequestDelayMs}, maxRetries=${report.configSnapshot.maxRetries ?? 0}, cooldownMs={gemini:${report.configSnapshot.providerCooldownMs?.gemini ?? 0},groq:${report.configSnapshot.providerCooldownMs?.groq ?? 0}}`
  );

  if (report.blockedReason) {
    writeLine(`Catatan pengaman   : ${report.blockedReason}`);
    return;
  }

  writeLine(`Total percobaan    : ${report.attempts.length}`);
  for (const summary of report.providerSummaries) {
    writeLine(
      `- ${summary.provider} (${summary.requestedModel}): api_sukses=${summary.successCount}/${summary.totalAttempts} (respons_utuh=${summary.completeCount}, parsial_truncated=${summary.truncatedCount}), gagal=${summary.failedCount} (error_truncated=${summary.truncatedErrorCount}), pin_terverifikasi=${summary.verifiedPinCount}, avg_latency=${summary.averageLatencyMs}ms`
    );
    writeLine(
      `  reliabilitas_retry: first_attempt_sukses=${summary.firstAttemptSuccessCount ?? summary.successCount}/${summary.totalAttempts}, post_retry_sukses=${summary.postRetrySuccessCount ?? 0}, total_request_attempts=${summary.totalRequestAttempts ?? summary.totalAttempts}, total_retry_attempts=${summary.totalRetryAttempts ?? 0}`
    );
    writeLine(
      `  evaluasi_terpisah : precheck_otomatis[evaluated=${summary.objectivePrecheckEvaluatedCount}, lulus=${summary.objectivePrecheckPassedCount}, gagal=${summary.objectivePrecheckFailedCount}, tidak_dievaluasi=${summary.objectivePrecheckNotEvaluatedCount}] | manual_review[pending=${summary.manualReviewPendingCount}, pass=${summary.manualReviewPassCount}, needs_revision=${summary.manualReviewNeedsRevisionCount}, fail=${summary.manualReviewFailCount}]`
    );
  }
  writeLine(
    "Catatan evaluasi   : api_sukses, respons_utuh, dan precheck_otomatis lulus BUKAN bukti kualitas semantik maupun manual_review PASS; penilaian akhir wajib melalui review manual rubrik."
  );
}

/**
 * Menjalankan perintah CLI benchmark dan mengembalikan exit code POSIX.
 */
export async function main(
  argv: ReadonlyArray<string>,
  cliOptions: RunBenchmarkCliOptions = {}
): Promise<number> {
  try {
    const parsed = parseBenchmarkCliArgs(argv);

    const shouldLoadEnv =
      !cliOptions.preloadedEnvResult &&
      cliOptions.skipAutoEnv !== true &&
      (cliOptions.projectRoot !== undefined || process.env.VITEST !== "true");

    const envLoadResult = shouldLoadEnv
      ? loadBenchmarkEnv({
          projectRoot: cliOptions.projectRoot,
          env: cliOptions.env,
        })
      : cliOptions.preloadedEnvResult;

    const envStatus = getBenchmarkEnvironmentStatus({
      targets: BENCHMARK_PINNED_TARGETS,
      projectRoot: cliOptions.projectRoot,
      env: cliOptions.env,
      preloadedEnvResult: envLoadResult,
    });

    printEnvironmentStatusBanner(envStatus);

    if (parsed.checkEnvOnly) {
      if (!envStatus.allRequiredAvailable) {
        writeErrorLine(
          `Konfigurasi belum siap: ${envStatus.missingEnvVars.join(", ")} tidak tersedia pada ${envStatus.envLocalPath} maupun environment shell.`
        );
        return 1;
      }
      writeLine("Pemeriksaan konfigurasi BERHASIL: seluruh API key provider tersedia.");
      return 0;
    }

    const resolvedProviderCooldown: Partial<ProviderCooldownMap> | undefined =
      parsed.geminiCooldownMs !== undefined || parsed.groqCooldownMs !== undefined
        ? {
            ...(parsed.geminiCooldownMs !== undefined ? { gemini: parsed.geminiCooldownMs } : {}),
            ...(parsed.groqCooldownMs !== undefined ? { groq: parsed.groqCooldownMs } : {}),
          }
        : parsed.allowExternalApi &&
            !parsed.useMock &&
            parsed.mode !== "dry-run" &&
            parsed.interRequestDelayMs === undefined
          ? RECOMMENDED_LIVE_PROVIDER_COOLDOWN_MS
          : undefined;

    if (parsed.mode === "validate") {
      const configValidation = validateBenchmarkConfig({
        ...BENCHMARK_CONFIG,
        ...(parsed.timeoutMs !== undefined ? { timeoutMs: parsed.timeoutMs } : {}),
        ...(parsed.interRequestDelayMs !== undefined
          ? { interRequestDelayMs: parsed.interRequestDelayMs }
          : {}),
        ...(parsed.maxRetries !== undefined ? { maxRetries: parsed.maxRetries } : {}),
        ...(parsed.maxRetryWaitMs !== undefined ? { maxRetryWaitMs: parsed.maxRetryWaitMs } : {}),
        ...(resolvedProviderCooldown !== undefined
          ? {
              providerCooldownMs: {
                ...BENCHMARK_CONFIG.providerCooldownMs!,
                ...resolvedProviderCooldown,
              },
            }
          : {}),
      });
      const casesValidation = validateBenchmarkCases(BENCHMARK_CASES);

      if (!configValidation.valid || !casesValidation.valid) {
        writeErrorLine("Validasi benchmark GAGAL:");
        for (const err of [...configValidation.errors, ...casesValidation.errors]) {
          writeErrorLine(`  - ${err}`);
        }
        return 1;
      }

      const report = await runBenchmark({
        mode: "validate",
        timeoutMs: parsed.timeoutMs,
        interRequestDelayMs: parsed.interRequestDelayMs,
        maxRetries: parsed.maxRetries,
        maxRetryWaitMs: parsed.maxRetryWaitMs,
        providerCooldownMs: resolvedProviderCooldown,
      });
      writeLine("Validasi benchmark BERHASIL.");
      writeLine(`Total kasus valid  : ${BENCHMARK_CASES.length} (QM01–QM22)`);
      writeLine(`Pilot default      : ${DEFAULT_PILOT_CASE_IDS.join(", ")}`);
      writeLine(
        `Model pin          : ${report.configSnapshot.targets.map((t) => `${t.provider}:${t.modelId}`).join(" | ")}`
      );
      writeLine(`Fallback diizinkan : ${String(report.configSnapshot.enableFallback)}`);
      writeLine(
        `Timeout / Delay    : timeoutMs=${report.configSnapshot.timeoutMs}, delayMs=${report.configSnapshot.interRequestDelayMs}, maxRetries=${report.configSnapshot.maxRetries ?? 0}, cooldownMs={gemini:${report.configSnapshot.providerCooldownMs?.gemini ?? 0},groq:${report.configSnapshot.providerCooldownMs?.groq ?? 0}}`
      );
      if (!envStatus.allRequiredAvailable) {
        writeLine(
          `Catatan live check : ${envStatus.missingEnvVars.join(", ")} belum tersedia; isi ${envStatus.envLocalPath} sebelum menjalankan --execute-live.`
        );
      }
      return 0;
    }

    const report = await runBenchmark({
      mode: parsed.mode,
      caseIds: parsed.caseIds,
      trials: parsed.trials,
      timeoutMs: parsed.timeoutMs,
      interRequestDelayMs: parsed.interRequestDelayMs,
      maxRetries: parsed.maxRetries,
      maxRetryWaitMs: parsed.maxRetryWaitMs,
      providerCooldownMs: resolvedProviderCooldown,
      useMock: parsed.useMock,
      includeAllCasesInDryRun: parsed.includeAllCases,
      allowExternalApi: parsed.allowExternalApi,
      externalExecutionConfirmation: parsed.externalExecutionConfirmation,
      onEstimateReady: (estimate) => {
        printEstimateBanner(estimate);
      },
    });

    printReportSummary(report);

    if (report.executed && !parsed.noSave) {
      const targetDir = parsed.outputDir ?? DEFAULT_RESULTS_DIR;
      const files = await exportBenchmarkReportToDisk(report, targetDir);
      writeLine(`Ekspor JSON        : ${files.jsonPath}`);
      writeLine(`Ekspor CSV         : ${files.csvPath}`);
    } else if (!report.executed && parsed.mode !== "dry-run") {
      writeLine(
        `Hint               : Tambahkan --mock untuk simulasi lokal. Eksekusi API eksternal hanya dapat dipicu manual dengan flag --execute-live dan --confirm=${LIVE_EXTERNAL_CONFIRMATION_TOKEN} (tidak dijalankan otomatis).`
      );
    }

    return 0;
  } catch (error: unknown) {
    const rawMessage = error instanceof Error ? error.message : "Kesalahan tidak diketahui.";
    const safeMessage = sanitizeBenchmarkText(rawMessage);
    writeErrorLine(`Error benchmark CLI: ${safeMessage}`);
    return 1;
  }
}

