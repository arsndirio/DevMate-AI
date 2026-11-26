"use client";

/**
 * src/app/page.tsx
 * Layar utama DevMate AI yang terhubung ke endpoint server POST /api/chat (Google Gemini API).
 * Menangani pengiriman pesan kontekstual, indikator pemrosesan, penanganan error, dan mekanisme retry.
 */

import { useState, useRef, useEffect } from "react";
import type {
  AIProviderId,
  AnalysisFocus,
  ChatConversation,
  ChatMessage,
  ConversationRequestState,
  SuggestionCard,
  SupportedAIModelId,
} from "@/types/chat";
import { type AnalysisSettingsInput } from "@/validations/chat";
import { useChatHistory } from "@/hooks/useChatHistory";
import { useSettings } from "@/hooks/useSettings";
import { useProviderAvailability } from "@/lib/ai/provider-status-context";
import {
  DEFAULT_AI_PROVIDER,
  DEFAULT_GROQ_MODEL_ID,
  getModelOptionByProvider,
  isModelSupportedByProvider,
} from "@/lib/ai/model-catalog";
import { serializeMessagesForApi } from "@/lib/ai/context-trim";
import { isAbortError } from "@/lib/ai/cancellation";
import { redactSecrets } from "@/lib/security/sanitize";
import { SAMPLE_CONVERSATIONS } from "@/lib/data/sampleConversations";
import { Header } from "@/components/layout/Header";
import { Sidebar } from "@/components/layout/Sidebar";
import { LandingView } from "@/components/layout/LandingView";
import { WorkspaceSkeleton } from "@/components/layout/WorkspaceSkeleton";
import { WelcomeState } from "@/components/chat/WelcomeState";
import { MessageBubble } from "@/components/chat/MessageBubble";
import { ChatComposer } from "@/components/chat/ChatComposer";
import { AnalysisSettingsModal } from "@/components/chat/AnalysisSettingsModal";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

const CANCELLED_REQUEST_MESSAGE =
  "Permintaan dibatalkan. Klik Coba Lagi untuk mengirim ulang.";

let idSequence = 0;

function createUniqueId(prefix: string): string {
  idSequence += 1;
  return `${prefix}-${Date.now()}-${idSequence}`;
}

function formatLocalTime(isoTimestamp?: string): string {
  if (isoTimestamp && isoTimestamp.includes("T")) {
    const parsedMs = Date.parse(isoTimestamp);
    if (!Number.isNaN(parsedMs)) {
      return new Date(parsedMs).toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
      });
    }
  }
  return new Date().toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface RequestSendOptions {
  provider?: AIProviderId;
  model?: string | undefined;
  failedMessageId?: string | undefined;
}

function resolveRequestTarget(
  options: RequestSendOptions | undefined,
  selectedProvider: AIProviderId,
  settingsModel: string | undefined
): { provider: AIProviderId; model: SupportedAIModelId | undefined } {
  const provider: AIProviderId = options?.provider ?? selectedProvider;
  const candidateModel = options?.provider ? options.model : settingsModel;
  const model =
    candidateModel && isModelSupportedByProvider(provider, candidateModel)
      ? candidateModel
      : provider === "groq"
        ? DEFAULT_GROQ_MODEL_ID
        : undefined;

  return { provider, model };
}

function buildRequestState(params: {
  status: ConversationRequestState["status"];
  errorMessage?: string | undefined;
  provider?: AIProviderId | undefined;
  model?: string | undefined;
  failedMessageId?: string | undefined;
}): ConversationRequestState {
  const state: ConversationRequestState = {
    status: params.status,
  };
  if (params.errorMessage !== undefined && params.errorMessage.trim()) {
    state.errorMessage = redactSecrets(params.errorMessage);
  }
  if (params.provider !== undefined) {
    state.provider = params.provider;
  }
  if (params.model !== undefined && params.model.trim()) {
    state.model = params.model;
  }
  if (params.failedMessageId !== undefined && params.failedMessageId.trim()) {
    state.failedMessageId = params.failedMessageId;
  }
  return state;
}

