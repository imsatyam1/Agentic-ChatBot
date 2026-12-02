import { PanelLeft, Plus, WifiOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatInput } from "@/components/ChatInput";
import { EmptyState } from "@/components/EmptyState";
import { MessageBubble } from "@/components/MessageBubble";
import { SettingsModal } from "@/components/SettingsModal";
import { Sidebar } from "@/components/Sidebar";
import { ChatApiError, checkHealth, sendChatMessage } from "@/services/api";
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
  loadTheme,
  saveActiveConversationId,
  saveConversations,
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
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(loadTheme);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>("checking");
  const [backendServiceName, setBackendServiceName] = useState("Agentic RAG");

  const abortControllerRef = useRef<AbortController | null>(null);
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
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeConversation?.messages]);

  const handleNewConversation = useCallback(() => {
    if (isGenerating) {
      abortControllerRef.current?.abort();
      setIsGenerating(false);
    }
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
    setIsGenerating(true);

    try {
      const response = await sendChatMessage(
        {
          query: trimmed,
          thread_id: targetConv.threadId,
        },
        controller.signal,
      );

      setBackendStatus("online");

      updateAssistantPlaceholder(targetConv.id, assistantMsgId, {
        content: response.answer,
        status: "sent",
        timestamp: new Date().toISOString(),
        latencyMs: response.latencyMs,
      });
    } catch (error) {
      if (error instanceof ChatApiError && error.isCanceled) {
        updateAssistantPlaceholder(targetConv.id, assistantMsgId, {
          status: "error",
          errorMessage: "Generation was stopped.",
        });
      } else if (error instanceof ChatApiError) {
        if (error.code === "NETWORK_ERROR") {
          setBackendStatus("offline");
        }
        updateAssistantPlaceholder(targetConv.id, assistantMsgId, {
          status: "error",
          errorMessage: error.message,
          requestId: error.requestId ?? undefined,
        });
      } else {
        updateAssistantPlaceholder(targetConv.id, assistantMsgId, {
          status: "error",
          errorMessage: "An unexpected error occurred.",
        });
      }
    } finally {
      abortControllerRef.current = null;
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
        onSelectConversation={(id) => setActiveId(id)}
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
          {messages.length === 0 ? (
            <EmptyState onSelectPrompt={handlePromptSelect} />
          ) : (
            <div className="mx-auto w-full max-w-3xl space-y-2 px-3 py-6 sm:px-6">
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
