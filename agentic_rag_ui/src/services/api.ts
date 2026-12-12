import axios, { AxiosError } from "axios";
import type {
  ApiErrorResponse,
  ChartSpec,
  ChatHistoryResponsePayload,
  ChatRequestPayload,
  ConnectionFormPayload,
  DatabaseConnectionItem,
  DatabaseOverview,
  HealthResponsePayload,
  PendingInterrupt,
  ReportAttachment,
  ResumeChatPayload,
  ToolExecutionStep,
} from "@/types/chat";
import { loadStoredApiBaseUrl } from "@/utils/storage";

export const MAX_QUERY_LENGTH = 5000;

export function getDefaultApiBaseUrl(): string {
  const envUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (envUrl && envUrl.trim()) {
    return envUrl.trim().replace(/\/+$/, "");
  }
  return import.meta.env.DEV ? "" : "http://127.0.0.1:8000";
}

export function getEffectiveApiBaseUrl(): string {
  const custom = loadStoredApiBaseUrl();
  return custom || getDefaultApiBaseUrl();
}

export function resolveBackendUrl(relativeOrAbsoluteUrl: string): string {
  if (/^https?:\/\//i.test(relativeOrAbsoluteUrl)) {
    return relativeOrAbsoluteUrl;
  }
  return `${getEffectiveApiBaseUrl()}${relativeOrAbsoluteUrl}`;
}

export class ChatApiError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly requestId?: string | null;
  readonly isCanceled: boolean;

  constructor(
    message: string,
    options?: {
      code?: string;
      status?: number;
      requestId?: string | null;
      isCanceled?: boolean;
    },
  ) {
    super(message);
    this.name = "ChatApiError";
    this.code = options?.code ?? "UNKNOWN_ERROR";
    this.status = options?.status;
    this.requestId = options?.requestId;
    this.isCanceled = options?.isCanceled ?? false;
  }
}

function buildApiErrorFromPayload(
  data: Partial<ApiErrorResponse> | { detail?: string } | undefined,
  status?: number,
  fallbackMessage?: string,
): ChatApiError {
  if (data && "error" in data && data.error?.message) {
    const detailMsg = data.error.details
      ?.map((d) => `${d.field}: ${d.message}`)
      .join("; ");
    const fullMessage = detailMsg
      ? `${data.error.message} (${detailMsg})`
      : data.error.message;

    return new ChatApiError(fullMessage, {
      code: data.error.code ?? "API_ERROR",
      status,
      requestId: data.request_id,
    });
  }

  if (data && "detail" in data && typeof data.detail === "string") {
    return new ChatApiError(data.detail, { code: "HTTP_ERROR", status });
  }

  return new ChatApiError(
    fallbackMessage || `Server responded with status ${status ?? "error"}.`,
    {
      code: "HTTP_ERROR",
      status,
    },
  );
}

function parseAxiosError(error: unknown): ChatApiError {
  if (axios.isCancel(error)) {
    return new ChatApiError("Request was canceled.", {
      code: "CANCELED",
      isCanceled: true,
    });
  }

  if (error instanceof AxiosError) {
    const status = error.response?.status;
    const data = error.response?.data as
      | Partial<ApiErrorResponse>
      | { detail?: string }
      | undefined;

    if (data) {
      return buildApiErrorFromPayload(data, status, error.message);
    }

    if (error.code === "ECONNABORTED") {
      return new ChatApiError("The request timed out. Please try again.", {
        code: "TIMEOUT",
        status,
      });
    }

    if (!error.response) {
      return new ChatApiError(
        "Unable to reach the backend server. Ensure FastAPI is running on port 8000.",
        {
          code: "NETWORK_ERROR",
        },
      );
    }

    return buildApiErrorFromPayload(undefined, status, error.message);
  }

  if (error instanceof Error) {
    return new ChatApiError(error.message);
  }

  return new ChatApiError("An unexpected error occurred.");
}

export async function checkHealth(
  signal?: AbortSignal,
): Promise<HealthResponsePayload> {
  const baseUrl = getEffectiveApiBaseUrl();
  try {
    const response = await axios.get<HealthResponsePayload>(
      `${baseUrl}/health`,
      {
        timeout: 5000,
        signal,
      },
    );
    return response.data;
  } catch (error) {
    throw parseAxiosError(error);
  }
}

export async function fetchChatHistory(
  threadId: string,
  signal?: AbortSignal,
): Promise<ChatHistoryResponsePayload | null> {
  const baseUrl = getEffectiveApiBaseUrl();
  try {
    const response = await axios.get<ChatHistoryResponsePayload>(
      `${baseUrl}/api/v1/chat/chat-history/${encodeURIComponent(threadId)}`,
      {
        timeout: 10000,
        signal,
      },
    );
    return response.data;
  } catch (error) {
    if (error instanceof AxiosError && error.response?.status === 404) {
      return null;
    }
    throw parseAxiosError(error);
  }
}

