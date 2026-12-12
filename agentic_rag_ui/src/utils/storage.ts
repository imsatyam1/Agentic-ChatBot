import type { Conversation, ThemeMode } from "@/types/chat";

const CONVERSATIONS_KEY = "agentic_rag_conversations_v1";
const ACTIVE_ID_KEY = "agentic_rag_active_conversation_v1";
const THEME_KEY = "agentic_rag_theme_v1";
const API_BASE_URL_KEY = "agentic_rag_api_base_url_v1";
const SIDEBAR_OPEN_KEY = "agentic_rag_sidebar_open_v1";
const SELECTED_CONNECTION_KEY = "agentic_rag_connection_id_v1";
const REQUIRE_SQL_APPROVAL_KEY = "agentic_rag_require_sql_approval_v1";

export const DEFAULT_CONNECTION_ID = "sample";

export function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createEmptyConversation(
  connectionId: string = DEFAULT_CONNECTION_ID,
): Conversation {
  const now = new Date().toISOString();
  return {
    id: generateId(),
    threadId: `thread-${generateId()}`,
    connectionId,
    title: "New Analysis",
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function deriveConversationTitle(query: string): string {
  const cleaned = query.trim().replace(/\s+/g, " ");
  if (!cleaned) return "New Analysis";
  if (cleaned.length <= 44) return cleaned;
  return `${cleaned.slice(0, 44).trimEnd()}...`;
}

export function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is Conversation =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as Conversation).id === "string" &&
        typeof (item as Conversation).threadId === "string" &&
        Array.isArray((item as Conversation).messages),
    );
  } catch {
    return [];
  }
}

export function saveConversations(conversations: Conversation[]): void {
  try {
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(conversations));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadActiveConversationId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_ID_KEY);
  } catch {
    return null;
  }
}

export function saveActiveConversationId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_ID_KEY, id);
  } catch {
    // Ignore storage errors
  }
}

export function loadTheme(): ThemeMode {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "dark" || stored === "light") {
      return stored;
    }
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: light)").matches
    ) {
      return "light";
    }
  } catch {
    // Default to dark
  }
  return "dark";
}

export function saveTheme(theme: ThemeMode): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage errors
  }
}

export function loadStoredApiBaseUrl(): string {
  try {
    return localStorage.getItem(API_BASE_URL_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveStoredApiBaseUrl(url: string): void {
  try {
    const trimmed = url.trim().replace(/\/+$/, "");
    if (trimmed) {
      localStorage.setItem(API_BASE_URL_KEY, trimmed);
    } else {
      localStorage.removeItem(API_BASE_URL_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadSidebarOpen(): boolean {
  try {
    const stored = localStorage.getItem(SIDEBAR_OPEN_KEY);
    if (stored === "true") return true;
    if (stored === "false") return false;
  } catch {
    // Ignore storage errors
  }
  if (typeof window !== "undefined") {
    return window.innerWidth >= 768;
  }
  return true;
}

export function saveSidebarOpen(isOpen: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_OPEN_KEY, String(isOpen));
  } catch {
    // Ignore storage errors
  }
}

export function loadSelectedConnectionId(): string {
  try {
    return localStorage.getItem(SELECTED_CONNECTION_KEY) || DEFAULT_CONNECTION_ID;
  } catch {
    return DEFAULT_CONNECTION_ID;
  }
}

export function saveSelectedConnectionId(connectionId: string): void {
  try {
    localStorage.setItem(SELECTED_CONNECTION_KEY, connectionId);
  } catch {
    // Ignore storage errors
  }
}

export function loadRequireSqlApproval(): boolean {
  try {
    const stored = localStorage.getItem(REQUIRE_SQL_APPROVAL_KEY);
    if (stored === "true") return true;
    if (stored === "false") return false;
  } catch {
    // Ignore storage errors
  }
  return true;
}

export function saveRequireSqlApproval(enabled: boolean): void {
  try {
    localStorage.setItem(REQUIRE_SQL_APPROVAL_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
}
