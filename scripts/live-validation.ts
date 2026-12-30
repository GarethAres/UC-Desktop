/** Opt-in real configured model validation using the small checked-file workflow, not DUT simulation. */
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { fixture, until } from "../tests/fixture";
import { BackendProcesses } from "../src/main/process";
const f = await fixture();
const manager = new BackendProcesses(path.resolve("scripts/backend_entry.py"));
try {
  const cfg = JSON.parse(await readFile(f.settings.config, "utf8"));
  cfg.common.agent.backend = { key_name: "opencode" };
  cfg.multi.global.launch_profiles.standard.super.agent = {};
  cfg.multi.sub.roles.worker.agent = {};
  await writeFile(f.settings.config, JSON.stringify(cfg));
  const client = await manager.launch(f.settings);
  console.log("LIVE: Global ready with configured OpenCode");
  const call = (r: any) =>
    client.request({ connectionId: client.info.id, ...r });
  await call({
    action: "send",
    submissionId: crypto.randomUUID(),
    text: "请使用 desktop-fixture:verify 工作流验证本项目 Alpha/ 里的 Alpha。调用 StartSuper，source_workspace 使用项目下 Alpha 的绝对路径，instruction 为：创建 out/result.md，内容说明你读取了 Alpha.v；通过 Check 后提交任务结果，等待人工审核。只启动这一个任务，不用其它工作流，也不用仿真。",
  });
  const page = await until(
    async () => {
      const state = await call({ action: "global" });
      const failed = state.inbox.messages.find(
        (m: any) => m.state === "failed",
      );
      if (failed) throw new Error(JSON.stringify(failed.error));
      return call({ action: "tasks" });
    },
    (p) => p.agents.length > 0,
    180000,
  );
  const taskId = page.agents[0].task_id;
  console.log("LIVE: Global created", taskId);
  const state = await until(
    async () => {
      const s = await call({ action: "snapshot", taskId });
      if (s.process_status === "failed" || s.task_outcome === "failed")
        throw new Error(JSON.stringify({ error: s.error, status: s.status }));
      return s;
    },
    (s) => s.status === "waiting_human" && s.recovery?.issue?.kind === "review",
    240000,
  );
  console.log(
    "LIVE: Super/Sub reached actual human-review gate",
    state.children.map((c: any) => ({ worker: c.worker_id, status: c.status })),
  );
  const file = await call({ action: "file", taskId, path: "out/result.md" });
  console.log("LIVE: artifact verified readable, bytes", file.content.length);
  const result = await call({
    action: "act",
    taskId,
    body: {
      action: "review",
      expected_client_id: state.client_id,
      control_id: crypto.randomUUID(),
      stage_index: state.stage_index,
      expected_revision: state.control_revision,
      approved: true,
      message: "Inspected real validation artifact",
      issue_id: state.recovery.issue.id,
    },
  });
  console.log("LIVE: review submitted", Boolean(result));
  await until(
    () => call({ action: "snapshot", taskId }),
    (s) => s.task_outcome === "succeeded" && s.evidence_status === "accepted",
    180000,
  );
  console.log(
    "PASS: configured real model Global→Super→Sub, checked artifact, human review, accepted completion. No DUT simulation.",
  );
} finally {
  if (manager.hasChildren()) await manager.stopAll();
  await f.clean();
}
