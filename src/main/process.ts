/** Start project Global processes with private stdin setup and explicit ownership. */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { stat, realpath } from "node:fs/promises";
import path from "node:path";
import { GlobalClient, text } from "./client";
import type { ProjectSettings } from "../shared/types";

/** Keep the selected Python environment and explicitly selected CLI tools available to all children. */
export async function backendEnvironment(
  input: ProjectSettings,
  inherited = process.env,
) {
  const directories = input.toolPath
    ? input.toolPath.split(path.delimiter)
    : [];
  for (const directory of directories) {
    if (!path.isAbsolute(directory) || !(await stat(directory)).isDirectory())
      throw new Error("工具目录必须是存在的绝对路径，多个目录用冒号分隔");
  }
  return {
    ...inherited,
    PATH: [path.dirname(input.python), ...directories, inherited.PATH]
      .filter(Boolean)
      .join(path.delimiter),
    PYTHONUNBUFFERED: "1",
  };
}

export class BackendProcesses {
  private children = new Map<
    string,
    { child: ChildProcess; client: GlobalClient }
  >();
  private log = "";
  private launching = false;
  constructor(private entry: string) {}
  /** Return bounded startup diagnostics without returning launch credentials. */
  diagnostics() {
    return { text: this.log, active: this.children.size };
  }
  hasChildren() {
    return this.children.size > 0 || this.launching;
  }
  /** Launch through argv/stdin, wait for authenticated readiness, and preserve slow shutdowns. */
  async launch(input: ProjectSettings): Promise<GlobalClient> {
    if (this.launching) throw new Error("另一个服务正在启动，请等待");
    this.launching = true;
    this.log = "";
    try {
      for (const key of [
        "python",
        "source",
        "project",
        "backend",
        "config",
        "toolPath",
      ] as const)
        text(input[key], key, 4096);
      if (
        !path.isAbsolute(input.python) ||
        !(await stat(input.python)).isFile()
      )
        throw new Error("请选择 Python 可执行文件的绝对路径");
      if (
        !path.isAbsolute(input.project) ||
        !(await stat(input.project)).isDirectory()
      )
        throw new Error("请选择已经存在的工作区目录");
      if (
        input.source &&
        (!path.isAbsolute(input.source) ||
          !(
            await stat(path.join(input.source, "ucagent", "__init__.py"))
          ).isFile())
      )
        throw new Error("源码目录应包含 ucagent/__init__.py");
      if (
        input.config &&
        (!path.isAbsolute(input.config) || !(await stat(input.config)).isFile())
      )
        throw new Error("请选择配置文件的绝对路径");
      const environment = await backendEnvironment(input);
      const port = await new Promise<number>((resolve, reject) => {
        const server = createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          const port = (server.address() as { port: number }).port;
          server.close((e) => (e ? reject(e) : resolve(port)));
        });
      });
      const password = randomBytes(24).toString("base64url");
      const client = new GlobalClient(
        port,
        password,
        await realpath(input.project),
      );
      const args = [
        input.project,
        "--agent-mode",
        "multi",
        "--headless",
        "--log",
        "--export-cmd-api",
        `127.0.0.1:${port} ${password}`,
        "--override",
        "applications=[]",
        "--override",
        "multi.global.launch.loop=False",
        "--override",
        "multi.global.launch.exit_on_completion=False",
        "--override",
        "init_cmds=[]",
        "--mcp-server",
        "--mcp-server-host",
        "127.0.0.1",
        "--mcp-server-port",
        "0",
      ];
      if (input.backend) args.push("--backend", input.backend);
      if (input.config) args.push("--config", input.config);
      const child = spawn(input.python, [this.entry], {
        cwd: input.project,
        stdio: ["pipe", "pipe", "pipe"],
        env: environment,
        shell: false,
      });
      this.children.set(client.info.id, { child, client });
      let exit: string | null = null;
      const capture = (stream: NonNullable<ChildProcess["stdout"]>) => {
        let pending = "";
        stream.setEncoding("utf8");
        const flush = (value: string) => {
          this.log = (
            this.log + value.split(password).join("[redacted]")
          ).slice(-64000);
        };
        stream.on("data", (chunk: string) => {
          pending += chunk;
          const end = pending.lastIndexOf("\n");
          if (end >= 0) {
            flush(pending.slice(0, end + 1));
            pending = pending.slice(end + 1);
          }
          if (pending.length > 65536)
            pending = "[oversized startup line omitted]";
        });
        stream.once("end", () => flush(pending));
      };
      capture(child.stdout!);
      capture(child.stderr!);
      child.once("error", (e) => {
        exit = e.message;
        this.children.delete(client.info.id);
      });
      child.once("exit", (code, signal) => {
        exit = `exit=${code}, signal=${signal ?? "none"}`;
        this.children.delete(client.info.id);
        this.log += `\nUCAgent 已退出：${exit}\n`;
      });
      child.stdin!.on("error", (e) => {
        this.log += `\n启动输入失败：${e.message}\n`;
      });
      child.stdin!.end(JSON.stringify({ source: input.source, args }) + "\n");
      const deadline = Date.now() + 120000;
      let last = "尚未就绪";
      while (Date.now() < deadline) {
        if (exit !== null)
          throw new Error(
            `UCAgent 启动失败：${exit}\n${this.log.slice(-5000)}`,
          );
        try {
          await client.connect();
          if (!(await client.services()).mcp_server?.port)
            throw new Error("MCP 服务尚未就绪");
          if (exit !== null) throw new Error("启动进程已经退出");
          return client;
        } catch (e) {
          last = (e as Error).message;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      child.kill("SIGTERM");
      throw new Error(
        `UCAgent 启动超过 120 秒，已请求安全关闭。${last}\n${this.log.slice(-5000)}`,
      );
    } finally {
      this.launching = false;
    }
  }
  /** Request cooperative shutdown and retain ownership until the child actually exits. */
  async stop(id: string): Promise<void> {
    const record = this.children.get(id);
    if (!record) return;
    try {
      await record.client.shutdown();
    } catch {
      record.child.kill("SIGTERM");
    }
    const deadline = Date.now() + 10000;
    while (this.children.has(id) && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 100));
    if (this.children.has(id))
      throw new Error("UCAgent 仍在安全收尾，请稍后重试；进程没有被强制终止");
  }
  /** Close every owned process while leaving all externally connected services alone. */
  async stopAll() {
    for (const id of [...this.children.keys()]) await this.stop(id);
  }
}
