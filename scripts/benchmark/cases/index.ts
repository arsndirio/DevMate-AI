/**
 * scripts/benchmark/cases/index.ts
 * Katalog terpadu 22 test case benchmark (QM01–QM22) beserta fungsi validasi dan seleksi kasus.
 */

import type { BenchmarkCase } from "../types";
import { BenchmarkCaseSchema } from "../schemas";
import { BENCHMARK_CASES_PART_1 } from "./cases-part1";
import { BENCHMARK_CASES_PART_2 } from "./cases-part2";

export const BENCHMARK_CASES: ReadonlyArray<BenchmarkCase> = [
  ...BENCHMARK_CASES_PART_1,
  ...BENCHMARK_CASES_PART_2,
] as const;

export const EXPECTED_TOTAL_BENCHMARK_CASES = 22 as const;

export const BENCHMARK_CASES_BY_ID: ReadonlyMap<string, BenchmarkCase> = new Map(
  BENCHMARK_CASES.map((testCase) => [testCase.id, testCase])
);

export interface CasesValidationResult {
  readonly valid: boolean;
  readonly totalCases: number;
  readonly errors: ReadonlyArray<string>;
}

/**
 * Memvalidasi seluruh katalog kasus QM01–QM22 terhadap jumlah (22), keunikan ID,
 * urutan kanonik QM01..QM22, skema Zod, dan aturan tidak memaksa expected rigid untuk pertanyaan terbuka.
 */
export function validateBenchmarkCases(
  cases: ReadonlyArray<BenchmarkCase> = BENCHMARK_CASES
): CasesValidationResult {
  const errors: string[] = [];

  if (cases.length !== EXPECTED_TOTAL_BENCHMARK_CASES) {
    errors.push(
      `Jumlah kasus harus tepat ${EXPECTED_TOTAL_BENCHMARK_CASES}, ditemukan ${cases.length}.`
    );
  }

  const seenIds = new Set<string>();

  for (let index = 0; index < cases.length; index++) {
    const item = cases[index];
    if (!item) continue;

    const expectedId = `QM${String(index + 1).padStart(2, "0")}`;
    if (item.id !== expectedId) {
      errors.push(`Urutan indeks ${index} seharusnya ber-ID '${expectedId}', ditemukan '${item.id}'.`);
    }

    if (seenIds.has(item.id)) {
      errors.push(`ID kasus duplikat ditemukan: '${item.id}'.`);
    }
    seenIds.add(item.id);

    const parsed = BenchmarkCaseSchema.safeParse(item);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push(`${item.id}.${issue.path.join(".")}: ${issue.message}`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    totalCases: cases.length,
    errors,
  };
}

/**
 * Memilih daftar kasus benchmark berdasarkan ID yang diminta atau seluruh daftar.
 */
export function selectBenchmarkCases(
  requestedCaseIds?: ReadonlyArray<string>
): ReadonlyArray<BenchmarkCase> {
  if (!requestedCaseIds || requestedCaseIds.length === 0) {
    return BENCHMARK_CASES;
  }

  const selected: BenchmarkCase[] = [];
  const seen = new Set<string>();

  for (const rawId of requestedCaseIds) {
    const normalizedId = rawId.trim().toUpperCase();
    if (!normalizedId || seen.has(normalizedId)) {
      continue;
    }

    const found = BENCHMARK_CASES_BY_ID.get(normalizedId);
    if (!found) {
      throw new Error(`ID kasus benchmark '${rawId}' tidak ditemukan (valid: QM01–QM22).`);
    }

    seen.add(normalizedId);
    selected.push(found);
  }

  return selected;
}

