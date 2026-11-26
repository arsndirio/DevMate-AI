import { describe, expect, it } from "vitest";
import { finalizeTruncatedReplyWithMetadata } from "./output-utils";
import {
  buildGeminiTokenUsage,
  buildGroqTokenUsage,
  toTruncationTelemetry,
  toValidTokenCount,
} from "./token-usage";

describe("token-usage helpers (src/lib/ai/token-usage.ts)", () => {
  describe("toValidTokenCount", () => {
    it("menerima angka non-negatif berhingga termasuk 0 dan menolak nilai tidak valid", () => {
      expect(toValidTokenCount(0)).toBe(0);
      expect(toValidTokenCount(4096)).toBe(4096);
      expect(toValidTokenCount(-1)).toBeUndefined();
      expect(toValidTokenCount(Number.NaN)).toBeUndefined();
      expect(toValidTokenCount(Number.POSITIVE_INFINITY)).toBeUndefined();
      expect(toValidTokenCount("100")).toBeUndefined();
      expect(toValidTokenCount(null)).toBeUndefined();
      expect(toValidTokenCount(undefined)).toBeUndefined();
    });
  });

  describe("buildGeminiTokenUsage", () => {
    it("mempertahankan candidatesTokenCount terpisah dari thoughtsTokenCount dan totalTokenCount mentah", () => {
      expect(
        buildGeminiTokenUsage({
          promptTokenCount: 89,
          candidatesTokenCount: 229,
          thoughtsTokenCount: 424,
          totalTokenCount: 742,
        })
      ).toEqual({
        promptTokens: 89,
        outputTokens: 229,
        completionTokensRaw: 229,
        thoughtsTokens: 424,
        totalTokens: 742,
        normalizationStatus: "provider_native_separate",
      });
    });

    it("mengembalikan undefined jika usage null atau kosong", () => {
      expect(buildGeminiTokenUsage(null)).toBeUndefined();
      expect(buildGeminiTokenUsage(undefined)).toBeUndefined();
      expect(buildGeminiTokenUsage({})).toBeUndefined();
    });
  });

  describe("buildGroqTokenUsage", () => {
    it("menghitung completion_tokens - reasoning_tokens saat keduanya valid dan mempertahankan total_tokens asli", () => {
      expect(
        buildGroqTokenUsage({
          prompt_tokens: 140,
          completion_tokens: 320,
          total_tokens: 460,
          completion_tokens_details: { reasoning_tokens: 180 },
        })
      ).toEqual({
        promptTokens: 140,
        outputTokens: 140,
        completionTokensRaw: 320,
        thoughtsTokens: 180,
        totalTokens: 460,
        normalizationStatus: "derived_completion_minus_reasoning",
      });
    });

    it("menjaga outputTokens bernilai 0 saat completion_tokens sama dengan reasoning_tokens", () => {
      expect(
        buildGroqTokenUsage({
          prompt_tokens: 0,
          completion_tokens: 0,
          total_tokens: 0,
          completion_tokens_details: { reasoning_tokens: 0 },
        })
      ).toEqual({
        promptTokens: 0,
        outputTokens: 0,
        completionTokensRaw: 0,
        thoughtsTokens: 0,
        totalTokens: 0,
        normalizationStatus: "derived_completion_minus_reasoning",
      });
    });

    it("menyetel outputTokens null tanpa mengarang hasil saat reasoning_tokens null/absent atau melebihi completion_tokens", () => {
      expect(
        buildGroqTokenUsage({
          prompt_tokens: 90,
          completion_tokens: 210,
          total_tokens: 300,
          completion_tokens_details: { reasoning_tokens: null },
        })
      ).toEqual({
        promptTokens: 90,
        outputTokens: null,
        completionTokensRaw: 210,
        totalTokens: 300,
        normalizationStatus: "unnormalized_reasoning_unavailable",
      });

      expect(
        buildGroqTokenUsage({
          prompt_tokens: 50,
          completion_tokens: 100,
          total_tokens: 300,
          completion_tokens_details: { reasoning_tokens: 150 },
        })
      ).toEqual({
        promptTokens: 50,
        outputTokens: null,
        completionTokensRaw: 100,
        thoughtsTokens: 150,
        totalTokens: 300,
        normalizationStatus: "unnormalized_reasoning_exceeds_completion",
      });

      expect(buildGroqTokenUsage(null)).toBeUndefined();
      expect(buildGroqTokenUsage({})).toBeUndefined();
    });
  });

  describe("toTruncationTelemetry", () => {
    it("mengekstrak metadata struktural tanpa isi teks mentah", () => {
      const rawInput = "```ts\nconst a = 1";
      const finalized = finalizeTruncatedReplyWithMetadata(rawInput);
      expect(toTruncationTelemetry(finalized)).toEqual({
        rawLengthBeforeFinalization: rawInput.length,
        finalizedLength: finalized.reply.length,
        syntheticClosingFenceAdded: true,
        syntheticClosingFenceLength: 4,
        rawHasUnclosedCodeFence: true,
        rawHasUnclosedInlineCode: false,
        rawCutMidSentenceHeuristic: true,
      });
    });
  });
});
