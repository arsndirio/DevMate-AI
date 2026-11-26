/**
 * scripts/benchmark/blind-review/run.ts
 * Entrypoint CLI untuk helper Blind Review Sheet tanpa menyentuh API eksternal atau .env.local.
 */

import path from "node:path";
import process from "node:process";
import {
  DEFAULT_BLIND_MAPPING_FILENAME,
  DEFAULT_BLIND_REVIEW_OUTPUT_DIR,
  DEFAULT_BLIND_SHEET_FILENAME,
  DEFAULT_PILOT_SOURCE_JSON_PATH,
  generateBlindReviewFiles,
} from "./blind-review";

export interface ParsedBlindReviewArgs {
  readonly inputJsonPath: string;
  readonly sourceCsvPath?: string | undefined;
  readonly outputDir: string;
  readonly sheetFilename: string;
  readonly mappingFilename: string;
  readonly help: boolean;
}

function writeLine(line: string = ""): void {
  process.stdout.write(`${line}\n`);
}

function writeErrorLine(line: string): void {
  process.stderr.write(`${line}\n`);
}

/**
 * Mem-parse argumen CLI helper blind review.
 */
export function parseBlindReviewCliArgs(argv: ReadonlyArray<string>): ParsedBlindReviewArgs {
  let inputJsonPath = DEFAULT_PILOT_SOURCE_JSON_PATH;
  let sourceCsvPath: string | undefined;
  let outputDir = DEFAULT_BLIND_REVIEW_OUTPUT_DIR;
  let sheetFilename: string = DEFAULT_BLIND_SHEET_FILENAME;
  let mappingFilename: string = DEFAULT_BLIND_MAPPING_FILENAME;
  let help = false;

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg.startsWith("--input=")) {
      const raw = arg.slice("--input=".length).trim();
      if (!raw) throw new Error("Nilai --input tidak boleh kosong.");
      inputJsonPath = path.resolve(raw);
    } else if (arg.startsWith("--source-csv=")) {
      const raw = arg.slice("--source-csv=".length).trim();
      if (!raw) throw new Error("Nilai --source-csv tidak boleh kosong.");
      sourceCsvPath = path.resolve(raw);
    } else if (arg.startsWith("--out-dir=")) {
      const raw = arg.slice("--out-dir=".length).trim();
      if (!raw) throw new Error("Nilai --out-dir tidak boleh kosong.");
      outputDir = path.resolve(raw);
    } else if (arg.startsWith("--sheet-name=")) {
      const raw = arg.slice("--sheet-name=".length).trim();
      if (!raw) throw new Error("Nilai --sheet-name tidak boleh kosong.");
      sheetFilename = raw;
    } else if (arg.startsWith("--mapping-name=")) {
      const raw = arg.slice("--mapping-name=".length).trim();
      if (!raw) throw new Error("Nilai --mapping-name tidak boleh kosong.");
      mappingFilename = raw;
    } else {
      throw new Error(`Argumen tidak dikenal: '${arg}'. Gunakan --help untuk bantuan.`);
    }
  }

  return {
    inputJsonPath,
    ...(sourceCsvPath !== undefined ? { sourceCsvPath } : {}),
    outputDir,
    sheetFilename,
    mappingFilename,
    help,
  };
}

/**
 * Menjalankan helper pembuat Blind Review Sheet dan mengembalikan exit code POSIX.
 */
export async function main(argv: ReadonlyArray<string>): Promise<number> {
  try {
    const parsed = parseBlindReviewCliArgs(argv);

    if (parsed.help) {
      writeLine("Penggunaan: node scripts/benchmark/blind-review/cli.mjs [opsi]");
      writeLine("Opsi:");
      writeLine("  --input=<path>         Path file JSON hasil pilot sumber");
      writeLine("  --source-csv=<path>    Path file CSV sumber (opsional, untuk hash integritas)");
      writeLine("  --out-dir=<dir>        Direktori output (default: scripts/benchmark/results)");
      writeLine("  --sheet-name=<file>    Nama file lembar penilai (default: blind_review_sheet.csv)");
      writeLine("  --mapping-name=<file>  Nama file mapping kunci (default: blind_key_mapping.json)");
      return 0;
    }

    const result = await generateBlindReviewFiles({
      inputJsonPath: parsed.inputJsonPath,
      sourceCsvPath: parsed.sourceCsvPath,
      outputDir: parsed.outputDir,
      sheetFilename: parsed.sheetFilename,
      mappingFilename: parsed.mappingFilename,
    });

    writeLine("=== BLIND REVIEW SHEET GENERATED ===");
    writeLine(`Benchmark sumber   : ${result.sourceBenchmarkId}`);
    writeLine(`Total percobaan    : ${result.totalAttempts}`);
    writeLine(`Respons tersedia   : ${result.availableResponsesCount}`);
    writeLine(`Tanpa respons      : ${result.unavailableResponsesCount}`);
    writeLine(
      `Rekonsiliasi 1:1   : uniqueBlindIds=${String(result.reconciliation.uniqueBlindIds)}, uniqueSourceKeys=${String(result.reconciliation.uniqueSourceKeys)}, metadataClean=${String(result.reconciliation.metadataFreeOfIdentityLeaks)}`
    );
    writeLine(
      `Potensi leak isi   : ${result.potentialRawResponseLeaks.length} (tidak dimodifikasi pada raw_response)`
    );
    writeLine(`Lembar penilai     : ${result.sheetCsvPath}`);
    writeLine(`Mapping kunci      : ${result.mappingJsonPath}`);
    return 0;
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Kesalahan tidak diketahui.";
    writeErrorLine(`Error blind-review helper: ${msg}`);
    return 1;
  }
}