export async function fetchConnections(): Promise<DatabaseConnectionItem[]> {
  const baseUrl = getEffectiveApiBaseUrl();
  try {
    const res = await axios.get<{ connections: DatabaseConnectionItem[] }>(
      `${baseUrl}/api/v1/connections/`,
      { timeout: 8000 },
    );
    return res.data.connections;
  } catch (error) {
    throw parseAxiosError(error);
  }
}

export async function testDbConnection(
  payload: ConnectionFormPayload,
): Promise<{ ok: boolean; dialect: string; table_count: number; host_label: string }> {
  const baseUrl = getEffectiveApiBaseUrl();
  try {
    const res = await axios.post<{
      ok: boolean;
      dialect: string;
      table_count: number;
      host_label: string;
    }>(`${baseUrl}/api/v1/connections/test`, payload, { timeout: 15000 });
    return res.data;
  } catch (error) {
    throw parseAxiosError(error);
  }
}

export async function createDbConnection(
  payload: ConnectionFormPayload & { name: string },
): Promise<DatabaseConnectionItem> {
  const baseUrl = getEffectiveApiBaseUrl();
  try {
    const res = await axios.post<DatabaseConnectionItem>(
      `${baseUrl}/api/v1/connections/`,
      payload,
      { timeout: 15000 },
    );
    return res.data;
  } catch (error) {
    throw parseAxiosError(error);
  }
}

export async function deleteDbConnection(connectionId: string): Promise<void> {
  const baseUrl = getEffectiveApiBaseUrl();
  try {
    await axios.delete(
      `${baseUrl}/api/v1/connections/${encodeURIComponent(connectionId)}`,
      { timeout: 8000 },
    );
  } catch (error) {
    throw parseAxiosError(error);
  }
}

export async function fetchConnectionSchema(
  connectionId: string,
): Promise<DatabaseOverview> {
  const baseUrl = getEffectiveApiBaseUrl();
  try {
    const res = await axios.get<DatabaseOverview>(
      `${baseUrl}/api/v1/connections/${encodeURIComponent(connectionId)}/schema`,
      { timeout: 15000 },
    );
    return res.data;
  } catch (error) {
    throw parseAxiosError(error);
  }
}

export interface StreamChatOptions {
  signal?: AbortSignal;
  onChunk?: (chunk: string, accumulated: string) => void;
  onToolStart?: (step: ToolExecutionStep) => void;
  onToolEnd?: (step: ToolExecutionStep) => void;
  onChart?: (chart: ChartSpec) => void;
  onReportReady?: (report: ReportAttachment) => void;
  onInterrupt?: (interrupt: PendingInterrupt) => void;
}

export interface StreamChatResult {
  answer: string;
  latencyMs: number;
}

function extractTextContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (
          typeof part === "object" &&
          part !== null &&
          "text" in part &&
          typeof (part as { text: unknown }).text === "string"
        ) {
          return (part as { text: string }).text;
        }
        return "";
      })
      .join("");
  }
  return "";
}

