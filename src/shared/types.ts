/** Desktop contracts for one project Global and its independent Super/Sub pages. */
export interface ProjectSettings {
  python: string;
  source: string;
  project: string;
  backend: string;
  config: string;
  toolPath: string;
}
export interface Connection {
  id: string;
  project: string;
  version: string;
}
export interface Preferences {
  project: ProjectSettings | null;
  defaults: ProjectSettings;
}
export interface InboxMessage {
  id: string;
  request_id: string;
  text?: string;
  state: string;
  event_id?: string;
  submission_id?: string;
  assistant_reply?: string;
  reply_truncated?: boolean;
  error?: unknown;
  operation_id?: string;
}
export interface Inbox {
  messages: InboxMessage[];
  pending: number;
  active_operation: string | null;
  has_previous: boolean;
  first: string;
  history_limited: boolean;
}
export interface GlobalState {
  role: "global";
  project: string;
  session_id: string;
  backend: string;
  runtime: { instance: string; execution: string };
  counts: { active: number; waiting_human: number };
  inbox: Inbox;
}
export interface Stage {
  index: number;
  name: string;
  title?: string;
  description?: string;
  is_completed?: boolean;
  is_current?: boolean;
  is_skipped?: boolean;
  needs_human_check?: boolean;
  human_review?: { approved: boolean | null; message: string };
  [key: string]: unknown;
}
export interface Recovery {
  issue?: {
    id: string;
    kind: string;
    summary: string;
    next_action: string;
    task_id?: string;
    checks?: unknown[];
    evidence?: unknown[];
    budget?: unknown;
  };
  actions?: string[];
  suggested_grant?: Record<string, number>;
  planning?: { used: number; limit: number };
}
export interface AgentSnapshot {
  task_id: string;
  client_id: string;
  worker_id?: string;
  attempt?: number;
  stream_id?: string;
  role?: string;
  display_name?: string;
  dut_name?: string;
  task_name?: string;
  workflow?: string;
  status: string;
  process_status?: string;
  stage_index?: number;
  stage_count?: number;
  stages?: Stage[];
  control_revision?: number;
  children: AgentSnapshot[];
  mission?: { mission_name?: string; stages?: Stage[]; [key: string]: unknown };
  recovery?: Recovery;
  parent_recovery?: Recovery;
  readonly?: boolean;
  historical?: boolean;
  connected?: boolean;
  connection_error?: string;
  preparation_progress?: string;
  error?: unknown;
  partial?: boolean;
  final?: boolean;
  task_outcome?: string;
  evidence_status?: string;
  warnings?: unknown[];
  statistics?: Record<string, unknown>;
  instructions?: unknown[];
  worker_next?: string;
  worker_first?: string;
  workers_has_more?: boolean;
  workers_has_previous?: boolean;
  [key: string]: unknown;
}
export interface TaskPage {
  agents: AgentSnapshot[];
  cursor: string;
  first: string;
  has_more: boolean;
  has_previous: boolean;
  watermark: number;
}
export interface EventRow {
  id: number;
  text: string;
  content?: string;
  source: string;
  kind: string;
  time: number;
  view: string;
  message_id?: string;
  message_role?: string;
  tool_call_id?: string;
  operation_id?: string;
  worker_id?: string;
  session_id?: string;
  truncated?: boolean;
}
export interface EventPage {
  generation: string;
  data: EventRow[];
  cursor: number;
  gap: boolean;
  reset: boolean;
  has_more: boolean;
  available?: boolean;
  message?: string;
}
export interface PageTarget {
  taskId?: string;
  workerId?: string;
  clientId?: string;
}
export interface Action {
  action:
    | "guidance"
    | "command"
    | "pause"
    | "continue"
    | "cancel"
    | "recover"
    | "review";
  expected_client_id: string;
  control_id: string;
  message?: string;
  command?: string;
  confirmed?: boolean;
  session_id?: string;
  worker_id?: string;
  recovery?: {
    issue_id: string;
    action: string;
    message: string;
    grant?: Record<string, number>;
  };
  stage_index?: number;
  expected_revision?: number;
  approved?: boolean;
  issue_id?: string;
}
export interface Request extends PageTarget {
  connectionId: string;
  action:
    | "global"
    | "messages"
    | "send"
    | "interrupt"
    | "tasks"
    | "snapshot"
    | "events"
    | "logs"
    | "files"
    | "file"
    | "operation"
    | "act";
  text?: string;
  submissionId?: string;
  operationId?: string;
  after?: string | number;
  before?: string;
  generation?: string;
  channel?: "activity" | "system";
  path?: string;
  body?: Action;
}
export type Reply<T> = { ok: true; data: T } | { ok: false; error: string };
export interface DesktopAPI {
  preferences(): Promise<Reply<Preferences>>;
  launch(input: ProjectSettings): Promise<Reply<Connection>>;
  stop(id: string): Promise<Reply<void>>;
  request<T = unknown>(input: Request): Promise<Reply<T>>;
  choose(kind: "directory" | "file"): Promise<Reply<string | null>>;
  launchLog(): Promise<Reply<{ text: string; active: number }>>;
}
declare global {
  interface Window {
    desktop: DesktopAPI;
  }
}
