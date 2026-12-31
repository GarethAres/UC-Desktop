/** Client startup, private connection records and attachment identity. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseTarget, attach } from "../src/main/attachment";
import { readSettings, remember } from "../src/main/preferences";
import type { Preferences } from "../src/shared/types";

test("local targets stay on loopback and server aliases go through SSH", async () => {
  assert.deepEqual(parseTarget("localhost"), { port: 8765, ssh: null });
  assert.deepEqual(parseTarget("127.0.0.1:1729"), { port: 1729, ssh: null });
  assert.deepEqual(parseTarget("me@compute-1:8080"), {
    port: 8080,
    ssh: "me@compute-1",
  });
  assert.deepEqual(parseTarget("compute-1"), { port: 8765, ssh: "compute-1" });
  for (const address of [
    "-F",
    "host;cmd",
    "bad host",
    "a:b",
    "localhost:0",
    "a:65536",
    "https://bad",
    "a\nb",
    "host:12/path",
  ])
    assert.throws(() => parseTarget(address));
  for (const password of ["", "two\nlines"])
    await assert.rejects(
      attach({ target: "compute", password, workspace: "" }),
      /服务密码/,
    );
});

test("history accepts only non-secret settings, limits recent entries and moves repeat visits to front", () => {
  const project = {
    project: "/data/α",
    python: "/bin/python",
    config: "",
    source: "",
    toolPath: "",
    backend: "",
  };
  const prefs: Preferences = { defaults: project, project: null };
  remember(prefs, project);
  for (let i = 0; i < 10; i++)
    remember(prefs, { target: "node-" + i, workspace: "/remote/root" });
  const server = { target: "node-4", workspace: "/remote/root" };
  remember(prefs, server);
  const { recent } = readSettings(
    JSON.stringify({ project: prefs.project, recent: prefs.recent }),
  );
  assert.equal(recent.length, 8);
  assert.deepEqual(recent[0], server);
  assert.equal(
    recent.filter((item) => "target" in item && item.target === "node-4")
      .length,
    1,
  );
  for (const item of [project, server]) {
    assert.throws(() =>
      readSettings(
        JSON.stringify({
          project: null,
          recent: [{ ...item, password: "forbidden" }],
        }),
      ),
    );
  }
});

test("external roots need no local filesystem and a remembered workspace must still match", async (t) => {
  const server = createServer((req, res) => {
    if (req.url === "/api/session")
      res.end(
        JSON.stringify({
          agent_role: "global",
          workspace_dir: "/server/work/任意名称",
          client_id: "global-1",
          instance: "ready",
          protocol: 1,
          capabilities: [
            "actor_logs",
            "task_changes",
            "actor_history",
            "actor_files",
            "operation_query",
            "review",
            "command_confirmation",
            "workbench",
            "messages",
            "guidance",
          ],
        }),
      );
    else if (req.url === "/api/ui-meta?expected_client_id=global-1")
      res.end(
        JSON.stringify({ data: { product: "UCAgent", version: "test" } }),
      );
    else res.writeHead(404).end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const target = "localhost:" + (server.address() as { port: number }).port;
  const settings = { target, password: "synthetic", workspace: "" };
  const session = await attach(settings);
  assert.deepEqual(session.client.info.attached, {
    target,
    workspace: "/server/work/任意名称",
  });
  assert.ok(!JSON.stringify(session.client.info).includes(settings.password));
  await session.close();
  await assert.rejects(
    attach({ ...settings, workspace: "/another/root" }),
    /项目身份/,
  );
});

test("standalone launcher owns help and does not pass arbitrary flags to Electron", () => {
  const help = spawnSync("./uc-desktop", ["--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /uc-desktop.*--project.*--connect/);
  for (const args of [
    ["--connect"],
    ["--project", "/", "--connect", "host"],
    ["--unknown"],
    ["--connect", ""],
  ]) {
    assert.equal(spawnSync("./uc-desktop", args).status, 2);
  }
});

test("launcher resolves project paths in the caller's directory and isolates connection options", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "desktop launcher "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const launcher = path.join(dir, "uc-desktop");
  await copyFile("./uc-desktop", launcher);
  await writeFile(
    path.join(dir, "electron"),
    '#!/bin/sh\nprintf "%s\\n" "$#" "$UC_DESKTOP_PROJECT" "$UC_DESKTOP_CONNECT"\n',
    { mode: 0o700 },
  );
  const run = (args: string[]) => {
    const result = spawnSync(launcher, args, {
      cwd: path.dirname(dir),
      encoding: "utf8",
      env: {
        ...process.env,
        UC_DESKTOP_PROJECT: "/stale",
        UC_DESKTOP_CONNECT: "stale",
      },
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.split("\n");
  };
  assert.deepEqual(run([]), ["0", "", "", ""]);
  assert.deepEqual(run(["--project", path.basename(dir)]), ["0", dir, "", ""]);
  const server = "me@server-01:8765";
  assert.deepEqual(run(["--connect", server]), ["0", "", server, ""]);
});
