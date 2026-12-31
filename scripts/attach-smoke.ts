/** Attach the real window to a separately started Global. Both endpoints stay on loopback. */
import { _electron as electron, type ElectronApplication } from "playwright";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import {
  readdir,
  readFile,
  writeFile,
  mkdir,
  copyFile,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fixture } from "../tests/fixture";
import { GlobalClient } from "../src/main/client";

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

const f = await fixture();
const port = await freePort();
// A leading dash is valid in Desktop's generated base64url passwords.
const secret = "-" + randomBytes(32).toString("base64url");
const profile = path.join(f.root, "profile");
const passwordFile = path.join(f.root, "credential");
const root = path.join(f.project, "workspace");
let app: ElectronApplication | undefined;
let backend: ChildProcess | undefined;
let daemon: ChildProcess | undefined;
const env: Record<string, string> = {
  ...f.env,
  UC_DESKTOP_USER_DATA: profile,
  UC_DESKTOP_CONNECT: "localhost:" + port,
};
const ssh = process.argv.includes("--ssh");
// sshd checks all ancestors of AuthorizedKeysFile, including world-writable /tmp.
const publicKey = path.resolve("release", path.basename(f.root) + ".pub");

async function startSSH() {
  const sshPort = await freePort();
  const dir = path.join(f.root, "ssh-test");
  await mkdir(dir, { mode: 0o700 });
  for (const name of ["host", "client"]) {
    execFileSync("ssh-keygen", [
      "-q",
      "-t",
      "ed25519",
      "-f",
      path.join(dir, name),
      "-N",
      "",
    ]);
  }
  await copyFile(path.join(dir, "client.pub"), publicKey);
  await writeFile(
    path.join(dir, "sshd_config"),
    [
      "ListenAddress 127.0.0.1",
      "Port " + sshPort,
      "HostKey " + dir + "/host",
      "PidFile " + dir + "/pid",
      "AuthorizedKeysFile " + publicKey,
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
      "AuthenticationMethods publickey",
      "MaxSessions 0",
      "AllowTcpForwarding local",
      "PermitOpen 127.0.0.1:" + port,
    ].join("\n") + "\n",
  );
  await writeFile(
    path.join(dir, "known_hosts"),
    "[127.0.0.1]:" +
      sshPort +
      " " +
      (await readFile(path.join(dir, "host.pub"), "utf8")),
  );
  await writeFile(
    path.join(dir, "config"),
    [
      "Host fixture-server",
      " HostName 127.0.0.1",
      " Port " + sshPort,
      " IdentityFile " + dir + "/client",
      " IdentitiesOnly yes",
      " UserKnownHostsFile " + dir + "/known_hosts",
    ].join("\n") + "\n",
  );
  await writeFile(
    path.join(dir, "ssh"),
    '#!/bin/sh\necho $$ > "' +
      dir +
      '/client.pid"\nexec /usr/bin/ssh -F "' +
      dir +
      '/config" "$@"\n',
    { mode: 0o700 },
  );
  daemon = spawn("/usr/sbin/sshd", ["-D", "-e", "-f", dir + "/sshd_config"], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  env.PATH = dir + path.delimiter + process.env.PATH;
  env.UC_DESKTOP_CONNECT = "fixture-server:" + port;
}

async function stop(child?: ChildProcess) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) =>
    child.once("exit", () => resolve()),
  );
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 20000);
  await exited;
  clearTimeout(timer);
}

