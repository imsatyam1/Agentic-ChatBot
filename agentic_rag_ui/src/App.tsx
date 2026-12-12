import {
  Database,
  Loader2,
  PanelLeft,
  Plus,
  ShieldCheck,
  Table2,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatInput } from "@/components/ChatInput";
import { ConnectionsModal } from "@/components/ConnectionsModal";
import { EmptyState } from "@/components/EmptyState";
import {
  MessageBubble,
  type ResumeDecisionInput,
} from "@/components/MessageBubble";
import { SchemaDrawer } from "@/components/SchemaDrawer";
import { SettingsModal } from "@/components/SettingsModal";
import { Sidebar } from "@/components/Sidebar";
import {
  ChatApiError,
  checkHealth,
  fetchChatHistory,
  fetchConnections,
  resumeChatStream,
  streamChatMessage,
} from "@/services/api";
import type {
  BackendStatus,
  ChartSpec,
  ChatMessage,
  Conversation,
  DatabaseConnectionItem,
  PendingInterrupt,
  ReportAttachment,
  ThemeMode,
  ToolExecutionStep,
} from "@/types/chat";
import {
  createEmptyConversation,
  DEFAULT_CONNECTION_ID,
  deriveConversationTitle,
  generateId,
  loadActiveConversationId,
  loadConversations,
  loadRequireSqlApproval,
  loadSelectedConnectionId,
  loadSidebarOpen,
  loadTheme,
  saveActiveConversationId,
  saveConversations,
  saveRequireSqlApproval,
  saveSelectedConnectionId,
  saveSidebarOpen,
  saveTheme,
} from "@/utils/storage";

