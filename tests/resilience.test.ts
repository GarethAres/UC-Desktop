import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { Submissions } from "../src/main/submissions";
import { manage, readSettings, remember } from "../src/main/preferences";
import { attach } from "../src/main/attachment";
import type { LaunchRequest, Preferences } from "../src/shared/types";

const workflow: LaunchRequest = {
  source_workspace: "/work",
  dut_name: "Chip",
  workflow: "fixture:run",
  agent_mode: "single",
  instruction: "not persisted",
  independent: true,
  launch_profile: "standard",
};

test("an interrupted submission survives a restart without storing request text", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "uc-submit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const scope = ["external", "machine", "8765", "/work"];
  const first = new Submissions(dir, scope);
  const ids: string[] = [];
  await assert.rejects(
    first.submit(workflow, "first", async (id) => {
      ids.push(id);
      throw new Error("offline");
    }),
    /offline/,
  );
  const folder = path.join(dir, "submissions");
  const [name] = await readdir(folder);
  const file = path.join(folder, name);
  const data = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(Object.keys(data).sort(), ["id", "key"]);
  assert.match(data.key, /^[\da-f]{64}$/);
  for (const other of [
    ["local", "/work"],
    [...scope.slice(0, 3), "/elsewhere"],
    ["external", "other", "8765", "/work"],
  ])
    assert.equal(await new Submissions(dir, other).pending(), null);
  const next = new Submissions(dir, scope);
  assert.equal(await next.pending(), "first");
  const post = async (id: string) => {
    ids.push(id);
    return { task_id: "task" };
  };
  await assert.rejects(
    next.submit({ ...workflow, independent: false }, "second", post),
    /未确认/,
  );
  await assert.rejects(next.dismiss("wrong"), /变更/);
  await next.submit(workflow, "retry", post);
  assert.deepEqual(ids, ["first", "first"]);
  assert.equal(await first.pending(), null);
  await writeFile(file, JSON.stringify({ ...data, extra: true }));
  await assert.rejects(next.submit(workflow, "other", post), /损坏/);
  assert.equal(ids.length, 2);
});

test("concurrent execution is refused and unconfirmed results need explicit dismissal", async () => {
  const ledger = new Submissions();
  let release!: (v: object) => void;
  const response = new Promise<object>((r) => {
    release = r;
  });
  const pending = ledger.submit(workflow, "id", () => response);
  await assert.rejects(
    ledger.submit(workflow, "next", () => response),
    /正在提交/,
  );
  await assert.rejects(ledger.dismiss("id"), /正在提交/);
  release({});
  await assert.rejects(pending, /回执/);
  assert.equal(await ledger.pending(), "id");
  await ledger.dismiss("id");
  await ledger.submit(workflow, "new", async () => ({ accepted: false }));
  assert.equal(await ledger.pending(), null);
  await assert.rejects(
    ledger.submit(workflow, "a".repeat(81), () => response),
    /标识/,
  );
});

test("stored projects survive eviction and explicit removal updates every list", () => {
  const project = {
    project: "/work",
    python: "/env/bin/python",
    source: "",
    backend: "",
    toolPath: "",
    config: "",
  };
  const prefs: Preferences = { project: null, defaults: project };
  remember(prefs, project);
  remember(prefs, { ...project, project: "/other" });
  for (let i = 0; i < 9; i++)
    remember(prefs, { target: "node" + i, workspace: "/work" });
  const saved = readSettings(
    JSON.stringify({
      project: prefs.project,
      saved: prefs.saved,
      recent: prefs.recent,
    }),
  );
  assert.ok(!saved.recent.some((i) => "project" in i));
  assert.deepEqual(saved.saved.at(-1), project);
  manage(prefs, { ...project, backend: "new" }, false);
  assert.equal(prefs.saved?.length, 11);
  assert.deepEqual(prefs.saved?.[0], { ...project, backend: "new" });
  manage(prefs, prefs.project!, true);
  assert.equal(prefs.project, null);
  manage(prefs, prefs.recent![0], true);
  assert.equal(prefs.recent?.length, 7);
  assert.equal(prefs.saved?.length, 9);
  assert.throws(() => manage(prefs, { ...project, python: "relative" }, false));
  assert.throws(() =>
    readSettings(
      JSON.stringify({
        project: null,
        saved: [{ target: "server", workspace: "/work", password: "invalid" }],
      }),
    ),
  );
});

test("optional features are checked locally and the base protocol is required", async (t) => {
  const state = {
    agent_role: "global",
    client_id: "one",
    workspace_dir: "/work",
    instance: "ready",
    protocol: 1,
    capabilities: ["messages"],
  };
  const paths: string[] = [];
  const server = createServer((req, res) => {
    const route = req.url!.split("?")[0];
    paths.push(route);
    res.end(
      JSON.stringify(
        route === "/api/session"
          ? state
          : route === "/api/ui-meta"
            ? { data: { product: "UCAgent", version: "fixture" } }
            : { messages: [] },
      ),
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const input = {
    target: "localhost:" + (server.address() as { port: number }).port,
    workspace: "",
    password: "fixture",
  };
  const session = await attach(input);
  const client = session.client;
  const connectionId = client.info.id;
  assert.deepEqual(await client.request({ connectionId, action: "messages" }), {
    messages: [],
  });
  for (const action of [
    "catalog",
    "result",
    "files",
    "history",
    "logs",
    "operation",
    "related",
    "submission",
    "changes",
  ] as const)
    await assert.rejects(client.request({ connectionId, action }), /未提供/);
  await assert.rejects(
    client.request({ connectionId, action: "tasks", query: "x" }),
    /未提供/,
  );
  assert.deepEqual(paths, [
    "/api/session",
    "/api/ui-meta",
    "/api/session/messages",
  ]);
  await session.close();
  state.protocol = 2;
  await assert.rejects(attach(input), /协议/);
  state.protocol = 1;
  state.capabilities = [];
  await assert.rejects(attach(input), /messages/);
});
