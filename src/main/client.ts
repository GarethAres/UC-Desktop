/** Private authenticated transport to one Global; the renderer never selects a server URL. */
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Connection, GlobalState, Request } from "../shared/types";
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
async function boundedJSON(response: Response): Promise<any> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("服务返回空响应");
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 8 * 1024 * 1024) {
        await reader.cancel();
        throw new Error("响应超过 8 MiB，请缩小读取范围");
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new Error(`服务返回了无效 JSON（HTTP ${response.status}）`);
  }
}
export class SessionMismatch extends Error {}
export class GlobalClient {
  readonly info: Connection;
  constructor(
    private port: number,
    private password: string,
    project: string,
  ) {
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error("无效本地端口");
    this.info = { id: randomUUID(), project, version: "" };
  }
  async http(route: string, body?: unknown): Promise<any> {
    let response: Response;
    try {
      response = await fetch(`http://127.0.0.1:${this.port}${route}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Accept: "application/json",
          Authorization:
            "Basic " + Buffer.from(":" + this.password).toString("base64"),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new Error(
        body === undefined
          ? "Global 连接失败或超时，请检查服务状态"
          : "请求未得到确认。结果未知，请刷新状态；不要重复提交控制操作。",
      );
    }
    const data = await boundedJSON(response);
    if (!response.ok)
      throw new Error(
        `HTTP ${response.status}: ${typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail ?? data.error ?? data)}`,
      );
    return data;
  }
  private controller = "";
  async connect(): Promise<Connection> {
    const state: GlobalState = await this.http("/api/session");
    if (
      state.agent_role !== "global" ||
      state.workspace_dir !== path.join(this.info.project, "workspace")
    )
      throw new SessionMismatch("Global 项目身份不匹配");
    if (
      state.protocol !== 1 ||
      ![
        "actor_logs",
        "task_changes",
        "actor_history",
        "actor_files",
        "operation_query",
        "review",
        "command_confirmation",
        "workbench",
        "messages",
        "guidance",
      ].every((key) => state.capabilities?.includes(key))
    )
      throw new SessionMismatch(
        "请使用包含配套 Session 接口的 UCAgent desktop 分支",
      );
    if (state.instance !== "ready") throw new Error("Global 尚未就绪");
    this.controller = id(state.client_id);
    const meta = await this.request({
      connectionId: this.info.id,
      action: "metadata",
    });
    if (meta.data?.product !== "UCAgent")
      throw new SessionMismatch("目标不是 UCAgent");
    this.info.version = String(meta.data.version);
    return { ...this.info };
  }
  async request(r: Request): Promise<any> {
    const q = new URLSearchParams({ expected_client_id: id(this.controller) });
    const send = (route: string, body?: unknown) =>
      this.http("/api/" + route + "?" + q, body);
    const session = (route: string, body?: unknown) =>
      send("session" + route, body);
    const act = (body: object) =>
      this.http(
        "/api/session/action?expected_client_id=" + id(this.controller),
        { ...body, session_id: this.info.id },
      );
    const number = (value: unknown, min = 0) => {
      if (
        typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        value < min
      )
        throw new Error("无效序号");
      return value;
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
      case "issues":
        return session("/issues");
      case "start":
        if (!r.workflow) throw new Error("缺少工作流参数");
        return act({
          action: "start_workflow",
          submission_id: id(r.submissionId),
          request: r.workflow,
        });
      case "metadata":
        return send("ui-meta");
      case "global":
        return session("");
      case "counts":
        return session("/counts");
      case "tasks":
        return session("/tasks");
      case "changes":
        return session("/changes", {
          after: number(r.after),
          visible: r.visible?.map(id),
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
      const b = r.body;
      if (
        !b ||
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
        ].includes(b.action)
      )
        throw new Error("无效操作");
      const target = { task_id, client_id };
      if (r.subId) {
        if (b.action !== "guidance") throw new Error("请从父任务操作");
        return act({
          ...target,
          action: "guide",
          sub_id: r.subId,
          attempt: r.subAttempt,
          message: text(b.message, "指导"),
        });
      }
      if (b.action === "recover") {
        return act({
          ...target,
          action: "recover",
          recovery: {
            ...b.recovery,
            client_id,
            session_id: this.info.id,
            expected_revision: number(b.expected_revision),
          },
        });
      }
      return act({ ...b, ...target });
    }
    throw new Error("不支持的桌面操作");
  }
}
