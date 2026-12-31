/** Validate the real Global→Master→Super→Sub path without substituting API responses. */
import assert from "node:assert/strict";
import path from "node:path";
import { BackendProcesses } from "../src/main/process";
import { fixture, until } from "../tests/fixture";
const f = await fixture();
process.env.HOME = f.env.HOME;
process.env.PYTHONPATH = f.env.PYTHONPATH;

const manager = new BackendProcesses(path.resolve("scripts/backend_entry.py"));
try {
  const client = await manager.launch(f.settings);
  const call = (r: any) =>
    client.request({ connectionId: client.info.id, ...r });
  assert.equal((await call({ action: "global" })).agent_role, "global");
  const catalog = await call({ action: "catalog" });
  assert.ok(
    catalog.workflows.some((x: any) => x.workflow === "desktop-fixture:verify"),
  );
  assert.ok(catalog.launch_profiles.standard);
  assert.ok(catalog.duts.some((x: any) => x.dut_name === "Alpha"));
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
    async () => {
      const failed = (await call({ action: "messages" })).messages.find(
        (m: any) => m.state === "failed",
      );
      if (failed) throw new Error(JSON.stringify(failed.error));
      return call({ action: "tasks" });
    },
    (p) => p.agents.length === 1,
  );
  const taskId = tasks.agents[0].task_id;
  let snap = await until(
    async () => {
      const s = await call({ action: "snapshot", taskId });
      if (s.status === "failed" || s.process_status === "failed")
        throw new Error(JSON.stringify([s.error, s.recovery]));
      return s;
    },
    (s) => s.status === "waiting_human" && s.children.length > 0,
    120000,
  );
  assert.equal(snap.agent_role, "super");
  assert.equal(snap.orchestrated, true);
  assert.ok(snap.workflow_actions.includes("cancel"));
  await assert.rejects(
    () =>
      call({
        action: "file",
        taskId,
        clientId: "stale",
        path: "out/result.md",
      }),
    /409/,
  );
  assert.equal(snap.recovery.issue.kind, "review");
  const pending = await until(
    () => call({ action: "issues" }),
    (p) => p.agents.some((a: any) => a.task_id === taskId),
  );
  const issueTask = pending.agents.find((t: any) => t.task_id === taskId);
  assert.equal(issueTask.orchestrated, true);
  assert.ok(issueTask.recovery.actions.includes("review"));
  const stage = await call({
    action: "stage",
    taskId,
    clientId: snap.client_id,
    index: snap.stage_index,
  });
  assert.ok(stage.changed_file_statuses);
  assert.ok(Object.values(stage.output_files).flat().includes("out/result.md"));
  const child = snap.children[0];
  assert.equal(child.status, "verified");
  const sub = await call({
    action: "snapshot",
    taskId,
    clientId: child.client_id,
    subId: child.sub_id,
    subAttempt: child.sub_attempt,
  });
  assert.equal(sub.agent_role, "sub");
  const page = await call({
    action: "events",
    taskId,
    clientId: child.client_id,
    subId: child.sub_id,
    subAttempt: child.sub_attempt,
    channel: "message",
  });
  assert.ok(page.data.length);
  assert.ok(
    page.data.every(
      (row: any) =>
        row.sub_id === child.sub_id && row.sub_attempt === child.sub_attempt,
    ),
  );
  const file = await call({
    action: "file",
    taskId,
    clientId: snap.client_id,
    path: "out/result.md",
  });
  assert.match(file.content, /Alpha/);
  const act = (body: any) =>
    call({
      action: "act",
      taskId,
      clientId: snap.client_id,
      body: {
        ...body,
      },
    });
  await assert.rejects(
    () =>
      call({
        action: "act",
        taskId,
        clientId: "old-client",
        body: { action: "pause" },
      }),
    /409/,
  );
  const guidance = await act({
    action: "guidance",
    message: "Keep Alpha isolated",
  });
  assert.ok(guidance.operation_id);
  await until(
    () =>
      call({
        action: "operation",
        taskId,
        clientId: snap.client_id,
        operationId: guidance.operation_id,
      }),
    (op) => op.state === "succeeded",
    10000,
  );
  await call({
    action: "send",
    text: "Verify Beta",
    submissionId: "second-message",
  });
  await until(
    async () => {
      const failed = (await call({ action: "messages" })).messages.find(
        (m: any) => m.state === "failed",
      );
      if (failed) throw new Error(JSON.stringify(failed.error));
      return call({ action: "tasks" });
    },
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
    async () => {
      const s = await call({ action: "snapshot", taskId });
      if (s.status === "failed" || s.process_status === "failed")
        throw new Error(JSON.stringify([s.error, s.recovery]));
      return s;
    },
    (s) => s.task_outcome === "succeeded" && s.evidence_status === "accepted",
    120000,
  );
  const history = await call({
    action: "snapshot",
    taskId,
    subId: child.sub_id,
    subAttempt: child.sub_attempt,
    clientId: child.client_id,
  });
  assert.equal(history.readonly, true);
  const saved = await call({
    action: "events",
    taskId,
    clientId: snap.client_id,
    channel: "message",
  });
  assert.ok(saved.data.length);
  const runs = await call({ action: "history", taskId });
  assert.ok(runs.history.some((a: any) => a.client_id === snap.client_id));
  const artifact = await call({
    action: "artifact",
    taskId,
    clientId: snap.client_id,
    path: "out/result.md",
  });
  assert.match(artifact.content, /Alpha/);
  const result = await call({
    action: "result",
    taskId,
    clientId: snap.client_id,
  });
  assert.equal(result.title, "Fixture result");
  assert.equal(result.sections[0].detail, artifact.content);
  const searched = await call({
    action: "tasks",
    query: "alp",
    filter: "super",
  });
  assert.deepEqual(
    searched.agents.map((t: any) => t.task_id),
    [taskId],
  );
  assert.deepEqual(
    (await call({ action: "tasks", query: "alp", filter: "single" })).agents,
    [],
  );
  const related = await call({
    action: "related",
    requestIds: [first.request_id],
  });
  assert.equal(related[0].task_id, taskId);
  await assert.rejects(
    () =>
      call({
        action: "artifact",
        taskId,
        clientId: snap.client_id,
        path: "missing.md",
      }),
    /404/,
  );
  const logs = await call({ action: "logs", taskId, clientId: snap.client_id });
  assert.ok(logs.messages.available);
  assert.ok(!("path" in logs.messages));
  assert.match(logs.messages.text, /Alpha/);
  await until(
    () => call({ action: "messages" }),
    (s) => s.messages.some((m: any) => m.event_id && m.state === "delivered"),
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
        action: "messages",
      })
    ).messages.length > 0,
  );
  const next = (r: any) =>
    reopened.request({ connectionId: reopened.info.id, ...r });
  assert.equal(
    (
      await next({
        action: "send",
        text: "Verify Alpha",
        submissionId: "first-message",
      })
    ).id,
    first.id,
  );
  await next({
    action: "send",
    text: "Verify Gamma",
    submissionId: "third-message",
  });
  const single = await until(
    async () => {
      const failed = (await next({ action: "messages" })).messages.find(
        (m: any) => m.state === "failed",
      );
      if (failed) throw new Error(JSON.stringify(failed.error));
      const row = (await next({ action: "tasks" })).agents.find(
        (r: any) => r.agent_role === "single",
      );
      if (!row) return null;
      const snapshot = await next({
        action: "snapshot",
        taskId: row.task_id,
        clientId: row.client_id,
      });
      if (snapshot.process_status === "failed")
        throw new Error(JSON.stringify(snapshot.error));
      return snapshot;
    },
    (s) => s?.recovery?.issue?.kind === "review",
    45000,
  );
  assert.equal(single.agent_role, "single");
  assert.equal(single.orchestrated, true);
  await until(
    () => next({ action: "issues" }),
    (p) =>
      p.agents.some(
        (a: any) =>
          a.task_id === single.task_id &&
          a.recovery.issue?.id === single.recovery.issue.id &&
          a.recovery.actions.includes("review"),
      ),
    30000,
  );
  assert.match(
    (
      await next({
        action: "file",
        taskId: single.task_id,
        clientId: single.client_id,
        path: "out/result.md",
      })
    ).content,
    /Gamma/,
  );
  const review = {
    action: "act",
    taskId: single.task_id,
    clientId: single.client_id,
    body: {
      action: "review",
      approved: false,
      message: "Please check again",
      stage_index: single.stage_index,
      expected_revision: single.control_revision,
      issue_id: single.recovery.issue.id,
    },
  };
  const declined = await next(review);
  assert.equal(declined.data.approved, false);
  await assert.rejects(() => next(review), /409/);
  const beta = catalog.duts.find((d: any) => d.dut_name === "Beta");
  const workflow = {
    source_workspace: beta.source_workspace,
    dut_name: beta.dut_name,
    workflow: "desktop-fixture:verify",
    agent_mode: "multi",
    launch_profile: "standard",
    instruction: "Verify Beta",
    independent: false,
  };
  const launch = { action: "start", submissionId: "form-test", workflow };
  const launched = await next(launch);
  assert.ok(launched.task_id);
  assert.equal(launched.accepted, false);
  assert.equal(launched.error_code, "CONTINUATION_BLOCKED");
  assert.deepEqual(
    await next({ action: "submission", submissionId: "form-test" }),
    { status: "blocked", receipt: launched },
  );
  assert.deepEqual(await next(launch), launched);
  await assert.rejects(
    () =>
      next({ ...launch, workflow: { ...workflow, instruction: "changed" } }),
    /409/,
  );
  await manager.stop(reopened.info.id);
  console.log(
    "PASS: real Global queue, idempotency, Master admission, Single and Super/Sub execution, checked file, actor isolation, review/resume, accepted result, Global notification, history and project reopening. Model decisions were scripted; no DUT simulation claimed.",
  );
} finally {
  if (manager.hasChildren()) await manager.stopAll();
  await f.clean();
}
