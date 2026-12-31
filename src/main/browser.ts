/** A project-pinned loopback bridge. No general filesystem, shell or HTTP proxy. */
import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BackendProcesses } from "./process";
import type { GlobalClient } from "./client";
import type { ProjectSettings } from "../shared/types";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export async function browserServer(settings: ProjectSettings, port = 0) {
  const root = path.join(repoRoot, "dist/renderer");
  const processes = new BackendProcesses(
    path.join(repoRoot, "dist/main/backend_entry.py"),
  );
  const token = randomBytes(32).toString("base64url");
  const expected = Buffer.from("Bearer " + token);
  let client: GlobalClient | undefined;
  let host = "",
    closing = false;
  let launching: Promise<GlobalClient> | undefined;
  let stopping: Promise<void> | undefined;
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    );
    const deny = (status: number) => {
      res.writeHead(status);
      res.end();
    };
    if (req.headers.host !== host || closing) return deny(403);
    try {
      const url = req.url ?? "";
      if (req.method === "GET") {
        if (url !== "/" && !/^\/assets\/[a-zA-Z0-9_-]+\.(js|css)$/.test(url))
          return deny(404);
        const type =
          url === "/"
            ? "text/html"
            : url.endsWith(".css")
              ? "text/css"
              : "text/javascript";
        let file: string;
        try {
          file = await readFile(
            path.join(root, url === "/" ? "index.html" : url),
            "utf8",
          );
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT")
            return deny(404);
          return deny(500);
        }
        res.setHeader("Content-Type", type + "; charset=utf-8");
        res.end(
          url === "/"
            ? file.replace("connect-src 'none'", "connect-src 'self'")
            : file,
        );
        return;
      }
      if (req.method !== "POST" || url !== "/bridge") return deny(404);
      const auth = Buffer.from(req.headers.authorization ?? "");
      if (
        req.headers.origin !== "http://" + host ||
        req.headers["content-type"] !== "application/json" ||
        auth.length !== expected.length ||
        !timingSafeEqual(auth, expected)
      )
        return deny(403);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 512 * 1024) return deny(413);
        chunks.push(chunk);
      }
      const { method, input } = JSON.parse(Buffer.concat(chunks).toString());
      if (closing) return deny(503);
      let data;
      switch (method) {
        case "preferences":
          if (launching) await launching.catch(() => undefined);
          if (stopping) await stopping.catch(() => undefined);
          if (client && !processes.hasChildren()) client = undefined;
          data = {
            defaults: settings,
            project: settings,
            active: client?.info,
            activeProject: client ? settings : undefined,
          };
          break;
        case "launchLog":
          data = processes.diagnostics();
          break;
        case "launch":
          if (stopping) throw new Error("项目正在关闭，请稍后重新连接");
          if (client && !processes.hasChildren()) client = undefined;
          if (!client) {
            if (!launching && processes.hasChildren())
              throw new Error("请先关闭当前连接");
            launching ??= processes.launch(settings);
            try {
              client = await launching;
            } finally {
              launching = undefined;
            }
          }
          data = client.info;
          break;
        case "request":
          if (!client || stopping || client.info.id !== input?.connectionId)
            throw new Error("项目连接已失效，请刷新页面");
          data = await client.request(input);
          break;
        case "stop":
          if (!client || input !== client.info.id)
            throw new Error("项目连接已失效");
          stopping ??= processes.stop(input);
          try {
            await stopping;
            client = undefined;
          } finally {
            stopping = undefined;
          }
          break;
        default:
          return deny(400);
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ok: true, data }));
    } catch (error) {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("无法获取监听地址");
  host = "127.0.0.1:" + address.port;
  return {
    url: "http://" + host,
    token,
    async close() {
      closing = true;
      const drained = new Promise<void>((resolve) =>
        server.close(() => resolve()),
      );
      server.closeAllConnections();
      await launching?.catch(() => undefined);
      await drained;
      await processes.stopAll();
    },
  };
}