function parseSseFrame(frame: string): { event: string; data: string } | null {
  const lines = frame.split("\n");
  let eventName = "message";
  const dataLines: string[] = [];

  for (const rawLine of lines) {
    if (!rawLine || rawLine.startsWith(":")) {
      continue;
    }
    const colonIdx = rawLine.indexOf(":");
    const field = colonIdx === -1 ? rawLine : rawLine.slice(0, colonIdx);
    let value = colonIdx === -1 ? "" : rawLine.slice(colonIdx + 1);
    if (value.startsWith(" ")) {
      value = value.slice(1);
    }

    if (field === "event") {
      eventName = value || "message";
    } else if (field === "data") {
      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  return {
    event: eventName,
    data: dataLines.join("\n"),
  };
}

async function postSseStream(
  url: string,
  bodyPayload: object,
  options?: StreamChatOptions,
): Promise<StreamChatResult> {
  const startedAt = Date.now();
  const signal = options?.signal;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(bodyPayload),
      signal,
    });
  } catch (error) {
    if (
      signal?.aborted ||
      (error instanceof DOMException && error.name === "AbortError")
    ) {
      throw new ChatApiError("Request was canceled.", {
        code: "CANCELED",
        isCanceled: true,
      });
    }
    throw new ChatApiError(
      "Unable to reach the backend server. Ensure FastAPI is running on port 8000.",
      { code: "NETWORK_ERROR" },
    );
  }

  if (!response.ok) {
    let errorData: Partial<ApiErrorResponse> | { detail?: string } | undefined;
    try {
      errorData = (await response.json()) as
        | Partial<ApiErrorResponse>
        | { detail?: string };
    } catch {
      // Response body is not JSON
    }
    throw buildApiErrorFromPayload(errorData, response.status);
  }

  if (!response.body) {
    throw new ChatApiError("Streaming response body is unavailable.", {
      code: "STREAM_ERROR",
      status: response.status,
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let accumulated = "";
  let doneReceived = false;

  const processFrame = (rawFrame: string) => {
    const parsedFrame = parseSseFrame(rawFrame);
    if (!parsedFrame) return;

    const { event, data } = parsedFrame;

    if (data === "[DONE]") {
      doneReceived = true;
      return;
    }

    let parsedJson: Record<string, unknown> | null = null;
    try {
      const candidate: unknown = JSON.parse(data);
      if (typeof candidate === "object" && candidate !== null) {
        parsedJson = candidate as Record<string, unknown>;
      }
    } catch {
      // Non-JSON payload fallback
    }

    if (event === "error") {
      const errMsg =
        typeof parsedJson?.error === "string"
          ? parsedJson.error
          : data || "Streaming error occurred.";
      throw new ChatApiError(errMsg, { code: "STREAM_ERROR" });
    }

    if (event === "tool_start" && parsedJson) {
      options?.onToolStart?.({
        id: String(parsedJson.id ?? ""),
        name: String(parsedJson.name ?? "tool"),
        args:
          typeof parsedJson.args === "object" && parsedJson.args !== null
            ? (parsedJson.args as Record<string, unknown>)
            : undefined,
        status: "running",
      });
      return;
    }

    if (event === "tool_end" && parsedJson) {
      options?.onToolEnd?.({
        id: String(parsedJson.id ?? ""),
        name: String(parsedJson.name ?? "tool"),
        args:
          typeof parsedJson.args === "object" && parsedJson.args !== null
            ? (parsedJson.args as Record<string, unknown>)
            : undefined,
        status: parsedJson.status === "error" ? "error" : "done",
        summary:
          typeof parsedJson.summary === "string"
            ? parsedJson.summary
            : undefined,
      });
      return;
    }

    if (event === "chart" && parsedJson) {
      options?.onChart?.(parsedJson as unknown as ChartSpec);
      return;
    }

    if (event === "report_ready" && parsedJson) {
      options?.onReportReady?.(parsedJson as unknown as ReportAttachment);
      return;
    }

    if (event === "interrupt" && parsedJson) {
      options?.onInterrupt?.(parsedJson as unknown as PendingInterrupt);
      return;
    }

    if (parsedJson && typeof parsedJson.error === "string") {
      throw new ChatApiError(parsedJson.error, { code: "STREAM_ERROR" });
    }

    const chunkText = parsedJson
      ? extractTextContent(parsedJson.content)
      : data;

    if (chunkText) {
      accumulated += chunkText;
      options?.onChunk?.(chunkText, accumulated);
    }
  };

  try {
    while (!doneReceived) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

      let boundaryIdx = buffer.indexOf("\n\n");
      while (boundaryIdx !== -1) {
        const frame = buffer.slice(0, boundaryIdx);
        buffer = buffer.slice(boundaryIdx + 2);
        processFrame(frame);
        if (doneReceived) break;
        boundaryIdx = buffer.indexOf("\n\n");
      }
    }

    buffer += decoder.decode().replace(/\r\n/g, "\n");
    if (!doneReceived && buffer.trim()) {
      processFrame(buffer);
    }

    return {
      answer: accumulated,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  } catch (error) {
    if (error instanceof ChatApiError) {
      throw error;
    }
    if (
      signal?.aborted ||
      (error instanceof DOMException && error.name === "AbortError")
    ) {
      throw new ChatApiError("Request was canceled.", {
        code: "CANCELED",
        isCanceled: true,
      });
    }
    throw new ChatApiError(
      error instanceof Error
        ? error.message
        : "Stream interrupted unexpectedly.",
      { code: "STREAM_ERROR" },
    );
  } finally {
    reader.releaseLock();
  }
}

export async function streamChatMessage(
  payload: ChatRequestPayload,
  options?: StreamChatOptions,
): Promise<StreamChatResult> {
  const baseUrl = getEffectiveApiBaseUrl();
  return postSseStream(`${baseUrl}/api/v1/chat/`, payload, options);
}

export async function resumeChatStream(
  payload: ResumeChatPayload,
  options?: StreamChatOptions,
): Promise<StreamChatResult> {
  const baseUrl = getEffectiveApiBaseUrl();
  return postSseStream(`${baseUrl}/api/v1/chat/resume`, payload, options);
}
