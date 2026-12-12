import {
  ChevronDown,
  ChevronRight,
  Database,
  KeyRound,
  Link2,
  Loader2,
  RefreshCw,
  Table2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { fetchConnectionSchema } from "@/services/api";
import type { DatabaseOverview } from "@/types/chat";

interface SchemaDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  onAskAboutTable: (tableName: string) => void;
}

export function SchemaDrawer({
  isOpen,
  onClose,
  connectionId,
  onAskAboutTable,
}: SchemaDrawerProps) {
  const [overview, setOverview] = useState<DatabaseOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>(
    {},
  );

  const loadSchema = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchConnectionSchema(connectionId);
      setOverview(data);
      const nextExpanded: Record<string, boolean> = {};
      data.tables.slice(0, 4).forEach((t) => {
        nextExpanded[t.table] = true;
      });
      setExpandedTables(nextExpanded);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load database schema.",
      );
    } finally {
      setLoading(false);
    }
  }, [connectionId]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;

    void (async () => {
      try {
        const data = await fetchConnectionSchema(connectionId);
        if (!active) return;
        setOverview(data);
        setError(null);
        const nextExpanded: Record<string, boolean> = {};
        data.tables.slice(0, 4).forEach((t) => {
          nextExpanded[t.table] = true;
        });
        setExpandedTables(nextExpanded);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Failed to load database schema.",
        );
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [isOpen, connectionId]);

  if (!isOpen) return null;

  const toggleTable = (name: string) => {
    setExpandedTables((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/45 backdrop-blur-xs">
      <aside className="flex h-full w-full max-w-md flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-secondary)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                Schema Explorer
              </h2>
            </div>
            {overview && (
              <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                {overview.name} · {overview.dialect}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void loadSchema()}
              disabled={loading}
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              aria-label="Refresh schema"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              aria-label="Close schema explorer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3.5 space-y-2.5">
          {loading && !overview ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--text-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
              <span>Inspecting database schema...</span>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">
              {error}
            </div>
          ) : overview && overview.tables.length === 0 ? (
            <p className="py-10 text-center text-xs text-[var(--text-muted)]">
              No tables found in this database.
            </p>
          ) : (
            overview?.tables.map((tbl) => {
              const isExpanded = Boolean(expandedTables[tbl.table]);
              return (
                <div
                  key={tbl.table}
                  className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)]"
                >
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => toggleTable(tbl.table)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-semibold text-[var(--text-primary)]"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      )}
                      <Table2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      <span className="truncate font-mono">{tbl.table}</span>
                      {tbl.row_count !== null && (
                        <span className="rounded-full bg-[var(--bg-secondary)] px-1.5 py-0.5 text-[10px] font-normal text-[var(--text-muted)]">
                          {tbl.row_count.toLocaleString()} rows
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onAskAboutTable(tbl.table);
                        onClose();
                      }}
                      className="shrink-0 rounded-lg border border-[var(--border-subtle)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)] transition hover:bg-[var(--accent-soft)]"
                    >
                      Analyze
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-[var(--border-subtle)] px-3 py-2 space-y-1">
                      {tbl.columns.map((col) => (
                        <div
                          key={col.name}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            {col.primary_key ? (
                              <KeyRound className="h-3 w-3 shrink-0 text-amber-400" />
                            ) : col.foreign_key ? (
                              <Link2 className="h-3 w-3 shrink-0 text-sky-400" />
                            ) : (
                              <span className="h-3 w-3 shrink-0" />
                            )}
                            <span className="truncate font-mono text-[var(--text-primary)]">
                              {col.name}
                            </span>
                          </div>
                          <span className="shrink-0 font-mono text-[10.5px] text-[var(--text-muted)]">
                            {col.type}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
