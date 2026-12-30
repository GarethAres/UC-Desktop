import { browserServer } from "../src/main/browser";
import { access, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { fixture } from "../tests/fixture";
const project = process.argv[2];
const demo = project === "--demo";
if (
  (demo && process.argv.length !== 3) ||
  (!demo && project && !path.isAbsolute(project))
)
  throw new Error("请提供项目绝对路径或单独使用 --demo");
if (!project) throw new Error("用法: pnpm preview <项目目录> [配置文件]");
await access("dist/renderer/index.html");
const source = path.resolve(process.env.UCAGENT_SOURCE || "UCAgent");
const toolDirs = [];
for (const item of [".opencode/bin", ".local/bin"]) {
  const dir = path.join(homedir(), item);
  try {
    await access(dir);
    toolDirs.push(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}
const f = demo ? await fixture() : undefined;
if (f) {
  process.env.PYTHONPATH = f.env.PYTHONPATH;
  process.env.HOME = f.env.HOME;
}
const root = await mkdtemp(path.join(tmpdir(), "uc-desktop-"));
const file = path.join(root, "access");
let service: Awaited<ReturnType<typeof browserServer>> | undefined;
try {
  service = await browserServer(
    f?.settings ?? {
      project: path.resolve(project),
      source,
      python: path.resolve(
        process.env.UCAGENT_PYTHON || path.join(source, ".venv/bin/python"),
      ),
      config: process.argv[3] ? path.resolve(process.argv[3]) : "",
      backend: "",
      toolPath: toolDirs.join(path.delimiter),
    },
    Number(process.env.UC_DESKTOP_PORT ?? 4174),
  );
  if (f)
    console.log(
      "临时体验项目 · 脚本模型 · 可新建任务或发送 Verify Alpha，退出后清理。",
    );
  await writeFile(file, service.token, { mode: 0o600, flag: "wx" });
  console.log(
    "UCAgent " +
      service.url +
      "\n请在本机读取访问码文件 " +
      file +
      "\nCtrl+C 关闭预览和本次 Global。",
  );
  await new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
} finally {
  await rm(root, { recursive: true, force: true });
  await service?.close();
  await f?.clean();
}
