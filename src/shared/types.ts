/** Desktop contracts for one project Global and its independent Super/Sub pages. */
export interface LocalRuntime {
  kind: "bundled" | "installed" | "caller" | "development";
  python: string;
  source: string;
  version: string;
}
export interface ProjectSettings {
  useDefault?: true;
  python: string;
  source: string;
  project: string;
  backend: string;
  config: string;
  toolPath: string;
}
export interface Endpoint {
  target: string;
  workspace: string;
}
export interface AttachSettings extends Endpoint {
  password: string;
}
export type Recent = ProjectSettings | Endpoint;
export interface Connection {
  attached?: Endpoint;
  capabilities: string[];
  protocol: number;
  id: string;
  project: string;
  version: string;
}
export interface Preferences {
  project: ProjectSettings | null;
  defaults: ProjectSettings;
  runtime?: LocalRuntime;
  activeProject?: ProjectSettings;
  recent?: Recent[];
  saved?: Recent[];
  active?: Connection;
  initial?: { project: string } | { target: string };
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

  has_previous: boolean;
  first: string;
  history_limited: boolean;
}
export interface GlobalState {
  agent_role: "global";
  workspace_dir: string;
  protocol: number;
  capabilities: string[];
  client_id: string;
  instance: string;
  backend?: string;
  inbox: {
    queued: number;
    active_operation: string | null;
    interrupted: number;
    historical: number;
  };
}
export interface Counts {
  active: number;
  waiting_human: number;
}
export interface Changes {
  updated: AgentSnapshot[];
  removed: string[];
  reload_page: boolean;
  cursor: number;
  has_more: boolean;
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
  request_id?: string;
  task_id: string;
  client_id: string;
  sub_id?: string;
  sub_attempt?: number;
  stream_id: string;
  agent_role?: string;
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
  children?: AgentSnapshot[];
  orchestrated?: boolean;
  workspace_active?: boolean;
  workflow_actions?: string[];
  page?: Pick<TaskPage, "cursor" | "first" | "has_more" | "has_previous">;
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
  tools?: { name: string; call_count: number; is_hot: boolean }[];
  changed_files?: { path: string; mtime?: number }[];
  artifacts?: Record<string, { path: string; size: number }> | string[];
  instruction?: string;
  summary?: string;
  started_at?: number;
  created_at?: number;
  backend?: string;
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
  sub_id?: string;
  sub_attempt?: number;
  client_id?: string;
  task_id?: string;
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
  openIssue?: { kind: string; id: string };
  taskId?: string;
  subId?: string;
  subAttempt?: number;
  historical?: boolean;
  clientId?: string;
}
export interface Action {
  action:
    | "guidance"
    | "command"
    | "pause"
    | "continue"
    | "stop"
    | "resume"
    | "cancel_foreground"
    | "recover"
    | "review";

  message?: string;
  command?: string;
  confirmed?: boolean;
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
export interface LaunchRequest {
  dut_name: string;
  source_workspace: string;
  workflow: string;
  agent_mode: "single" | "multi";
  instruction: string;
  launch_profile: string;
  independent: boolean;
}
export interface Catalog {
  duts: { dut_name: string; source_workspace: string; kind: string }[];
  workflows: {
    workflow: string;
    purpose: string;
    unavailable?: string;
    inputs: Record<string, unknown>;
  }[];
  launch_profiles: Record<string, unknown>;
  truncated: boolean;
}
export interface FilePreview {
  path: string;
  content: string;
  truncated?: boolean;
}
export interface StageOutput {
  changed_file_statuses: Record<string, string>;
  output_files: Record<string, string[]>;
  commit_hash: string | null;
}
export interface HistoryPage {
  history?: AgentSnapshot[];
  subs?: AgentSnapshot[];
  cursor: string;
  first: string;
  has_more: boolean;
  has_previous: boolean;
}
export interface Request extends PageTarget {
  connectionId: string;
  action:
    | "catalog"
    | "related"
    | "pending"
    | "submission"
    | "dismiss"
    | "result"
    | "operations"
    | "issues"
    | "start"
    | "history"
    | "stage"
    | "artifact"
    | "global"
    | "messages"
    | "send"
    | "interrupt"
    | "tasks"
    | "snapshot"
    | "events"
    | "logs"
    | "metadata"
    | "counts"
    | "changes"
    | "children"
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
  visible?: string[];
  channel?: "message" | "console" | "system";
  path?: string;
  body?: Action;
  workflow?: LaunchRequest;
  index?: number;
  query?: string;
  filter?: string;
  requestIds?: string[];
}
export type Reply<T> = { ok: true; data: T } | { ok: false; error: string };
export interface DesktopAPI {
  manage(input: { item: Recent; remove: boolean }): Promise<Reply<Preferences>>;
  preferences(): Promise<Reply<Preferences>>;
  attach(input: AttachSettings): Promise<Reply<Connection>>;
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
