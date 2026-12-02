import { CheckCircle2, Server, Trash2, X, XCircle } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  checkHealth,
  getDefaultApiBaseUrl,
  getEffectiveApiBaseUrl,
} from "@/services/api";
import { loadStoredApiBaseUrl, saveStoredApiBaseUrl } from "@/utils/storage";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApiUrlSaved: () => void;
  onClearAllConversations: () => void;
  conversationCount: number;
}

export function SettingsModal({
  isOpen,
  onClose,
  onApiUrlSaved,
  onClearAllConversations,
  conversationCount,
}: SettingsModalProps) {
  const [apiUrl, setApiUrl] = useState(() => loadStoredApiBaseUrl());
  const [testState, setTestState] = useState<
    | { status: "idle" }
    | { status: "testing" }
    | { status: "ok"; message: string }
    | { status: "error"; message: string }
  >({ status: "idle" });
  const [confirmClear, setConfirmClear] = useState(false);

  if (!isOpen) return null;

  const defaultUrl = getDefaultApiBaseUrl() || "Vite proxy (/api -> 127.0.0.1:8000)";

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    saveStoredApiBaseUrl(apiUrl);
    onApiUrlSaved();
    onClose();
  };

  const handleTestConnection = async () => {
    saveStoredApiBaseUrl(apiUrl);
    setTestState({ status: "testing" });
    try {
      const res = await checkHealth();
      setTestState({
        status: "ok",
        message: `Connected (${res.service}: ${res.status}) at ${getEffectiveApiBaseUrl() || "proxy"}`,
      });
      onApiUrlSaved();
    } catch (err) {
      setTestState({
        status: "error",
        message:
          err instanceof Error ? err.message : "Failed to connect to backend.",
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[var(--accent)]" />
            <h2
              id="settings-modal-title"
              className="text-base font-semibold text-[var(--text-primary)]"
            >
              Chatbot Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-5 p-5">
          <div className="space-y-2">
            <label
              htmlFor="api-base-url"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Backend API Base URL (optional)
            </label>
            <input
              id="api-base-url"
              type="text"
              value={apiUrl}
              onChange={(e) => {
                setApiUrl(e.target.value);
                setTestState({ status: "idle" });
              }}
              placeholder="e.g. http://127.0.0.1:8000"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <p className="text-[11px] text-[var(--text-muted)]">
              Leave blank to use default: <span className="font-mono">{defaultUrl}</span>
            </p>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testState.status === "testing"}
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
              >
                {testState.status === "testing"
                  ? "Testing..."
                  : "Test /health"}
              </button>

              {testState.status === "ok" && (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-500">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{testState.message}</span>
                </span>
              )}

              {testState.status === "error" && (
                <span className="inline-flex items-center gap-1 text-xs text-red-400">
                  <XCircle className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{testState.message}</span>
                </span>
              )}
            </div>
          </div>

          <div className="border-t border-[var(--border-subtle)] pt-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-[var(--text-primary)]">
                  Local Chat History
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {conversationCount} saved thread
                  {conversationCount === 1 ? "" : "s"} in browser storage
                </p>
              </div>

              {confirmClear ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onClearAllConversations();
                      setConfirmClear(false);
                      onClose();
                    }}
                    className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-400 transition hover:bg-red-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear All
                </button>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white transition hover:bg-[var(--accent-hover)]"
            >
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
