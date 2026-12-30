/** Private authenticated transport to one Global; the renderer never selects a server URL. */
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
  async connect(): Promise<Connection> {
    const meta = await this.http("/api/ui-meta");
    if (meta.data?.product !== "UCAgent") throw new Error("目标不是 UCAgent");
    const state: GlobalState & { protocol: number } =
      await this.http("/api/global");
    if (
      state.role !== "global" ||
      state.protocol !== 1 ||
      state.project !== this.info.project
    )
      throw new Error("Global 协议或项目身份不匹配，请更新 UCAgent");
    if (state.runtime.instance !== "ready") throw new Error("Global 尚未就绪");
    this.info.version = String(meta.data.version);
    return { ...this.info };
  }
  async services() {
    return (await this.http("/api/server_info")).data;
  }
  async shutdown() {
    await this.http("/api/cmd", { cmd: "shutdown" });
  }
  async request(r: Request): Promise<any> {
    const q = new URLSearchParams();
    if (r.before !== undefined) q.set("before", text(r.before, "游标", 240));
    if (r.after !== undefined) {
      if (
        typeof r.after === "number" &&
        (!Number.isSafeInteger(r.after) || r.after < 0)
      )
        throw new Error("游标无效");
      q.set("after", String(r.after));
    }
    if (r.generation) q.set("generation", text(r.generation, "事件代次", 100));
    if (r.channel) {
      if (!["activity", "system"].includes(r.channel))
        throw new Error("无效事件流");
      q.set("channel", r.channel);
    }
    if (r.workerId) q.set("worker_id", id(r.workerId));
    if (r.clientId) q.set("client_id", id(r.clientId));
    const root = "/api/global";
    if (r.action === "global") return this.http(root);
    if (r.action === "messages") return this.http(root + "/messages?" + q);
    if (r.action === "send")
      return this.http(root + "/messages", {
        text: text(r.text, "消息"),
        submission_id: id(r.submissionId),
      });
    if (r.action === "interrupt")
      return this.http(root + "/interrupt", {
        operation_id: id(r.operationId),
      });
    if (r.action === "tasks") return this.http(root + "/tasks?" + q);
    if (r.action === "events" && !r.taskId) {
      q.delete("channel");
      q.set("view", r.channel || "activity");
      q.set("worker_id", "");
      return this.http("/api/events?" + q);
    }
    const task = root + "/tasks/" + id(r.taskId);
    if (r.action === "snapshot") return this.http(task + "?" + q);
    if (r.action === "events" || r.action === "logs")
      return this.http(task + "/" + r.action + "?" + q);
    if (r.action === "files" || r.action === "file") {
      q.set("path", workspacePath(r.path ?? ""));
      q.set("content", String(r.action === "file"));
      return this.http(task + "/files?" + q);
    }
    if (r.action === "operation")
      return this.http(task + "/operations/" + id(r.operationId) + "?" + q);
    if (r.action === "act") {
      if (
        !r.body ||
        ![
          "guidance",
          "command",
          "pause",
          "continue",
          "cancel",
          "recover",
          "review",
        ].includes(r.body.action)
      )
        throw new Error("无效操作");
      return this.http(task + "/actions", {
        ...r.body,
        session_id: this.info.id,
      });
    }
    throw new Error("不支持的桌面操作");
  }
}
