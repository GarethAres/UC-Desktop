/** Validate the real Global→Master→Super→Sub path without substituting API responses. */
import assert from "node:assert/strict";
import path from "node:path";
import { BackendProcesses } from "../src/main/process";
import { fixture, until } from "../tests/fixture";
const f = await fixture();
process.env.PYTHONPATH = f.env.PYTHONPATH;
const manager = new BackendProcesses(path.resolve("scripts/backend_entry.py"));
try {
  const client = await manager.launch(f.settings);
  const call = (r: any) =>
    client.request({ connectionId: client.info.id, ...r });
  assert.equal((await call({ action: "global" })).role, "global");
  const first = await call({
    action: "send",
    text: "Verify Alpha",
    submissionId: "first-message",
  });
  assert.equal(
    (
      await call({
        action: "send",
        text: "Verify Alpha",
        submissionId: "first-message",
      })
    ).id,
    first.id,
  );
  await assert.rejects(
    () =>
      call({
        action: "send",
        text: "Changed Alpha",
        submissionId: "first-message",
      }),
    /409/,
  );
  const tasks = await until(
    () => call({ action: "tasks" }),
    (p) => p.agents.length === 1,
  );
  const taskId = tasks.agents[0].task_id;
  let snap = await until(
    () => call({ action: "snapshot", taskId }),
    (s) => s.status === "waiting_human" && s.children.length > 0,
    120000,
  );
  assert.equal(snap.role, "super");
  assert.equal(snap.recovery.issue.kind, "review");
  const child = snap.children[0];
  assert.equal(child.status, "verified");
  const sub = await call({
    action: "snapshot",
    taskId,
    clientId: child.client_id,
    workerId: child.worker_id,
  });
  assert.equal(sub.role, "sub");
  const page = await call({
    action: "events",
    taskId,
    clientId: child.client_id,
    workerId: child.worker_id,
    channel: "activity",
  });
  assert.ok(page.data.every((row: any) => row.worker_id === child.worker_id));
  const file = await call({ action: "file", taskId, path: "out/result.md" });
  assert.match(file.content, /Alpha/);
  const act = (body: any) =>
    call({
      action: "act",
      taskId,
      body: {
        expected_client_id: snap.client_id,
        control_id: crypto.randomUUID(),
        ...body,
      },
    });
  await assert.rejects(
    () => act({ action: "pause", expected_client_id: "old-client" }),
    /409/,
  );
  await act({ action: "guidance", message: "Keep Alpha isolated" });
  await call({
    action: "send",
    text: "Verify Beta",
    submissionId: "second-message",
  });
  await until(
    () => call({ action: "tasks" }),
    (p) => p.agents.length === 2,
  );
  snap = await call({ action: "snapshot", taskId });
  await act({
    action: "review",
    stage_index: snap.stage_index,
    expected_revision: snap.control_revision,
    approved: true,
    message: "Inspected actual artifact",
    issue_id: snap.recovery.issue.id,
  });
  await until(
    () => call({ action: "snapshot", taskId }),
    (s) => s.task_outcome === "succeeded" && s.evidence_status === "accepted",
    120000,
  );
  const history = await call({
    action: "snapshot",
    taskId,
    workerId: child.worker_id,
    clientId: child.client_id,
  });
  assert.equal(history.readonly, true);
  const logs = await call({ action: "logs", taskId });
  assert.ok(logs.messages);
  await until(
    () => call({ action: "global" }),
    (s) =>
      s.inbox.messages.some((m: any) => m.event_id && m.state === "delivered"),
  );
  await manager.stop(client.info.id);
  const reopened = await manager.launch(f.settings);
  const restored = await reopened.request({
    connectionId: reopened.info.id,
    action: "tasks",
  });
  assert.equal(restored.agents.length, 2);
  assert.ok(
    (
      await reopened.request({
        connectionId: reopened.info.id,
        action: "global",
      })
    ).inbox.messages.length > 0,
  );
  await manager.stop(reopened.info.id);
  console.log(
    "PASS: real Global queue, idempotency, Master admission, Super/Sub execution, checked file, actor isolation, review/resume, accepted result, Global notification, history and project reopening. Model decisions were scripted; no DUT simulation claimed.",
  );
} finally {
  if (manager.hasChildren()) await manager.stopAll();
  await f.clean();
}
