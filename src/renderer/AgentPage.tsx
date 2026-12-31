import {
  recoveryLabel,
  Frame,
  Section,
  Status,
  Icon,
  title,
  type Panels,
} from "./Workbench";
import {
  Children,
  StageList,
  Files,
  Statistics,
  Artifacts,
  Results,
  History,
} from "./Details";
import type { Stage, StageOutput, FilePreview } from "../shared/types";
import { Markdown } from "./conversation";
import { useEffect, useRef, useState } from "react";
import type {
  Action,
  AgentSnapshot,
  Connection,
  EventPage,
  PageTarget,
  Request,
} from "../shared/types";
import { appendPage, type Transcript } from "./events";
import {
  empty,
  label,
  pretty,
  strip,
  unwrap,
  Events,
  ErrorBanner,
  Composer,
} from "./conversation";
import { startPoller } from "./poller";

export function streamKey(target: PageTarget) {
  return [target.taskId, target.clientId, target.subId, target.subAttempt]
    .filter((value) => value !== undefined)
    .join("/");
}

export interface PageCache {
  draft: string;
  scroll: number;
  follow: boolean;
  message: Transcript;
  console: Transcript;
  mode: "guidance" | "command";
}

const grants: Record<string, string> = {
  planning_revisions: "规划修订次数",
  super_backend_turns: "Super 回合",
  super_model_rounds: "Super 模型调用",
  super_tool_calls: "Super 工具调用",
  super_timeout_seconds: "Super 每回合秒数",
  sub_backend_turns: "Sub 回合",
  sub_model_rounds: "Sub 模型调用",
  sub_tool_calls: "Sub 工具调用",
  sub_timeout_seconds: "Sub 执行秒数",
  task_max_attempts: "Sub 尝试次数",
};
export function AgentPage({
  connection,
  target,
  cache,
  navigate,
  setChildren,
  panels,
}: {
  panels: Panels;
  connection: Connection;
  target: PageTarget;
  cache: Map<string, PageCache>;
  navigate: (t: PageTarget) => void;
  setChildren: (a: AgentSnapshot[]) => void;
}) {
  const has = (name: string) => connection.capabilities.includes(name);
  const stream = streamKey(target);
  const cacheKey = stream + (target.historical ? ":history" : "");
  const saved = cache.get(cacheKey);
  const [snapshot, setSnapshot] = useState<AgentSnapshot | null>(null),
    [events, setEvents] = useState<Transcript>(saved?.message ?? empty()),
    [system, setSystem] = useState<Transcript>(saved?.console ?? empty()),
    [draft, setDraft] = useState(saved?.draft ?? ""),
    [mode, setMode] = useState<"guidance" | "command">(
      saved?.mode ??
        (!target.subId && !has("guidance") ? "command" : "guidance"),
    );
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [online, setOnline] = useState(false),
    [detail, setDetail] = useState<
      "" | "logs" | "files" | "console" | "artifact"
    >("");
  const [logs, setLogs] = useState<
    Record<
      string,
      {
        available: boolean;
        text?: string;
        message?: string;
        truncated?: boolean;
      }
    >
  >();
  const [logsError, setLogsError] = useState("");
  const [logsReload, setLogsReload] = useState(0);
  const [readProblem, setReadProblem] = useState("");
  const [operations, setOperations] = useState<any[]>([]),
    [files, setFiles] = useState<any[]>([]),
    [directory, setDirectory] = useState(""),
    [file, setFile] = useState<FilePreview | null>(null);
  const [recovery, setRecovery] = useState<{
      kind: string;
      snapshot: AgentSnapshot;
    } | null>(null),
    [resolution, setResolution] = useState(""),
    [grant, setGrant] = useState<Record<string, number>>({});
  const refs = useRef({
    message: saved?.message ?? empty(),
    console: saved?.console ?? empty(),
    draft,
    mode,
    scroll: saved?.scroll ?? 0,
    follow: saved ? saved.follow : true,
  });
  refs.current.draft = draft;
  refs.current.mode = mode;
  const viewport = useRef<HTMLDivElement>(null),
    follow = useRef(saved ? saved.follow : true),
    live = useRef(true),
    snapRef = useRef<AgentSnapshot | null>(null),
    opIds = useRef(new Set<string>()),
    refresh = useRef<() => void>(() => {}),
    readEpoch = useRef(0);
  const call = <T,>(r: Omit<Request, "connectionId">) =>
    unwrap(
      window.desktop.request<T>({
        ...target,
        ...r,
        connectionId: connection.id,
      }),
    );
  const childPage = useRef({ after: "", before: "" });
  useEffect(() => {
    live.current = true;
    let disposed = false;

    let failures = 0;
    let logged = "";
    const finished = new Map<string, any>();
    let restored = false;
    const poller = startPoller(
      async () => {
        if (disposed) return;
        let loaded = false;
        try {
          const next = await call<AgentSnapshot>({
            action: "snapshot",
            ...childPage.current,
          });
          if (disposed) return;
          const streamId = next.stream_id;
          if (target.clientId && streamId !== stream)
            throw new Error("任务执行身份变更，请重新选择任务");
          if (!target.clientId) {
            navigate({ ...target, clientId: next.client_id });
            return;
          }
          if (target.historical) {
            next.readonly = true;
            next.orchestrated = false;
            next.workflow_actions = [];
          }
          snapRef.current = next;
          setSnapshot(next);
          setOnline(!next.connection_error);
          loaded = true;
          const problems: string[] = [];
          async function resource(label: string, load: () => Promise<void>) {
            try {
              await load();
            } catch (error) {
              problems.push(label + " · " + (error as Error).message);
            }
          }
          await Promise.all([
            resource("子任务", async () => {
              if (!target.subId && !target.historical) {
                if (next.agent_role === "single") setChildren([]);
                else {
                  const tree = await call<{ children: AgentSnapshot[] }>({
                    action: "children",
                    ...childPage.current,
                  });
                  if (disposed) return;
                  setChildren(tree.children);
                }
              }
            }),
            ...(["message", "console"] as const).map((channel) =>
              resource(channel === "message" ? "消息" : "Console", async () => {
                for (let i = 0; i < 3; i++) {
                  const tr = refs.current[channel];
                  const page = await call<EventPage>({
                    action: "events",
                    clientId: next.client_id,
                    channel,
                    after: tr.cursor,
                    generation: tr.generation,
                  });
                  if (disposed) return;
                  if (page.available === false) {
                    refs.current[channel] = {
                      ...tr,
                      unavailable: page.message || "此执行没有结构化历史输出",
                    };
                    break;
                  }
                  refs.current[channel] = appendPage(tr, page);
                  if (!page.has_more) break;
                }
                if (!disposed)
                  (channel === "message" ? setEvents : setSystem)(
                    refs.current[channel],
                  );
              }),
            ),
            resource("日志", async () => {
              if (
                has("actor_logs") &&
                next.readonly &&
                !next.connected &&
                (next.historical ||
                  ["stopped", "failed"].includes(next.process_status ?? "")) &&
                logged !== streamId
              ) {
                const saved = await call<NonNullable<typeof logs>>({
                  action: "logs",
                  clientId: next.client_id,
                });
                if (disposed) return;
                logged = streamId;
                setLogs(saved);
              }
            }),
            resource("操作回执", async () => {
              if (!next.readonly && has("operation_query")) {
                if (!restored) {
                  for (const id of await call<string[]>({
                    action: "operations",
                  }))
                    opIds.current.add(id);
                  restored = true;
                }
                const results = await Promise.all(
                  [...opIds.current].slice(-10).map(async (id) => {
                    if (finished.has(id)) return finished.get(id);
                    try {
                      const result = await call<{ state: string }>({
                        action: "operation",
                        operationId: id,
                        clientId: next.client_id,
                      });
                      if (
                        ["succeeded", "failed", "cancelled"].includes(
                          result.state,
                        )
                      )
                        finished.set(id, result);
                      return result;
                    } catch (e) {
                      if (/HTTP 404/.test((e as Error).message)) {
                        opIds.current.delete(id);
                        setNotice("较早操作已离开后端保留范围。");
                      } else throw e;
                    }
                  }),
                );
                if (disposed) return;
                for (const id of finished.keys())
                  if (!opIds.current.has(id)) finished.delete(id);
                setOperations(results.filter(Boolean));
              }
            }),
          ]);
          if (!disposed) setReadProblem(problems.join(" / "));
          failures = 0;
        } catch (e) {
          if (!disposed) {
            if (!loaded) {
              setOnline(false);
              failures++;
            }
            setReadProblem((e as Error).message);
          }
        }
      },
      () =>
        Math.min(
          30000,
          Math.max(
            document.hidden ? 8000 : 0,
            target.historical ? 15000 : 1800 * 2 ** Math.min(5, failures),
          ),
        ),
    );
    refresh.current = () => poller.trigger();
    if (viewport.current) viewport.current.scrollTop = refs.current.scroll;
    return () => {
      disposed = true;
      live.current = false;
      poller.stop();
      refs.current.follow = follow.current;
      cache.delete(cacheKey);
      cache.set(cacheKey, { ...refs.current });
      while (cache.size > 6) cache.delete(cache.keys().next().value!);
    };
  }, []);
  useEffect(() => {
    if (viewport.current && follow.current)
      viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [events.rows]);
  async function act(
    fields: Partial<Action> & Pick<Action, "action">,
    pinned?: AgentSnapshot,
  ) {
    const current = pinned ?? snapRef.current;
    if (!current) return false;
    setBusy(true);
    setError("");
    try {
      const result: any = await call({
        action: "act",
        clientId: current.client_id,
        body: fields,
      });
      if (!live.current) return false;
      if (result.accepted === false) throw new Error(pretty(result));
      if (result.client_id && result.client_id !== current.client_id) {
        navigate({ taskId: current.task_id, clientId: result.client_id });
        return true;
      }
      const op =
        result.operation_id ??
        result.data?.operation?.id ??
        (result.status === "accepted" ? result.data?.id : undefined);
      if (op && has("operation_query")) {
        opIds.current.add(op);
        while (opIds.current.size > 10)
          opIds.current.delete(opIds.current.values().next().value!);
      }
      setNotice("请求已提交。请以实际执行状态和操作结果为准。");
      refresh.current();
      return true;
    } catch (e) {
      if (
        live.current &&
        fields.action === "command" &&
        !fields.confirmed &&
        (e as Error).message.includes("confirmation_required")
      ) {
        if (
          window.confirm(
            `UCAgent 要求确认此命令：\n${fields.command}\n\n是否执行？`,
          )
        )
          return await act({ ...fields, confirmed: true }, current);
        setNotice("命令已取消。");
        return false;
      }
      if (live.current) setError((e as Error).message);
      return false;
    } finally {
      if (live.current) setBusy(false);
    }
  }
  async function send() {
    const value = draft;
    if (
      await act(
        mode === "command"
          ? { action: "command", command: value }
          : { action: "guidance", message: value },
      )
    ) {
      setDraft((now) => (now === value ? "" : now));
      follow.current = true;
    }
  }
  async function openRecovery(kind: string, expectedIssue?: string) {
    setBusy(true);
    setError("");
    try {
      const fresh = await call<AgentSnapshot>({ action: "snapshot" });
      if (!live.current) return;
      snapRef.current = fresh;
      setSnapshot(fresh);
      if (fresh.readonly)
        throw new Error("当前执行已结束，请从 Global 继续任务");
      if (expectedIssue && fresh.recovery?.issue?.id !== expectedIssue)
        throw new Error("待处理事项已变化，请重新打开");
      update((n) => n + 1);
      setRecovery({ kind, snapshot: fresh });
      setResolution("");
      setGrant({});
    } catch (e) {
      if (live.current) setError((e as Error).message);
    } finally {
      if (live.current) setBusy(false);
    }
  }
  async function recover(approved = true) {
    if (!recovery) return;
    const { kind, snapshot: s } = recovery;
    const issue = s.recovery?.issue;
    let fields: Partial<Action> & Pick<Action, "action">;
    if (kind === "review") {
      if (s.stage_index === undefined || s.control_revision === undefined) {
        setError("阶段版本不可用，请刷新后重试");
        return;
      }
      fields = {
        action: "review",
        stage_index: s.stage_index,
        expected_revision: s.control_revision,
        approved,
        message: resolution,
        issue_id: issue?.id,
      };
    } else {
      if (!issue) return;
      fields = {
        action: "recover",
        expected_revision: s.control_revision,
        recovery: {
          issue_id: issue.id,
          action: kind,
          message: resolution,
          grant: kind === "grant" ? grant : {},
        },
      };
    }
    if (await act(fields, s)) setRecovery(null);
  }
  async function browse(path: string) {
    const epoch = ++readEpoch.current;
    setError("");
    try {
      const r = await call<{ data: any[] }>({ action: "files", path });
      if (!live.current || epoch !== readEpoch.current) return;
      setFiles(r.data);
      setDirectory(path);
      setFile(null);
      setDetail("files");
    } catch (e) {
      if (live.current && epoch === readEpoch.current)
        setError((e as Error).message);
    }
  }
  async function read(f: any) {
    if (f.is_dir) {
      await browse(f.path);
      return;
    }
    if (f.size > 2 * 1024 * 1024) {
      setError("文件超过 2 MiB，请在本机编辑器查看");
      return;
    }
    const epoch = ++readEpoch.current;
    setError("");
    try {
      const r = await call<{ path: string; content: string }>({
        action: "file",
        path: f.path,
      });
      if (live.current && epoch === readEpoch.current) {
        setFile(r);
        setDetail("files");
      }
    } catch (e) {
      if (live.current && epoch === readEpoch.current)
        setError((e as Error).message);
    }
  }
  const s = snapshot,
    sub = !!target.subId,
    issue = s?.recovery?.issue,
    single = s?.agent_role === "single",
    canControl = online && !busy && s?.orchestrated === true,
    canAct =
      online && !busy && !!s && !s.readonly && (!sub || !!s.workspace_active);
  const stages = s?.mission?.stages ?? s?.stages ?? [];

  const [tab, setTab] = useState(0);
  const [stageIndex, setStageIndex] = useState<number>();
  const stage =
    stageIndex !== undefined
      ? stages.find((st) => st.index === stageIndex)
      : undefined;
  const [output, setOutput] = useState<StageOutput>();
  const [outputError, setOutputError] = useState("");
  const [reload, update] = useState(0);
  const [command, setCommand] = useState("");
  const openedKey = useRef("");
  const role = sub ? "Sub" : single ? "Single" : "Super";
  const viewIndex = stage?.index ?? s?.stage_index;
  const lastOutputView = useRef<number | undefined>(undefined);
  const recent = JSON.stringify(
    s?.changed_files?.map(({ path, mtime }) => [path, mtime]),
  );
  const childrenState = JSON.stringify(
    s?.children?.map((c) => [c.sub_id, c.sub_attempt, c.status]),
  );
  useEffect(() => {
    if (detail !== "logs" || !s) return;
    let stale = false;
    setLogsError("");
    call<NonNullable<typeof logs>>({ action: "logs" })
      .then((value) => {
        if (!stale) setLogs(value);
      })
      .catch((e) => {
        if (!stale) {
          setLogsError(e.message);
          setError(e.message);
        }
      });
    return () => {
      stale = true;
    };
  }, [detail, s?.client_id, logsReload]);
  useEffect(() => {
    if (!s || !target.openIssue) return;
    const key = `${target.openIssue.kind}:${target.openIssue.id}`;
    if (openedKey.current === key) return;
    openedKey.current = key;
    const { id, kind } = target.openIssue;
    if (
      id === s.recovery?.issue?.id &&
      s.recovery.actions?.includes(kind) &&
      !s.readonly
    )
      void openRecovery(kind, id);
    else setError("待处理事项已变化，请核对最新状态。");
  }, [s, target.openIssue]);
  useEffect(() => {
    let stale = false;
    if (lastOutputView.current !== viewIndex || !s?.connected) {
      lastOutputView.current = viewIndex;
      setOutput(undefined);
    }
    setOutputError("");
    if (
      has("workbench") &&
      !sub &&
      s?.connected &&
      viewIndex !== undefined &&
      stages.some((st) => st.index === viewIndex) &&
      viewIndex <= (s.stage_index ?? -1)
    )
      call<StageOutput>({ action: "stage", index: viewIndex })
        .then((o) => {
          if (!stale) setOutput(o);
        })
        .catch((e) => {
          if (!stale) setOutputError(e.message);
        });
    return () => {
      stale = true;
    };
  }, [
    viewIndex,
    recent,
    childrenState,
    s?.status,
    s?.stage_index,
    stages.length,
    s?.connected,
    s?.control_revision,
    reload,
    sub,
  ]);
  const pick = (n: number) => {
    panels.collapse();
    setStageIndex(n);
    update((n) => n + 1);
  };
  const flip = (after: string, before: string) => {
    childPage.current = { after, before };
    refresh.current();
  };
  function openFile(path: string) {
    panels.collapse();
    setStageIndex(undefined);
    setDirectory(path.split("/").slice(0, -1).join("/"));
    void read({ path });
  }
  async function artifact(path: string) {
    panels.collapse();
    const epoch = ++readEpoch.current;
    setError("");
    try {
      const f = await call<FilePreview>({ action: "artifact", path });
      if (live.current && epoch === readEpoch.current) {
        setFile(f);
        setDetail("artifact");
      }
    } catch (e) {
      if (live.current && epoch === readEpoch.current)
        setError((e as Error).message);
    }
  }
  const childrenCard = s && <Children s={s} navigate={navigate} flip={flip} />;
  const hasFiles =
    has("actor_files") && s?.connected && (!sub || s.workspace_active);
  const changes = output && {
    ...Object.fromEntries(
      Object.values(output.output_files)
        .flat()
        .map((path) => [path, "产物"]),
    ),
    ...output.changed_file_statuses,
  };
  const inspector = s && (
    <>
      {sub ? (
        <Section title="委派信息">
          <div className="stack">
            <p>{s.instruction || s.sub_id}</p>
            <small>
              尝试 {s.sub_attempt} · {s.client_id}
            </small>
            <button
              className="btn"
              onClick={() =>
                navigate({
                  taskId: s.task_id,
                  clientId: s.client_id,
                  historical: target.historical,
                })
              }
            >
              返回 Super
            </button>
          </div>
        </Section>
      ) : (
        <Section
          title="工作流进度"
          extra={
            <small className="green">
              {s.stage_index != null &&
              stages.length > 0 &&
              s.stage_index < stages.length
                ? `阶段 ${s.stage_index + 1} / ${stages.length}`
                : ""}
            </small>
          }
        >
          <StageList s={s} select={pick} />
        </Section>
      )}
      {has("workbench") && s.evidence_status === "accepted" && !sub ? (
        <Section title="验收产物">
          <Artifacts s={s} open={(p) => void artifact(p)} />
        </Section>
      ) : (
        <Section
          title={changes ? "阶段产物与变更" : "最近输出"}
          extra={
            hasFiles && (
              <div className="row">
                {!sub && (
                  <button
                    className="link compact"
                    onClick={() => update((n) => n + 1)}
                  >
                    刷新
                  </button>
                )}
                <button
                  className="link compact"
                  onClick={() => {
                    panels.collapse();
                    void browse("");
                  }}
                >
                  查看全部
                </button>
              </div>
            )
          }
        >
          {outputError && <small className="red">{outputError}</small>}
          {changes ? (
            <>
              <Files changes={changes} open={openFile} />
              {!Object.keys(changes).length && (
                <small>当前阶段暂无产物或变更</small>
              )}
            </>
          ) : s.changed_files?.length ? (
            s.changed_files.map((f) => (
              <div key={f.path} className="mono">
                {f.path}
              </div>
            ))
          ) : (
            <small>暂无记录</small>
          )}
        </Section>
      )}
      <Statistics s={s} />
    </>
  );
  const back = () =>
    navigate(
      sub
        ? {
            taskId: target.taskId,
            clientId: target.clientId,
            historical: target.historical,
          }
        : {},
    );
  const controls = (
    <>
      {!sub &&
        s?.workflow_actions?.map((a) =>
          a === "cancel" ? (
            <button
              className="btn red"
              key={a}
              disabled={!canControl}
              onClick={() => {
                if (window.confirm("结束该任务的本次执行？文件和历史会保留。"))
                  void act({ action: "stop" });
              }}
            >
              结束执行
            </button>
          ) : ["pause", "continue", "resume"].includes(a) ? (
            <button
              className="btn"
              key={a}
              disabled={!canControl}
              onClick={() => {
                if (
                  a !== "resume" ||
                  window.confirm("从此任务的已保存状态启动新的执行？")
                )
                  void act({ action: a as Action["action"] });
              }}
            >
              <Icon name={a === "pause" ? "pause" : "play"} size={14} />
              {a === "pause"
                ? "暂停"
                : a === "resume"
                  ? "恢复执行"
                  : "继续任务"}
            </button>
          ) : null,
        )}
      {!sub &&
        has("review") &&
        !issue &&
        s?.stages?.some(
          (x) => x.index === s.stage_index && x.needs_human_check,
        ) && (
          <button
            disabled={!canAct}
            onClick={() => void openRecovery("review")}
          >
            人工审核
          </button>
        )}
    </>
  );
  const bottom = (
    <>
      <div className="between dock">
        <div className="row">
          <button
            className={detail === "console" ? "active" : ""}
            onClick={() => setDetail(detail === "console" ? "" : "console")}
          >
            <Icon name="terminal" />
            Console
          </button>
          {has("actor_logs") && (
            <button
              className={detail === "logs" ? "active" : ""}
              onClick={() => setDetail(detail === "logs" ? "" : "logs")}
            >
              <Icon name="file" />
              日志
            </button>
          )}
          {hasFiles && (
            <button onClick={() => void browse("")}>
              <Icon name="folder" />
              文件
            </button>
          )}
        </div>
        <small className="wide">
          {s?.readonly ? "只读 · " : ""}
          {target.clientId}
        </small>
        <button
          title={detail ? "收起面板" : "展开面板"}
          onClick={() => setDetail(detail ? "" : "console")}
        >
          <Icon name={detail ? "down" : "up"} />
        </button>
      </div>
      {detail === "console" && (
        <div className="terminal scroll">
          <p>{system.unavailable || system.notice}</p>
          <pre className="console-text">
            {strip(system.rows.map((r) => r.text).join(""))}
          </pre>
          {!sub && online && !!s && !s.readonly && (
            <div className="row mono">
              (UnityChip)
              <input
                className="grow mono"
                value={command}
                disabled={busy}
                aria-label="Console 命令"
                onChange={(e) => setCommand(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    !e.nativeEvent.isComposing &&
                    e.key === "Enter" &&
                    command.trim() &&
                    !busy
                  )
                    void act({ action: "command", command }).then((ok) => {
                      if (ok) setCommand((v) => (v === command ? "" : v));
                    });
                }}
              />
              <button
                disabled={busy}
                onClick={() => void act({ action: "cancel_foreground" })}
              >
                中断前台命令
              </button>
            </div>
          )}
        </div>
      )}
      {detail === "logs" && (
        <div className="terminal scroll">
          {logs ? (
            Object.entries(logs).map(([k, v]) => (
              <details key={k} open>
                <summary>
                  {k}
                  {v.truncated ? " · 尾部" : ""}
                </summary>
                <pre>{strip(v.text ?? v.message ?? "")}</pre>
              </details>
            ))
          ) : logsError ? (
            <div className="row">
              <span className="red">日志读取失败：{logsError}</span>
              <button onClick={() => setLogsReload((n) => n + 1)}>重试</button>
            </div>
          ) : (
            <pre>正在读取日志…</pre>
          )}
        </div>
      )}
    </>
  );
  return (
    <>
      <Frame
        panels={panels}
        heading={
          <>
            <button className="link compact" onClick={back}>
              ← {sub ? "Super" : "Global"}
            </button>
            <span className="crumb">
              {s
                ? sub
                  ? s.display_name || s.sub_id
                  : title(s)
                : target.taskId}
            </span>
            <small className="wide">{role}</small>
            <Status state={s?.status} />
          </>
        }
        actions={controls}
        inspector={inspector}
        bottom={bottom}
      >
        <div className="tabs">
          {(
            [
              ["chat", "对话"],
              ["flow", sub ? "委派详情" : "工作流"],
              ["chart", sub ? "交付结果" : "验证结果"],
              ["history", "执行历史"],
            ] as const
          ).map(
            ([name, t], i) =>
              (i !== 3 || has("actor_history")) && (
                <button
                  key={i}
                  className={"tab " + (tab === i ? "active" : "")}
                  onClick={() => {
                    setTab(i);
                    if (i === 1) update((n) => n + 1);
                  }}
                >
                  <Icon name={name} size={16} />
                  {t}
                </button>
              ),
          )}
        </div>
        {readProblem && <div className="sync-warning">{readProblem}</div>}
        <ErrorBanner error={error} clear={() => setError("")} />
        {!!s?.error && <div className="turn-error">{pretty(s.error)}</div>}
        {s?.connection_error && (
          <div className="warning">{s.connection_error}</div>
        )}
        {s?.partial && (
          <div className="warning">显示最后保存的状态；最终快照不完整。</div>
        )}
        {issue && (
          <div className="recovery-strip">
            <div>
              <strong>
                {label(s?.status)} · {recoveryLabel(issue.kind)}
              </strong>
              <p>{issue.summary}</p>
              <small>{issue.next_action}</small>
            </div>
            <div>
              {(s?.recovery?.actions ?? [])
                .filter((a) => a !== "review" || has("review"))
                .map((a) => (
                  <button
                    key={a}
                    disabled={!canAct}
                    onClick={() => void openRecovery(a, issue.id)}
                  >
                    {recoveryLabel(a)}
                  </button>
                ))}
            </div>
          </div>
        )}

        <div
          className="conversation scroll grow"
          hidden={tab !== 0}
          ref={viewport}
          onScroll={(e) => {
            const el = e.currentTarget;
            refs.current.scroll = el.scrollTop;
            follow.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 100;
          }}
        >
          <div className="content chat">
            {childrenCard}
            {!events.rows.length && !s?.readonly && (
              <div className="page-empty">
                <h2>
                  {s?.preparation_progress ||
                    (!s ? "正在打开 Agent…" : "等待此 Agent 的消息")}
                </h2>
                <p>
                  {sub
                    ? "这里仅显示该 Sub 的输出。"
                    : "此工作流独立执行任务；返回 Global 不会停止它。"}
                </p>
              </div>
            )}
            {events.unavailable && (
              <p className="history-note">{events.unavailable}</p>
            )}
            {events.notice && <p className="history-note">{events.notice}</p>}
            <Events rows={events.rows} role={role} />
            {s?.readonly && (
              <section className="saved-logs">
                <h3>{s.connected ? "只读执行" : "历史执行"}</h3>
                <p>
                  仅展示此执行保留的事件。
                  {s.partial ? "部分记录不可用。" : ""}
                </p>
              </section>
            )}
            {s?.readonly && logs && (
              <section className="saved-logs">
                <h3>保存的文本日志</h3>
                {Object.entries(logs).map(([key, entry]) => (
                  <details key={key}>
                    <summary>
                      {key}
                      {entry.truncated ? " · 仅显示尾部" : ""}
                    </summary>
                    <pre>
                      {entry.available
                        ? strip(entry.text ?? "")
                        : entry.message}
                    </pre>
                  </details>
                ))}
              </section>
            )}
            {operations.length > 0 && (
              <section className="operations">
                <h3>操作结果</h3>
                {operations.map((o) => (
                  <details key={o.id}>
                    <summary>
                      {o.command} · {label(o.state)}
                    </summary>
                    <pre>{pretty(o.error ?? o.result ?? o)}</pre>
                  </details>
                ))}
              </section>
            )}
          </div>
        </div>
        {tab === 0 ? (
          <div className="composer-wrap">
            <div className="chips row">
              <button onClick={() => setTab(1)}>
                {sub ? "查看委派详情" : "查看阶段进度"}{" "}
                <Icon name="arrow" size={12} />
              </button>
              {hasFiles && (
                <button onClick={() => void browse("")}>
                  浏览工作区 <Icon name="arrow" size={12} />
                </button>
              )}
              {s?.evidence_status === "accepted" && (
                <button onClick={() => setTab(2)}>
                  查看验证结果 <Icon name="arrow" size={12} />
                </button>
              )}
            </div>
            {!s?.readonly &&
              (has("guidance") || (!sub && has("command_confirmation"))) && (
                <Composer
                  value={draft}
                  setValue={setDraft}
                  send={() => void send()}
                  disabled={!canAct}
                  busy={busy}
                  placeholder={
                    sub
                      ? "向父 Super 提交关于此 Sub 的指导…"
                      : mode === "command"
                        ? "输入 UCAgent Console 命令…"
                        : single
                          ? "向当前 Single 发送消息…"
                          : "向当前 Super 补充指导…"
                  }
                >
                  <span className="row green">
                    <Icon name="spark" size={15} />
                    {sub ? "指导交给父 Super" : role}
                    {!sub && (
                      <select
                        aria-label="输入类型"
                        value={mode}
                        onChange={(e) => setMode(e.target.value as typeof mode)}
                      >
                        {has("guidance") && (
                          <option value="guidance">补充指导</option>
                        )}
                        {has("command_confirmation") && (
                          <option value="command">Console 命令</option>
                        )}
                      </select>
                    )}
                  </span>
                </Composer>
              )}
            <small>
              {notice ||
                (s?.readonly
                  ? "此执行为只读。"
                  : "指导在安全规划边界交付，不会自动恢复已暂停的任务。")}
            </small>
          </div>
        ) : (
          s && (
            <div className="scroll grow" key={tab}>
              <div className="content stack">
                {tab === 3 ? (
                  <History s={s} call={call} navigate={navigate} />
                ) : sub ? (
                  <>
                    <h2>{tab === 1 ? "委派详情" : "交付结果"}</h2>
                    <div className="card padded stack">
                      <p>
                        {tab === 1
                          ? s.instruction || "未保留委派指令"
                          : s.summary || "暂无交付摘要"}
                      </p>
                      {Object.entries(
                        tab === 1
                          ? { 预算: s.budget, 阶段: s.mission?.stages }
                          : {
                              检查: s.validation,
                              产物: s.artifacts,
                              证据: s.evidence,
                              错误: s.error,
                            },
                      )
                        .filter(([, v]) => v != null)
                        .map(([k, v]) => (
                          <details key={k}>
                            <summary>{k}</summary>
                            <pre>{pretty(v)}</pre>
                          </details>
                        ))}
                    </div>
                  </>
                ) : tab === 1 ? (
                  <>
                    <h2>{s.mission?.mission_name || "工作流进度"}</h2>
                    <div className="card padded">
                      <StageList s={s} select={pick} expanded />
                    </div>
                    {childrenCard}
                  </>
                ) : (
                  <Results
                    s={s}
                    call={call}
                    open={artifact}
                    summaryEnabled={has("result_view")}
                    filesEnabled={has("workbench")}
                  />
                )}
              </div>
            </div>
          )
        )}
      </Frame>
      {stage && (
        <div className="modal-backdrop">
          <section role="dialog" className="settings-modal stack">
            <div className="between">
              <h3>{stage.title || stage.name}</h3>
              <button onClick={() => setStageIndex(undefined)}>关闭</button>
            </div>
            <p>{String(stage.desc ?? stage.description ?? "")}</p>
            <small>
              {stage.is_skipped
                ? "已跳过"
                : stage.is_completed
                  ? "已完成"
                  : stage.is_current
                    ? "当前阶段"
                    : "未完成"}
              　{String(stage.time_cost ?? "")}
            </small>
            {!s?.connected && (
              <small>已离线，阶段文件请在验证结果中查看已验收的版本。</small>
            )}
            {outputError && <p className="red">{outputError}</p>}
            {output && (
              <>
                <h3>阶段输出</h3>
                {Object.values(output.output_files)
                  .flat()
                  .map((f) => (
                    <button
                      className="file"
                      key={f}
                      onClick={() => openFile(f)}
                    >
                      {f}
                    </button>
                  ))}
                <h3>文件变更</h3>
                <Files changes={output.changed_file_statuses} open={openFile} />
                <small>变更来自阶段历史，点击文件查看当前工作区内容。</small>
              </>
            )}
            <details>
              <summary>完整阶段记录</summary>
              <pre>{pretty(stage)}</pre>
            </details>
          </section>
        </div>
      )}
      {(detail === "files" || detail === "artifact") && (
        <div className="modal-backdrop">
          <section role="dialog" className="settings-modal stack viewer">
            <div className="between">
              <h3>
                {detail === "files" ? "工作区文件" : "已验收产物 · 只读快照"}
              </h3>
              <button
                aria-label="关闭详情"
                onClick={() => {
                  readEpoch.current++;
                  setDetail("");
                  setFile(null);
                }}
              >
                <Icon name="x" />
              </button>
            </div>
            {error && <p className="red">{error}</p>}
            {detail === "files" && (
              <>
                <div className="file-path">
                  <button
                    onClick={() =>
                      void browse(
                        file
                          ? directory
                          : directory.split("/").slice(0, -1).join("/"),
                      )
                    }
                  >
                    ↑ 返回
                  </button>{" "}
                  {directory || "/"}
                </div>
                {!file &&
                  files.map((f) => (
                    <button
                      className="file file-row"
                      key={f.path}
                      onClick={() => void read(f)}
                    >
                      <Icon name={f.is_dir ? "folder" : "file"} />
                      {f.name}
                    </button>
                  ))}
              </>
            )}
            {file && (
              <section className="file-preview">
                <h4>{file.path}</h4>
                {file.truncated && <p className="amber">仅显示前 1 MiB</p>}
                {file.path.endsWith(".md") ? (
                  <Markdown text={file.content} />
                ) : (
                  <pre>{file.content}</pre>
                )}
              </section>
            )}
          </section>
        </div>
      )}

      {recovery && detail !== "files" && (
        <div className="modal-backdrop">
          <section
            className="recovery-modal stack"
            role="dialog"
            aria-label="处理当前任务"
          >
            <header>
              <h2>
                {recovery.kind === "grant"
                  ? "追加预算"
                  : recovery.kind === "review"
                    ? "人工审核"
                    : "回复并恢复"}
              </h2>
              <button onClick={() => setRecovery(null)} disabled={busy}>
                ×
              </button>
            </header>
            <p>{recovery.snapshot.recovery?.issue?.summary}</p>
            <p>{recovery.snapshot.recovery?.issue?.next_action}</p>
            {recovery.kind === "review" &&
              recovery.snapshot.stage_index === viewIndex &&
              changes && (
                <section>
                  <h3>阶段产物与变更</h3>
                  <Files changes={changes} open={openFile} />
                </section>
              )}
            <details>
              <summary>依据与条件</summary>
              <pre>
                {pretty(
                  recovery.snapshot.recovery?.issue ?? recovery.snapshot.stages,
                )}
              </pre>
            </details>
            {recovery.kind === "grant" && (
              <div className="grant-grid">
                {Object.entries(grants)
                  .filter(
                    ([k]) =>
                      recovery.snapshot.recovery?.issue?.task_id ||
                      (!k.startsWith("sub_") && k !== "task_max_attempts"),
                  )
                  .map(([key, title]) => (
                    <label key={key}>
                      {title}
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={grant[key] ?? 0}
                        onChange={(e) =>
                          setGrant({ ...grant, [key]: Number(e.target.value) })
                        }
                      />
                    </label>
                  ))}
              </div>
            )}
            <label>
              处理说明
              <textarea
                aria-label="处理说明"
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
              />
            </label>
            {error && <div className="turn-error">{error}</div>}
            <footer>
              <button disabled={busy} onClick={() => setRecovery(null)}>
                取消
              </button>
              {recovery.kind === "review" && (
                <button disabled={busy} onClick={() => void recover(false)}>
                  退回修复
                </button>
              )}
              <button
                className="primary"
                disabled={busy}
                onClick={() => void recover()}
              >
                {recovery.kind === "review" ? "审核通过并恢复" : "确认并恢复"}
              </button>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}
