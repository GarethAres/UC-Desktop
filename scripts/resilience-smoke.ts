/** Deterministic HTTP failures with a real Electron window and isolated user data. */
import { _electron as electron, type ElectronApplication } from "playwright";
import { createServer } from "node:http";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const base = await mkdtemp(path.join(tmpdir(), "uc-resilience-"));
const state = {
  agent_role: "global",
  client_id: "server1",
  instance: "ready",
  workspace_dir: "/remote/workspace",
  protocol: 1,
  capabilities: ["messages", "workbench", "submission_query"],
  inbox: { queued: 0 },
};
const submissions: string[] = [];
let failing = true;
const server = createServer(async (req, res) => {
  const url = req.url!.split("?")[0];
  if (url === "/api/session/action") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (data.action === "start_workflow") {
      submissions.push(data.submission_id);
      res.destroy();
      return;
    }
  }
  const routes: Record<string, unknown> = {
    "/api/session": state,
    "/api/ui-meta": { data: { product: "UCAgent", version: "test" } },
    "/api/session/catalog": {
      duts: [{ dut_name: "Foo", source_workspace: "/work" }],
      workflows: [{ workflow: "fixture:run", inputs: {} }],
      launch_profiles: { standard: {} },
    },
    "/api/session/messages": { messages: [] },
    "/api/session/tasks": { agents: [], watermark: 1 },
    "/api/session/counts": { active: 0, waiting_human: 0 },
    "/api/events": { data: [], cursor: 0 },
    "/api/session/submission": { status: "unknown" },
  };
  if (failing && url === "/api/session/counts")
    res.writeHead(503).end(JSON.stringify({ detail: "count unavailable" }));
  else res.end(JSON.stringify(routes[url] ?? {}));
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
let app: ElectronApplication | undefined;
try {
  const env = {
    ...process.env,
    HOME: base,
    UC_DESKTOP_USER_DATA: path.join(base, "profile"),
    UC_DESKTOP_CONNECT:
      "localhost:" + (server.address() as { port: number }).port,
  };
  app = await electron.launch({ args: [process.cwd()], env });
  const page = await app.firstWindow();
  page.setDefaultTimeout(16000);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.getByLabel("Global 服务密码").fill("fixture");
  await button("连接 Global").click();
  const error = page.getByText("count unavailable", { exact: false });
  await error.waitFor();
  assert.ok(await page.locator("textarea").isEnabled());
  assert.ok(await button("新建任务").isEnabled());
  await page.getByText("Global 已连接", { exact: false }).waitFor();
  failing = false;
  await error.waitFor({ state: "hidden" });
  for (let i = 0; i < 2; i++) {
    await button("新建任务").click();
    await page.getByRole("checkbox", { name: "独立创建任务" }).check();
    await button("创建并打开").click();
    await page.getByText("结果未知", { exact: false }).waitFor();
    await page.getByText("未查到回执", { exact: false }).waitFor();
    await button("取消").click();
    if (i === 0) {
      await page.reload();
      await page.getByText("Global 已连接", { exact: false }).waitFor();
    }
  }
  assert.equal(submissions.length, 2);
  assert.ok(submissions[0]);
  assert.equal(submissions[0], submissions[1]);
  await button("断开连接").click();
  state.capabilities = ["messages"];
  await page.getByLabel("Global 服务密码").fill("fixture");
  await button("连接 Global").click();
  await page.getByText("Global 已连接", { exact: false }).waitFor();
  assert.ok(await page.locator("textarea").isEnabled());
  assert.ok(await button("新建任务").isDisabled());
  assert.ok(await button("待处理").isDisabled());
  await button("项目设置").click();
  await page.getByText("此版本未提供", { exact: false }).waitFor();
  await button("完成").click();
  await button("断开连接").click();
  await button("本地项目").click();
  await page.getByLabel("UCAgent 运行环境").selectOption("custom");
  const projectPath = path.join(base, "saved");
  const python = path.join(base, "env/bin/python");
  const config = path.join(base, "project.yaml");
  for (const [label, value] of [
    ["项目目录", projectPath],
    ["Python 可执行文件", python],
    ["配置文件（可选）", config],
  ])
    await page.getByLabel(label, { exact: true }).fill(value);
  await button("保存项目配置").click();
  await page.getByText("本机 · " + projectPath, { exact: true }).waitFor();
  await app.close();
  app = undefined;
  const settingsFile = path.join(
    env.UC_DESKTOP_USER_DATA,
    "project-settings.json",
  );
  const prefs = JSON.parse(await readFile(settingsFile, "utf8"));
  assert.equal(prefs.saved[0].python, python);
  assert.equal(prefs.saved[0].config, config);
  assert.equal(JSON.stringify(prefs).includes("fixture"), false);
  // Populate the recent list with unrelated servers and ensure --project still finds this profile.
  prefs.recent = Array.from({ length: 8 }, (_, i) => ({
    target: "server" + i,
    workspace: "/remote",
  }));
  prefs.saved.push(...prefs.recent);
  await writeFile(settingsFile, JSON.stringify(prefs));
  app = await electron.launch({
    args: [process.cwd()],
    env: { ...env, UC_DESKTOP_CONNECT: "", UC_DESKTOP_PROJECT: projectPath },
  });
  const reopened = await app.firstWindow();
  await reopened.getByText("打开工作台", { exact: true }).waitFor();
  assert.equal(
    await reopened
      .getByLabel("Python 可执行文件", { exact: true })
      .inputValue(),
    python,
  );
  assert.equal(
    await reopened.getByLabel("配置文件（可选）", { exact: true }).inputValue(),
    config,
  );
  reopened.on("dialog", (d) => d.accept());
  await reopened.getByRole("button", { name: "管理项目与服务器" }).click();
  const savedRow = reopened
    .locator(".saved-list .row")
    .filter({ hasText: projectPath });
  await savedRow.getByRole("button", { name: "移除" }).click();
  await savedRow.waitFor({ state: "detached" });
  assert.equal(
    (await readFile(settingsFile, "utf8")).includes(projectPath),
    false,
  );
  console.log(
    "PASS: statistics outage isolated and cleared, window restored, interrupted independent workflow retained its ID.",
  );
} finally {
  try {
    await app?.close();
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(base, { recursive: true, force: true });
  }
}
