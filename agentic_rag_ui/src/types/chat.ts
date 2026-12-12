export type MessageRole = "user" | "assistant";

export type MessageStatus =
  | "sent"
  | "pending"
  | "streaming"
  | "awaiting_approval"
  | "error";

export interface ToolExecutionStep {
  id: string;
  name: string;
  args?: Record<string, unknown>;
  status: "running" | "done" | "error";
  summary?: string;
}

export interface SqlApprovalToolCall {
  id: string;
  sql: string;
}

export interface PendingInterrupt {
  type: "sql_approval";
  tool_calls: SqlApprovalToolCall[];
}

export interface ChartSeriesSpec {
  key: string;
  label: string;
  color: string;
}

export interface ChartSpec {
  id: string;
  type: "bar" | "line" | "area" | "pie";
  title: string;
  subtitle?: string;
  xKey: string;
  series: ChartSeriesSpec[];
  data: Array<Record<string, unknown>>;
  valueFormat?: "number" | "currency" | "percent";
}

export interface ReportAttachment {
  report_id: string;
  title: string;
  filename: string;
  download_url: string;
  created_at?: string;
}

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
  toolSteps?: ToolExecutionStep[];
  charts?: ChartSpec[];
  reports?: ReportAttachment[];
  pendingInterrupt?: PendingInterrupt;
}

export interface Conversation {
  id: string;
  threadId: string;
  connectionId?: string;
  title: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatRequestPayload {
  query: string;
  thread_id: string;
  connection_id: string;
  require_sql_approval: boolean;
}

export type ResumeDecisionAction = "approve" | "edit" | "reject";

export interface ResumeChatPayload {
  thread_id: string;
  connection_id: string;
  require_sql_approval: boolean;
  action: ResumeDecisionAction;
  edited_sql?: string;
  feedback?: string;
}

export interface ChatHistoryMessage {
  id: string;
  role: MessageRole;
  content: string;
  status?: MessageStatus;
  toolSteps?: ToolExecutionStep[];
  charts?: ChartSpec[];
  reports?: ReportAttachment[];
  pendingInterrupt?: PendingInterrupt;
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

export type DbType = "postgresql" | "mysql" | "sqlite";

export interface DatabaseConnectionItem {
  id: string;
  name: string;
  db_type: DbType;
  host_label: string;
  is_builtin: boolean;
  created_at: string;
  table_count?: number;
}

export interface ConnectionFormPayload {
  name?: string;
  db_type: DbType;
  connection_url?: string;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  file_path?: string;
  sslmode?: string;
}

export interface SchemaColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  primary_key: boolean;
  foreign_key?: string | null;
}

export interface SchemaTableInfo {
  table: string;
  row_count: number | null;
  columns: SchemaColumnInfo[];
}

export interface DatabaseOverview {
  connection_id: string;
  name: string;
  db_type: string;
  host_label: string;
  dialect: string;
  tables: SchemaTableInfo[];
}

export type ThemeMode = "dark" | "light";

export type BackendStatus = "checking" | "online" | "offline";
