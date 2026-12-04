import { Loader2, PanelLeft, Plus, WifiOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatInput } from "@/components/ChatInput";
import { EmptyState } from "@/components/EmptyState";
import { MessageBubble } from "@/components/MessageBubble";
import { SettingsModal } from "@/components/SettingsModal";
import { Sidebar } from "@/components/Sidebar";
import {
  ChatApiError,
  checkHealth,
  fetchChatHistory,
  streamChatMessage,
} from "@/services/api";
import type {
  BackendStatus,
  ChatMessage,
  Conversation,
  ThemeMode,
} from "@/types/chat";
import {
  createEmptyConversation,
  deriveConversationTitle,
  generateId,
  loadActiveConversationId,
  loadConversations,
  loadSidebarOpen,
  loadTheme,
  saveActiveConversationId,
  saveConversations,
  saveSidebarOpen,
  saveTheme,
} from "@/utils/storage";

function initializeState(): {
  conversations: Conversation[];
  activeId: string;
} {
  const loaded = loadConversations();
  if (loaded.length === 0) {
    const initial = createEmptyConversation();
    return { conversations: [initial], activeId: initial.id };
  }
  const savedActive = loadActiveConversationId();
  const activeExists = loaded.some((c) => c.id === savedActive);
  return {
    conversations: loaded,
    activeId: activeExists && savedActive ? savedActive : loaded[0].id,
  };
}

