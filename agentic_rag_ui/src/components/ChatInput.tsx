import { ArrowUp, Square } from "lucide-react";
import { useEffect, useRef, type FormEvent, type KeyboardEvent } from "react";
import { MAX_QUERY_LENGTH } from "@/services/api";

interface ChatInputProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  isGenerating: boolean;
  disabled?: boolean;
}

export function ChatInput({
  value,
  onChange,
  onSend,
  onStop,
  isGenerating,
  disabled = false,
}: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [value]);

  const trimmedLength = value.trim().length;
  const isOverLimit = value.length > MAX_QUERY_LENGTH;
  const canSend = trimmedLength > 0 && !isOverLimit && !isGenerating && !disabled;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (canSend) {
      onSend();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (canSend) {
        onSend();
      }
    }
  };

  return (
    <form onSubmit={handleSubmit} className="w-full">
      <div className="relative rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] shadow-sm transition-colors focus-within:border-[var(--accent)]">
        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask anything... (Enter to send, Shift+Enter for new line)"
          disabled={disabled}
          aria-label="Chat message input"
          className="block max-h-[180px] w-full resize-none bg-transparent px-4 pt-3.5 pb-12 text-[14.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-60"
        />

        <div className="absolute right-2.5 bottom-2.5 left-4 flex items-center justify-between">
          <div className="flex items-center gap-3 text-[11px]">
            <span
              className={
                isOverLimit
                  ? "font-medium text-red-400"
                  : value.length > MAX_QUERY_LENGTH * 0.85
                    ? "text-amber-400"
                    : "text-[var(--text-muted)]"
              }
            >
              {value.length.toLocaleString()} / {MAX_QUERY_LENGTH.toLocaleString()}
            </span>
            {isOverLimit && (
              <span className="text-red-400">
                Exceeds {MAX_QUERY_LENGTH}-character limit
              </span>
            )}
          </div>

          {isGenerating ? (
            <button
              type="button"
              onClick={onStop}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-red-500/15 px-3 text-xs font-medium text-red-400 transition hover:bg-red-500/25"
              aria-label="Stop generating"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent)] text-white transition hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Send message"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
