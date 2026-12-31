/** Own native windows, authenticated backend connections and only desktop-started processes. */
import { app, BrowserWindow, ipcMain, dialog } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { text, type GlobalClient } from "./client";
import {
  resolveRuntime,
  initialProject,
  localLaunch,
  rememberLaunch,
} from "./runtime";
import { BackendProcesses } from "./process";
import { attach, parseTarget } from "./attachment";
import { manage, readSettings, remember } from "./preferences";
import type {
  ProjectSettings,
  AttachSettings,
  Preferences,
  Request,
} from "../shared/types";

type Session = {
  settings?: ProjectSettings;
  client: GlobalClient;
  close: () => Promise<void>;
};
let session: Session | undefined;
let connecting = false;
let disconnecting: Promise<void> | undefined;
function disconnect() {
  if (!session) return Promise.resolve();
  disconnecting ??= session
    .close()
    .then(() => {
      session = undefined;
    })
    .finally(() => {
      disconnecting = undefined;
    });
  return disconnecting;
}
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
let unreadable = false;
let managing = false;
if (process.env.UC_DESKTOP_USER_DATA)
  app.setPath("userData", process.env.UC_DESKTOP_USER_DATA);
/** Persist only nonsecret UI configuration with atomic replacement while the connection or settings lock is held. */
async function save() {
  if (unreadable)
    throw new Error(
      "连接偏好文件无法读取，请修复 project-settings.json 后重启。",
    );
  const value = JSON.stringify(
      {
        project: preferences.project,
        recent: preferences.recent,
        saved: preferences.saved,
      },
      null,
      2,
    ),
    target = path.join(app.getPath("userData"), "project-settings.json");
  const write = async () => {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target + ".tmp", value, { mode: 0o600 });
    await fs.rename(target + ".tmp", target);
  };
  await write();
}
/** A disk failure must not orphan an authenticated connection or running child. */
async function savePreferences() {
  try {
    if (!unreadable) await save();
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
  const binding = process.env.UC_DESKTOP_RUNTIME;
  delete process.env.UC_DESKTOP_RUNTIME;
  preferences.runtime = await resolveRuntime(
    binding,
    // The Linux binary retains its upstream name, so Electron reports isPackaged=false.
    app.getAppPath() === path.join(process.resourcesPath, "app"),
    app.getAppPath(),
    process.execPath,
  );
  if (preferences.runtime) preferences.defaults.useDefault = true;
  const toolDirectories: string[] = [];
  for (const relative of [".opencode/bin", ".local/bin"]) {
    const directory = path.join(app.getPath("home"), relative);
    try {
      if ((await fs.stat(directory)).isDirectory())
        toolDirectories.push(directory);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR" && code !== "EACCES")
        throw error;
    }
  }
  preferences.defaults.toolPath = toolDirectories.join(path.delimiter);
  try {
    const parsed = readSettings(
      await fs.readFile(
        path.join(app.getPath("userData"), "project-settings.json"),
        "utf8",
      ),
    );
    Object.assign(preferences, parsed);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      unreadable = true;
      await dialog.showMessageBox({
        type: "warning",
        message: "无法读取连接偏好，原文件已保留。本次运行不会保存偏好。",
        detail: String(e),
      });
    }
  }
  const target = process.env.UC_DESKTOP_CONNECT;
  const project = initialProject(
    process.env.UC_DESKTOP_PROJECT,
    preferences.runtime,
  );
  delete process.env.UC_DESKTOP_CONNECT;
  delete process.env.UC_DESKTOP_PROJECT;
  if (target) {
    parseTarget(target);
    preferences.initial = { target };
  } else if (project) preferences.initial = { project };
  window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 900,
    minHeight: 640,
    title: "UCAgent",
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
  handle("preferences", async () => {
    if (opening) await opening.catch(() => undefined);
    if (disconnecting) await disconnecting.catch(() => undefined);
    return {
      ...preferences,
      active: session?.client.info,
      activeProject: session?.settings,
    };
  });
  handle("manage", async ({ item, remove }) => {
    if (session || connecting) throw new Error("请先关闭当前连接");
    if (managing) throw new Error("正在保存，请稍后再试");
    managing = true;
    const old = preferences;
    preferences = { ...old };
    try {
      manage(preferences, item, remove);
      await save();
      return preferences;
    } catch (error) {
      preferences = old;
      throw error;
    } finally {
      managing = false;
    }
  });
  handle("choose", async (kind) => {
    if (!["directory", "file"].includes(kind))
      throw new Error("无效的选择类型");
    const r = await dialog.showOpenDialog(window, {
      properties: kind === "directory" ? ["openDirectory"] : ["openFile"],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  handle("request", (r: Request) => {
    const c = session?.client;
    if (
      !c ||
      disconnecting ||
      text(r?.connectionId, "连接标识", 100) !== c.info.id
    )
      throw new Error("连接已失效，请重新连接");
    return c.request(r);
  });
  async function open(
    request:
      | { kind: "local"; input: ProjectSettings }
      | { kind: "attach"; input: AttachSettings },
  ) {
    if (managing || connecting || session || processes.hasChildren())
      throw new Error("请先关闭当前连接");
    connecting = true;
    let created: Session | undefined;
    try {
      if (request.kind === "attach") {
        created = await attach(request.input);
        remember(preferences, created.client.info.attached!);
      } else {
        const { settings, effective, runtime } = localLaunch(
          preferences,
          request.input,
        );
        const client = await processes.launch(effective, runtime);
        created = {
          client,
          settings,
          close: () => processes.stop(client.info.id),
        };
        rememberLaunch(preferences, settings);
      }
      created.client.setStorage(app.getPath("userData"));
      session = created;
      delete preferences.initial;
      await savePreferences();
      return session.client.info;
    } catch (error) {
      if (created && session !== created)
        await created.close().catch(() => undefined);
      throw error;
    } finally {
      connecting = false;
    }
  }
  let opening: Promise<import("../shared/types").Connection> | undefined;
  function begin(request: Parameters<typeof open>[0]) {
    if (opening) throw new Error("连接正在建立");
    opening = open(request).finally(() => {
      opening = undefined;
    });
    return opening;
  }
  handle("launch", (input: ProjectSettings) => begin({ kind: "local", input }));
  handle("attach", (input: AttachSettings) => begin({ kind: "attach", input }));
  handle("stop", async (id) => {
    if (!session || session.client.info.id !== text(id, "项目标识", 100))
      throw new Error("项目连接已失效");
    await disconnect();
  });
  handle("launchLog", () => processes.diagnostics());
  window.on("close", (event) => {
    if (quitting || (!connecting && !session && !processes.hasChildren()))
      return;
    event.preventDefault();
    if (prompting) return;
    prompting = true;
    void (async () => {
      try {
        if (connecting) {
          await dialog.showMessageBox(window, {
            message: "正在建立连接，请稍后再退出。",
          });
          return;
        }
        if (session?.client.info.attached) {
          await disconnect();
          quitting = true;
          app.quit();
          return;
        }
        const answer = await dialog.showMessageBox(window, {
          type: "question",
          buttons: ["取消退出", "安全关闭并退出"],
          defaultId: 0,
          cancelId: 0,
          message: "退出当前项目的 Global？",
          detail:
            "将按 Global 的所有权规则安全收尾并保存。Master 托管的任务可继续运行。",
        });
        if (answer.response !== 1) return;
        await disconnect();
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
  dialog.showErrorBox("UCAgent 启动失败", String(e));
  app.exit(1);
});
