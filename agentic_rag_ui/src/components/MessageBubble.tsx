import {
  AlertCircle,
  BarChart3,
  Bot,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  FileText,
  Loader2,
  Play,
  RotateCcw,
  ShieldAlert,
  Table2,
  User,
  Wrench,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { ChartRenderer } from "@/components/ChartRenderer";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { resolveBackendUrl } from "@/services/api";
import type {
  ChatMessage,
  PendingInterrupt,
  ResumeDecisionAction,
  ToolExecutionStep,
} from "@/types/chat";

export interface ResumeDecisionInput {
  action: ResumeDecisionAction;
  edited_sql?: string;
  edited_queries?: Record<string, string>;
  feedback?: string;
}

interface MessageBubbleProps {
  message: ChatMessage;
  isLastAssistant?: boolean;
  isGenerating?: boolean;
  onRetry?: () => void;
  onResumeInterrupt?: (decision: ResumeDecisionInput) => void;
}

function formatTime(isoString: string): string {
  try {
    return new Date(isoString).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function getToolLabel(step: ToolExecutionStep): string {
  const isRunning = step.status === "running";
  switch (step.name) {
    case "list_tables":
      return isRunning ? "Listing database tables..." : "Listed database tables";
    case "get_table_schema":
      return isRunning ? "Inspecting table schema..." : "Inspected table schema";
    case "execute_readonly_sql":
      return isRunning ? "Executing read-only SQL..." : "Executed SQL query";
    case "calculator":
      return isRunning ? "Computing metrics..." : "Computed metrics";
    case "generate_chart":
      return isRunning ? "Building interactive chart..." : "Built interactive chart";
    case "generate_report":
      return isRunning ? "Generating Word (.docx) report..." : "Generated Word (.docx) report";
    default:
      return step.name;
  }
}

function ToolIcon({ name }: { name: string }) {
  switch (name) {
    case "list_tables":
    case "get_table_schema":
      return <Table2 className="h-3.5 w-3.5 text-[var(--accent)]" />;
    case "execute_readonly_sql":
      return <Database className="h-3.5 w-3.5 text-[var(--accent)]" />;
    case "calculator":
      return <Calculator className="h-3.5 w-3.5 text-[var(--accent)]" />;
    case "generate_chart":
      return <BarChart3 className="h-3.5 w-3.5 text-[var(--accent)]" />;
    case "generate_report":
      return <FileText className="h-3.5 w-3.5 text-[var(--accent)]" />;
    default:
      return <Wrench className="h-3.5 w-3.5 text-[var(--accent)]" />;
  }
}

function ToolStepsPanel({ steps }: { steps: ToolExecutionStep[] }) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const hasRunning = steps.some((s) => s.status === "running");
  const [panelOpen, setPanelOpen] = useState(true);

  const toggleStep = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)]/70 px-3 py-2 text-xs">
      <button
        type="button"
        onClick={() => setPanelOpen((prev) => !prev)}
        className="flex w-full items-center justify-between text-left font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <span className="flex items-center gap-2">
          {hasRunning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          )}
          <span>
            {hasRunning
              ? "Running analysis tools..."
              : `Completed ${steps.length} analysis step${steps.length === 1 ? "" : "s"}`}
          </span>
        </span>
        {panelOpen ? (
          <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        )}
      </button>

      {panelOpen && (
        <div className="mt-2 space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
          {steps.map((step, index) => {
            const sqlText =
              step.args && typeof step.args.sql === "string"
                ? step.args.sql
                : null;
            const isExpanded = Boolean(expandedIds[step.id || String(index)]);

            return (
              <div
                key={step.id || `${step.name}-${index}`}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2.5 py-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <ToolIcon name={step.name} />
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {getToolLabel(step)}
                    </span>
                    {step.summary && (
                      <span className="truncate text-[11px] text-[var(--text-muted)]">
                        · {step.summary}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {sqlText && (
                      <button
                        type="button"
                        onClick={() => toggleStep(step.id || String(index))}
                        className="rounded px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                      >
                        {isExpanded ? "Hide SQL" : "View SQL"}
                      </button>
                    )}
                    {step.status === "running" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                    ) : step.status === "error" ? (
                      <XCircle className="h-3.5 w-3.5 text-red-400" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    )}
                  </div>
                </div>

                {isExpanded && sqlText && (
                  <pre className="mt-1.5 overflow-x-auto rounded-md bg-[var(--code-bg)] p-2 font-mono text-[11px] text-[var(--code-text)]">
                    <code>{sqlText}</code>
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SqlApprovalCard({
  interrupt,
  disabled,
  onDecision,
}: {
  interrupt: PendingInterrupt;
  disabled: boolean;
  onDecision: (decision: ResumeDecisionInput) => void;
}) {
  const [editedMap, setEditedMap] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const tc of interrupt.tool_calls) {
      initial[tc.id] = tc.sql;
    }
    return initial;
  });
  const [feedback, setFeedback] = useState("");

  const isMulti = interrupt.tool_calls.length > 1;
  const isEdited = interrupt.tool_calls.some(
    (tc) => (editedMap[tc.id] ?? "").trim() !== tc.sql.trim(),
  );
  const allNonEmpty = interrupt.tool_calls.every(
    (tc) => (editedMap[tc.id] ?? "").trim().length > 0,
  );

  const handleConfirm = () => {
    if (!isEdited) {
      onDecision({ action: "approve" });
      return;
    }
    if (isMulti) {
      const cleaned: Record<string, string> = {};
      for (const tc of interrupt.tool_calls) {
        cleaned[tc.id] = (editedMap[tc.id] ?? tc.sql).trim();
      }
      onDecision({ action: "edit", edited_queries: cleaned });
      return;
    }
    const onlyId = interrupt.tool_calls[0]?.id;
    onDecision({
      action: "edit",
      edited_sql: (onlyId ? editedMap[onlyId] : "")?.trim() ?? "",
    });
  };

  return (
    <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 shadow-xs space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              {isMulti
                ? `SQL Approval Required (${interrupt.tool_calls.length} Report Queries)`
                : "SQL Execution Approval Required"}
            </p>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Review or edit the generated read-only SQL before running it on your database.
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        {interrupt.tool_calls.map((tc, idx) => {
          const val = editedMap[tc.id] ?? "";
          return (
            <div key={tc.id || idx} className="space-y-1">
              {(tc.purpose || isMulti) && (
                <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Query {idx + 1}
                  {tc.purpose ? `: ${tc.purpose}` : ""}
                </p>
              )}
              <textarea
                value={val}
                onChange={(e) =>
                  setEditedMap((prev) => ({ ...prev, [tc.id]: e.target.value }))
                }
                rows={Math.min(7, Math.max(3, val.split("\n").length))}
                disabled={disabled}
                aria-label={`Review SQL query ${idx + 1}`}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--code-bg)] p-3 font-mono text-xs leading-relaxed text-[var(--code-text)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-60"
              />
            </div>
          );
        })}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <input
          type="text"
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          disabled={disabled}
          placeholder="Optional feedback if rejecting (e.g. 'filter by completed orders')..."
          className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-60"
        />

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onDecision({
                action: "reject",
                feedback: feedback.trim() || undefined,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/15 px-3 py-1.5 text-xs font-medium text-red-300 transition hover:bg-red-500/25 disabled:opacity-50"
          >
            <XCircle className="h-3.5 w-3.5" />
            <span>Reject</span>
          </button>

          <button
            type="button"
            disabled={disabled || !allNonEmpty}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{isEdited ? "Run Edited SQL" : "Approve & Run"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function MessageBubble({
  message,
  isLastAssistant = false,
  isGenerating = false,
  onRetry,
  onResumeInterrupt,
}: MessageBubbleProps) {
  const [copied, setCopied] = useState(false);
  const isUser = message.role === "user";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (isUser) {
    return (
      <div className="group flex justify-end gap-3 px-2 py-2">
        <div className="flex max-w-[82%] flex-col items-end gap-1 sm:max-w-[75%]">
          <div className="rounded-2xl rounded-tr-sm bg-[var(--bg-user-bubble)] px-4 py-2.5 text-[14.5px] leading-relaxed text-[var(--text-user-bubble)] shadow-sm whitespace-pre-wrap break-words">
            {message.content}
          </div>
          <div className="flex items-center gap-2 px-1 text-[11px] text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100">
            <span>{formatTime(message.timestamp)}</span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
              aria-label="Copy message"
            >
              {copied ? (
                <Check className="h-3 w-3 text-emerald-500" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
          </div>
        </div>
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
          <User className="h-4 w-4" />
        </div>
      </div>
    );
  }

  const isPending = message.status === "pending";
  const isStreaming = message.status === "streaming";
  const isAwaitingApproval = message.status === "awaiting_approval";
  const isError = message.status === "error";
  const hasContent = message.content.length > 0;
  const hasTools = Boolean(message.toolSteps && message.toolSteps.length > 0);
  const hasCharts = Boolean(message.charts && message.charts.length > 0);
  const hasReports = Boolean(message.reports && message.reports.length > 0);

  return (
    <div className="group flex items-start gap-3 px-2 py-2.5">
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--accent)]/20 bg-[var(--accent-soft)] text-[var(--accent)]">
        <Bot className="h-4 w-4" />
      </div>

      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-[var(--text-primary)]">
            Data Analyst
          </span>
          <span className="text-[var(--text-muted)]">
            {formatTime(message.timestamp)}
          </span>
          {isStreaming && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent)]" />
              Streaming
            </span>
          )}
          {isAwaitingApproval && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-300">
              Awaiting Approval
            </span>
          )}
          {message.stopped && (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10.5px] text-amber-400">
              Stopped
            </span>
          )}
          {typeof message.latencyMs === "number" && (
            <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
              {(message.latencyMs / 1000).toFixed(1)}s
            </span>
          )}
        </div>

        {/* Live / completed tool execution steps */}
        {hasTools && message.toolSteps && (
          <ToolStepsPanel steps={message.toolSteps} />
        )}

        {/* HITL SQL Approval Card */}
        {isAwaitingApproval &&
          message.pendingInterrupt &&
          onResumeInterrupt && (
            <SqlApprovalCard
              interrupt={message.pendingInterrupt}
              disabled={isGenerating}
              onDecision={onResumeInterrupt}
            />
          )}

        {/* Thinking indicator when no tools, approval, or content have arrived yet */}
        {isPending && !hasTools && (
          <div className="inline-flex items-center gap-2.5 rounded-2xl rounded-tl-sm border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 text-sm text-[var(--text-secondary)]">
            <span className="flex items-center gap-1">
              <span className="typing-dot h-2 w-2 rounded-full bg-[var(--accent)]" />
              <span className="typing-dot h-2 w-2 rounded-full bg-[var(--accent)]" />
              <span className="typing-dot h-2 w-2 rounded-full bg-[var(--accent)]" />
            </span>
            <span className="text-xs font-medium text-[var(--text-muted)]">
              Analyzing...
            </span>
          </div>
        )}

        {/* Interactive charts */}
        {hasCharts &&
          message.charts?.map((chart) => (
            <ChartRenderer key={chart.id} chart={chart} />
          ))}

        {/* Streamed / final markdown answer */}
        {hasContent && (
          <div className="rounded-2xl rounded-tl-sm border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 shadow-xs">
            <MarkdownRenderer content={message.content} />
            {isStreaming && (
              <span
                className="mt-1 inline-block h-3.5 w-1.5 animate-pulse rounded-xs bg-[var(--accent)] align-middle"
                aria-hidden="true"
              />
            )}
          </div>
        )}

        {/* Downloadable DOCX report cards */}
        {hasReports &&
          message.reports?.map((report) => (
            <div
              key={report.report_id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-4 py-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-white">
                  <FileText className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    {report.title}
                  </p>
                  <p className="truncate font-mono text-[11px] text-[var(--text-secondary)]">
                    {report.filename}
                  </p>
                </div>
              </div>

              <a
                href={resolveBackendUrl(report.download_url)}
                download={report.filename}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[var(--accent-hover)]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download .docx</span>
              </a>
            </div>
          ))}

        {/* Error banner */}
        {isError && (
          <div className="rounded-2xl rounded-tl-sm border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-medium text-red-300">
                  Failed to generate response
                </p>
                <p className="text-xs text-red-400/90 break-words">
                  {message.errorMessage || "An unexpected error occurred."}
                </p>
                {message.requestId && (
                  <p className="font-mono text-[11px] text-red-400/70">
                    Request ID: {message.requestId}
                  </p>
                )}
              </div>
              {onRetry && !isGenerating && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/15 px-2.5 py-1 text-xs font-medium text-red-200 transition hover:bg-red-500/25"
                >
                  <RotateCcw className="h-3 w-3" />
                  Retry
                </button>
              )}
            </div>
          </div>
        )}

        {!isPending && !isStreaming && !isAwaitingApproval && hasContent && (
          <div className="flex items-center gap-1.5 pt-0.5 opacity-0 transition-opacity group-hover:opacity-100">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              aria-label="Copy response"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  <span className="text-emerald-500">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>

            {isLastAssistant && !isError && onRetry && !isGenerating && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                aria-label="Regenerate response"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Regenerate</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