interface ChatApiSuccessResponse {
  reply: string;
  model: string;
  provider?: AIProviderId;
  fallbackUsed?: boolean;
  primaryErrorCode?: string | null;
  timestamp: string;
}

interface ChatApiErrorResponse {
  error?: {
    code?: string;
    message?: string;
  };
}

export default function HomePage() {
  const {
    conversations,
    activeConversationId,
    isWorkspaceEntered,
    isHydrated,
    setConversations,
    setActiveConversationId,
    setIsWorkspaceEntered,
    deleteConversation,
    clearAllConversations,
    resetToSampleConversations,
  } = useChatHistory();

  const { settings, updateSettings } = useSettings();
  const providerAvailability = useProviderAvailability();
  const selectedProvider: AIProviderId = settings.provider ?? DEFAULT_AI_PROVIDER;

  const isConversationSending = (conversationId: string | null | undefined): boolean =>
    Boolean(conversationId && sendingConversationIds.includes(conversationId));

  const handleProviderChange = (provider: AIProviderId) => {
    if (isConversationSending(activeConversationId)) return;
    updateSettings({
      ...settings,
      provider,
      model: provider === "groq" ? DEFAULT_GROQ_MODEL_ID : undefined,
    });
  };

  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [sendingConversationIds, setSendingConversationIds] = useState<ReadonlyArray<string>>([]);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const requestControllersRef = useRef<Map<string, AbortController>>(new Map());

  const abortConversationRequest = (conversationId: string) => {
    const controller = requestControllersRef.current.get(conversationId);
    if (controller) {
      controller.abort();
      requestControllersRef.current.delete(conversationId);
    }
    setSendingConversationIds((prev) => prev.filter((id) => id !== conversationId));
  };

  const abortAllRequests = () => {
    for (const controller of requestControllersRef.current.values()) {
      controller.abort();
    }
    requestControllersRef.current.clear();
    setSendingConversationIds([]);
  };

  useEffect(() => {
    const controllers = requestControllersRef.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
    };
  }, []);

  const handleCancelRequest = () => {
    if (!activeConversationId) return;
    requestControllersRef.current.get(activeConversationId)?.abort();
  };

  const activeConversation = conversations.find((c) => c.id === activeConversationId);
  const messageCount = activeConversation?.messages.length ?? 0;
  const lastActiveMessage =
    activeConversation && activeConversation.messages.length > 0
      ? activeConversation.messages[activeConversation.messages.length - 1]
      : undefined;

  const isActiveConversationSending = Boolean(
    activeConversation &&
      sendingConversationIds.includes(activeConversation.id) &&
      activeConversation.requestState?.status === "sending"
  );

  const activeAlertState =
    !isActiveConversationSending &&
    activeConversation?.requestState &&
    (activeConversation.requestState.status === "error" ||
      activeConversation.requestState.status === "cancelled") &&
    lastActiveMessage?.role === "user"
      ? activeConversation.requestState
      : null;

  const activeAlertStatus = activeAlertState?.status ?? null;

  useEffect(() => {
    if (messageCount === 0 && !isActiveConversationSending && !activeAlertStatus) return;
    if (typeof messagesEndRef.current?.scrollIntoView === "function") {
      messagesEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messageCount, isActiveConversationSending, activeAlertStatus]);

  const handleEnterWorkspace = () => {
    setIsWorkspaceEntered(true);
    setActiveConversationId(null);
  };

  const handleOpenSampleCase = () => {
    setIsWorkspaceEntered(true);
    const sampleConv = SAMPLE_CONVERSATIONS[0];
    if (!sampleConv) {
      setActiveConversationId(null);
      return;
    }
    const existingSample = conversations.find((c) => c.id === sampleConv.id);
    if (existingSample) {
      setActiveConversationId(existingSample.id);
      return;
    }
    setConversations((prev) => [sampleConv, ...prev]);
    setActiveConversationId(sampleConv.id);
  };

  const handleBackToLanding = () => {
    setIsWorkspaceEntered(false);
  };

  const handleNewChat = () => {
    setIsWorkspaceEntered(true);
    setActiveConversationId(null);
    setPrompt("");
  };

  const handleSelectConversation = (id: string) => {
    setIsWorkspaceEntered(true);
    setActiveConversationId(id);
  };

  const handleSelectSuggestion = (suggestion: SuggestionCard) => {
    if (
      suggestion.sampleConversationId &&
      conversations.some((c) => c.id === suggestion.sampleConversationId)
    ) {
      setActiveConversationId(suggestion.sampleConversationId);
    } else {
      setPrompt(suggestion.prompt);
    }
  };

  const updateConversationRequestState = (
    targetConvId: string,
    requestState: ConversationRequestState
  ) => {
    setConversations((prev) =>
      prev.map((conv) => (conv.id === targetConvId ? { ...conv, requestState } : conv))
    );
  };

  const sendConversationToApi = async (
    targetConvId: string,
    conversationMessages: ReadonlyArray<ChatMessage>,
    options?: RequestSendOptions
  ) => {
    requestControllersRef.current.get(targetConvId)?.abort();
    const controller = new AbortController();
    requestControllersRef.current.set(targetConvId, controller);
    setSendingConversationIds((prev) =>
      prev.includes(targetConvId) ? prev : [...prev, targetConvId]
    );

    const { provider: targetProvider, model: targetModel } = resolveRequestTarget(
      options,
      selectedProvider,
      settings.model
    );
    const lastUserMessageId =
      options?.failedMessageId ?? conversationMessages[conversationMessages.length - 1]?.id;

    const buildFailureState = (
      status: "error" | "cancelled",
      message: string
    ): ConversationRequestState =>
      buildRequestState({
        status,
        errorMessage: message,
        provider: targetProvider,
        model: targetModel,
        failedMessageId: lastUserMessageId,
      });

    updateConversationRequestState(
      targetConvId,
      buildRequestState({
        status: "sending",
        provider: targetProvider,
        model: targetModel,
        failedMessageId: lastUserMessageId,
      })
    );

    try {
      const requestSettings: AnalysisSettingsInput = {
        responseLanguage: settings.responseLanguage,
        experienceLevel: settings.experienceLevel,
        programmingLanguage: settings.programmingLanguage,
        analysisFocus: settings.analysisFocus,
        ...(settings.detailLevel ? { detailLevel: settings.detailLevel } : {}),
        provider: targetProvider,
        ...(targetModel ? { model: targetModel } : {}),
      };

      const payload = {
        messages: serializeMessagesForApi(conversationMessages),
        settings: requestSettings,
        provider: targetProvider,
        ...(targetProvider === "groq"
          ? { model: targetModel ?? DEFAULT_GROQ_MODEL_ID }
          : targetModel
            ? { model: targetModel }
            : {}),
      };

      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (controller.signal.aborted) {
        updateConversationRequestState(
          targetConvId,
          buildFailureState("cancelled", CANCELLED_REQUEST_MESSAGE)
        );
        return;
      }

      const data = (await response.json().catch(() => null)) as
        | ChatApiSuccessResponse
        | ChatApiErrorResponse
        | null;

      if (
        controller.signal.aborted ||
        response.status === 499 ||
        (data && "error" in data && data.error?.code === "REQUEST_CANCELLED")
      ) {
        updateConversationRequestState(
          targetConvId,
          buildFailureState("cancelled", CANCELLED_REQUEST_MESSAGE)
        );
        return;
      }

      if (!response.ok) {
        const errorMessage =
          data && "error" in data && typeof data.error?.message === "string"
            ? data.error.message
            : "Gagal memproses permintaan ke layanan AI. Silakan coba lagi.";

        updateConversationRequestState(
          targetConvId,
          buildFailureState("error", errorMessage)
        );
        return;
      }

      const replyText =
        data && "reply" in data && typeof data.reply === "string" ? data.reply.trim() : "";

      if (!replyText) {
        updateConversationRequestState(
          targetConvId,
          buildFailureState(
            "error",
            "Respons dari layanan AI kosong atau tidak valid. Silakan coba kembali."
          )
        );
        return;
      }

      const replyTimestamp = formatLocalTime(
        data && "timestamp" in data && typeof data.timestamp === "string"
          ? data.timestamp
          : undefined
      );

      const resolvedProvider =
        data && "provider" in data && data.provider ? data.provider : targetProvider;
      const resolvedModel =
        data && "model" in data && typeof data.model === "string" ? data.model : targetModel;
      const fallbackUsed =
        data && "fallbackUsed" in data && typeof data.fallbackUsed === "boolean"
          ? data.fallbackUsed
          : undefined;
      const primaryErrorCode =
        data && "primaryErrorCode" in data && data.primaryErrorCode !== undefined
          ? data.primaryErrorCode
          : undefined;

      const assistantMessage: ChatMessage = {
        id: createUniqueId("msg-bot"),
        role: "assistant",
        content: replyText,
        timestamp: replyTimestamp,
        isSample: false,
        provider: resolvedProvider,
        model: resolvedModel,
        ...(fallbackUsed !== undefined ? { fallbackUsed } : {}),
        ...(primaryErrorCode !== undefined ? { primaryErrorCode } : {}),
      };

      const successState = buildRequestState({
        status: "success",
        provider: resolvedProvider,
        model: resolvedModel,
      });

      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === targetConvId
            ? {
                ...conv,
                messages: [...conv.messages, assistantMessage],
                updatedAt: "Baru saja",
                requestState: successState,
              }
            : conv
        )
      );
    } catch (error: unknown) {
      if (controller.signal.aborted || isAbortError(error)) {
        updateConversationRequestState(
          targetConvId,
          buildFailureState("cancelled", CANCELLED_REQUEST_MESSAGE)
        );
        return;
      }

      updateConversationRequestState(
        targetConvId,
        buildFailureState(
          "error",
          "Tidak dapat terhubung ke server. Periksa koneksi jaringan Anda dan coba lagi."
        )
      );
    } finally {
      if (requestControllersRef.current.get(targetConvId) === controller) {
        requestControllersRef.current.delete(targetConvId);
        setSendingConversationIds((prev) => prev.filter((id) => id !== targetConvId));
      }
    }
  };

  const handleSubmitMessage = async (
    text: string,
    options?: { forceNewConversation?: boolean }
  ) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (
      !options?.forceNewConversation &&
      activeConversationId &&
      isConversationSending(activeConversationId)
    ) {
      return;
    }

    setIsWorkspaceEntered(true);

    const currentTime = formatLocalTime();

    const userMessage: ChatMessage = {
      id: createUniqueId("msg-user"),
      role: "user",
      content: trimmed,
      timestamp: currentTime,
    };

    const { provider: initialProvider, model: initialModel } = resolveRequestTarget(
      undefined,
      selectedProvider,
      settings.model
    );
    const initialSendingState = buildRequestState({
      status: "sending",
      provider: initialProvider,
      model: initialModel,
      failedMessageId: userMessage.id,
    });

    setPrompt("");

    if (!options?.forceNewConversation && activeConversationId && activeConversation) {
      const updatedMessages = [...activeConversation.messages, userMessage];
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversationId
            ? {
                ...c,
                messages: updatedMessages,
                updatedAt: "Baru saja",
                requestState: initialSendingState,
              }
            : c
        )
      );
      await sendConversationToApi(activeConversationId, updatedMessages, {
        provider: initialProvider,
        model: initialModel,
        failedMessageId: userMessage.id,
      });
    } else {
      const newConvId = createUniqueId("conv");
      const newMessages = [userMessage];
      const newConversation: ChatConversation = {
        id: newConvId,
        title: trimmed.slice(0, 36) + (trimmed.length > 36 ? "..." : ""),
        updatedAt: "Baru saja",
        preview: trimmed.slice(0, 48) + "...",
        category: "today",
        messages: newMessages,
        requestState: initialSendingState,
      };

      setConversations((prev) => [newConversation, ...prev]);
      setActiveConversationId(newConvId);
      await sendConversationToApi(newConvId, newMessages, {
        provider: initialProvider,
        model: initialModel,
        failedMessageId: userMessage.id,
      });
    }
  };

  const handleRetry = async () => {
    if (!activeConversation || isConversationSending(activeConversation.id)) return;
    const lastMessage = activeConversation.messages[activeConversation.messages.length - 1];
    if (!lastMessage || lastMessage.role !== "user") return;

    const retryProvider = activeConversation.requestState?.provider ?? selectedProvider;
    const retryModel = activeConversation.requestState?.model;
    const failedMessageId = activeConversation.requestState?.failedMessageId ?? lastMessage.id;

    await sendConversationToApi(activeConversation.id, activeConversation.messages, {
      provider: retryProvider,
      model: retryModel,
      failedMessageId,
    });
  };

  const handleRetryWithSelectedModel = async () => {
    if (!activeConversation || isConversationSending(activeConversation.id)) return;
    const lastMessage = activeConversation.messages[activeConversation.messages.length - 1];
    if (!lastMessage || lastMessage.role !== "user") return;

    const nextModel = selectedProvider === "groq" ? DEFAULT_GROQ_MODEL_ID : undefined;
    const failedMessageId = activeConversation.requestState?.failedMessageId ?? lastMessage.id;

    await sendConversationToApi(activeConversation.id, activeConversation.messages, {
      provider: selectedProvider,
      model: nextModel,
      failedMessageId,
    });
  };

  const handleDeleteConversation = (id: string) => {
    abortConversationRequest(id);
    deleteConversation(id);
  };

  const handleClearAllConversations = () => {
    abortAllRequests();
    clearAllConversations();
    setPrompt("");
  };

  const handleResetToDefault = () => {
    abortAllRequests();
    resetToSampleConversations();
    setPrompt("");
  };

  const handleSubmitFromLanding = (text: string) =>
    handleSubmitMessage(text, { forceNewConversation: true });

  const handleSelectFocusFromLanding = (focus: AnalysisFocus) => {
    updateSettings({
      ...settings,
      analysisFocus: focus,
    });
  };

  if (!isHydrated) {
    return <WorkspaceSkeleton />;
  }

  if (!isWorkspaceEntered) {
    return (
      <>
        <LandingView
          prompt={prompt}
          onPromptChange={setPrompt}
          onSubmitPrompt={handleSubmitFromLanding}
          onEnterWorkspace={handleEnterWorkspace}
          onOpenSampleCase={handleOpenSampleCase}
          onOpenSettings={() => setIsSettingsOpen(true)}
          isLoading={isActiveConversationSending}
          selectedProvider={selectedProvider}
          onProviderChange={handleProviderChange}
          providerAvailability={providerAvailability}
          settings={settings}
          onSelectFocus={handleSelectFocusFromLanding}
        />

        <AnalysisSettingsModal
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          settings={settings}
          onSave={updateSettings}
        />
      </>
    );
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-white font-sans text-zinc-900 antialiased">
      {/* Sidebar Navigasi Kiri */}
      <Sidebar
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        conversations={conversations}
        activeConversationId={activeConversationId}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onDeleteConversation={handleDeleteConversation}
        onClearAllConversations={handleClearAllConversations}
        onResetToDefault={handleResetToDefault}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onBackToLanding={handleBackToLanding}
      />

      {/* Main Content Area */}
      <div className="flex flex-col flex-1 h-full min-w-0 bg-white overflow-hidden">
        {/* Header */}
        <Header
          conversationTitle={activeConversation ? activeConversation.title : "Percakapan Baru"}
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
          onNewChat={handleNewChat}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />

        {/* Chat / Welcome Area (Scrollable) */}
        <main className="flex-1 overflow-y-auto px-4 pt-5 pb-8 md:px-8">
          {activeConversation ? (
            <div className="max-w-3xl mx-auto space-y-5">
              {/* Context header */}
              <div className="pb-3 border-b border-zinc-100 flex items-center justify-between text-xs text-zinc-500">
                <span className="font-medium text-zinc-700 truncate pr-4">{activeConversation.title}</span>
                <span className="text-[11px] text-zinc-400 shrink-0">{activeConversation.updatedAt}</span>
              </div>

              {/* Message List */}
              {activeConversation.messages.map((message) => (
                <MessageBubble key={message.id} message={message} />
              ))}

              {/* Indikator Pemrosesan AI */}
              {isActiveConversationSending ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="my-4 max-w-sm mr-auto flex items-center justify-between gap-4 rounded-xl border border-zinc-200/80 bg-zinc-50/80 px-3.5 py-2.5 text-xs text-zinc-600"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-zinc-500 border-t-transparent" />
                    <span>DevMate sedang menganalisis...</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelRequest}
                    className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 transition-colors cursor-pointer"
                  >
                    Batalkan
                  </button>
                </div>
              ) : null}

              {/* Pesan Error / Pembatalan & Tombol Retry */}
              {activeAlertState ? (
                <div
                  role="alert"
                  data-request-status={activeAlertState.status}
                  className={
                    activeAlertState.status === "cancelled"
                      ? "my-4 p-3.5 rounded-lg border border-zinc-200 bg-zinc-50 text-xs text-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      : "my-4 p-3.5 rounded-lg border border-red-200 bg-red-50/80 text-xs text-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  }
                >
                  <div className="flex items-start gap-2">
                    <Icon
                      name="info"
                      size={15}
                      className={
                        activeAlertState.status === "cancelled"
                          ? "text-zinc-500 shrink-0 mt-0.5"
                          : "text-red-600 shrink-0 mt-0.5"
                      }
                    />
                    <span className="leading-relaxed">
                      {activeAlertState.errorMessage ??
                        (activeAlertState.status === "cancelled"
                          ? CANCELLED_REQUEST_MESSAGE
                          : "Gagal memproses permintaan ke layanan AI. Silakan coba lagi.")}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-center">
                    {activeAlertState.provider &&
                    selectedProvider !== activeAlertState.provider &&
                    providerAvailability[selectedProvider] ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleRetryWithSelectedModel}
                        disabled={isActiveConversationSending}
                        className="border-zinc-300 text-zinc-800 hover:bg-zinc-100"
                      >
                        <span>Coba via {getModelOptionByProvider(selectedProvider).shortLabel}</span>
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      icon="refresh"
                      onClick={handleRetry}
                      disabled={isActiveConversationSending}
                      className={
                        activeAlertState.status === "cancelled"
                          ? "border-zinc-300 text-zinc-800 hover:bg-zinc-100"
                          : "border-red-300 text-red-800 hover:bg-red-100/70"
                      }
                    >
                      <span>Coba Lagi</span>
                    </Button>
                  </div>
                </div>
              ) : null}

              <div ref={messagesEndRef} aria-hidden="true" />
            </div>
          ) : (
            <WelcomeState
              onSelectSuggestion={handleSelectSuggestion}
              settings={settings}
              onOpenSettings={() => setIsSettingsOpen(true)}
            />
          )}
        </main>

        {/* Bottom Composer */}
        <footer className="border-t border-zinc-100 bg-white/95 backdrop-blur-xs pt-3 shrink-0">
          <ChatComposer
            prompt={prompt}
            onPromptChange={setPrompt}
            onSubmit={handleSubmitMessage}
            onOpenSettings={() => setIsSettingsOpen(true)}
            isLoading={isActiveConversationSending}
            selectedProvider={selectedProvider}
            onProviderChange={handleProviderChange}
            providerAvailability={providerAvailability}
          />
        </footer>
      </div>

      {/* Modal Pengaturan Analisis */}
      <AnalysisSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onSave={updateSettings}
      />
    </div>
  );
}
