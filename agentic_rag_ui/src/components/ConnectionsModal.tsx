import {
  CheckCircle2,
  Database,
  Plus,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  createDbConnection,
  deleteDbConnection,
  testDbConnection,
} from "@/services/api";
import type {
  ConnectionFormPayload,
  DatabaseConnectionItem,
  DbType,
} from "@/types/chat";

interface ConnectionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  connections: DatabaseConnectionItem[];
  activeConnectionId: string;
  onSelectConnection: (connectionId: string) => void;
  onConnectionsChanged: () => Promise<void>;
}

export function ConnectionsModal({
  isOpen,
  onClose,
  connections,
  activeConnectionId,
  onSelectConnection,
  onConnectionsChanged,
}: ConnectionsModalProps) {
  const [name, setName] = useState("");
  const [dbType, setDbType] = useState<DbType>("postgresql");
  const [inputMode, setInputMode] = useState<"url" | "fields">("url");
  const [connectionUrl, setConnectionUrl] = useState("");
  const [host, setHost] = useState("localhost");
  const [port, setPort] = useState("5432");
  const [database, setDatabase] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [sslmode, setSslmode] = useState("require");
  const [filePath, setFilePath] = useState("");

  const [isSaving, setIsSaving] = useState(false);
  const [testResult, setTestResult] = useState<
    | { status: "idle" }
    | { status: "testing" }
    | { status: "ok"; message: string }
    | { status: "error"; message: string }
  >({ status: "idle" });

  if (!isOpen) return null;

  const buildPayload = (): ConnectionFormPayload => {
    if (dbType === "sqlite") {
      return {
        db_type: "sqlite",
        file_path: filePath.trim(),
      };
    }
    if (inputMode === "url") {
      return {
        db_type: dbType,
        connection_url: connectionUrl.trim(),
      };
    }
    return {
      db_type: dbType,
      host: host.trim(),
      port: Number(port) || (dbType === "postgresql" ? 5432 : 3306),
      database: database.trim(),
      username: username.trim(),
      password,
      sslmode: dbType === "postgresql" ? sslmode.trim() || undefined : undefined,
    };
  };

  const handleTest = async () => {
    setTestResult({ status: "testing" });
    try {
      const res = await testDbConnection(buildPayload());
      setTestResult({
        status: "ok",
        message: `Connected (${res.dialect}) · ${res.table_count} table(s) found`,
      });
    } catch (err) {
      setTestResult({
        status: "error",
        message: err instanceof Error ? err.message : "Connection test failed.",
      });
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setTestResult({ status: "error", message: "Please provide a connection name." });
      return;
    }

    setIsSaving(true);
    setTestResult({ status: "testing" });
    try {
      const created = await createDbConnection({
        ...buildPayload(),
        name: name.trim(),
      });
      await onConnectionsChanged();
      onSelectConnection(created.id);
      setName("");
      setConnectionUrl("");
      setPassword("");
      setFilePath("");
      setTestResult({
        status: "ok",
        message: `Saved & selected "${created.name}"`,
      });
    } catch (err) {
      setTestResult({
        status: "error",
        message: err instanceof Error ? err.message : "Failed to save connection.",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteDbConnection(id);
      await onConnectionsChanged();
      if (activeConnectionId === id) {
        onSelectConnection("sample");
      }
    } catch (err) {
      setTestResult({
        status: "error",
        message: err instanceof Error ? err.message : "Failed to delete connection.",
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connections-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[var(--accent)]" />
            <h2
              id="connections-modal-title"
              className="text-base font-semibold text-[var(--text-primary)]"
            >
              Database Connections (MCP)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            aria-label="Close database connections"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          {/* Existing connections */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Saved Data Sources
            </h3>
            <div className="space-y-2">
              {connections.map((conn) => {
                const isSelected = conn.id === activeConnectionId;
                return (
                  <div
                    key={conn.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs transition ${
                      isSelected
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-primary)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConnection(conn.id);
                        onClose();
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span className="truncate font-semibold text-[var(--text-primary)]">
                          {conn.name}
                        </span>
                        <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-secondary)]">
                          {conn.db_type}
                        </span>
                        {isSelected && (
                          <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-medium text-white">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                        {conn.host_label}
                      </p>
                    </button>

                    {!conn.is_builtin && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(conn.id)}
                        className="rounded-lg p-1.5 text-[var(--text-muted)] transition hover:bg-red-500/15 hover:text-red-400"
                        aria-label={`Delete ${conn.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Add new connection */}
          <form
            onSubmit={handleCreate}
            className="space-y-4 border-t border-[var(--border-subtle)] pt-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                <Plus className="h-3.5 w-3.5 text-[var(--accent)]" />
                Connect a New Database
              </h3>
              <span className="text-[11px] text-[var(--text-muted)]">
                Read-only enforced automatically
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Display Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Production Analytics"
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Database Type
                </label>
                <select
                  value={dbType}
                  onChange={(e) => {
                    const next = e.target.value as DbType;
                    setDbType(next);
                    setPort(next === "mysql" ? "3306" : "5432");
                    setTestResult({ status: "idle" });
                  }}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="postgresql">PostgreSQL / Neon</option>
                  <option value="mysql">MySQL</option>
                  <option value="sqlite">SQLite (Local File)</option>
                </select>
              </div>
            </div>

            {dbType === "sqlite" ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  SQLite File Path
                </label>
                <input
                  type="text"
                  value={filePath}
                  onChange={(e) => setFilePath(e.target.value)}
                  placeholder="e.g. D:\data\sales.db"
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setInputMode("url")}
                    className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                      inputMode === "url"
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    Connection URL
                  </button>
                  <button
                    type="button"
                    onClick={() => setInputMode("fields")}
                    className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                      inputMode === "fields"
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    Host & Credentials
                  </button>
                </div>

                {inputMode === "url" ? (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      {dbType === "postgresql" ? "PostgreSQL / Neon URL" : "MySQL URL"}
                    </label>
                    <input
                      type="password"
                      value={connectionUrl}
                      onChange={(e) => setConnectionUrl(e.target.value)}
                      placeholder={
                        dbType === "postgresql"
                          ? "postgresql://user:password@host:5432/dbname?sslmode=require"
                          : "mysql://user:password@host:3306/dbname"
                      }
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                        Host
                      </label>
                      <input
                        type="text"
                        value={host}
                        onChange={(e) => setHost(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                        Port
                      </label>
                      <input
                        type="text"
                        value={port}
                        onChange={(e) => setPort(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                        Database Name
                      </label>
                      <input
                        type="text"
                        value={database}
                        onChange={(e) => setDatabase(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                        Username
                      </label>
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                        Password
                      </label>
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                    {dbType === "postgresql" && (
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                          SSL Mode
                        </label>
                        <input
                          type="text"
                          value={sslmode}
                          onChange={(e) => setSslmode(e.target.value)}
                          placeholder="require"
                          className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {testResult.status !== "idle" && (
              <div
                className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs ${
                  testResult.status === "ok"
                    ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                    : testResult.status === "error"
                      ? "border border-red-500/30 bg-red-500/10 text-red-400"
                      : "border border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]"
                }`}
              >
                {testResult.status === "ok" && (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                )}
                {testResult.status === "error" && (
                  <XCircle className="h-4 w-4 shrink-0" />
                )}
                <span>
                  {testResult.status === "testing"
                    ? "Testing database connection..."
                    : testResult.message}
                </span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleTest()}
                disabled={testResult.status === "testing" || isSaving}
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-secondary)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
              >
                Test Connection
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {isSaving ? "Saving..." : "Save & Connect"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
