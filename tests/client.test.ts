/** Assert Global-only transport, retry identity, task isolation and bounded event handling. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { GlobalClient, workspacePath } from "../src/main/client";
import { appendPage, grouped } from "../src/renderer/events";

test("desktop transport authenticates Global and retains message and execution identities", async (t) => {
  const requests: { url: string; body: any }[] = [];
  const server = createServer(async (req, res) => {
    if (
      req.headers.authorization !==
      "Basic " + Buffer.from(":test-password").toString("base64")
    ) {
      res.writeHead(401);
      res.end("{}");
      return;
    }
    const parts = [];
    for await (const p of req) parts.push(p);
    const body = parts.length
      ? JSON.parse(Buffer.concat(parts).toString())
      : null;
    requests.push({ url: req.url!, body });
    res.setHeader("content-type", "application/json");
    if (req.url?.startsWith("/api/ui-meta?"))
      res.end(
        JSON.stringify({ data: { product: "UCAgent", version: "test" } }),
      );
    else if (req.url === "/api/session")
      res.end(
        JSON.stringify({
          agent_role: "global",
          client_id: "controller",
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
            "related_tasks",
          ],
          protocol: 1,
          workspace_dir: "/project/workspace",
          instance: "ready",
        }),
      );
    else if (
      req.url?.startsWith("/api/session/action?") &&
      body.client_id === "old"
    ) {
      res.writeHead(409);
      res.end(JSON.stringify({ detail: "Execution changed" }));
    } else res.end(JSON.stringify({ accepted: true }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const port = (server.address() as { port: number }).port;
  const client = new GlobalClient(port, "test-password", "/project");
  await client.connect();
  const text = "Verify Alpha's RTL\nkeep $(literal)";
  await client.request({
    connectionId: client.info.id,
    action: "send",
    text,
    submissionId: "retry-id",
  });
  assert.deepEqual(requests.at(-1), {
    url: "/api/session/action?expected_client_id=controller",
    body: {
      action: "message",
      message: text,
      submission_id: "retry-id",
      session_id: client.info.id,
    },
  });
  await client.request({
    connectionId: client.info.id,
    action: "events",
    taskId: "task-1",
    subId: "stage-001-sub-001",
    subAttempt: 3,
    clientId: "run-one",
    channel: "message",
    after: 42,
    generation: "generation",
  });
  const url = new URL(requests.at(-1)!.url, "http://localhost");
  assert.equal(url.pathname, "/api/session/events");
  assert.equal(url.searchParams.get("sub_attempt"), "3");
  assert.equal(url.searchParams.get("expected_client_id"), "controller");
  assert.equal(url.searchParams.get("sub_id"), "stage-001-sub-001");
  assert.equal(url.searchParams.get("client_id"), "run-one");
  await assert.rejects(
    () =>
      client.request({
        connectionId: client.info.id,
        action: "act",
        taskId: "task-1",
        clientId: "old",
        body: {
          action: "pause",
        },
      }),
    /409.*Execution changed/,
  );
  assert.equal(requests.at(-1)!.body.session_id, client.info.id);
  await assert.rejects(
    () => new GlobalClient(port, "test-password", "/wrong-project").connect(),
    /项目身份/,
  );
  await assert.rejects(
    () =>
      client.request({
        connectionId: client.info.id,
        action: "snapshot",
        taskId: "../other",
      }),
    /标识/,
  );
  for (const p of ["/etc/passwd", "../secret", "a/../../b", "a\\b"])
    assert.throws(() => workspacePath(p));
  await assert.rejects(
    () =>
      client.request({
        connectionId: client.info.id,
        action: "related",
        requestIds: "abc" as any,
      }),
    /消息/,
  );
  await assert.rejects(
    () =>
      client.request({
        connectionId: client.info.id,
        action: "changes",
        after: 1,
        visible: "not-array" as any,
      }),
    /可见任务/,
  );
  await assert.rejects(
    () =>
      client.request({
        connectionId: client.info.id,
        action: "start",
        submissionId: "bad-extra",
        workflow: {
          dut_name: "Alpha",
          source_workspace: "/work",
          workflow: "p:w",
          agent_mode: "single",
          instruction: "go",
          launch_profile: "standard",
          independent: false,
          extra: true,
        } as any,
      }),
    /无效的工作流字段/,
  );
  await assert.rejects(
    () =>
      client.request({
        connectionId: client.info.id,
        action: "act",
        taskId: "task-1",
        clientId: "run",
        body: {
          action: "recover",
          expected_revision: 1,
          recovery: {
            issue_id: "i",
            action: "resume",
            message: "ok",
            injected: true,
          } as any,
        },
      }),
    /无效的恢复字段/,
  );
});

test("events deduplicate within a stream and reset across executions without merging actors", () => {
  const row = {
    id: 1,
    text: "hello",
    source: "model",
    kind: "message",
    view: "activity",
    time: 0,
    message_id: "m",
    message_role: "assistant",
  };
  let state = appendPage(
    { rows: [], notice: "" },
    {
      generation: "one",
      data: [row, row],
      cursor: 1,
      gap: false,
      reset: false,
      has_more: false,
    },
  );
  assert.equal(state.rows.length, 1);
  state = appendPage(state, {
    generation: "one",
    data: [{ ...row, id: 2, text: " world" }],
    cursor: 2,
    gap: true,
    reset: false,
    has_more: false,
  });
  assert.equal(grouped(state.rows)[0].content, "hello world");
  assert.match(state.notice, /不完整/);
  state = appendPage(state, {
    generation: "two",
    data: [{ ...row, text: "new" }],
    cursor: 1,
    gap: false,
    reset: true,
    has_more: false,
  });
  assert.equal(state.rows.length, 1);
  assert.equal(state.rows[0].text, "new");
  // Generation switch without reset clears stale notice, and oversized single rows are retained.
  const huge = appendPage(
    { generation: "old", rows: [row], notice: "stale notice" },
    {
      generation: "next",
      data: [{ ...row, id: 9, text: "x".repeat(650000) }],
      cursor: 9,
      gap: false,
      reset: false,
      has_more: false,
    },
  );
  assert.equal(huge.rows.length, 1);
  assert.equal(huge.notice, "");
});

test("startPoller queues manual triggers while a tick is in flight", async () => {
  const { startPoller } = await import("../src/renderer/poller");
  let runs = 0;
  let releaseFirst!: () => void;
  const firstDone = new Promise<void>((r) => {
    releaseFirst = r;
  });
  let secondRan!: () => void;
  const secondDone = new Promise<void>((r) => {
    secondRan = r;
  });
  const poller = startPoller(
    async () => {
      runs++;
      if (runs === 1) await firstDone;
      if (runs === 2) secondRan();
    },
    () => 60000,
  );
  try {
    assert.equal(runs, 1);
    poller.trigger();
    releaseFirst();
    await secondDone;
    assert.equal(runs, 2);
  } finally {
    poller.stop();
  }
});

test("backend children use selected Python and explicit tools even without a shell profile", async (t) => {
  const { mkdtemp, mkdir, rm, writeFile, chmod } =
    await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { backendEnvironment } = await import("../src/main/process");
  const root = await mkdtemp(path.join(tmpdir(), "desktop-tools-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pythonBin = path.join(root, "venv/bin"),
    tools = path.join(root, "tools");
  await mkdir(pythonBin, { recursive: true });
  await mkdir(tools);
  const probe = path.join(tools, "desktop-path-probe");
  await writeFile(probe, "#!/bin/sh\nprintf 'tool found'\n");
  await chmod(probe, 0o755);
  const input = {
    python: path.join(pythonBin, "python"),
    source: "",
    project: root,
    config: "",
    backend: "",
    toolPath: tools,
  };
  const env = await backendEnvironment(input, { PATH: "/usr/bin:/bin" });
  const output = await promisify(execFile)("desktop-path-probe", [], { env });
  assert.equal(output.stdout, "tool found");
  assert.equal(env.PATH.split(path.delimiter)[0], pythonBin);
  await assert.rejects(
    () => backendEnvironment({ ...input, toolPath: "relative/tools" }),
    /绝对路径/,
  );
  await assert.rejects(
    () =>
      backendEnvironment({ ...input, toolPath: path.join(root, "missing") }),
    /ENOENT/,
  );
});

test("task deltas keep cursor and only reload a page when the source requests reconciliation", async () => {
  const { refreshTasks } = await import("../src/renderer/taskTree");
  const current = {
    agents: [
      {
        task_id: "task-2",
        client_id: "run",
        stream_id: "task-2/run",
        status: "running",
      },
    ],
    cursor: "next",
    first: "first",
    has_more: true,
    has_previous: true,
    watermark: 42,
  };
  const selection = { after: "first", before: "" };
  const changed = await refreshTasks(
    async (request) => {
      assert.deepEqual(request, {
        action: "changes",
        after: 42,
        visible: ["task-2"],
      });
      return {
        cursor: 44,
        updated: [{ ...current.agents[0], status: "paused" }],
        removed: [],
        reload_page: false,
        has_more: false,
      };
    },
    selection,
    current,
  );
  assert.equal(changed.agents[0].status, "paused");
  assert.equal(changed.watermark, 44);
  assert.equal(current.agents[0].status, "running");
  const reconciled = await refreshTasks(
    async (request) => {
      if (request.action === "changes")
        return {
          cursor: 45,
          updated: [],
          removed: ["task-2"],
          reload_page: true,
          has_more: false,
        };
      assert.deepEqual(request, { action: "tasks", ...selection });
      return { ...current, agents: [], watermark: 46 };
    },
    selection,
    changed,
  );
  assert.equal(reconciled.agents.length, 0);
  assert.equal(reconciled.watermark, 46);
  assert.equal(reconciled.cursor, "next");
});

test("adjacent assistant fragments cannot cross attempts or commands", () => {
  const row = {
    id: 1,
    time: 0,
    view: "message",
    text: "first",
    source: "model",
    kind: "message",
    message_id: "m",
    sub_id: "sub",
    sub_attempt: 1,
    operation_id: "op",
  };
  assert.equal(
    grouped([
      row,
      { ...row, id: 2, sub_attempt: 2 },
      { ...row, id: 3, sub_attempt: 2, operation_id: "other" },
    ]).length,
    3,
  );
});
