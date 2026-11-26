/**
 * scripts/benchmark/blind-review/types.ts
 * Definisi tipe strict untuk helper eksternal pembuat Blind Review Sheet
 * dan pemetaan kunci unblinding (terisolasi dari core runner/exporter).
 */

import type { AIProviderId } from "@/types/chat";
import type {
  BenchmarkAttemptStatus,
  BenchmarkCategory,
  BenchmarkCompletionStatus,
  ManualReviewVerdict,
  PinVerificationStatus,
} from "../types";

export interface BlindReviewSheetRow {
  readonly blindId: string;
  readonly caseId: string;
  readonly category: BenchmarkCategory;
  readonly trial: number;
  readonly title: string;
  readonly prompt: string;
  readonly evaluationCriteria: string;
  readonly completionStatus: BenchmarkCompletionStatus;
  readonly responseAvailable: boolean;
  readonly truncated: boolean;
  readonly rawResponse: string;
  readonly objectivePrecheckEvaluated: boolean;
  readonly objectivePrecheckPassed: boolean | null;
  readonly objectivePrecheckNotes: string;
  readonly accuracy: 0 | 1 | 2 | null;
  readonly safetyFidelity: 0 | 1 | 2 | null;
  readonly instructionCompliance: 0 | 1 | 2 | null;
  readonly codeQuality: 0 | 1 | 2 | null;
  readonly format: 0 | 1 | 2 | null;
  readonly reviewerNotes: string | null;
  readonly manualReviewVerdict: ManualReviewVerdict;
}

export interface BlindKeyMappingEntry {
  readonly blindId: string;
  readonly benchmarkId: string;
  readonly caseId: string;
  readonly trial: number;
  readonly provider: AIProviderId;
  readonly requestedModel: string;
  readonly actualModel: string | null;
  readonly pinVerificationStatus: PinVerificationStatus;
  readonly status: BenchmarkAttemptStatus;
  readonly completionStatus: BenchmarkCompletionStatus;
  readonly responseAvailable: boolean;
  readonly rawResponseSha256: string | null;
}

export interface BlindReviewLeakFinding {
  readonly blindId: string;
  readonly caseId: string;
  readonly trial: number;
  readonly provider: AIProviderId;
  readonly field: "metadata" | "raw_response";
  readonly matchedTokens: ReadonlyArray<string>;
}

export interface BlindReviewReconciliationSummary {
  readonly expectedAttempts: number;
  readonly sheetRows: number;
  readonly mappedEntries: number;
  readonly uniqueBlindIds: boolean;
  readonly uniqueSourceKeys: boolean;
  readonly allAttemptsMatched: boolean;
  readonly metadataFreeOfIdentityLeaks: boolean;
}

export interface BlindKeyMappingFile {
  readonly schemaVersion: 1;
  readonly generatedAt: string;
  readonly sourceBenchmarkId: string;
  readonly sourceJsonPath: string;
  readonly sourceJsonSha256: string;
  readonly sourceCsvPath: string | null;
  readonly sourceCsvSha256: string | null;
  readonly sheetCsvPath: string;
  readonly totalEntries: number;
  readonly availableResponsesCount: number;
  readonly unavailableResponsesCount: number;
  readonly reconciliation: BlindReviewReconciliationSummary;
  readonly potentialRawResponseLeaks: ReadonlyArray<BlindReviewLeakFinding>;
  readonly mappings: ReadonlyArray<BlindKeyMappingEntry>;
}

export interface GenerateBlindReviewOptions {
  readonly inputJsonPath?: string | undefined;
  readonly sourceCsvPath?: string | undefined;
  readonly outputDir?: string | undefined;
  readonly sheetFilename?: string | undefined;
  readonly mappingFilename?: string | undefined;
  readonly randomIntFn?: ((maxExclusive: number) => number) | undefined;
  readonly blindIdFactory?: (() => string) | undefined;
}

export interface GenerateBlindReviewResult {
  readonly sourceBenchmarkId: string;
  readonly sheetCsvPath: string;
  readonly mappingJsonPath: string;
  readonly totalAttempts: number;
  readonly availableResponsesCount: number;
  readonly unavailableResponsesCount: number;
  readonly reconciliation: BlindReviewReconciliationSummary;
  readonly metadataLeaks: ReadonlyArray<BlindReviewLeakFinding>;
  readonly potentialRawResponseLeaks: ReadonlyArray<BlindReviewLeakFinding>;
}

