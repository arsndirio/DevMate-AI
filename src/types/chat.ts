/**
 * src/types/chat.ts
 * Type definitions untuk domain chat, percakapan, dan pengaturan analisis DevMate AI.
 */

export type MessageRole = "user" | "assistant";

export type AIProviderId = "gemini" | "groq";

export type SupportedAIModelId =
  | "gemini-4-hydrogen"
  | "gemini-3.6-flash"
  | "gemini-3.5-flash-lite"
  | "qwen/qwen3.8-27b";

export interface AIModelOption {
  id: AIProviderId;
  provider: AIProviderId;
  modelId: SupportedAIModelId;
  label: string;
  shortLabel: string;
  providerName: string;
}

export interface ProviderAvailabilityMap {
  gemini: boolean;
  groq: boolean;
}

export interface CodeSnippet {
  language: string;
  code: string;
  filename?: string;
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  timestamp: string;
  codeSnippet?: CodeSnippet;
  isSample?: boolean;
  provider?: AIProviderId | undefined;
  model?: string | undefined;
  fallbackUsed?: boolean | undefined;
  primaryErrorCode?: string | null | undefined;
}

export type ConversationCategory = "today" | "yesterday" | "earlier";

export type ChatRequestStatus = "sending" | "success" | "error" | "cancelled";

export interface ConversationRequestState {
  status: ChatRequestStatus;
  errorMessage?: string | undefined;
  provider?: AIProviderId | undefined;
  model?: string | undefined;
  failedMessageId?: string | undefined;
}

export interface ChatConversation {
  id: string;
  title: string;
  updatedAt: string;
  preview: string;
  category: ConversationCategory;
  messages: ChatMessage[];
  requestState?: ConversationRequestState | undefined;
}

export type ResponseLanguage = "id" | "en";
export type ExperienceLevel = "beginner" | "intermediate" | "senior";
export type ProgrammingLanguage = "auto" | "typescript" | "javascript" | "python" | "go" | "php";
export type AnalysisFocus = "error" | "review" | "optimize" | "refactor";
export type ResponseDetailLevel = "concise" | "balanced" | "deep";

export interface AnalysisSettings {
  responseLanguage: ResponseLanguage;
  experienceLevel: ExperienceLevel;
  programmingLanguage: ProgrammingLanguage;
  analysisFocus: AnalysisFocus;
  detailLevel?: ResponseDetailLevel | undefined;
  provider?: AIProviderId | undefined;
  model?: SupportedAIModelId | undefined;
}

export interface SuggestionCard {
  id: string;
  title: string;
  description: string;
  prompt: string;
  category: AnalysisFocus;
  sampleConversationId?: string;
}
