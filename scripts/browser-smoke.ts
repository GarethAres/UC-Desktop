/** Exercise the production browser adapter in Chromium without a preload bridge. */
import { _electron as electron } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fixture } from "../tests/fixture";
import { browserServer } from "../src/main/browser";
const f = await fixture();
process.env.PYTHONPATH = f.env.PYTHONPATH;
const service = await browserServer(f.settings);
const entry = path.join(f.root, "browser.cjs");
await fs.writeFile(
  entry,
  `const {app,BrowserWindow}=require('electron')
let w
app.whenReady().then(()=>{w=new BrowserWindow({width:1440,height:920,autoHideMenuBar:true,webPreferences:{sandbox:true}});w.loadURL("about:blank")})`,
);
const app = await electron.launch({
  executablePath: path.resolve("node_modules/electron/dist/electron"),
  args: [entry],
  env: f.env,
});
try {
  const errors: string[] = [];
  const p = await app.firstWindow();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("dialog", (d) => void d.accept());
  p.setDefaultTimeout(45000);
  const button = (name: string) => p.getByRole("button", { name, exact: true });
  const shot = async (name: string) => {
    await fs.mkdir("release", { recursive: true });
    await p.screenshot({ path: path.resolve("release", name + ".png") });
  };
  const { url, token } = service;
  for (const [origin, credential] of [
    ["http://other.local", token],
    [url, "invalid"],
  ]) {
    const res = await fetch(url + "/bridge", {
      method: "POST",
      headers: {
        origin,
        Authorization: "Bearer " + credential,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ method: "preferences" }),
    });
    assert.equal(res.status, 403);
  }
  assert.equal((await fetch(url + "/scripts/backend_entry.py")).status, 404);
  await p.goto(url);
  await p.getByLabel("访问码").fill(token);
  await button("连接项目").click();
  await p
    .getByText("Global 已连接", { exact: false })
    .waitFor({ timeout: 130000 });
  await button("新建任务").click();
  await p.getByLabel("补充要求").fill("Verify Alpha");
  await shot("create-task");
  await button("创建并打开").click();
  await p.locator(".recovery-strip").waitFor({ timeout: 120000 });
  await p
    .locator(".inspector .file")
    .filter({ hasText: "result.md" })
    .first()
    .waitFor();
  await p.locator(".task-item").filter({ hasText: "需要你处理" }).waitFor();
  await shot("workspace");
  await button("工作流").click();
  await p.locator(".content .step").first().click();
  await p.getByRole("dialog").getByText("阶段输出").waitFor();
  await button("关闭").click();
  await button("Console").click();
  await p.getByLabel("Console 命令", { exact: true }).fill("status");
  await p.getByLabel("Console 命令", { exact: true }).press("Enter");
  await p.locator(".operations").waitFor({ state: "attached" });
  await button("Console").click();
  await p.locator("nav button").filter({ hasText: "待处理" }).click();
  await button("人工审核").click();
  await p
    .getByRole("dialog")
    .locator(".file")
    .filter({ hasText: "result.md" })
    .click();
  await p
    .locator(".file-preview")
    .filter({ hasText: "Verified desktop fixture evidence for Alpha" })
    .waitFor();
  await button("关闭详情").click();
  await p.getByLabel("处理说明").fill("Checked actual fixture evidence");
  await button("审核通过并恢复").click();
  await p
    .locator(".task-item")
    .filter({ hasText: "成功" })
    .waitFor({ timeout: 120000 });
  await button("验证结果").click();
  await p.getByText("Fixture result", { exact: false }).waitFor();
  await p.locator(".content .file").filter({ hasText: "result.md" }).click();
  await p
    .locator(".file-preview")
    .filter({ hasText: "Verified desktop fixture evidence for Alpha" })
    .waitFor();
  await button("关闭详情").click();
  await button("执行历史").click();
  await p
    .locator(".content .item:visible")
    .filter({ hasText: "accepted" })
    .first()
    .waitFor();
  await button("查看本次 Sub 尝试").click();
  await p
    .locator(".content .item:visible")
    .filter({ hasText: "尝试 1" })
    .first()
    .click();
  await button("交付结果").click();
  await p.getByRole("heading", { name: "交付结果" }).waitFor();
  await button("← Super").click();
  await p.getByText("此执行为只读。", { exact: true }).waitFor();
  assert.equal(await button("恢复执行").count(), 0);
  await button("← Global").click();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(390, 844),
  );
  await p.locator("aside").waitFor({ state: "hidden" });
  await p.getByTitle("切换导航栏").click();
  await button("关闭项目").click();
  await p.getByRole("dialog", { name: "项目设置" }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS: authenticated browser, scoped form launch, stage output, command, inbox review, accepted artifact, history, Sub, narrow navigation.",
  );
} catch (e) {
  const page = app.windows()[0];
  if (page) {
    await page.screenshot({ path: "release/browser-failure.png" });
    console.error((await page.locator("body").innerText()).slice(-1800));
  }
  throw e;
} finally {
  await app.close();
  await service.close();
  await f.clean();
}
