/** Own native windows, authenticated backend connections and only desktop-started processes. */
import { app, BrowserWindow, ipcMain, dialog } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { GlobalClient, text } from "./client";
import { BackendProcesses } from "./process";
import type { ProjectSettings, Preferences, Request } from "../shared/types";

const clients = new Map<string, GlobalClient>();
const processes = new BackendProcesses(
  path.join(__dirname, "backend_entry.py"),
);
const renderer = pathToFileURL(
  path.join(__dirname, "../renderer/index.html"),
).href;
let window: BrowserWindow;
let quitting = false;
let prompting = false;
let preferences: Preferences = {
  project: null,
  defaults: {
    python: "",
    source: "",
    project: "",
    backend: "",
    config: "",
    toolPath: "",
  },
};
let saveTail: Promise<void> = Promise.resolve();
if (process.env.UC_DESKTOP_USER_DATA)
  app.setPath("userData", process.env.UC_DESKTOP_USER_DATA);
/** Persist only nonsecret UI configuration with serialized atomic replacement. */
function save() {
  const value = JSON.stringify({ project: preferences.project }, null, 2),
    target = path.join(app.getPath("userData"), "project-settings.json");
  const write = async () => {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target + ".tmp", value, { mode: 0o600 });
    await fs.rename(target + ".tmp", target);
  };
  saveTail = saveTail.then(write, write);
  return saveTail;
}
/** A disk failure must not orphan an authenticated connection or running child. */
async function savePreferences() {
  try {
    await save();
  } catch (error) {
    void dialog.showMessageBox(window, {
      type: "warning",
      message: "连接已建立，但偏好保存失败。下次启动需要重新填写。",
      detail: String(error),
    });
  }
}
/** Register one bounded IPC endpoint and return typed error envelopes. */
function handle(name: string, action: (input: any) => unknown) {
  ipcMain.handle("desk:" + name, async (event, input) => {
    try {
      if (
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame ||
        event.senderFrame.url !== renderer
      )
        throw new Error("拒绝未知窗口的请求");
      return { ok: true, data: await action(input) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}
async function start() {
  await app.whenReady();
  let root = app.getAppPath();
  for (let i = 0; i < 6; i++) {
    const candidate = path.resolve(root, "../UCAgent");
    try {
      await fs.access(path.join(candidate, "ucagent/__init__.py"));
      preferences.defaults.source = candidate;
      const python = path.join(candidate, ".venv/bin/python");
      try {
        await fs.access(python);
        preferences.defaults.python = python;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    root = path.dirname(root);
  }
  const toolDirectories: string[] = [];
  for (const relative of [".opencode/bin", ".local/bin"]) {
    const directory = path.join(app.getPath("home"), relative);
    try {
      if ((await fs.stat(directory)).isDirectory())
        toolDirectories.push(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  preferences.defaults.toolPath = toolDirectories.join(path.delimiter);
  try {
    const parsed = JSON.parse(
      await fs.readFile(
        path.join(app.getPath("userData"), "project-settings.json"),
        "utf8",
      ),
    );
    if (
      !parsed.project ||
      ["python", "source", "project", "backend", "config", "toolPath"].some(
        (k) => typeof parsed.project[k] !== "string",
      )
    )
      throw new Error("Invalid project settings");
    preferences.project = parsed.project;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT")
      await dialog.showMessageBox({
        type: "warning",
        message: "无法读取连接偏好，原文件已保留。",
        detail: String(e),
      });
  }
  window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 900,
    minHeight: 640,
    title: "UC-DeskTop",
    backgroundColor: "#f4f6f9",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (e, url) => {
    if (url !== renderer) e.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  window.webContents.session.setPermissionCheckHandler(() => false);
  handle("preferences", () => preferences);
  handle("choose", async (kind) => {
    if (!["directory", "file"].includes(kind))
      throw new Error("无效的选择类型");
    const r = await dialog.showOpenDialog(window, {
      properties: kind === "directory" ? ["openDirectory"] : ["openFile"],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  handle("request", (r: Request) => {
    const c = clients.get(text(r?.connectionId, "连接标识", 100));
    if (!c) throw new Error("连接已失效，请重新连接");
    return c.request(r);
  });
  handle("launch", async (input: ProjectSettings) => {
    if (clients.size || processes.hasChildren())
      throw new Error("请先关闭当前项目的 Global");
    const { python, source, project, backend, config, toolPath } = input;
    const settings = { python, source, project, backend, config, toolPath };
    const client = await processes.launch(settings);
    clients.set(client.info.id, client);
    preferences.project = settings;
    await savePreferences();
    return client.info;
  });
  handle("stop", async (id) => {
    id = text(id, "项目标识", 100);
    if (!clients.has(id)) throw new Error("项目连接已失效");
    await processes.stop(id);
    clients.delete(id);
  });
  handle("launchLog", () => processes.diagnostics());
  window.on("close", (event) => {
    if (quitting || !processes.hasChildren()) return;
    event.preventDefault();
    if (prompting) return;
    prompting = true;
    void (async () => {
      try {
        const answer = await dialog.showMessageBox(window, {
          type: "question",
          buttons: ["取消退出", "安全关闭并退出"],
          defaultId: 0,
          cancelId: 0,
          message: "退出当前项目的 Global？",
          detail:
            "将按 Global 的所有权规则安全收尾并保存。运行中的托管 Super/Sub 可能需要等待；取消可继续工作。",
        });
        if (answer.response !== 1) return;
        await processes.stopAll();
        if (processes.hasChildren())
          throw new Error("服务仍在启动，请等待启动完成后退出");
        quitting = true;
        app.quit();
      } catch (e) {
        await dialog.showMessageBox(window, {
          type: "warning",
          message: "服务尚未关闭，窗口将保持打开",
          detail: String(e),
        });
      } finally {
        prompting = false;
      }
    })();
  });
  window.once("ready-to-show", () => window.show());
  await window.loadURL(renderer);
}
app.on("window-all-closed", () => app.quit());
void start().catch((e) => {
  dialog.showErrorBox("UC-DeskTop 启动失败", String(e));
  app.exit(1);
});
