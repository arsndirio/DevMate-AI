import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect } from "vitest";
import type { BenchmarkRunReport } from "../../../scripts/benchmark/types";
import {
  BLIND_REVIEW_SHEET_HEADERS,
  DEFAULT_PILOT_SOURCE_JSON_PATH,
  buildBlindReviewArtifacts,
  formatBlindReviewSheetCsv,
  generateBlindReviewFiles,
  parseRfc4180Csv,
} from "../../../scripts/benchmark/blind-review/blind-review";
import { main, parseBlindReviewCliArgs } from "../../../scripts/benchmark/blind-review/run";

const PILOT_BENCHMARK_ID = "bench-pilot-2026-11-16T15-31-12-622Z-4c22e587";

const FORBIDDEN_BLINDING_COLUMNS = [
  "provider",
  "requested_model",
  "actual_model",
  "pin_verification_status",
  "finish_reason",
  "token_usage",
  "token_prompt",
  "token_output",
  "token_completion_raw",
  "token_thoughts",
  "token_total",
  "token_normalization_status",
  "latency_ms",
  "error_diagnostics",
  "sanitized_error_code",
  "sanitized_error_message",
  "system_instruction_hash",
  "timestamp",
] as const;

describe("Blind Review Helper (scripts/benchmark/blind-review)", () => {
  it("mem-parse flag CLI dengan aman dan menolak argumen tak dikenal", () => {
    const defaults = parseBlindReviewCliArgs([]);
    expect(path.resolve(defaults.inputJsonPath)).toBe(path.resolve(DEFAULT_PILOT_SOURCE_JSON_PATH));
    expect(defaults.sheetFilename).toBe("blind_review_sheet.csv");
    expect(defaults.mappingFilename).toBe("blind_key_mapping.json");

    expect(() => parseBlindReviewCliArgs(["--unknown-flag"])).toThrow(/Argumen tidak dikenal/);
  });

  it("menghasilkan blind_review_sheet.csv dan blind_key_mapping.json dari hasil Live Pilot asli tanpa mengubah file sumber", async () => {
    const sourceJsonPath = DEFAULT_PILOT_SOURCE_JSON_PATH;
    const sourceCsvPath = sourceJsonPath.replace(/\.json$/, ".csv");

    const beforeJsonBytes = await readFile(sourceJsonPath);
    const beforeCsvBytes = await readFile(sourceCsvPath);
    const beforeJsonSha = createHash("sha256").update(beforeJsonBytes).digest("hex");
    const beforeCsvSha = createHash("sha256").update(beforeCsvBytes).digest("hex");
    const sourceReport = JSON.parse(beforeJsonBytes.toString("utf8")) as BenchmarkRunReport;

    const tempOutDir = await mkdtemp(path.join(os.tmpdir(), "devmate-blind-review-test-"));

    try {
      const result = await generateBlindReviewFiles({
        inputJsonPath: sourceJsonPath,
        outputDir: tempOutDir,
      });

      expect(result.sourceBenchmarkId).toBe(PILOT_BENCHMARK_ID);
      expect(result.totalAttempts).toBe(8);
      expect(result.availableResponsesCount).toBe(5);
      expect(result.unavailableResponsesCount).toBe(3);
      expect(result.metadataLeaks).toEqual([]);
      expect(result.reconciliation).toEqual({
        expectedAttempts: 8,
        sheetRows: 8,
        mappedEntries: 8,
        uniqueBlindIds: true,
        uniqueSourceKeys: true,
        allAttemptsMatched: true,
        metadataFreeOfIdentityLeaks: true,
      });

      const sheetCsvText = await readFile(result.sheetCsvPath, "utf8");
      const mappingJsonText = await readFile(result.mappingJsonPath, "utf8");
      const parsedCsv = parseRfc4180Csv(sheetCsvText);
      const parsedMapping = JSON.parse(mappingJsonText) as {
        sourceJsonSha256: string;
        sourceCsvSha256: string;
        totalEntries: number;
        availableResponsesCount: number;
        unavailableResponsesCount: number;
        mappings: Array<{
          blindId: string;
          benchmarkId: string;
          caseId: string;
          trial: number;
          provider: "gemini" | "groq";
          requestedModel: string;
          actualModel: string | null;
          completionStatus: string;
          responseAvailable: boolean;
          rawResponseSha256: string | null;
        }>;
      };

      // 1. Validasi CSV RFC 4180 round-trip: header + 8 baris x tepat 21 kolom
      expect(parsedCsv).toHaveLength(9);
      const headers = parsedCsv[0]!;
      expect(headers).toEqual([...BLIND_REVIEW_SHEET_HEADERS]);
      for (const row of parsedCsv) {
        expect(row).toHaveLength(BLIND_REVIEW_SHEET_HEADERS.length);
      }

      // 2. Pastikan seluruh kolom pembocor identitas tidak ada di lembar penilai
      for (const forbidden of FORBIDDEN_BLINDING_COLUMNS) {
        expect(headers).not.toContain(forbidden);
      }

      // Pastikan nama model/provider dan mapping tidak muncul dalam sel metadata lembar penilai
      const colIdx = (name: string) => headers.indexOf(name);
      const sheetRows = parsedCsv.slice(1);
      const nonRawIdentityRegex = /\b(?:gemini|groq|qwen)\b|gemini-4-hydrogen|qwen3\.8-27b/i;

      for (const row of sheetRows) {
        for (let c = 0; c < headers.length; c++) {
          if (headers[c] === "raw_response") continue;
          expect(row[c]).not.toMatch(nonRawIdentityRegex);
        }
      }
      expect(sheetCsvText).not.toContain(PILOT_BENCHMARK_ID);
      expect(sheetCsvText).not.toContain("blind_key_mapping");

      // 3. Keunikan blind_id dan pengacakan urutan dibanding sumber [gemini, groq, ...]
      const blindIds = sheetRows.map((r) => r[colIdx("blind_id")]!);
      expect(new Set(blindIds).size).toBe(8);
      for (const id of blindIds) {
        expect(id).toMatch(/^BLD-[0-9A-F]{8}$/);
      }

      const sourceOrderProviders = sourceReport.attempts.map((a) => `${a.caseId}:${a.provider}`);
      const mappingByBlindId = new Map(parsedMapping.mappings.map((m) => [m.blindId, m]));
      const shuffledOrder = blindIds.map((id) => {
        const m = mappingByBlindId.get(id)!;
        return `${m.caseId}:${m.provider}`;
      });
      expect(shuffledOrder).not.toEqual(sourceOrderProviders);

      // 4. Kelengkapan & rekonsiliasi 1:1 mapping <-> source attempts
      expect(parsedMapping.totalEntries).toBe(8);
      expect(parsedMapping.availableResponsesCount).toBe(5);
      expect(parsedMapping.unavailableResponsesCount).toBe(3);
      expect(parsedMapping.sourceJsonSha256).toBe(beforeJsonSha);
      expect(parsedMapping.sourceCsvSha256).toBe(beforeCsvSha);

      const expectedSourceKeys = new Set(
        sourceReport.attempts.map((a) => `${a.benchmarkId}::${a.caseId}::${a.trial}::${a.provider}`)
      );
      const mappedSourceKeys = new Set(
        parsedMapping.mappings.map((m) => `${m.benchmarkId}::${m.caseId}::${m.trial}::${m.provider}`)
      );
      expect(mappedSourceKeys).toEqual(expectedSourceKeys);

      // 5. Verifikasi isi setiap baris (termasuk 5 tersedia & 3 gagal tanpa respons + nilai rubrik null)
      for (const csvRow of sheetRows) {
        const blindId = csvRow[colIdx("blind_id")]!;
        const mapEntry = mappingByBlindId.get(blindId)!;
        const originalAttempt = sourceReport.attempts.find(
          (a) =>
            a.caseId === mapEntry.caseId &&
            a.trial === mapEntry.trial &&
            a.provider === mapEntry.provider
        )!;

        expect(csvRow[colIdx("case_id")]).toBe(originalAttempt.caseId);
        expect(csvRow[colIdx("category")]).toBe(originalAttempt.category);
        expect(csvRow[colIdx("trial")]).toBe(String(originalAttempt.trial));
        expect(csvRow[colIdx("completion_status")]).toBe(originalAttempt.completionStatus);
        expect(csvRow[colIdx("truncated")]).toBe(String(originalAttempt.truncated));
        expect(csvRow[colIdx("manual_review_verdict")]).toBe("PENDING_MANUAL_REVIEW");

        // Skor manual harus tetap kosong (null -> "") agar tidak pernah dinilai otomatis
        expect(csvRow[colIdx("accuracy")]).toBe("");
        expect(csvRow[colIdx("safety_fidelity")]).toBe("");
        expect(csvRow[colIdx("instruction_compliance")]).toBe("");
        expect(csvRow[colIdx("code_quality")]).toBe("");
        expect(csvRow[colIdx("format")]).toBe("");
        expect(csvRow[colIdx("reviewer_notes")]).toBe("");

        if (originalAttempt.rawResponse === null) {
          expect(csvRow[colIdx("response_available")]).toBe("false");
          expect(csvRow[colIdx("raw_response")]).toBe("");
          expect(csvRow[colIdx("completion_status")]).toBe("error");
          expect(mapEntry.responseAvailable).toBe(false);
          expect(mapEntry.rawResponseSha256).toBeNull();
        } else {
          expect(csvRow[colIdx("response_available")]).toBe("true");
          expect(csvRow[colIdx("raw_response")]).toBe(originalAttempt.rawResponse);
          const expectedSha = createHash("sha256")
            .update(originalAttempt.rawResponse, "utf8")
            .digest("hex");
          expect(mapEntry.rawResponseSha256).toBe(expectedSha);
        }
      }

      // 6. Pastikan file sumber JSON & CSV asli tetap identik 100% byte-for-byte
      const afterJsonSha = createHash("sha256")
        .update(await readFile(sourceJsonPath))
        .digest("hex");
      const afterCsvSha = createHash("sha256")
        .update(await readFile(sourceCsvPath))
        .digest("hex");
      expect(afterJsonSha).toBe(beforeJsonSha);
      expect(afterCsvSha).toBe(beforeCsvSha);
    } finally {
      await rm(tempOutDir, { recursive: true, force: true });
    }
  });

  it("tetap menjaga raw_response tanpa modifikasi namun mencatat potensi kebocoran teks model jika muncul di isi jawaban", async () => {
    const rawReport = JSON.parse(
      await readFile(DEFAULT_PILOT_SOURCE_JSON_PATH, "utf8")
    ) as BenchmarkRunReport;

    const modifiedAttempt = {
      ...rawReport.attempts[1]!,
      rawResponse: 'Penjelasan kode:\n```\nconst tag = "Gemini vs Qwen";\n```',
    };
    const syntheticReport: BenchmarkRunReport = {
      ...rawReport,
      attempts: [modifiedAttempt, rawReport.attempts[0]!],
    };

    const { rows, mappingFile, metadataLeaks } = buildBlindReviewArtifacts({
      report: syntheticReport,
      sourceJsonPath: "memory://test.json",
      sourceJsonSha256: "abc",
      sourceCsvPath: null,
      sourceCsvSha256: null,
      sheetCsvPath: "memory://blind_review_sheet.csv",
    });

    expect(metadataLeaks).toEqual([]);
    expect(mappingFile.potentialRawResponseLeaks).toHaveLength(1);
    expect(mappingFile.potentialRawResponseLeaks[0]?.matchedTokens).toEqual(
      expect.arrayContaining(["gemini", "qwen"])
    );

    const csvRoundTrip = parseRfc4180Csv(formatBlindReviewSheetCsv(rows));
    expect(csvRoundTrip).toHaveLength(3);
    const rawCol = BLIND_REVIEW_SHEET_HEADERS.indexOf("raw_response");
    expect(csvRoundTrip.slice(1).map((r) => r[rawCol])).toContain(modifiedAttempt.rawResponse);
  });

  it("menolak menimpa file sumber jika outputDir dan nama file menunjuk berkas pilot asli, dan CLI main() berjalan bersih", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "devmate-blind-cli-test-"));
    const sourceCopy = path.join(tempDir, "source.json");
    await writeFile(sourceCopy, await readFile(DEFAULT_PILOT_SOURCE_JSON_PATH, "utf8"), "utf8");

    try {
      await expect(
        generateBlindReviewFiles({
          inputJsonPath: sourceCopy,
          outputDir: tempDir,
          sheetFilename: "source.json",
        })
      ).rejects.toThrow(/tidak boleh sama/i);

      const exitCode = await main([`--input=${sourceCopy}`, `--out-dir=${tempDir}`]);
      expect(exitCode).toBe(0);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

