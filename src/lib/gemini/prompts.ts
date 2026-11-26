/**
 * src/lib/gemini/prompts.ts
 * Kompatibilitas re-export dari shared core instruction pada `src/lib/ai/prompts.ts`
 * agar seluruh provider (Gemini dan Groq) selalu memakai system instruction yang konsisten.
 */

export {
  BASE_SYSTEM_INSTRUCTION,
  LANGUAGE_MAP,
  LEVEL_MAP,
  FOCUS_MAP,
  DETAIL_LEVEL_MAP,
  detectRequestedDetailLevel,
  resolveDetailLevel,
  buildSystemInstruction,
} from "@/lib/ai/prompts";
