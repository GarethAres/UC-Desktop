/** Exercise actual installed commands in fresh environments with an isolated project and scripted model. */
import assert from "node:assert/strict";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cp,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { _electron as electron, type ElectronApplication } from "playwright";
import { fixture } from "../tests/fixture";

const native = path.resolve(
  process.env.UC_DESKTOP_PACKAGED || "release/UC-DeskTop-linux-" + process.arch,
);
const manifest = JSON.parse(
  await readFile(path.join(native, "runtime.json"), "utf8"),
);
const root = await mkdtemp(path.join(tmpdir(), "desktop-install-"));
// uv can reuse wheels by URL across rebuilds of the same version. Always test this build.
const wheels = path.join(root, "wheels");
const expected = manifest.version;
const host = "UCAgent==" + expected;
function run(command: string, args: string[]) {
  return execFileSync(command, args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
async function install(name: string, ...spec: string[]) {
  const prefix = path.join(root, name);
  const python = path.join(prefix, "bin/python");
  run("uv", ["venv", "--python", "3.12", prefix]);
  run("uv", [
    "pip",
    "install",
    "--python",
    python,
    "--link-mode",
    "copy",
    "--find-links",
    wheels,
    ...spec,
  ]);
  run("uv", ["pip", "check", "--python", python]);
  const site = run(python, [
    "-I",
    "-c",
    "import sysconfig;print(sysconfig.get_path('purelib'))",
  ]);
  assert.equal(
    run(python, ["-I", "-c", "import ucagent;print(ucagent.__version__)"]),
    expected,
  );
  const bin = path.join(prefix, "bin");
  assert.equal((await readdir(bin)).includes("uc-desktop"), name !== "plain");
  const hasPair = run(python, [
    "-I",
    "-c",
    "import importlib.metadata as m;print(any(d.name=='uc-desktop' for d in m.distributions()))",
  ]);
  assert.equal(hasPair, name === "paired" ? "True" : "False");
  if (name !== "plain") {
    for (const [installed, current] of [
      ["__init__.py", "scripts/desktop_entry.py"],
      ["resources/app/dist/main/backend_entry.py", "scripts/backend_entry.py"],
      ["resources/app/dist/main/index.cjs", "dist/main/index.cjs"],
    ]) {
      assert.ok(
        (await readFile(path.join(site, "uc_desktop", installed))).equals(
          await readFile(current),
        ),
        "Stale installed file: " + installed,
      );
    }
  }
  return { prefix, python, site, bin };
}

async function installedEntry(
  dir: string,
  executablePath: string,
  command: string[],
) {
  // The production CLI accepts no Chromium flags. Relay Playwright's own arguments at
  // the Electron boundary only, inside this private disposable installation.
  const original = path.join(path.dirname(executablePath), "electron-bin");
  const flags = path.join(dir, "flags.json");
  const launch = path.join(dir, "entry");
  await writeFile(
    launch,
    `#!/usr/bin/python3
import os,sys,json
with open(${JSON.stringify(flags)},"w") as f: json.dump(sys.argv[1:],f)
args=${JSON.stringify(command)}
if args[-1]=="--connect": args.append(os.environ.pop("UC_DESKTOP_CONNECT"))
os.execv(args[0],args)
`,
    { mode: 0o700 },
  );
  await rename(executablePath, original);
  await writeFile(
    executablePath,
    `#!/usr/bin/python3
import os,sys,json
assert len(sys.argv)==1
program=${JSON.stringify(original)}
with open(${JSON.stringify(flags)}) as f: args=json.load(f)
os.execv(program,[program,*args])
`,
    { mode: 0o700 },
  );
  return launch;
}

type Env = Awaited<ReturnType<typeof install>>;
async function exercise(
  mode: "native" | "paired" | "extra" | "external",
  hostEnv: Env,
  ui?: Env,
  alternate?: Env,
) {
  const f = await fixture();
  const second = alternate ? await fixture() : undefined;
  let app: ElectronApplication | undefined;
  try {
    const profile = path.join(f.root, "profile");
    const probe = path.join(f.root, "proof.json");
    const config = JSON.parse(await readFile(f.settings.config, "utf8"));
    config.common.agent.backend.desktop_fixture.clss =
      "probe_backend.FixtureBackend";
    await writeFile(
      path.join(f.root, "probe_backend.py"),
      `from fixture_backend import FixtureBackend
import json,sys,ucagent
from pathlib import Path
Path(${JSON.stringify(probe)}).write_text(json.dumps([sys.executable, ucagent.__file__, ucagent.__version__]))
`,
    );
    await writeFile(
      path.join(f.project, "config.yaml"),
      JSON.stringify(config),
    );
    const env: Record<string, string> = {
      ...f.env,
      UC_DESKTOP_USER_DATA: profile,
      PYTHONPATH: [f.root, f.env.PYTHONPATH, alternate && hostEnv.site]
        .filter(Boolean)
        .join(path.delimiter),
    };
    const caller = mode === "extra" || mode === "external";
    const appDir = ui ? path.join(ui.site, "uc_desktop") : native;
    let executablePath = path.join(appDir, "electron");
    const custom = {
      project: f.project,
      python: "/other/venv/bin/python",
      source: "/other/source",
      backend: "",
      config: "",
      toolPath: "",
    };
    if (caller) {
      await mkdir(profile);
      await writeFile(
        path.join(profile, "project-settings.json"),
        JSON.stringify({ project: custom, recent: [custom], saved: [custom] }),
      );
    }
    if (ui) {
      const command = caller
        ? [path.join(hostEnv.bin, "ucagent"), "desktop"]
        : [path.join(ui.bin, "uc-desktop")];
      executablePath = await installedEntry(f.root, executablePath, command);
      env.PATH = ui.bin + path.delimiter + process.env.PATH;
    }
    app = await electron.launch({
      executablePath,
      args: [],
      env,
      cwd: f.project,
    });
    const page = await app.firstWindow();
    page.on("dialog", (d) => d.accept());
    page.setDefaultTimeout(60000);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    if (!caller) {
      await page.getByText("打开工作台", { exact: true }).waitFor();
      assert.equal(
        await page.getByLabel("UCAgent 运行环境").inputValue(),
        "default",
      );
      assert.equal(await page.getByLabel("Python 可执行文件").count(), 0);
      await page.getByLabel("项目目录", { exact: true }).fill(f.project);
      await button("打开 Global").click();
    }
    await Promise.race([
      button("关闭项目").waitFor(),
      page
        .locator(".settings-modal .turn-error")
        .waitFor()
        .then(async () => {
          throw Error(
            await page.locator(".settings-modal .turn-error").innerText(),
          );
        }),
    ]);
    const prefs = await page.evaluate(() => window.desktop.preferences());
    assert.ok(prefs.ok);
    assert.equal(prefs.data.active?.project, f.project);
    assert.equal(prefs.data.runtime?.kind, caller ? "caller" : "bundled");
    assert.equal(prefs.data.active?.version, expected);
    assert.deepEqual(JSON.parse(await readFile(probe, "utf8")), [
      hostEnv.python,
      path.join(hostEnv.site, "ucagent/__init__.py"),
      expected,
    ]);
    const saved = JSON.parse(
      await readFile(path.join(profile, "project-settings.json"), "utf8"),
    );
    if (caller) assert.deepEqual(saved.saved[0], custom);
    else {
      assert.equal(saved.project.useDefault, true);
      assert.equal(saved.project.python, "");
      assert.equal(saved.project.source, "");
    }
    if (mode === "native") {
      await page
        .getByLabel("向 Global 描述验证需求…", { exact: true })
        .fill("Verify Alpha");
      await button("发送消息").click();
      const alpha = page.locator(".task-item").filter({ hasText: "Alpha" });
      await alpha.waitFor({ timeout: 90000 });
      await page
        .locator(".assistant-message")
        .filter({ hasText: "Global started Alpha" })
        .waitFor();
      await alpha.click();
      await page
        .locator(".recovery-strip")
        .filter({ hasText: "review" })
        .waitFor({ timeout: 120000 });
    }
    await button("关闭项目").click();
    await button("打开 Global").waitFor();
    console.log("PASS", mode, hostEnv.python, expected);
    if (alternate && second) {
      // Leave the original site on PYTHONPATH and choose only a different interpreter.
      const another = second.project;
      await writeFile(
        path.join(another, "config.yaml"),
        JSON.stringify(config),
      );
      await page.getByLabel("UCAgent 运行环境").selectOption("custom");
      await page.getByLabel("项目目录", { exact: true }).fill(another);
      await page.getByLabel("Python 可执行文件").fill(alternate.python);
      assert.equal(
        await page.getByLabel("UCAgent 源码根目录").inputValue(),
        "",
      );
      await button("打开 Global").click();
      await button("关闭项目").waitFor();
      assert.deepEqual(JSON.parse(await readFile(probe, "utf8")), [
        alternate.python,
        path.join(alternate.site, "ucagent/__init__.py"),
        expected,
      ]);
      await button("关闭项目").click();
      await button("打开 Global").waitFor();
      console.log("PASS switched Python", alternate.python);
    }
  } finally {
    try {
      if (app) {
        // Close through the normal UI even when an assertion interrupted a connected test.
        const page = app.windows()[0];
        const close = page?.getByRole("button", {
          name: "关闭项目",
          exact: true,
        });
        if (await close?.isVisible()) {
          await close.click();
          await page
            .getByRole("button", { name: "打开 Global", exact: true })
            .waitFor();
        }
        await app.close();
      }
    } finally {
      await Promise.all([f.clean(), second?.clean()]);
    }
  }
}

try {
  await cp(path.resolve("release/wheels"), wheels, { recursive: true });
  const plain = await install("plain", host);
  const meta = (await readdir(wheels)).filter((name) =>
    /^uc_desktop-.*\.whl$/.test(name),
  );
  assert.equal(meta.length, 1);
  const paired = await install("paired", path.join(wheels, meta[0]));
  const requirements = path.join(wheels, "desktop-extra.txt");
  assert.equal(
    (await readFile(requirements, "utf8")).trim(),
    "UCAgent[desktop]==" + expected,
  );
  const extra = await install("extra", "-r", requirements);
  const other = await install("other", "UCAgent[desktop]==" + expected);
  const probe = spawnSync(
    path.join(native, manifest.python),
    ["-IB", path.join(native, "resources/app/dist/main/backend_entry.py")],
    {
      cwd: root,
      encoding: "utf8",
      input:
        JSON.stringify({
          source: path.join(native, manifest.source),
          expectedVersion: "0.0.0+incompatible",
          password: "fixture",
          args: ["apps"],
        }) + "\n",
    },
  );
  assert.equal(probe.status, 1);
  assert.ok(
    probe.stderr.includes(
      "Expected UCAgent 0.0.0+incompatible, loaded " +
        expected +
        " from " +
        path.join(native, manifest.source, "ucagent/__init__.py"),
    ),
    probe.stderr,
  );
  console.log("PASS rejected mismatched backend version");
  await exercise("extra", extra, extra);
  await exercise("paired", paired, paired, plain);
  await exercise("external", plain, other);
  const connect = await install("connect", "UCAgent[desktop]==" + expected);
  const entry = await installedEntry(
    root,
    path.join(connect.site, "uc_desktop/electron"),
    [path.join(connect.bin, "ucagent"), "desktop", "--connect"],
  );
  execFileSync(
    process.execPath,
    ["--import", "tsx", "scripts/attach-smoke.ts"],
    {
      stdio: "inherit",
      env: { ...process.env, UC_DESKTOP_TEST_ENTRY: entry },
    },
  );
  await exercise("native", {
    prefix: native,
    python: path.join(native, manifest.python),
    site: path.join(native, manifest.source),
    bin: path.join(native, "runtime/bin"),
  });
} finally {
  await rm(root, { recursive: true, force: true });
}
