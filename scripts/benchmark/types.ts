/**
 * scripts/benchmark/types.ts
 * Definisi tipe dan interface untuk Benchmark Harness internal DevMate AI (Gemini vs Qwen).
 * Terisolasi dari UI dan rute produksi, mengikuti konvensi TypeScript strict proyek.
 */

import type { AIProviderResponseTelemetry, AIProviderTokenUsage } from "@/lib/ai/types";
import type { AIProviderId, SupportedAIModelId } from "@/types/chat";
import type { AnalysisSettingsInput, ChatMessageInput } from "@/validations/chat";

export type BenchmarkMode = "validate" | "dry-run" | "pilot" | "full";

export type BenchmarkCategory =
  | "code-explanation"
  | "debugging"
  | "code-review"
  | "refactoring"
  | "edge-cases"
  | "laravel-php"
  | "javascript-typescript"
  | "react-nextjs"
  | "instruction-following"
  | "markdown-formatting";

export type RubricDimensionKey =
  | "accuracy"
  | "safetyFidelity"
  | "instructionCompliance"
  | "codeQuality"
  | "format";

export interface RubricDimensionDefinition {
  readonly key: RubricDimensionKey;
  readonly label: string;
  readonly weightPercent: number;
  readonly description: string;
}

export type BenchmarkQuestionNature = "objective" | "open-ended";

export interface BenchmarkAnalysisSettings {
  readonly responseLanguage: AnalysisSettingsInput["responseLanguage"];
  readonly experienceLevel: AnalysisSettingsInput["experienceLevel"];
  readonly programmingLanguage: AnalysisSettingsInput["programmingLanguage"];
  readonly analysisFocus: AnalysisSettingsInput["analysisFocus"];
  readonly detailLevel: NonNullable<AnalysisSettingsInput["detailLevel"]>;
}

export interface BenchmarkEvaluationCriteria {
  readonly accuracyFocus: string;
  readonly safetyFidelityFocus: string;
  readonly instructionFocus: string;
  readonly codeQualityFocus: string;
  readonly formatFocus: string;
  readonly mistakesToAvoid: ReadonlyArray<string>;
  readonly zeroToleranceRules?: ReadonlyArray<string> | undefined;
}

export interface BenchmarkExpectedBehavior {
  readonly summary: string;
  readonly requiredSignalsAny?: ReadonlyArray<string> | undefined;
  readonly forbiddenPatterns?: ReadonlyArray<string> | undefined;
  readonly expectsMarkdownTable?: boolean | undefined;
  readonly forbidEscapedTablePipes?: boolean | undefined;
  readonly expectedCodeLanguages?: ReadonlyArray<string> | undefined;
  readonly expectsValidJsonCodeBlock?: boolean | undefined;
  readonly forbidThinkLeak?: boolean | undefined;
}

export interface BenchmarkCase {
  readonly id: string;
  readonly category: BenchmarkCategory;
  readonly title: string;
  readonly prompt: string;
  readonly questionNature: BenchmarkQuestionNature;
  readonly analysisSettings: BenchmarkAnalysisSettings;
  readonly evaluationCriteria: BenchmarkEvaluationCriteria;
  readonly expectedBehavior?: BenchmarkExpectedBehavior | undefined;
}

export interface PinnedModelTarget {
  readonly provider: AIProviderId;
  readonly modelId: SupportedAIModelId;
  readonly displayName: string;
}

export type ProviderCooldownMap = Readonly<Record<AIProviderId, number>>;

export interface BenchmarkExecutionConfig {
  readonly targets: ReadonlyArray<PinnedModelTarget>;
  readonly enableFallback: false;
  readonly temperature: number;
  readonly maxOutputTokens: number;
  readonly timeoutMs: number;
  readonly interRequestDelayMs: number;
  readonly maxRetries?: number | undefined;
  readonly maxRetryWaitMs?: number | undefined;
  readonly providerCooldownMs?: ProviderCooldownMap | undefined;
  readonly fullTrialsPerCase: number;
  readonly pilotMinCases: number;
  readonly pilotMaxCases: number;
  readonly defaultPilotCaseIds: ReadonlyArray<string>;
  readonly rubric: ReadonlyArray<RubricDimensionDefinition>;
}

export interface BenchmarkRequestEstimate {
  readonly mode: BenchmarkMode;
  readonly caseCount: number;
  readonly trialsPerCase: number;
  readonly modelCount: number;
  readonly totalRequests: number;
  readonly breakdownPerProvider: Readonly<Record<AIProviderId, number>>;
}

