/** Real Electron workflow: Global prompt creates real Super processes and navigable Subs. */
import { _electron as electron, type ElectronApplication } from "playwright";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { fixture } from "../tests/fixture";
const f = await fixture();
let app: ElectronApplication | undefined;
const errors: string[] = [];
const launchTarget = {
  ...(process.env.UC_DESKTOP_PACKAGED
    ? {
        executablePath: path.resolve(
          process.env.UC_DESKTOP_PACKAGED,
          "electron",
        ),
        args: [],
      }
    : { args: [path.resolve(".")] }),
};
try {
  app = await electron.launch({
    ...launchTarget,
    env: { ...f.env, UC_DESKTOP_USER_DATA: path.join(f.root, "profile") },
  });
  const page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.getByRole("dialog", { name: "项目设置" }).waitFor();
  await page.getByLabel("UCAgent 运行环境").selectOption("custom");
  for (const [label, value] of [
    ["项目目录", f.project],
    ["Python 可执行文件", f.settings.python],
    ["UCAgent 源码根目录", f.settings.source],
    ["配置文件（可选）", f.settings.config],
  ])
    await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole("button", { name: "打开 Global", exact: true }).click();
  await page
    .getByRole("dialog", { name: "项目设置" })
    .waitFor({ state: "hidden", timeout: 130000 });
  await page.getByRole("heading", { name: "今天要验证什么？" }).waitFor();
  await page.screenshot({ path: await output("global-home.png") });
  const original = await page.evaluate(() => window.desktop.preferences());
  await page.reload();
  await page.getByRole("button", { name: "关闭项目", exact: true }).waitFor();
  const restored = await page.evaluate(() => window.desktop.preferences());
  assert.ok(
    original.ok &&
      restored.ok &&
      original.data.active?.id === restored.data.active?.id,
  );
  await page.getByLabel("搜索 DUT").fill("bet");
  await page.locator("button.file").filter({ hasText: "Beta" }).waitFor();
  await page
    .locator("button.file")
    .filter({ hasText: "Alpha" })
    .waitFor({ state: "hidden" });
  await page.getByLabel("搜索 DUT").fill("");
  await page
    .getByLabel("向 Global 描述验证需求…", { exact: true })
    .fill("Verify Alpha");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const alpha = page.locator(".task-item").filter({ hasText: "Alpha" });
  await alpha.waitFor({ timeout: 90000 });
  await page
    .locator(".assistant-message")
    .filter({ hasText: "Global started Alpha" })
    .waitFor({ timeout: 30000 });
  await alpha.click();
  await page
    .locator(".recovery-strip")
    .filter({ hasText: "review" })
    .waitFor({ timeout: 120000 });
  await page
    .getByLabel("向当前 Super 补充指导…", { exact: true })
    .fill("Alpha draft remains here");
  await page.locator(".sub-item").first().click();
  await page
    .getByLabel("向父 Super 提交关于此 Sub 的指导…", { exact: true })
    .waitFor();
  await page
    .locator(".assistant-message")
    .filter({ hasText: "Sub is inspecting actual evidence for Alpha" })
    .waitFor({ timeout: 15000 });
  assert.equal(
    await page.getByRole("button", { name: "暂停", exact: true }).count(),
    0,
  );
  await page.getByRole("button", { name: "← Super", exact: true }).click();
  assert.equal(
    await page
      .getByLabel("向当前 Super 补充指导…", { exact: true })
      .inputValue(),
    "Alpha draft remains here",
  );
  await page.getByRole("button", { name: "文件", exact: true }).click();
  await page.locator(".file-row").filter({ hasText: "out" }).click();
  await page.locator(".file-row").filter({ hasText: "result.md" }).click();
  await page
    .locator(".file-preview")
    .filter({ hasText: "Verified desktop fixture evidence for Alpha" })
    .waitFor();
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await page.locator(".operations").waitFor({ timeout: 15000 });
  await page.reload();
  await page.locator(".operations").waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "← Global", exact: true }).click();
  await page
    .getByLabel("向 Global 描述验证需求…", { exact: true })
    .fill("Verify Beta");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await page
    .locator(".task-item")
    .filter({ hasText: "Beta" })
    .waitFor({ timeout: 90000 });
  await alpha.click();
  await page.locator(".recovery-strip").waitFor();
  await page.getByRole("button", { name: "人工审核", exact: true }).click();
  await page
    .getByLabel("处理说明", { exact: true })
    .fill("Read real artifact and approve");
  await page
    .getByRole("button", { name: "审核通过并恢复", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "处理当前任务" })
    .waitFor({ state: "hidden", timeout: 30000 });
  await alpha.filter({ hasText: "成功" }).waitFor({ timeout: 120000 });
  await page
    .getByRole("heading", { name: "历史执行" })
    .waitFor({ timeout: 20000 });
  await page
    .getByRole("heading", { name: "保存的文本日志" })
    .waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "任务详情", exact: true }).click();
  await page.locator(".inspector").waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "任务详情", exact: true }).click();
  await page.locator(".inspector").waitFor();
  await page.screenshot({ path: await output("super-page.png") });
  await page.getByRole("button", { name: "← Global", exact: true }).click();
  await page.locator(".notification").first().waitFor({ timeout: 20000 });
  const isolation = await page.evaluate(() => ({
    node: typeof (window as any).require,
    bridge: typeof window.desktop.request,
  }));
  assert.deepEqual(isolation, { node: "undefined", bridge: "function" });
  const prefs = await readFile(
    path.join(f.root, "profile/project-settings.json"),
    "utf8",
  );
  assert.equal(prefs.includes("password"), false);
  await page
    .getByLabel("向 Global 描述验证需求…", { exact: true })
    .fill("project-local draft");
  await page.getByRole("button", { name: "关闭项目", exact: true }).click();
  await page
    .getByRole("dialog", { name: "项目设置" })
    .waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "打开 Global", exact: true }).click();
  await page
    .getByRole("dialog", { name: "项目设置" })
    .waitFor({ state: "hidden", timeout: 130000 });
  assert.equal(
    await page
      .getByLabel("向 Global 描述验证需求…", { exact: true })
      .inputValue(),
    "",
  );
  await page.getByRole("button", { name: "关闭项目", exact: true }).click();
  await page
    .getByRole("dialog", { name: "项目设置" })
    .waitFor({ timeout: 30000 });
  await app.close();
  app = undefined;
  app = await electron.launch({
    ...launchTarget,
    env: { ...f.env, UC_DESKTOP_USER_DATA: path.join(f.root, "profile") },
  });
  const reopened = await app.firstWindow();
  reopened.on("dialog", (d) => d.accept());
  await reopened.getByRole("dialog", { name: "项目设置" }).waitFor();
  assert.equal(await reopened.locator(".task-item").count(), 0);
  await reopened.locator(".recent-projects button").first().click();
  await reopened
    .locator(".task-item")
    .filter({ hasText: "Alpha" })
    .waitFor({ timeout: 130000 });
  assert.equal(await reopened.locator(".task-item").count(), 2);
  await reopened.getByLabel("搜索任务").fill("Alpha");
  await reopened
    .locator(".task-item")
    .filter({ hasText: "Beta" })
    .waitFor({ state: "hidden" });
  await reopened.locator(".task-item").filter({ hasText: "Alpha" }).waitFor();
  await reopened.getByLabel("搜索任务").fill("");
  await reopened
    .getByLabel("向 Global 描述验证需求…", { exact: true })
    .waitFor();
  await reopened.getByRole("button", { name: "关闭项目", exact: true }).click();
  await reopened
    .getByRole("dialog", { name: "项目设置" })
    .waitFor({ timeout: 30000 });
  assert.deepEqual(errors, []);
  console.log(
    "PASS: Electron Global home, natural-language queue, real Super/Sub pages, independent drafts, files, guidance, two-task switching, review/resume, result notification, saved history, recent project reopening and safe shutdown.",
  );
} catch (error) {
  const page = app?.windows()[0];
  if (page && !page.isClosed()) {
    await page.screenshot({ path: await output("desktop-failure.png") });
    console.error((await page.locator("body").innerText()).slice(-6000));
  }
  throw error;
} finally {
  if (app) {
    const page = app.windows()[0];
    if (page && !page.isClosed()) {
      const dialog = page.getByRole("dialog", { name: "处理当前任务" });
      if (await dialog.count())
        await dialog.getByRole("button", { name: "取消", exact: true }).click();
      const close = page.getByRole("button", { name: "关闭项目", exact: true });
      if (await close.count()) {
        await close.click();
        await page
          .getByRole("dialog", { name: "项目设置" })
          .waitFor({ timeout: 30000 });
      }
    }
    await app.close();
  }
  await f.clean();
}
async function output(name: string) {
  await mkdir("release", { recursive: true });
  return path.resolve("release", name);
}
