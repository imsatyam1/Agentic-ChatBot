import axios, { AxiosError } from "axios";
import type {
  ApiErrorResponse,
  ChatRequestPayload,
  ChatResponsePayload,
  HealthResponsePayload,
} from "@/types/chat";
import { loadStoredApiBaseUrl } from "@/utils/storage";

export const MAX_QUERY_LENGTH = 5000;

export function getDefaultApiBaseUrl(): string {
  const envUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (envUrl && envUrl.trim()) {
    return envUrl.trim().replace(/\/+$/, "");
  }
  // In Vite dev mode, requests to "" use the vite.config.ts proxy to http://127.0.0.1:8000
  return import.meta.env.DEV ? "" : "http://127.0.0.1:8000";
}

export function getEffectiveApiBaseUrl(): string {
  const custom = loadStoredApiBaseUrl();
  return custom || getDefaultApiBaseUrl();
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

function parseAxiosError(error: unknown): ChatApiError {
  if (axios.isCancel(error)) {
    return new ChatApiError("Request was canceled.", {
      code: "CANCELED",
      isCanceled: true,
    });
  }

  if (error instanceof AxiosError) {
    const status = error.response?.status;
    const data = error.response?.data as Partial<ApiErrorResponse> | undefined;

    if (data?.error?.message) {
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

    return new ChatApiError(
      error.message || `Server responded with status ${status ?? "error"}.`,
      {
        code: "HTTP_ERROR",
        status,
      },
    );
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

export interface SendChatResult {
  answer: string;
  latencyMs: number;
}

export async function sendChatMessage(
  payload: ChatRequestPayload,
  signal?: AbortSignal,
): Promise<SendChatResult> {
  const baseUrl = getEffectiveApiBaseUrl();
  const startedAt = Date.now();
  try {
    const response = await axios.post<ChatResponsePayload>(
      `${baseUrl}/api/v1/chat/`,
      payload,
      {
        headers: {
          "Content-Type": "application/json",
        },
        timeout: 120000,
        signal,
      },
    );
    return {
      answer: response.data.answer,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  } catch (error) {
    throw parseAxiosError(error);
  }
}
