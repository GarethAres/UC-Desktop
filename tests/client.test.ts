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
    if (req.url === "/api/ui-meta")
      res.end(
        JSON.stringify({ data: { product: "UCAgent", version: "test" } }),
      );
    else if (req.url === "/api/global")
      res.end(
        JSON.stringify({
          role: "global",
          protocol: 1,
          project: "/project",
          runtime: { instance: "ready" },
        }),
      );
    else if (
      req.url?.endsWith("/actions") &&
      body.expected_client_id === "old"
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
    url: "/api/global/messages",
    body: { text, submission_id: "retry-id" },
  });
  await client.request({
    connectionId: client.info.id,
    action: "events",
    taskId: "task-1",
    workerId: "stage-001-sub-001",
    clientId: "run-one",
    channel: "activity",
    after: 42,
    generation: "generation",
  });
  const url = new URL(requests.at(-1)!.url, "http://localhost");
  assert.equal(url.pathname, "/api/global/tasks/task-1/events");
  assert.equal(url.searchParams.get("worker_id"), "stage-001-sub-001");
  assert.equal(url.searchParams.get("client_id"), "run-one");
  await assert.rejects(
    () =>
      client.request({
        connectionId: client.info.id,
        action: "act",
        taskId: "task-1",
        body: {
          action: "pause",
          control_id: "click-one",
          expected_client_id: "old",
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
