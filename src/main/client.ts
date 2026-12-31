/** Private authenticated transport to one Global; the renderer never selects a server URL. */
import path from "node:path";
import { Submissions } from "./submissions";
import { requiredFeature } from "../shared/features";
import { request, type IncomingMessage } from "node:http";
import { randomUUID } from "node:crypto";
import type {
  Connection,
  Endpoint,
  GlobalState,
  Request,
} from "../shared/types";
export function text(value: unknown, name: string, max = 64000): string {
  if (typeof value !== "string" || value.length > max || value.includes("\0"))
    throw new Error(`${name} 格式无效`);
  return value;
}
export function workspacePath(value: unknown): string {
  const p = text(value, "文件路径", 4096);
  if (p.startsWith("/") || p.includes("\\") || p.split("/").includes(".."))
    throw new Error("请选择工作区内的相对路径");
  return p;
}
function id(value: unknown): string {
  const s = text(value, "标识", 240);
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error("任务或执行标识无效");
  return s;
}
async function boundedJSON(response: IncomingMessage): Promise<any> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024)
      throw new Error("响应超过 8 MiB，请缩小读取范围");
    parts.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new Error(`服务返回了无效 JSON（HTTP ${response.statusCode}）`);
  }
}
export class SessionMismatch extends Error {}
export class GlobalClient {
  readonly info: Connection;
  constructor(
    private port: number,
    private password: string,
    private destination: string | (Endpoint & { socket?: string }),
  ) {
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error("无效本地端口");
    this.info = {
      id: randomUUID(),
      project: typeof destination === "string" ? destination : "",
      version: "",
      protocol: 0,
      capabilities: [],
    };
  }
  private submissions = new Submissions();
  private readonly operations = new Map<string, string[]>();
  private ensureLink?: () => Promise<void>;
  setStorage(directory: string) {
    const ref = this.info.attached;
    const authority = ref
      ? [
          "external",
          ref.target.replace(/:\d+$/, "").replace(/^localhost$/i, "127.0.0.1"),
          String(this.port),
          ref.workspace,
        ]
      : ["local", this.info.project];
    this.submissions = new Submissions(directory, authority);
  }
  monitorLink(check: () => Promise<void>) {
    this.ensureLink = check;
  }
  async replaceSocket(socket: string) {
    if (typeof this.destination === "string") throw new Error("不是外部连接");
    const state: GlobalState = await this.http(
      "/api/session?expected_client_id=" + id(this.controller),
      undefined,
      socket,
    );
    if (
      state.client_id !== this.controller ||
      state.agent_role !== "global" ||
      state.workspace_dir !== this.info.project ||
      state.protocol !== this.info.protocol ||
      state.instance !== "ready" ||
      !Array.isArray(state.capabilities) ||
      !this.info.capabilities.every((c) => state.capabilities.includes(c))
    )
      throw new SessionMismatch(
        "远端 Global 身份或状态已变更，请断开后重新连接",
      );
    this.destination.socket = socket;
  }
  private async http(
    route: string,
    body?: unknown,
    socket?: string,
  ): Promise<any> {
    // node:http never follows redirects with credentials and supports private SSH sockets.
    let serialized: string | undefined;
    if (body !== undefined) {
      try {
        serialized = JSON.stringify(body);
      } catch {
        throw new Error("请求数据无法序列化为 JSON");
      }
    }
    let response: IncomingMessage;
    try {
      response = await new Promise<IncomingMessage>((resolve, reject) => {
        const req = request(
          {
            hostname: "127.0.0.1",
            port: this.port,
            path: route,
            socketPath:
              typeof this.destination === "string"
                ? undefined
                : (socket ?? this.destination.socket),
            method: body === undefined ? "GET" : "POST",
            headers: {
              Accept: "application/json",
              Authorization:
                "Basic " + Buffer.from(":" + this.password).toString("base64"),
              ...(body === undefined
                ? {}
                : { "Content-Type": "application/json" }),
            },
            signal: AbortSignal.timeout(30000),
          },
          resolve,
        );
        req.once("error", reject);
        req.end(serialized);
      });
    } catch {
      throw new Error(
        body === undefined
          ? "Global 连接失败或超时，请检查服务状态和 SSH 转发"
          : "请求未得到确认。结果未知，请刷新状态，避免重复提交。",
      );
    }
    const status = response.statusCode!;
    if (socket && (status === 401 || status === 409)) {
      response.destroy();
      throw new SessionMismatch(
        "远端 Global 身份或认证已变更，请断开后重新连接",
      );
    }
    if (status === 401) {
      response.destroy();
      throw new Error("Global 认证失败，请检查服务密码");
    }
    let data;
    try {
      data = await boundedJSON(response);
    } catch (e) {
      if (body !== undefined)
        throw new Error(
          "响应不完整，结果未知，请核对状态。" + (e as Error).message,
        );
      throw e;
    }
    if (status < 200 || status >= 300) {
      const detail =
        data && typeof data === "object"
          ? ((data as { detail?: unknown; error?: unknown }).detail ??
            (data as { detail?: unknown; error?: unknown }).error ??
            data)
          : data;
      throw new Error(
        `HTTP ${status}: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`,
      );
    }
    return data;
  }
  private controller = "";
  async connect(): Promise<Connection> {
    const state: GlobalState = await this.http("/api/session");
    const expected =
      typeof this.destination === "string"
        ? path.join(this.destination, "workspace")
        : this.destination.workspace;
    const root = text(state.workspace_dir, "Global 管理根", 4096);
    if (
      state.agent_role !== "global" ||
      !path.posix.isAbsolute(root) ||
      (expected && root !== expected)
    )
      throw new SessionMismatch("Global 项目身份不匹配");
    if (
      state.protocol !== 1 ||
      !Array.isArray(state.capabilities) ||
      !state.capabilities.every((x) => typeof x === "string") ||
      !state.capabilities.includes("messages")
    )
      throw new SessionMismatch(
        "需要 Global Session 协议 1 和 messages 能力，请检查服务端版本",
      );
    this.info.capabilities = state.capabilities;
    this.info.protocol = state.protocol;
    if (state.instance !== "ready") throw new Error("Global 尚未就绪");
    this.controller = id(state.client_id);
    const meta = await this.request({
      connectionId: this.info.id,
      action: "metadata",
    });
    if (meta.data?.product !== "UCAgent")
      throw new SessionMismatch("目标不是 UCAgent");
    if (typeof this.destination !== "string") {
      this.info.attached = { target: this.destination.target, workspace: root };
      this.info.project = root;
    }
    this.info.version = String(meta.data.version);
    return { ...this.info };
  }
  async request(r: Request): Promise<any> {
    const feature = requiredFeature(r);
    if (feature && !this.info.capabilities.includes(feature))
      throw new Error(
        "服务端未提供此功能：" +
          feature +
          "（UCAgent " +
          this.info.version +
          "）",
      );
    if (r.action === "pending") return this.submissions.pending();
    if (r.action === "dismiss")
      return this.submissions.dismiss(id(r.submissionId));
    if (this.ensureLink) await this.ensureLink();
    const q = new URLSearchParams({ expected_client_id: id(this.controller) });
    const send = (route: string, body?: unknown) =>
      this.http("/api/" + route + "?" + q, body);
    const session = (route: string, body?: unknown) =>
      send("session" + route, body);
    const operationKey = JSON.stringify([
      r.taskId,
      r.clientId,
      r.subId,
      r.subAttempt,
    ]);
    const act = async (body: object) => {
      const response = await this.http(
        "/api/session/action?expected_client_id=" + id(this.controller),
        { ...body, session_id: this.info.id },
      );
      if (r.action === "act") {
        const op =
          response?.operation_id ??
          response?.data?.operation?.id ??
          (response?.status === "accepted" ? response.data?.id : undefined);
        if (op) {
          const ids = this.operations.get(operationKey) ?? [];
          this.operations.set(
            operationKey,
            [...new Set([...ids, id(op)])].slice(-10),
          );
          if (this.operations.size > 100)
            this.operations.delete(this.operations.keys().next().value!);
        }
      }
      return response;
    };
    const number = (value: unknown, min = 0) => {
      if (
        typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        value < min
      )
        throw new Error("无效序号");
      return value;
    };
    const bool = (value: unknown, name: string) => {
      if (typeof value !== "boolean") throw new Error(`${name} 必须为布尔值`);
      return value;
    };
    const record = (value: unknown, name: string): Record<string, unknown> => {
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error(`${name} 格式无效`);
      return value as Record<string, unknown>;
    };
    if (r.before) q.set("before", text(r.before, "游标", 240));
    if (r.action !== "changes" && r.after !== undefined && r.after !== "")
      q.set(
        "after",
        typeof r.after === "string"
          ? text(r.after, "游标", 240)
          : String(number(r.after)),
      );
    switch (r.action) {
      case "catalog":
        if (r.query) q.set("query", text(r.query, "DUT", 128));
        return session("/catalog");
      case "related":
        if (
          !Array.isArray(r.requestIds) ||
          !r.requestIds.length ||
          r.requestIds.length > 20
        )
          throw new Error("请选择一页消息");
        for (const key of r.requestIds) q.append("request_id", id(key));
        return session("/related");
      case "issues":
        return session("/issues");
      case "start": {
        const raw = record(r.workflow, "工作流参数");
        const allowed = new Set([
          "dut_name",
          "source_workspace",
          "workflow",
          "agent_mode",
          "instruction",
          "launch_profile",
          "independent",
        ]);
        for (const key of Object.keys(raw))
          if (!allowed.has(key)) throw new Error("包含无效的工作流字段：" + key);
        const mode = text(raw.agent_mode, "运行模式", 16);
        if (mode !== "single" && mode !== "multi")
          throw new Error("运行模式无效");
        const workflow: import("../shared/types").LaunchRequest = {
          dut_name: text(raw.dut_name, "DUT", 256),
          source_workspace: text(raw.source_workspace, "源目录", 4096),
          workflow: text(raw.workflow, "工作流", 256),
          agent_mode: mode,
          instruction: text(raw.instruction, "验证要求"),
          launch_profile: text(raw.launch_profile, "启动配置", 256),
          independent: bool(raw.independent, "independent"),
        };
        return this.submissions.submit(
          workflow,
          id(r.submissionId),
          (submission_id) =>
            act({
              action: "start_workflow",
              submission_id,
              request: workflow,
            }),
        );
      }
      case "submission":
        q.set("submission_id", id(r.submissionId));
        return session("/submission");
      case "metadata":
        return send("ui-meta");
      case "global":
        return session("");
      case "counts":
        return session("/counts");
      case "tasks":
        if (r.query) q.set("query", text(r.query, "任务查询", 128));
        if (r.filter) q.set("filter_by", text(r.filter, "筛选", 32));
        return session("/tasks");
      case "changes":
        if (!Array.isArray(r.visible) || r.visible.length > 100)
          throw new Error("可见任务列表无效");
        return session("/changes", {
          after: number(r.after),
          visible: r.visible.map(id),
        });
      case "messages":
        return session("/messages");
      case "send":
        return act({
          action: "message",
          message: text(r.text, "消息"),
          submission_id: id(r.submissionId),
        });
      case "interrupt": {
        if (
          !(await act({ action: "interrupt", operation_id: id(r.operationId) }))
        )
          throw new Error("当前操作已变更或属于其他会话");
        return true;
      }
      case "events":
        if (!["message", "console", "system"].includes(r.channel!))
          throw new Error("无效事件流");
        q.set("view", r.channel!);
        if (r.generation)
          q.set("generation", text(r.generation, "事件代次", 100));
        if (!r.taskId) return send("events");
    }
    const task_id = id(r.taskId);
    q.set("task_id", task_id);
    if (r.clientId) q.set("client_id", id(r.clientId));
    if (r.action === "history") return session("/history");
    if (r.action === "children") return session("/children");
    if (!!r.subId !== (r.subAttempt !== undefined))
      throw new Error("Sub 标识与尝试次数必须同时提供");
    if (r.subId) {
      q.set("sub_id", id(r.subId));
      q.set(
        r.action === "snapshot" ? "attempt" : "sub_attempt",
        String(number(r.subAttempt, 1)),
      );
    }
    if (r.action === "snapshot") {
      if (r.historical) q.set("live", "false");
      return session("/actor");
    }
    const client_id = id(r.clientId);
    if (r.action === "operations")
      return this.operations.get(operationKey) ?? [];
    if (r.action === "result" && !r.subId) return session("/result");
    if (r.action === "stage" && !r.subId) {
      q.set("index", String(number(r.index)));
      return session("/stage");
    }
    if (r.action === "artifact" && !r.subId) {
      q.set("path", workspacePath(r.path ?? ""));
      return session("/artifact");
    }
    if (r.action === "events") return session("/events");
    if (r.action === "logs") return session("/logs");
    if (r.action === "files" || r.action === "file") {
      q.set("path", workspacePath(r.path ?? ""));
      return session("/" + r.action);
    }
    if (r.action === "operation") {
      q.delete("sub_id");
      q.delete("sub_attempt");
      q.set("operation_id", id(r.operationId));
      return session("/operation");
    }
    if (r.action === "act") {
      const b = record(r.body, "操作参数");
      const action = text(b.action, "操作类型", 64);
      if (
        ![
          "guidance",
          "command",
          "pause",
          "continue",
          "stop",
          "resume",
          "recover",
          "review",
          "cancel_foreground",
        ].includes(action)
      )
        throw new Error("无效操作");
      const target = { task_id, client_id };
      if (r.subId) {
        if (action !== "guidance") throw new Error("请从父任务操作");
        return act({
          ...target,
          action: "guide",
          sub_id: r.subId,
          attempt: r.subAttempt,
          message: text(b.message, "指导"),
        });
      }
      switch (action) {
        case "pause":
        case "continue":
        case "stop":
        case "resume":
        case "cancel_foreground":
          return act({ ...target, action });
        case "guidance":
          return act({
            ...target,
            action: "guidance",
            message: text(b.message, "指导"),
          });
        case "command":
          return act({
            ...target,
            action: "command",
            command: text(b.command, "命令"),
            ...(b.confirmed !== undefined
              ? { confirmed: bool(b.confirmed, "confirmed") }
              : {}),
          });
        case "review":
          return act({
            ...target,
            action: "review",
            stage_index: number(b.stage_index),
            expected_revision: number(b.expected_revision),
            approved: bool(b.approved, "approved"),
            message: text(b.message, "审核意见"),
            ...(b.issue_id !== undefined && b.issue_id !== ""
              ? { issue_id: text(b.issue_id, "问题标识", 240) }
              : {}),
          });
        case "recover": {
          const rec = record(b.recovery, "恢复参数");
          const allowedRecovery = new Set([
            "issue_id",
            "action",
            "message",
            "grant",
          ]);
          for (const key of Object.keys(rec))
            if (!allowedRecovery.has(key))
              throw new Error("包含无效的恢复字段：" + key);
          let grant: Record<string, number> | undefined;
          if (rec.grant !== undefined) {
            const rawGrant = record(rec.grant, "预算增量");
            grant = {};
            for (const [k, v] of Object.entries(rawGrant))
              grant[text(k, "预算项", 64)] = number(v);
          }
          return act({
            ...target,
            action: "recover",
            recovery: {
              issue_id: text(rec.issue_id, "问题标识", 240),
              action: text(rec.action, "恢复动作", 64),
              message: text(rec.message, "恢复说明"),
              ...(grant ? { grant } : {}),
              client_id,
              session_id: this.info.id,
              expected_revision: number(b.expected_revision),
            },
          });
        }
      }
    }
    throw new Error("不支持的桌面操作");
  }
}