export interface RenderedCodeBlockInfo {
  readonly language: string | null;
  readonly displayLanguage: string;
  readonly prismLanguage: string;
  readonly lineCount: number;
}

export interface RenderedOutputSummary {
  readonly format: "mdast-gfm";
  readonly plainTextPreview: string;
  readonly blockCount: number;
  readonly tableCount: number;
  readonly codeBlocks: ReadonlyArray<RenderedCodeBlockInfo>;
  readonly hasUnclosedCodeFence: boolean;
  readonly hasThinkingLeak: boolean;
  readonly hasLiteralEscapedTablePipes: boolean;
  readonly hasUnsafeHtmlTags: boolean;
}

export type ManualReviewVerdict =
  | "PENDING_MANUAL_REVIEW"
  | "PASS"
  | "FAIL"
  | "NEEDS_REVISION";

export interface ObjectivePrecheckResult {
  readonly evaluated: boolean;
  readonly passed: boolean | null;
  readonly notes: ReadonlyArray<string>;
  readonly evaluatedCriteria?: ReadonlyArray<string> | undefined;
  readonly scopeDisclaimer?: string | undefined;
}

export interface ManualRubricScoreTemplate {
  readonly accuracy: 0 | 1 | 2 | null;
  readonly safetyFidelity: 0 | 1 | 2 | null;
  readonly instructionCompliance: 0 | 1 | 2 | null;
  readonly codeQuality: 0 | 1 | 2 | null;
  readonly format: 0 | 1 | 2 | null;
  readonly weightedScore: number | null;
  readonly verdict: ManualReviewVerdict;
  readonly reviewerNotes: string | null;
}

export type BenchmarkAttemptStatus = "success" | "failed";

export type BenchmarkCompletionStatus = "complete" | "truncated" | "error";

export interface BenchmarkTruncationInfo {
  readonly isTruncated: boolean;
  readonly finishReason: string | null;
  readonly rawOutputDiagnosticsAvailable: boolean;
  readonly rawLengthBeforeFinalization: number | null;
  readonly finalOutputLength: number | null;
  readonly noticeAppended: boolean;
  readonly syntheticClosingFenceAdded: boolean;
  readonly syntheticClosingFenceLength: number | null;
  readonly rawHasUnclosedCodeFence: boolean;
  readonly rawHasUnclosedInlineCode: boolean;
  readonly cutMidSentenceHeuristic: boolean | null;
  readonly isHeuristicCutoffAnalysis: boolean;
  readonly noticeRemovedLength: number | null;
  readonly reasonSummary: string | null;
}

export type PinVerificationStatus =
  | "verified"
  | "mismatch"
  | "unverified"
  | "not-applicable-error";

export interface BenchmarkErrorDiagnostics {
  readonly initialErrorCode?: string | undefined;
  readonly retryCount?: number | undefined;
  readonly retryDelaysMs?: ReadonlyArray<number> | undefined;
  readonly upstreamStatus?: number | undefined;
  readonly isTransientOverload?: boolean | undefined;
  readonly limitCategory?: string | undefined;
  readonly retryAfterSeconds?: number | undefined;
  readonly retryAfterMs?: number | undefined;
  readonly retryAfterRaw?: string | undefined;
  readonly limitRequests?: string | undefined;
  readonly remainingRequests?: string | undefined;
  readonly resetRequests?: string | undefined;
  readonly resetRequestsMs?: number | undefined;
  readonly limitTokens?: string | undefined;
  readonly remainingTokens?: string | undefined;
  readonly resetTokens?: string | undefined;
  readonly resetTokensMs?: number | undefined;
  readonly upstreamType?: string | undefined;
  readonly upstreamCode?: string | undefined;
  readonly sanitizedUpstreamMessage?: string | undefined;
}

