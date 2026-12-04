import {
  Check,
  MessageSquare,
  Moon,
  PanelLeftClose,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import type { BackendStatus, Conversation, ThemeMode } from "@/types/chat";

interface SidebarProps {
  conversations: Conversation[];
  activeId: string;
  isOpen: boolean;
  onClose: () => void;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onRenameConversation: (id: string, title: string) => void;
  onDeleteConversation: (id: string) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  backendStatus: BackendStatus;
  backendServiceName: string;
  onRefreshHealth: () => void;
  onOpenSettings: () => void;
}

export function Sidebar({
  conversations,
  activeId,
  isOpen,
  onClose,
  onSelectConversation,
  onNewConversation,
  onRenameConversation,
  onDeleteConversation,
  theme,
  onToggleTheme,
  backendStatus,
  backendServiceName,
  onRefreshHealth,
  onOpenSettings,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");

  const filteredConversations = conversations.filter((conv) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      conv.title.toLowerCase().includes(q) ||
      conv.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  });

  const startEditing = (conv: Conversation) => {
    setEditingId(conv.id);
    setEditingTitle(conv.title);
  };

  const commitEditing = (e?: FormEvent) => {
    e?.preventDefault();
    if (editingId && editingTitle.trim()) {
      onRenameConversation(editingId, editingTitle.trim());
    }
    setEditingId(null);
    setEditingTitle("");
  };

  const statusDotClass =
    backendStatus === "online"
      ? "bg-emerald-500"
      : backendStatus === "checking"
        ? "bg-amber-400 animate-pulse"
        : "bg-red-500";

  const statusLabel =
    backendStatus === "online"
      ? `${backendServiceName || "Backend"} Online`
      : backendStatus === "checking"
        ? "Checking backend..."
        : "Backend Offline";

  return (
    <>
      {/* Mobile backdrop (< md only) */}
      {isOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-xs md:hidden"
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-secondary)] transition-transform duration-200 ease-out md:static md:translate-x-0 ${
          isOpen ? "translate-x-0" : "-translate-x-full md:hidden"
        }`}
        aria-label="Conversation sidebar"
      >
        {/* Top bar */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-3">
          <button
            type="button"
            onClick={onNewConversation}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-3 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-[var(--accent-hover)]"
          >
            <Plus className="h-4 w-4" />
            <span>New Chat</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            aria-label="Close sidebar"
            title="Close sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>

        {/* Search */}
        <div className="px-3 pt-3 pb-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search threads..."
              aria-label="Search threads"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] py-1.5 pr-8 pl-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Conversation list */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-1">
          <div className="mb-1.5 px-2 text-[11px] font-medium tracking-wider text-[var(--text-muted)] uppercase">
            Threads ({filteredConversations.length})
          </div>

          {filteredConversations.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-[var(--text-muted)]">
              No matching threads
            </p>
          ) : (
            <ul className="space-y-1">
              {filteredConversations.map((conv) => {
                const isActive = conv.id === activeId;
                const isEditing = editingId === conv.id;

                return (
                  <li key={conv.id}>
                    {isEditing ? (
                      <form
                        onSubmit={commitEditing}
                        className="flex items-center gap-1 rounded-xl border border-[var(--accent)] bg-[var(--bg-primary)] px-2 py-1.5"
                      >
                        <input
                          type="text"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setEditingId(null);
                            }
                          }}
                          className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="rounded p-1 text-emerald-500 hover:bg-[var(--bg-hover)]"
                          aria-label="Save thread title"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                          aria-label="Cancel rename"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </form>
                    ) : (
                      <div
                        className={`group flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs transition ${isActive
                            ? "bg-[var(--accent-soft)] font-medium text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectConversation(conv.id)}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left focus:outline-none"
                        >
                          <MessageSquare
                            className={`h-3.5 w-3.5 shrink-0 ${isActive
                                ? "text-[var(--accent)]"
                                : "text-[var(--text-muted)]"
                              }`}
                          />
                          <span className="truncate">{conv.title}</span>
                        </button>

                        <div
                          className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
                            isActive
                              ? "opacity-100"
                              : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              startEditing(conv);
                            }}
                            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-primary)] hover:text-[var(--text-primary)]"
                            aria-label={`Rename ${conv.title}`}
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteConversation(conv.id);
                            }}
                            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-red-500/15 hover:text-red-400"
                            aria-label={`Delete ${conv.title}`}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Bottom footer: health + theme + settings */}
        <div className="border-t border-[var(--border-subtle)] p-3 space-y-2.5">
          <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <span className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`} />
              <span className="truncate text-[var(--text-secondary)]">
                {statusLabel}
              </span>
            </div>
            <button
              type="button"
              onClick={onRefreshHealth}
              className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              aria-label="Refresh backend status"
              title="Check backend health"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${backendStatus === "checking" ? "animate-spin" : ""
                  }`}
              />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-400" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-indigo-500" />
                  <span>Dark</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>Settings</span>
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