try {
  await mkdir("release", { recursive: true });
  if (ssh) await startSSH();
  await writeFile(passwordFile, secret + "\n", { mode: 0o600 });
  backend = spawn(
    f.settings.python,
    [
      "-m",
      "ucagent",
      "global",
      "--root",
      root,
      "--ui",
      "none",
      "--no-web-terminal",
      "--cmd-api",
      "--cmd-listen",
      "127.0.0.1:" + port,
      "--cmd-password-file",
      passwordFile,
      "--config",
      f.settings.config,
    ],
    {
      cwd: f.project,
      env: {
        ...f.env,
        PYTHONPATH: f.settings.source + path.delimiter + f.env.PYTHONPATH,
      },
      stdio: "ignore",
    },
  );
  const observer = new GlobalClient(port, secret, f.project);
  const deadline = Date.now() + 90000;
  for (;;) {
    try {
      await observer.connect();
      break;
    } catch (e) {
      if (backend.exitCode !== null || Date.now() > deadline) throw e;
      await delay(200);
    }
  }
  const identity = async () =>
    (
      await observer.request({
        connectionId: observer.info.id,
        action: "global",
      })
    ).client_id;
  const original = await identity();
  const target = process.env.UC_DESKTOP_PACKAGED;
  const entry = process.env.UC_DESKTOP_TEST_ENTRY;
  const caller = path.join(f.root, "caller");
  if (entry) await mkdir(caller);
  app = await electron.launch({
    env,
    ...(entry
      ? { executablePath: entry, args: [], cwd: caller }
      : target
        ? { executablePath: path.resolve(target, "electron"), args: [] }
        : { args: [path.resolve(".")] }),
  });
  const page = await app.firstWindow();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const password = page.getByLabel("Global 服务密码");
  assert.equal(
    await page.getByLabel("Global 地址").inputValue(),
    env.UC_DESKTOP_CONNECT,
  );
  if (entry) {
    const prefs = await page.evaluate(() => window.desktop.preferences());
    assert.ok(prefs.ok && prefs.data.runtime?.kind === "caller");
    assert.ok(!prefs.data.active);
  }
  await page.screenshot({ path: "release/attach.png" });
  await password.fill("intentionally-wrong");
  await button("连接 Global").click();
  await page.locator(".settings-modal .turn-error").waitFor();
  assert.match(
    await page.locator(".settings-modal .turn-error").innerText(),
    /认证失败/,
  );
  assert.equal(await password.inputValue(), "");
  for (let attempt = 0; attempt < 2; attempt++) {
    await password.fill(secret);
    await button("连接 Global").click();
    await page
      .getByText("Global 已连接", { exact: false })
      .waitFor({ timeout: 40000 });
    assert.equal(await identity(), original);
    const saved = await readFile(
      path.join(profile, "project-settings.json"),
      "utf8",
    );
    assert.ok(!saved.includes(secret) && !saved.includes("password"));
    assert.deepEqual(JSON.parse(saved).recent, [
      { target: env.UC_DESKTOP_CONNECT, workspace: root },
    ]);
    if (!attempt) {
      const before = await page.evaluate(async () =>
        window.desktop.preferences(),
      );
      assert.ok(before.ok && before.data.active?.id);
      await page.reload();
      await button("断开连接").waitFor();
      const after = await page.evaluate(async () =>
        window.desktop.preferences(),
      );
      assert.ok(after.ok && after.data.active?.id === before.data.active.id);
      if (ssh) {
        const pidFile = path.join(f.root, "ssh-test/client.pid");
        const pid = Number(await readFile(pidFile, "utf8"));
        assert.ok(Number.isInteger(pid) && pid > 1);
        assert.ok(
          (await readFile("/proc/" + pid + "/cmdline", "utf8"))
            .split("\0")
            .includes(path.join(f.root, "ssh-test/config")),
        );
        process.kill(pid, "SIGTERM");
        const deadline = Date.now() + 20000;
        while (Number(await readFile(pidFile, "utf8")) === pid) {
          if (Date.now() > deadline) throw new Error("No SSH reconnection");
          await delay(150);
        }
        await page.waitForFunction(async () => {
          const r = await window.desktop.preferences();
          return (
            r.ok &&
            r.data.active &&
            (
              await window.desktop.request({
                connectionId: r.data.active.id,
                action: "global",
              })
            ).ok
          );
        });
        assert.equal(await identity(), original);
      }
      await button("断开连接").click();
      await page.locator(".recent-projects button").click();
      await page.locator(".connection-root").waitFor();
      assert.equal(await password.inputValue(), "");
      assert.equal(await identity(), original);
    }
  }
  await app.close();
  app = undefined;
  if (entry) {
    assert.deepEqual(await readdir(caller), []);
    console.log("PASS ucagent desktop --connect used only the external Global");
  }
  assert.equal(await identity(), original);
  console.log(
    "PASS: external Global survived disconnect, reattachment and closing Electron",
    ssh ? "(SSH)" : "(loopback)",
  );
} finally {
  try {
    await app?.close();
  } finally {
    await stop(daemon);
    await stop(backend);
    await f.clean();
    if (ssh) await unlink(publicKey);
  }
}
