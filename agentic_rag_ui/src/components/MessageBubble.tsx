import {
  AlertCircle,
  Bot,
  Check,
  Copy,
  RotateCcw,
  User,
} from "lucide-react";
import { useState } from "react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import type { ChatMessage } from "@/types/chat";

interface MessageBubbleProps {
  message: ChatMessage;
  isLastAssistant?: boolean;
  isGenerating?: boolean;
  onRetry?: () => void;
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

export function MessageBubble({
  message,
  isLastAssistant = false,
  isGenerating = false,
  onRetry,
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
  const isError = message.status === "error";
  const hasContent = message.content.length > 0;

  return (
    <div className="group flex items-start gap-3 px-2 py-2.5">
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--accent)]/20 bg-[var(--accent-soft)] text-[var(--accent)]">
        <Bot className="h-4 w-4" />
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-[var(--text-primary)]">
            Agentic RAG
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

        {isPending ? (
          <div className="inline-flex items-center gap-2.5 rounded-2xl rounded-tl-sm border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 text-sm text-[var(--text-secondary)]">
            <span className="flex items-center gap-1">
              <span className="typing-dot h-2 w-2 rounded-full bg-[var(--accent)]" />
              <span className="typing-dot h-2 w-2 rounded-full bg-[var(--accent)]" />
              <span className="typing-dot h-2 w-2 rounded-full bg-[var(--accent)]" />
            </span>
            <span className="text-xs font-medium text-[var(--text-muted)]">
              Thinking...
            </span>
          </div>
        ) : (
          <>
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
          </>
        )}

        {!isPending && !isStreaming && hasContent && (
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