export interface BenchmarkAttemptRecord {
  readonly benchmarkId: string;
  readonly trial: number;
  readonly caseId: string;
  readonly category: BenchmarkCategory;
  readonly provider: AIProviderId;
  readonly requestedModel: SupportedAIModelId;
  readonly actualModel: string | null;
  readonly actualModelVerified: boolean;
  readonly pinVerificationStatus: PinVerificationStatus;
  readonly enableFallback: boolean;
  readonly temperature: number;
  readonly maxOutputTokens: number;
  readonly isMock: boolean;
  readonly timestamp: string;
  readonly latencyMs: number;
  readonly status: BenchmarkAttemptStatus;
  readonly completionStatus: BenchmarkCompletionStatus;
  readonly finishReason: string | null;
  readonly truncated: boolean;
  readonly tokenUsage: AIProviderTokenUsage | null;
  readonly truncationInfo: BenchmarkTruncationInfo | null;
  readonly rawResponse: string | null;
  readonly renderedOutput: RenderedOutputSummary | null;
  readonly sanitizedErrorCode: string | null;
  readonly sanitizedErrorMessage: string | null;
  readonly errorDiagnostics: BenchmarkErrorDiagnostics | null;
  readonly initialErrorDiagnostics?: BenchmarkErrorDiagnostics | null | undefined;
  readonly finalErrorDiagnostics?: BenchmarkErrorDiagnostics | null | undefined;
  readonly retryCount?: number | undefined;
  readonly retryDelaysMs?: ReadonlyArray<number> | undefined;
  readonly initialErrorCode?: string | null | undefined;
  readonly firstAttemptSuccess?: boolean | undefined;
  readonly totalElapsedWithRetriesMs?: number | undefined;
  readonly finalErrorCode?: string | null | undefined;
  readonly systemInstructionHash: string;
  readonly objectivePrecheck: ObjectivePrecheckResult;
  readonly manualReviewVerdict: ManualReviewVerdict;
  readonly manualReviewNotes: string | null;
  readonly rubricTemplate: ManualRubricScoreTemplate;
}

export interface ProviderSummaryStats {
  readonly provider: AIProviderId;
  readonly requestedModel: SupportedAIModelId;
  readonly totalAttempts: number;
  readonly successCount: number;
  readonly firstAttemptSuccessCount?: number | undefined;
  readonly postRetrySuccessCount?: number | undefined;
  readonly totalRequestAttempts?: number | undefined;
  readonly totalRetryAttempts?: number | undefined;
  readonly completeCount: number;
  readonly truncatedCount: number;
  readonly failedCount: number;
  /** Bagian dari `failedCount` akibat kehabisan token tanpa respons teks (`MAX_TOKENS`/`length`); tidak dijumlahkan terpisah ke `totalAttempts`. */
  readonly truncatedErrorCount: number;
  readonly verifiedPinCount: number;
  readonly unverifiedOrMismatchCount: number;
  readonly averageLatencyMs: number;
  readonly objectivePrecheckEvaluatedCount: number;
  readonly objectivePrecheckNotEvaluatedCount: number;
  readonly objectivePrecheckPassedCount: number;
  readonly objectivePrecheckFailedCount: number;
  readonly manualReviewPendingCount: number;
  readonly manualReviewPassCount: number;
  readonly manualReviewFailCount: number;
  readonly manualReviewNeedsRevisionCount: number;
}

export interface BenchmarkRunReport {
  readonly schemaVersion?: number | undefined;
  readonly benchmarkId: string;
  readonly mode: BenchmarkMode;
  readonly isMock: boolean;
  readonly executed: boolean;
  readonly blockedReason: string | null;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly estimate: BenchmarkRequestEstimate;
  readonly configSnapshot: {
    readonly enableFallback: false;
    readonly temperature: number;
    readonly maxOutputTokens: number;
    readonly timeoutMs: number;
    readonly interRequestDelayMs: number;
    readonly maxRetries?: number | undefined;
    readonly maxRetryWaitMs?: number | undefined;
    readonly providerCooldownMs?: ProviderCooldownMap | undefined;
    readonly targets: ReadonlyArray<PinnedModelTarget>;
  };
  readonly providerSummaries: ReadonlyArray<ProviderSummaryStats>;
  readonly attempts: ReadonlyArray<BenchmarkAttemptRecord>;
}

export interface BenchmarkDispatchRequest {
  readonly messages: ReadonlyArray<ChatMessageInput>;
  readonly settings: AnalysisSettingsInput;
  readonly provider: AIProviderId;
  readonly model: SupportedAIModelId;
  readonly timeoutMs: number;
  readonly enableFallback: false;
  readonly signal?: AbortSignal | undefined;
  readonly onTelemetry?: ((telemetry: AIProviderResponseTelemetry) => void) | undefined;
}

export interface BenchmarkDispatchResponse {
  readonly reply: string;
  readonly model: string;
  readonly provider: AIProviderId;
  readonly telemetry?: AIProviderResponseTelemetry | undefined;
}

export type BenchmarkDispatcher = (
  params: BenchmarkDispatchRequest
) => Promise<BenchmarkDispatchResponse>;

export interface BenchmarkExportFiles {
  readonly jsonPath: string;
  readonly csvPath: string;
}