export function App() {
  const [initial] = useState(initializeState);
  const [conversations, setConversations] = useState<Conversation[]>(
    initial.conversations,
  );
  const [activeId, setActiveId] = useState<string>(initial.activeId);
  const [inputValue, setInputValue] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(loadSidebarOpen);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(loadTheme);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>("checking");
  const [backendServiceName, setBackendServiceName] = useState("Agentic RAG");
  const [loadingHistoryId, setLoadingHistoryId] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const activeStreamConvIdRef = useRef<string | null>(null);
  const historyAbortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeConversation =
    conversations.find((c) => c.id === activeId) ?? conversations[0];

  // Persist conversations & active thread ID
  useEffect(() => {
    saveConversations(conversations);
  }, [conversations]);

  useEffect(() => {
    if (activeConversation) {
      saveActiveConversationId(activeConversation.id);
    }
  }, [activeConversation]);

  // Apply theme to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    saveSidebarOpen(sidebarOpen);
  }, [sidebarOpen]);

  // Check backend health
  const refreshHealth = useCallback(async () => {
    setBackendStatus("checking");
    try {
      const res = await checkHealth();
      setBackendStatus(res.status === "healthy" ? "online" : "offline");
      if (res.service) {
        setBackendServiceName(res.service);
      }
    } catch {
      setBackendStatus("offline");
    }
  }, []);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const res = await checkHealth();
        if (!active) return;
        setBackendStatus(res.status === "healthy" ? "online" : "offline");
        if (res.service) {
          setBackendServiceName(res.service);
        }
      } catch {
        if (!active) return;
        setBackendStatus("offline");
      }
    };

    void poll();
    const interval = window.setInterval(() => {
      void poll();
    }, 30000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  // Auto-scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: isGenerating ? "auto" : "smooth",
    });
  }, [activeConversation?.messages, isGenerating]);

  const syncThreadHistory = useCallback(
    async (convId: string, threadId: string) => {
      if (activeStreamConvIdRef.current === convId) {
        return;
      }

      historyAbortRef.current?.abort();
      const controller = new AbortController();
      historyAbortRef.current = controller;

      setLoadingHistoryId(convId);
      setHistoryError(null);

      try {
        const history = await fetchChatHistory(threadId, controller.signal);
        if (controller.signal.aborted || activeStreamConvIdRef.current === convId) {
          return;
        }

        if (history) {
          setBackendStatus("online");
          setConversations((prev) =>
            prev.map((conv) => {
              if (conv.id !== convId) return conv;

              const mergedMessages: ChatMessage[] = history.messages.map(
                (item, idx) => {
                  const existing =
                    conv.messages.find((m) => m.id === item.id) ??
                    (conv.messages[idx]?.role === item.role &&
                    conv.messages[idx]?.content === item.content
                      ? conv.messages[idx]
                      : undefined);

                  return {
                    id: item.id,
                    role: item.role,
                    content: item.content,
                    timestamp: existing?.timestamp ?? conv.updatedAt,
                    status: "sent",
                    stopped: existing?.stopped,
                    latencyMs: existing?.latencyMs,
                  };
                },
              );

              const firstUserMsg = mergedMessages.find((m) => m.role === "user");
              const nextTitle =
                conv.title === "New Chat" && firstUserMsg
                  ? deriveConversationTitle(firstUserMsg.content)
                  : conv.title;

              return {
                ...conv,
                title: nextTitle,
                messages: mergedMessages,
              };
            }),
          );
        }
      } catch (error) {
        if (error instanceof ChatApiError && error.isCanceled) {
          return;
        }
        setHistoryError(
          error instanceof Error
            ? error.message
            : "Failed to load thread history.",
        );
      } finally {
        if (historyAbortRef.current === controller) {
          historyAbortRef.current = null;
          setLoadingHistoryId((prev) => (prev === convId ? null : prev));
        }
      }
    },
    [],
  );

  // Sync active thread from backend on initial load if it already has messages
  useEffect(() => {
    const initialConv = initial.conversations.find(
      (c) => c.id === initial.activeId,
    );
    if (!initialConv || initialConv.messages.length === 0) return;

    const controller = new AbortController();
    historyAbortRef.current = controller;

    void (async () => {
      try {
        const history = await fetchChatHistory(
          initialConv.threadId,
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          !history ||
          activeStreamConvIdRef.current === initialConv.id
        ) {
          return;
        }
        setConversations((prev) =>
          prev.map((conv) => {
            if (conv.id !== initialConv.id) return conv;
            const mergedMessages: ChatMessage[] = history.messages.map(
              (item, idx) => {
                const existing =
                  conv.messages.find((m) => m.id === item.id) ??
                  (conv.messages[idx]?.role === item.role &&
                  conv.messages[idx]?.content === item.content
                    ? conv.messages[idx]
                    : undefined);
                return {
                  id: item.id,
                  role: item.role,
                  content: item.content,
                  timestamp: existing?.timestamp ?? conv.updatedAt,
                  status: "sent",
                  stopped: existing?.stopped,
                  latencyMs: existing?.latencyMs,
                };
              },
            );
            return { ...conv, messages: mergedMessages };
          }),
        );
      } catch {
        // Keep locally cached history if backend is offline on initial mount
      }
    })();

    return () => {
      controller.abort();
    };
  }, [initial]);

  const handleSelectConversation = useCallback(
    (id: string) => {
      setActiveId(id);
      setHistoryError(null);
      const selected = conversations.find((c) => c.id === id);
      if (selected) {
        void syncThreadHistory(selected.id, selected.threadId);
      }
    },
    [conversations, syncThreadHistory],
  );

  const handleNewConversation = useCallback(() => {
    if (isGenerating) {
      abortControllerRef.current?.abort();
      setIsGenerating(false);
    }
    historyAbortRef.current?.abort();
    setLoadingHistoryId(null);
    setHistoryError(null);
    const existingEmpty = conversations.find((c) => c.messages.length === 0);
    if (existingEmpty) {
      setActiveId(existingEmpty.id);
      return;
    }
    const fresh = createEmptyConversation();
    setConversations((prev) => [fresh, ...prev]);
    setActiveId(fresh.id);
  }, [conversations, isGenerating]);

  // Global shortcut: Ctrl/Cmd + K for New Chat
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        handleNewConversation();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleNewConversation]);

  const handleRenameConversation = (id: string, title: string) => {
    setConversations((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, title, updatedAt: new Date().toISOString() } : c,
      ),
    );
  };

  const handleDeleteConversation = (id: string) => {
    if (id === activeId && isGenerating) {
      abortControllerRef.current?.abort();
      setIsGenerating(false);
    }
    if (id === activeId) {
      historyAbortRef.current?.abort();
      setLoadingHistoryId(null);
      setHistoryError(null);
    }
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (remaining.length === 0) {
        const fresh = createEmptyConversation();
        setActiveId(fresh.id);
        return [fresh];
      }
      if (id === activeId) {
        setActiveId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleClearAllConversations = () => {
    if (isGenerating) {
      abortControllerRef.current?.abort();
      setIsGenerating(false);
    }
    historyAbortRef.current?.abort();
    setLoadingHistoryId(null);
    setHistoryError(null);
    const fresh = createEmptyConversation();
    setConversations([fresh]);
    setActiveId(fresh.id);
  };

  const updateAssistantPlaceholder = (
    convId: string,
    assistantId: string,
    patch: Partial<ChatMessage>,
  ) => {
    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== convId) return conv;
        return {
          ...conv,
          updatedAt: new Date().toISOString(),
          messages: conv.messages.map((msg) =>
            msg.id === assistantId ? { ...msg, ...patch } : msg,
          ),
        };
      }),
    );
  };

  const executeQuery = async (
    targetConv: Conversation,
    queryText: string,
    options?: { replaceAssistantId?: string },
  ) => {
    const trimmed = queryText.trim();
    if (!trimmed || isGenerating) return;

    const nowIso = new Date().toISOString();
    const assistantMsgId = options?.replaceAssistantId ?? generateId();
    const pendingAssistantMsg: ChatMessage = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      timestamp: nowIso,
      status: "pending",
    };

    if (options?.replaceAssistantId) {
      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === targetConv.id
            ? {
                ...conv,
                updatedAt: nowIso,
                messages: conv.messages.map((msg) =>
                  msg.id === assistantMsgId ? pendingAssistantMsg : msg,
                ),
              }
            : conv,
        ),
      );
    } else {
      const userMsg: ChatMessage = {
        id: generateId(),
        role: "user",
        content: trimmed,
        timestamp: nowIso,
        status: "sent",
      };

      const isFirstMessage = targetConv.messages.length === 0;

      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === targetConv.id
            ? {
                ...conv,
                title: isFirstMessage
                  ? deriveConversationTitle(trimmed)
                  : conv.title,
                updatedAt: nowIso,
                messages: [...conv.messages, userMsg, pendingAssistantMsg],
              }
            : conv,
        ),
      );
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    activeStreamConvIdRef.current = targetConv.id;
    setIsGenerating(true);

    let streamedContent = "";

    try {
      const response = await streamChatMessage(
        {
          query: trimmed,
          thread_id: targetConv.threadId,
        },
        {
          signal: controller.signal,
          onChunk: (_chunk, accumulated) => {
            streamedContent = accumulated;
            updateAssistantPlaceholder(targetConv.id, assistantMsgId, {
              content: accumulated,
              status: "streaming",
              stopped: false,
              errorMessage: undefined,
            });
          },
        },
      );

      setBackendStatus("online");

      updateAssistantPlaceholder(targetConv.id, assistantMsgId, {
        content: response.answer,
        status: "sent",
        stopped: false,
        timestamp: new Date().toISOString(),
        latencyMs: response.latencyMs,
      });
    } catch (error) {
      if (error instanceof ChatApiError && error.isCanceled) {
        if (streamedContent.length > 0) {
          updateAssistantPlaceholder(targetConv.id, assistantMsgId, {
            content: streamedContent,
            status: "sent",
            stopped: true,
            timestamp: new Date().toISOString(),
          });
        } else {
          updateAssistantPlaceholder(targetConv.id, assistantMsgId, {
            status: "error",
            errorMessage: "Generation was stopped.",
          });
        }
      } else if (error instanceof ChatApiError) {
        if (error.code === "NETWORK_ERROR") {
          setBackendStatus("offline");
        }
        updateAssistantPlaceholder(targetConv.id, assistantMsgId, {
          content: streamedContent,
          status: "error",
          errorMessage: error.message,
          requestId: error.requestId ?? undefined,
        });
      } else {
        updateAssistantPlaceholder(targetConv.id, assistantMsgId, {
          content: streamedContent,
          status: "error",
          errorMessage: "An unexpected error occurred.",
        });
      }
    } finally {
      abortControllerRef.current = null;
      activeStreamConvIdRef.current = null;
      setIsGenerating(false);
    }
  };

  const handleSend = () => {
    if (!activeConversation) return;
    const text = inputValue;
    setInputValue("");
    void executeQuery(activeConversation, text);
  };

  const handlePromptSelect = (prompt: string) => {
    if (!activeConversation) return;
    void executeQuery(activeConversation, prompt);
  };

  const handleStop = () => {
    abortControllerRef.current?.abort();
  };

  const handleRetryAtMessage = (assistantMsgIndex: number) => {
    if (!activeConversation || isGenerating) return;
    const msgs = activeConversation.messages;
    const targetMsg = msgs[assistantMsgIndex];
    if (!targetMsg || targetMsg.role !== "assistant") return;

    // Find preceding user message
    let userQuery = "";
    for (let i = assistantMsgIndex - 1; i >= 0; i--) {
      if (msgs[i].role === "user") {
        userQuery = msgs[i].content;
        break;
      }
    }
    if (!userQuery) return;

    void executeQuery(activeConversation, userQuery, {
      replaceAssistantId: targetMsg.id,
    });
  };

  const messages = activeConversation?.messages ?? [];
  const lastAssistantIndex = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return i;
    }
    return -1;
  })();

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[var(--bg-primary)] text-[var(--text-primary)]">
      <Sidebar
        conversations={conversations}
        activeId={activeConversation?.id ?? ""}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        theme={theme}
        onToggleTheme={() =>
          setTheme((prev) => (prev === "dark" ? "light" : "dark"))
        }
        backendStatus={backendStatus}
        backendServiceName={backendServiceName}
        onRefreshHealth={() => void refreshHealth()}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* Main chat area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-primary)]/90 px-4 backdrop-blur-sm">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen((prev) => !prev)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              aria-label="Toggle sidebar"
              title="Toggle sidebar"
            >
              <PanelLeft className="h-4 w-4" />
            </button>

            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {activeConversation?.title ?? "New Chat"}
              </h2>
              <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                {activeConversation?.threadId}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {backendStatus === "offline" && (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-xs font-medium text-red-400 transition hover:bg-red-500/20"
                title="Backend is offline. Click to check settings."
              >
                <WifiOff className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Backend Offline</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleNewConversation}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
              title="New Chat (Ctrl+K)"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New Chat</span>
            </button>
          </div>
        </header>

        {/* Messages viewport */}
        <main className="flex-1 overflow-y-auto">
          {historyError && (
            <div className="mx-auto mt-3 w-full max-w-3xl px-3 sm:px-6">
              <div className="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-300">
                <span>Could not refresh thread history: {historyError}</span>
                {activeConversation && (
                  <button
                    type="button"
                    onClick={() =>
                      void syncThreadHistory(
                        activeConversation.id,
                        activeConversation.threadId,
                      )
                    }
                    className="ml-3 shrink-0 rounded-lg border border-amber-500/30 px-2 py-0.5 font-medium hover:bg-amber-500/20"
                  >
                    Retry
                  </button>
                )}
              </div>
            </div>
          )}

          {loadingHistoryId === activeConversation?.id &&
          messages.length === 0 ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-[var(--text-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
              <span>Loading conversation history...</span>
            </div>
          ) : messages.length === 0 ? (
            <EmptyState onSelectPrompt={handlePromptSelect} />
          ) : (
            <div className="mx-auto w-full max-w-3xl space-y-2 px-3 py-6 sm:px-6">
              {loadingHistoryId === activeConversation?.id && (
                <div className="flex items-center justify-center gap-1.5 pb-1 text-[11px] text-[var(--text-muted)]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Syncing thread history...</span>
                </div>
              )}
              {messages.map((msg, idx) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  isLastAssistant={idx === lastAssistantIndex}
                  isGenerating={isGenerating}
                  onRetry={
                    msg.role === "assistant"
                      ? () => handleRetryAtMessage(idx)
                      : undefined
                  }
                />
              ))}
              <div ref={messagesEndRef} />
            </div>
          )}
        </main>

        {/* Input composer */}
        <footer className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 pt-3 pb-4 sm:px-6">
          <div className="mx-auto w-full max-w-3xl">
            <ChatInput
              value={inputValue}
              onChange={setInputValue}
              onSend={handleSend}
              onStop={handleStop}
              isGenerating={isGenerating}
            />
            <p className="mt-2 text-center text-[11px] text-[var(--text-muted)]">
              Connected to <span className="font-mono">/api/v1/chat/</span> ·{" "}
              <kbd className="rounded border border-[var(--border-subtle)] px-1 py-0.5 font-mono text-[10px]">
                Ctrl/⌘ K
              </kbd>{" "}
              for new thread
            </p>
          </div>
        </footer>
      </div>

      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onApiUrlSaved={() => void refreshHealth()}
        onClearAllConversations={handleClearAllConversations}
        conversationCount={conversations.length}
      />
    </div>
  );
}

export default App;
