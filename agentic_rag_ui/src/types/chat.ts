export type MessageRole = "user" | "assistant";

export type MessageStatus = "sent" | "pending" | "streaming" | "error";

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  timestamp: string;
  status?: MessageStatus;
  stopped?: boolean;
  errorMessage?: string;
  requestId?: string;
  latencyMs?: number;
}

export interface Conversation {
  id: string;
  threadId: string;
  title: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatRequestPayload {
  query: string;
  thread_id: string;
}

export interface ChatResponsePayload {
  answer: string;
}

export interface ChatHistoryMessage {
  id: string;
  role: MessageRole;
  content: string;
}

export interface ChatHistoryResponsePayload {
  thread_id: string;
  messages: ChatHistoryMessage[];
}

export interface HealthResponsePayload {
  status: string;
  service: string;
}

export interface ApiErrorDetail {
  field: string;
  message: string;
  type: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
  };
  request_id?: string | null;
}

export type ThemeMode = "dark" | "light";

export type BackendStatus = "checking" | "online" | "offline";