function initializeState(): {
  conversations: Conversation[];
  activeId: string;
} {
  const loaded = loadConversations();
  const defaultConn = loadSelectedConnectionId();
  if (loaded.length === 0) {
    const initial = createEmptyConversation(defaultConn);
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
  const [connectionsModalOpen, setConnectionsModalOpen] = useState(false);
  const [schemaDrawerOpen, setSchemaDrawerOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(loadTheme);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>("checking");
  const [backendServiceName, setBackendServiceName] = useState(
    "Data Analytics Agent",
  );
  const [loadingHistoryId, setLoadingHistoryId] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [connections, setConnections] = useState<DatabaseConnectionItem[]>([
    {
      id: DEFAULT_CONNECTION_ID,
      name: "Sample Business DB (SQLite)",
      db_type: "sqlite",
      host_label: "analytics_sample.db",
      is_builtin: true,
      created_at: "builtin",
    },
  ]);
  const [selectedConnectionId, setSelectedConnectionId] = useState<string>(
    loadSelectedConnectionId,
  );
  const [requireSqlApproval, setRequireSqlApproval] = useState<boolean>(
    loadRequireSqlApproval,
  );

  const abortControllerRef = useRef<AbortController | null>(null);
  const activeStreamConvIdRef = useRef<string | null>(null);
  const historyAbortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeConversation =
    conversations.find((c) => c.id === activeId) ?? conversations[0];

  const effectiveConnectionId =
    activeConversation?.connectionId || selectedConnectionId || DEFAULT_CONNECTION_ID;

  const activeConnectionObj = connections.find(
    (c) => c.id === effectiveConnectionId,
  );

  // Persist conversations, active thread ID, theme, sidebar, and selected DB
  useEffect(() => {
    saveConversations(conversations);
  }, [conversations]);

  useEffect(() => {
    if (activeConversation) {
      saveActiveConversationId(activeConversation.id);
    }
  }, [activeConversation]);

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

  useEffect(() => {
    saveSelectedConnectionId(selectedConnectionId);
  }, [selectedConnectionId]);

  useEffect(() => {
    saveRequireSqlApproval(requireSqlApproval);
  }, [requireSqlApproval]);

  const refreshConnections = useCallback(async () => {
    try {
      const list = await fetchConnections();
      if (list.length > 0) {
        setConnections(list);
      }
    } catch {
      // Keep fallback connection list if backend is offline
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    setBackendStatus("checking");
    try {
      const res = await checkHealth();
      setBackendStatus(res.status === "healthy" ? "online" : "offline");
      if (res.service) {
        setBackendServiceName(res.service);
      }
      if (res.status === "healthy") {
        void refreshConnections();
      }
    } catch {
      setBackendStatus("offline");
    }
  }, [refreshConnections]);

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
        if (res.status === "healthy") {
          void refreshConnections();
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
  }, [refreshConnections]);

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
        if (
          controller.signal.aborted ||
          activeStreamConvIdRef.current === convId
        ) {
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
                    status: item.status ?? "sent",
                    stopped: existing?.stopped,
                    latencyMs: existing?.latencyMs,
                    toolSteps: item.toolSteps ?? existing?.toolSteps,
                    charts: item.charts ?? existing?.charts,
                    reports: item.reports ?? existing?.reports,
                    pendingInterrupt: item.pendingInterrupt,
                  };
                },
              );

              const firstUserMsg = mergedMessages.find((m) => m.role === "user");
              const nextTitle =
                conv.title === "New Analysis" && firstUserMsg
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

  // Sync active thread from backend on initial mount if it already has messages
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
                  status: item.status ?? "sent",
                  stopped: existing?.stopped,
                  latencyMs: existing?.latencyMs,
                  toolSteps: item.toolSteps ?? existing?.toolSteps,
                  charts: item.charts ?? existing?.charts,
                  reports: item.reports ?? existing?.reports,
                  pendingInterrupt: item.pendingInterrupt,
                };
              },
            );
            return { ...conv, messages: mergedMessages };
          }),
        );
      } catch {
        // Keep locally cached history if backend is offline on mount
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
        if (selected.connectionId) {
          setSelectedConnectionId(selected.connectionId);
        }
        void syncThreadHistory(selected.id, selected.threadId);
      }
    },
    [conversations, syncThreadHistory],
  );

  const handleSelectConnection = useCallback(
    (connectionId: string) => {
      setSelectedConnectionId(connectionId);
      if (activeConversation) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === activeConversation.id ? { ...c, connectionId } : c,
          ),
        );
      }
    },
    [activeConversation],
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
    const fresh = createEmptyConversation(selectedConnectionId);
    setConversations((prev) => [fresh, ...prev]);
    setActiveId(fresh.id);
  }, [conversations, isGenerating, selectedConnectionId]);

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
        const fresh = createEmptyConversation(selectedConnectionId);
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
    const fresh = createEmptyConversation(selectedConnectionId);
    setConversations([fresh]);
    setActiveId(fresh.id);
  };

  const updateAssistantMessage = (
    convId: string,
    assistantId: string,
    updater: (msg: ChatMessage) => ChatMessage,
  ) => {
    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== convId) return conv;
        return {
          ...conv,
          updatedAt: new Date().toISOString(),
          messages: conv.messages.map((msg) =>
            msg.id === assistantId ? updater(msg) : msg,
          ),
        };
      }),
    );
  };

  const runSseStream = async (
    targetConv: Conversation,
    assistantMsgId: string,
    starterContent: string,
    streamFn: (
      callbacks: Parameters<typeof streamChatMessage>[1],
    ) => ReturnType<typeof streamChatMessage>,
  ) => {
    const controller = new AbortController();
    abortControllerRef.current = controller;
    activeStreamConvIdRef.current = targetConv.id;
    setIsGenerating(true);

    let streamedContent = starterContent;
    let interrupted = false;

    try {
      const response = await streamFn({
        signal: controller.signal,
        onToolStart: (step: ToolExecutionStep) => {
          updateAssistantMessage(targetConv.id, assistantMsgId, (msg) => {
            const existing = msg.toolSteps ?? [];
            const already = existing.some((s) => s.id === step.id && step.id);
            const nextSteps = already
              ? existing.map((s) => (s.id === step.id ? { ...s, ...step } : s))
              : [...existing, step];
            return { ...msg, toolSteps: nextSteps };
          });
        },
        onToolEnd: (step: ToolExecutionStep) => {
          updateAssistantMessage(targetConv.id, assistantMsgId, (msg) => {
            const existing = msg.toolSteps ?? [];
            const found = existing.some((s) => s.id === step.id && step.id);
            const nextSteps = found
              ? existing.map((s) => (s.id === step.id ? { ...s, ...step } : s))
              : [...existing, step];
            return { ...msg, toolSteps: nextSteps };
          });
        },
        onChart: (chart: ChartSpec) => {
          updateAssistantMessage(targetConv.id, assistantMsgId, (msg) => {
            const existing = msg.charts ?? [];
            if (existing.some((c) => c.id === chart.id)) return msg;
            return { ...msg, charts: [...existing, chart] };
          });
        },
        onReportReady: (report: ReportAttachment) => {
          updateAssistantMessage(targetConv.id, assistantMsgId, (msg) => {
            const existing = msg.reports ?? [];
            if (existing.some((r) => r.report_id === report.report_id)) {
              return msg;
            }
            return { ...msg, reports: [...existing, report] };
          });
        },
        onInterrupt: (intr: PendingInterrupt) => {
          interrupted = true;
          updateAssistantMessage(targetConv.id, assistantMsgId, (msg) => {
            const sqlIds = new Set(intr.tool_calls.map((t) => t.id));
            const nextSteps = (msg.toolSteps ?? []).map((step) => {
              if (sqlIds.has(step.id) || (step.name === "execute_readonly_sql" && step.status === "running")) {
                const matched = intr.tool_calls.find((t) => t.id === step.id) ?? intr.tool_calls[0];
                return {
                  ...step,
                  args: matched ? { sql: matched.sql } : step.args,
                  summary: "Awaiting your SQL approval",
                };
              }
              return step;
            });
            return {
              ...msg,
              status: "awaiting_approval",
              pendingInterrupt: intr,
              toolSteps: nextSteps,
            };
          });
        },
        onChunk: (_chunk, accumulated) => {
          streamedContent = starterContent
            ? `${starterContent}${accumulated}`
            : accumulated;
          updateAssistantMessage(targetConv.id, assistantMsgId, (msg) => ({
            ...msg,
            content: streamedContent,
            status: "streaming",
            stopped: false,
            errorMessage: undefined,
            pendingInterrupt: undefined,
          }));
        },
      });

      setBackendStatus("online");

      if (!interrupted) {
        updateAssistantMessage(targetConv.id, assistantMsgId, (msg) => ({
          ...msg,
          content: starterContent
            ? `${starterContent}${response.answer}`
            : response.answer,
          status: "sent",
          stopped: false,
          pendingInterrupt: undefined,
          timestamp: new Date().toISOString(),
          latencyMs: response.latencyMs,
        }));
      }
    } catch (error) {
      if (error instanceof ChatApiError && error.isCanceled) {
        if (streamedContent.length > 0) {
          updateAssistantMessage(targetConv.id, assistantMsgId, (msg) => ({
            ...msg,
            content: streamedContent,
            status: "sent",
            stopped: true,
            pendingInterrupt: undefined,
            timestamp: new Date().toISOString(),
          }));
        } else {
          updateAssistantMessage(targetConv.id, assistantMsgId, (msg) => ({
            ...msg,
            status: "error",
            pendingInterrupt: undefined,
            errorMessage: "Generation was stopped.",
          }));
        }
      } else if (error instanceof ChatApiError) {
        if (error.code === "NETWORK_ERROR") {
          setBackendStatus("offline");
        }
        updateAssistantMessage(targetConv.id, assistantMsgId, (msg) => ({
          ...msg,
          content: streamedContent,
          status: "error",
          pendingInterrupt: undefined,
          errorMessage: error.message,
          requestId: error.requestId ?? undefined,
        }));
      } else {
        updateAssistantMessage(targetConv.id, assistantMsgId, (msg) => ({
          ...msg,
          content: streamedContent,
          status: "error",
          pendingInterrupt: undefined,
          errorMessage: "An unexpected error occurred.",
        }));
      }
    } finally {
      abortControllerRef.current = null;
      activeStreamConvIdRef.current = null;
      setIsGenerating(false);
    }
  };

  const executeQuery = async (
    targetConv: Conversation,
    queryText: string,
    options?: { replaceAssistantId?: string },
  ) => {
    const trimmed = queryText.trim();
    if (!trimmed || isGenerating) return;

    const targetConnectionId =
      targetConv.connectionId || selectedConnectionId || DEFAULT_CONNECTION_ID;
    const nowIso = new Date().toISOString();
    const assistantMsgId = options?.replaceAssistantId ?? generateId();
    const pendingAssistantMsg: ChatMessage = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      timestamp: nowIso,
      status: "pending",
      toolSteps: [],
      charts: [],
      reports: [],
    };

    if (options?.replaceAssistantId) {
      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === targetConv.id
            ? {
                ...conv,
                connectionId: targetConnectionId,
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
                connectionId: targetConnectionId,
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

    await runSseStream(targetConv, assistantMsgId, "", (callbacks) =>
      streamChatMessage(
        {
          query: trimmed,
          thread_id: targetConv.threadId,
          connection_id: targetConnectionId,
          require_sql_approval: requireSqlApproval,
        },
        callbacks,
      ),
    );
  };

  const handleResumeInterrupt = async (
    targetConv: Conversation,
    assistantMsg: ChatMessage,
    decision: ResumeDecisionInput,
  ) => {
    if (isGenerating) return;
    const targetConnectionId =
      targetConv.connectionId || selectedConnectionId || DEFAULT_CONNECTION_ID;

    updateAssistantMessage(targetConv.id, assistantMsg.id, (msg) => ({
      ...msg,
      status: "pending",
      pendingInterrupt: undefined,
      toolSteps: (msg.toolSteps ?? []).map((step) =>
        step.name === "execute_readonly_sql" && step.status === "running"
          ? {
              ...step,
              args:
                decision.action === "edit" && decision.edited_sql
                  ? { sql: decision.edited_sql }
                  : step.args,
              summary:
                decision.action === "reject"
                  ? "Rejected — revising query..."
                  : "Executing approved SQL...",
            }
          : step,
      ),
    }));

    await runSseStream(
      targetConv,
      assistantMsg.id,
      assistantMsg.content,
      (callbacks) =>
        resumeChatStream(
          {
            thread_id: targetConv.threadId,
            connection_id: targetConnectionId,
            require_sql_approval: requireSqlApproval,
            action: decision.action,
            edited_sql: decision.edited_sql,
            feedback: decision.feedback,
          },
          callbacks,
        ),
    );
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

  const handleAskAboutTable = (tableName: string) => {
    if (!activeConversation) return;
    void executeQuery(
      activeConversation,
      `Analyze the '${tableName}' table: summarize key metrics, show top records or trends with a chart, and list its columns.`,
    );
  };

  const handleStop = () => {
    abortControllerRef.current?.abort();
  };

  const handleRetryAtMessage = (assistantMsgIndex: number) => {
    if (!activeConversation || isGenerating) return;
    const msgs = activeConversation.messages;
    const targetMsg = msgs[assistantMsgIndex];
    if (!targetMsg || targetMsg.role !== "assistant") return;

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
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-primary)]/90 px-4 backdrop-blur-sm">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen((prev) => !prev)}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              aria-label="Toggle sidebar"
              title="Toggle sidebar"
            >
              <PanelLeft className="h-4 w-4" />
            </button>

            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {activeConversation?.title ?? "New Analysis"}
              </h2>
              <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                {activeConversation?.threadId}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Database connection selector */}
            <div className="hidden items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2.5 py-1 sm:flex">
              <Database className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <select
                value={effectiveConnectionId}
                onChange={(e) => handleSelectConnection(e.target.value)}
                aria-label="Active database connection"
                className="max-w-[180px] bg-transparent text-xs font-medium text-[var(--text-primary)] focus:outline-none"
              >
                {connections.map((conn) => (
                  <option
                    key={conn.id}
                    value={conn.id}
                    className="bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                  >
                    {conn.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setConnectionsModalOpen(true)}
                className="ml-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)] transition hover:bg-[var(--accent-soft)]"
                title="Add or manage database connections"
              >
                Manage
              </button>
            </div>

            <button
              type="button"
              onClick={() => setConnectionsModalOpen(true)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] sm:hidden"
              title="Manage database connections"
              aria-label="Manage database connections"
            >
              <Database className="h-3.5 w-3.5 text-[var(--accent)]" />
            </button>

            <button
              type="button"
              onClick={() => setRequireSqlApproval((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                requireSqlApproval
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                  : "border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              }`}
              title={
                requireSqlApproval
                  ? "HITL SQL Approval is ON (click to auto-run SQL)"
                  : "HITL SQL Approval is OFF (click to require approval before SQL runs)"
              }
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">
                {requireSqlApproval ? "Approve SQL: ON" : "Approve SQL: OFF"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSchemaDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
              title="Browse database schema"
            >
              <Table2 className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span className="hidden md:inline">Schema</span>
            </button>

            {backendStatus === "offline" && (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-xs font-medium text-red-400 transition hover:bg-red-500/20"
                title="Backend is offline. Click to check settings."
              >
                <WifiOff className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">Offline</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleNewConversation}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
              title="New Analysis (Ctrl+K)"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New</span>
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
            <EmptyState
              onSelectPrompt={handlePromptSelect}
              activeConnectionName={activeConnectionObj?.name}
            />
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
                  onResumeInterrupt={
                    msg.role === "assistant" && activeConversation
                      ? (decision) =>
                          void handleResumeInterrupt(
                            activeConversation,
                            msg,
                            decision,
                          )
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
              Connected to{" "}
              <span className="font-medium text-[var(--text-secondary)]">
                {activeConnectionObj?.name ?? effectiveConnectionId}
              </span>{" "}
              (read-only MCP) ·{" "}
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

      <ConnectionsModal
        isOpen={connectionsModalOpen}
        onClose={() => setConnectionsModalOpen(false)}
        connections={connections}
        activeConnectionId={effectiveConnectionId}
        onSelectConnection={handleSelectConnection}
        onConnectionsChanged={refreshConnections}
      />

      <SchemaDrawer
        isOpen={schemaDrawerOpen}
        onClose={() => setSchemaDrawerOpen(false)}
        connectionId={effectiveConnectionId}
        onAskAboutTable={handleAskAboutTable}
      />
    </div>
  );
}

export default App;
