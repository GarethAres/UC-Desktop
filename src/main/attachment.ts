/** An attachment owns its private SSH tunnel, never the Global behind it. */
import { spawn } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { GlobalClient, SessionMismatch, text } from "./client";
import type { AttachSettings } from "../shared/types";

export function parseTarget(value: string) {
  const match =
    /^(?:([A-Za-z0-9_][A-Za-z0-9_.-]*)@)?([A-Za-z0-9][A-Za-z0-9.-]*)(?::([0-9]{1,5}))?$/.exec(
      text(value, "连接地址", 300),
    );
  if (!match)
    throw new Error("请输入 127.0.0.1:端口 或 SSH 主机别名[:服务端口]");
  const [, user, host, raw] = match;
  const port = raw === undefined ? 8765 : Number(raw);
  if (port < 1 || port > 65535) throw new Error("服务端口应在 1 到 65535 之间");
  const local =
    !user && ["127.0.0.1", "localhost"].includes(host.toLowerCase());
  return { port, ssh: local ? null : user ? `${user}@${host}` : host };
}

/** Forward only the remote loopback API. The socket is in a private directory, never on a public port. */
async function tunnel(host: string, port: number) {
  const directory = await mkdtemp("/tmp/uc-desktop-");
  const socket = directory + "/global";
  const child = spawn(
    "ssh",
    [
      "-NT",
      "-S",
      "none",
      "-o",
      "BatchMode=yes",
      "-o",
      "StrictHostKeyChecking=yes",
      "-o",
      "ExitOnForwardFailure=yes",
      "-o",
      "ForkAfterAuthentication=no",
      "-o",
      "ConnectTimeout=10",
      "-o",
      "ServerAliveInterval=15",
      "-o",
      "ServerAliveCountMax=3",
      "-L",
      `${socket}:127.0.0.1:${port}`,
      "--",
      host,
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let diagnostic = "",
    ended = false;
  child.stderr.setEncoding("utf8").on("data", (s) => {
    diagnostic = (diagnostic + s).slice(-1200);
  });
  child.once("error", (e) => {
    diagnostic = e.message;
  });
  const finished = new Promise<void>((resolve) => {
    child.once("close", () => {
      ended = true;
      resolve();
    });
  });
  async function close() {
    if (!ended) {
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
      await finished;
      clearTimeout(timer);
    }
    await rm(directory, { recursive: true, force: true });
  }
  try {
    const deadline = Date.now() + 15000;
    while (!ended && Date.now() < deadline) {
      try {
        if ((await stat(socket)).isSocket())
          return { socket, close, ended: () => ended };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      await delay(60);
    }
    throw new Error(
      "SSH 转发失败，请先在终端确认主机密钥和免交互登录。" + diagnostic.trim(),
    );
  } catch (error) {
    await close();
    throw error;
  }
}

export async function attach(input: AttachSettings) {
  if (
    !input ||
    Object.keys(input).some(
      (key) => !["target", "workspace", "password"].includes(key),
    )
  )
    throw new Error("连接设置无效");
  const { port, ssh } = parseTarget(input.target);
  const password = text(input.password, "服务密码", 4096);
  if (!password || /[\r\n]/.test(password))
    throw new Error("请输入单行 Global 服务密码");
  const expected = text(input.workspace, "管理根", 4096);
  let link = ssh ? await tunnel(ssh, port) : null;
  try {
    const client = new GlobalClient(port, password, {
      target: input.target,
      workspace: expected,
      socket: link?.socket,
    });
    await client.connect();
    let closing = false,
      attempts = 0,
      next = 0;
    let mismatch: SessionMismatch | undefined;
    let reconnecting: Promise<void> | undefined;
    async function restore(host: string) {
      if (mismatch) throw mismatch;
      if (attempts >= 4) throw new Error("SSH 重连失败，请断开后重新连接");
      if (Date.now() < next) throw new Error("SSH 已断开，等待重新连接");
      const currentAttempt = attempts++;
      await link?.close();
      let replacement: Awaited<ReturnType<typeof tunnel>>;
      try {
        replacement = await tunnel(host, port);
      } catch (error) {
        next = Date.now() + 1000 * 2 ** currentAttempt;
        throw error;
      }
      try {
        if (closing) throw new Error("连接已关闭");
        await client.replaceSocket(replacement.socket);
        link = replacement;
        attempts = 0;
        next = 0;
      } catch (error) {
        if (error instanceof SessionMismatch) mismatch = error;
        else next = Date.now() + 1000 * 2 ** currentAttempt;
        await replacement.close();
        throw error;
      }
    }
    if (ssh)
      client.monitorLink(async () => {
        if (closing) throw new Error("连接已关闭");
        if (link?.ended()) {
          reconnecting ??= restore(ssh).finally(() => {
            reconnecting = undefined;
          });
          await reconnecting;
          if (closing) throw new Error("连接已关闭");
        }
      });
    return {
      client,
      close: async () => {
        closing = true;
        if (reconnecting) await reconnecting.catch(() => undefined);
        await link?.close();
      },
    };
  } catch (error) {
    await link?.close();
    throw error;
  }
}
