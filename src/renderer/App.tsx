/** Project Global home with independently scoped Super/Sub conversation pages. */
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import type {
  Action,
  AgentSnapshot,
  Connection,
  EventPage,
  EventRow,
  GlobalState,
  Inbox,
  InboxMessage,
  PageTarget,
  ProjectSettings,
  Reply,
  Request,
  TaskPage,
} from "../shared/types";
import { appendPage, grouped, type Transcript } from "./events";

const empty = (): Transcript => ({ rows: [], notice: "" });
const names: Record<string, string> = {
  ready: "就绪",
  idle: "空闲",
  running: "执行中",
  queued: "排队中",
  preparing: "准备工作区",
  starting: "启动中",
  waiting_human: "需要你处理",
  needs_attention: "交由 Super 处理",
  pausing: "正在暂停",
  paused: "已暂停",
  stopping: "正在结束",
  stopped: "执行已结束",
  completed: "执行完成",
  succeeded: "成功",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
  verified: "校验通过",
  validating: "校验中",
  delivered: "已处理",
  closed: "已关闭",
};
const label = (s?: string) => (s ? names[s] || s : "未知");
const pretty = (x: unknown) =>
  typeof x === "string" ? x : JSON.stringify(x, null, 2);
const strip = (s: string) => s.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
async function unwrap<T>(p: Promise<Reply<T>>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        skipHtml
        components={{
          img: () => null,
          a: ({ children }) => <span className="link-text">{children}</span>,
        }}
      >
        {strip(text)}
      </ReactMarkdown>
    </div>
  );
}
function Events({ rows }: { rows: EventRow[] }) {
  return (
    <>
      {grouped(rows).map((row) => {
        const message =
          row.kind === "message" &&
          !["tool", "tool_call", "system", "user"].includes(
            row.message_role || "",
          );
        return message ? (
          <article className="assistant-message" key={row.id}>
            <div className="sender">
              {row.source === "model" || row.source === "backend"
                ? "Agent"
                : row.source}
            </div>
            <Markdown text={row.content ?? row.text} />
            {row.truncated && <small>此条消息已截断</small>}
          </article>
        ) : (
          <details className="activity" key={row.id}>
            <summary>
              {row.source} · {row.kind}
              <span>{strip(row.text).slice(0, 100)}</span>
            </summary>
            <pre>{strip(row.content ?? row.text)}</pre>
          </details>
        );
      })}
    </>
  );
}
function ErrorBanner({ error, clear }: { error: string; clear: () => void }) {
  return error ? (
    <div className="error-banner" role="alert">
      <span>{error}</span>
      <button onClick={clear} aria-label="关闭错误提示">
        ×
      </button>
    </div>
  ) : null;
}
function Composer({
  value,
  setValue,
  send,
  disabled,
  placeholder,
  busy,
  children,
}: {
  value: string;
  setValue: (s: string) => void;
  send: () => void;
  disabled: boolean;
  placeholder: string;
  busy?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="composer">
      <textarea
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (!disabled && !busy && value.trim()) send();
          }
        }}
      />
      <div className="composer-footer">
        <div>{children}</div>
        <button
          className="send"
          disabled={disabled || busy || !value.trim()}
          onClick={send}
          aria-label="发送消息"
        >
          ↑
        </button>
      </div>
    </div>
  );
}
interface PageCache {
  draft: string;
  scroll: number;
  activity: Transcript;
  system: Transcript;
  streamId?: string;
  mode: "guidance" | "command";
}

export function App() {
  const [connection, setConnection] = useState<Connection | null>(null),
    [settings, setSettings] = useState<ProjectSettings>({
      python: "",
      source: "",
      project: "",
      backend: "",
      config: "",
      toolPath: "",
    });
  const [setup, setSetup] = useState(false),
    [launching, setLaunching] = useState(false),
    [closing, setClosing] = useState(false),
    [launchLog, setLaunchLog] = useState("");
  const [error, setError] = useState(""),
    [global, setGlobal] = useState<GlobalState | null>(null),
    [tasks, setTasks] = useState<TaskPage | null>(null),
    [pageAfter, setPageAfter] = useState(""),
    [pageBefore, setPageBefore] = useState("");
  const [selected, setSelected] = useState<PageTarget>({}),
    [children, setChildren] = useState<AgentSnapshot[]>([]);
  const [turns, setTurns] = useState<InboxMessage[]>([]),
    [globalEvents, setGlobalEvents] = useState<Transcript>(empty),
    [draft, setDraft] = useState(""),
    [sending, setSending] = useState(false),
    [globalOnline, setGlobalOnline] = useState(false);
  const submission = useRef<{ text: string; id: string } | null>(null),
    globalTranscript = useRef<Transcript>(empty()),
    caches = useRef(new Map<string, PageCache>());
  const viewport = useRef<HTMLDivElement>(null),
    globalScroll = useRef(0),
    follow = useRef(true);
  const taskPageRef = useRef({ after: "", before: "" });
  taskPageRef.current = { after: pageAfter, before: pageBefore };
  const request = <T,>(r: Omit<Request, "connectionId">) =>
    unwrap(window.desktop.request<T>({ ...r, connectionId: connection!.id }));
  async function launch(value: ProjectSettings) {
    setLaunching(true);
    setError("");
    setLaunchLog("");
    try {
      const c = await unwrap(window.desktop.launch(value));
      setConnection(c);
      setSetup(false);
      setSelected({});
      setGlobal(null);
      setTurns([]);
      setTasks(null);
      setPageAfter("");
      setPageBefore("");
      globalTranscript.current = empty();
      setGlobalEvents(empty());
      caches.current.clear();
    } catch (e) {
      setError((e as Error).message);
      setSetup(true);
    } finally {
      setLaunching(false);
    }
  }
  useEffect(() => {
    void unwrap(window.desktop.preferences())
      .then((p) => {
        const value = p.project ?? p.defaults;
        setSettings(value);
        if (p.project) void launch(value);
        else setSetup(true);
      })
      .catch((e) => {
        setError(e.message);
        setSetup(true);
      });
  }, []);
  useEffect(() => {
    if (!launching) return;
    const timer = setInterval(() => {
      void unwrap(window.desktop.launchLog())
        .then((r) => setLaunchLog(strip(r.text)))
        .catch((e) => setError(e.message));
    }, 700);
    return () => clearInterval(timer);
  }, [launching]);
  useEffect(() => {
    if (!connection) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const state = await request<GlobalState>({ action: "global" });
        if (disposed) return;
        setGlobal(state);
        setGlobalOnline(true);
        setTurns((old) => {
          const byId = new Map(old.map((m) => [m.id, m]));
          state.inbox.messages.forEach((m) => byId.set(m.id, m));
          return [...byId.values()]
            .sort((a, b) => a.id.localeCompare(b.id))
            .slice(-100);
        });
        const requestedPage = taskPageRef.current;
        const page = await request<TaskPage>({
          action: "tasks",
          ...requestedPage,
        });
        if (disposed) return;
        if (
          requestedPage.after === taskPageRef.current.after &&
          requestedPage.before === taskPageRef.current.before
        )
          setTasks(page);
        for (let i = 0; i < 4; i++) {
          const tr = globalTranscript.current;
          const ev = await request<EventPage>({
            action: "events",
            channel: "activity",
            after: tr.cursor ?? 0,
            generation: tr.generation,
          });
          if (disposed) return;
          globalTranscript.current = appendPage(tr, ev);
          if (!ev.has_more) break;
        }
        setGlobalEvents(globalTranscript.current);
      } catch (e) {
        if (!disposed) {
          setGlobalOnline(false);
          setError((e as Error).message);
        }
      } finally {
        if (!disposed) timer = setTimeout(poll, 1300);
      }
    }
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [connection]);
  useEffect(() => {
    if (!selected.taskId && viewport.current && follow.current)
      viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [turns, globalEvents, selected.taskId]);
  function navigate(target: PageTarget) {
    if (target.taskId !== selected.taskId) setChildren([]);
    if (!selected.taskId && viewport.current)
      globalScroll.current = viewport.current.scrollTop;
    setSelected(target);
    if (!target.taskId)
      setTimeout(() => {
        if (viewport.current) viewport.current.scrollTop = globalScroll.current;
      }, 0);
  }
  async function sendGlobal() {
    if (!draft.trim() || !connection) return;
    setSending(true);
    setError("");
    if (!submission.current || submission.current.text !== draft)
      submission.current = { text: draft, id: crypto.randomUUID() };
    const item = submission.current;
    try {
      const accepted = await request<InboxMessage>({
        action: "send",
        text: item.text,
        submissionId: item.id,
      });
      setTurns((old) => [...old.filter((m) => m.id !== accepted.id), accepted]);
      setDraft("");
      submission.current = null;
      follow.current = true;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }
  async function interrupt() {
    try {
      await request({
        action: "interrupt",
        operationId: global!.inbox.active_operation!,
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function closeProject() {
    if (!connection) return;
    if (
      !window.confirm(
        "关闭当前 Global 并安全收尾？运行中的托管 Super/Sub 将按宿主规则处理。",
      )
    )
      return;
    setClosing(true);
    try {
      await unwrap(window.desktop.stop(connection.id));
      setConnection(null);
      setGlobalOnline(false);
      setGlobal(null);
      setTasks(null);
      setSelected({});
      setSetup(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setClosing(false);
    }
  }
  async function choose(field: keyof ProjectSettings) {
    try {
      const v = await unwrap(
        window.desktop.choose(
          ["python", "config"].includes(field) ? "file" : "directory",
        ),
      );
      if (v) setSettings((s) => ({ ...s, [field]: v }));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function older() {
    try {
      const p = await request<Inbox>({
        action: "messages",
        before: turns[0]?.id,
      });
      setTurns((old) =>
        [...p.messages, ...old]
          .filter((m, i, a) => a.findIndex((x) => x.id === m.id) === i)
          .slice(-100),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const selectedKey = [selected.taskId, selected.clientId, selected.workerId]
    .filter(Boolean)
    .join("/");
  return (
    <div className="desktop-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-icon">UC</span>
          <strong>DeskTop</strong>
          <span className="version">Global</span>
        </div>
        <div
          className="project-label"
          title={connection?.project || settings.project}
        >
          {(connection?.project || settings.project)
            .split("/")
            .filter(Boolean)
            .at(-1) || "选择项目"}
          <span>
            {launching
              ? "正在启动 Global…"
              : globalOnline
                ? "● 已就绪"
                : "○ 未连接"}
          </span>
        </div>
        <button
          className={"global-nav " + (!selected.taskId ? "selected" : "")}
          onClick={() => navigate({})}
        >
          <span>✦</span> Global <small>总入口</small>
        </button>
        <div className="sidebar-heading">
          SUPER 任务 <span>{global?.counts.active ?? 0} 进行中</span>
        </div>
        <div className="task-navigation">
          {tasks?.agents.map((t) => (
            <div key={t.task_id}>
              <button
                className={
                  "task-item " +
                  (selected.taskId === t.task_id && !selected.workerId
                    ? "selected"
                    : "")
                }
                onClick={() => navigate({ taskId: t.task_id })}
              >
                <i data-state={t.status} />
                <div>
                  <strong>{t.task_name || t.dut_name || t.task_id}</strong>
                  <small>
                    {label(t.status)} · {t.workflow?.split(":").at(-1)}
                  </small>
                </div>
              </button>
              {selected.taskId === t.task_id &&
                children.map((c) => (
                  <button
                    className={
                      "sub-item " +
                      (selected.workerId === c.worker_id &&
                      selected.clientId === c.client_id
                        ? "selected"
                        : "")
                    }
                    key={c.client_id + "/" + c.worker_id}
                    onClick={() =>
                      navigate({
                        taskId: t.task_id,
                        workerId: c.worker_id,
                        clientId: c.client_id,
                      })
                    }
                  >
                    <span>↳</span>
                    <div>
                      {c.display_name || c.worker_id}
                      <small>
                        {label(c.status)}
                        {c.historical ? " · 历史" : ""}
                      </small>
                    </div>
                  </button>
                ))}
            </div>
          ))}
          {!tasks?.agents.length && (
            <p className="sidebar-empty">
              向 Global 描述验证需求。
              <br />
              启动的 Super 会出现在这里。
            </p>
          )}
          {(tasks?.has_more ||
            tasks?.has_previous ||
            pageAfter ||
            pageBefore) && (
            <div className="paging">
              <button
                onClick={() => {
                  setPageAfter("");
                  setPageBefore("");
                }}
              >
                首页
              </button>
              <button
                disabled={!tasks?.has_previous}
                onClick={() => {
                  setPageAfter("");
                  setPageBefore(tasks!.first);
                }}
              >
                上一页
              </button>
              <button
                disabled={!tasks?.has_more}
                onClick={() => {
                  setPageBefore("");
                  setPageAfter(tasks!.cursor);
                }}
              >
                下一页
              </button>
            </div>
          )}
        </div>
        <div className="sidebar-bottom">
          {(global?.counts.waiting_human ?? 0) > 0 && (
            <p className="attention-count">
              {global!.counts.waiting_human} 个任务需要处理
            </p>
          )}
          <button onClick={() => setSetup(true)}>⚙ 项目设置</button>
          {connection && (
            <button disabled={closing} onClick={() => void closeProject()}>
              {closing ? "正在安全收尾…" : "关闭项目"}
            </button>
          )}
        </div>
      </aside>
      <main className="main-surface">
        <ErrorBanner error={error} clear={() => setError("")} />
        {selected.taskId && connection ? (
          <AgentPage
            key={selectedKey}
            connection={connection}
            target={selected}
            cache={caches.current}
            navigate={navigate}
            setChildren={setChildren}
          />
        ) : (
          <>
            <header className="page-header">
              <div>
                <strong>Global</strong>
                <span>{global?.backend || "项目的常驻 Agent"}</span>
              </div>
              <span className="subtle">
                {global?.inbox.pending
                  ? `${global.inbox.pending} 条请求处理中`
                  : "描述目标 · 交给 Global 协调"}
              </span>
            </header>
            <div
              className="conversation"
              ref={viewport}
              onScroll={() => {
                const el = viewport.current!;
                follow.current =
                  el.scrollHeight - el.scrollTop - el.clientHeight < 100;
              }}
            >
              {!turns.length ? (
                <div className="global-welcome">
                  <div className="welcome-star">✦</div>
                  <h1>今天要验证什么？</h1>
                  <p>
                    告诉 Global 你的目标。它会选择工作流、启动 Super，
                    <br />
                    并在这里向你汇报结果。
                  </p>
                  <div className="suggestions">
                    <button
                      onClick={() =>
                        setDraft("对 examples/Adder 做 ToffeeUT 验证")
                      }
                    >
                      验证一个 DUT <span>↗</span>
                    </button>
                    <button
                      onClick={() =>
                        setDraft("查看当前项目有哪些可用 DUT 和工作流")
                      }
                    >
                      查看项目与工作流 <span>↗</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="message-column">
                  <button className="history-note" onClick={() => void older()}>
                    读取较早的恢复记录 · 完整历史取决于后端保存范围
                  </button>
                  {turns.map((m) => {
                    const live = globalEvents.rows.filter(
                      (e) =>
                        e.operation_id === m.operation_id &&
                        m.operation_id &&
                        !["user", "system"].includes(e.message_role || "") &&
                        e.source !== "user" &&
                        e.kind !== "input",
                    );
                    return (
                      <section className="turn" key={m.id}>
                        <article
                          className={
                            m.event_id ? "notification" : "user-message"
                          }
                        >
                          <div className="sender">
                            {m.event_id ? "任务通知" : "你"}
                            <small>{label(m.state)}</small>
                          </div>
                          <Markdown text={m.text || "此条历史只保留投递记录"} />
                        </article>
                        {live.length ? (
                          <Events rows={live} />
                        ) : m.assistant_reply ? (
                          <article className="assistant-message">
                            <div className="sender">Global</div>
                            <Markdown text={m.assistant_reply} />
                            {m.reply_truncated && (
                              <small>
                                恢复记录已截断；完整可用输出见项目日志。
                              </small>
                            )}
                          </article>
                        ) : m.state === "running" ? (
                          <p className="thinking">Global 正在处理…</p>
                        ) : null}
                        {!!m.error && (
                          <div className="turn-error">{pretty(m.error)}</div>
                        )}
                      </section>
                    );
                  })}
                  {globalEvents.notice && (
                    <p className="history-note">{globalEvents.notice}</p>
                  )}
                </div>
              )}
            </div>
            <div className="composer-wrap">
              <Composer
                value={draft}
                setValue={setDraft}
                send={() => void sendGlobal()}
                disabled={!globalOnline || launching}
                busy={sending}
                placeholder="向 Global 描述验证需求…"
              >
                <span className="composer-role">✦ Global</span>
                {global?.inbox.active_operation && (
                  <button
                    className="text-button"
                    onClick={() => void interrupt()}
                  >
                    停止本轮回复
                  </button>
                )}
              </Composer>
              <p className="composer-hint">
                Enter 发送 · Shift+Enter 换行 · Super 在后台独立执行
              </p>
            </div>
          </>
        )}
      </main>
      {setup && (
        <div className="modal-backdrop">
          <section
            className="settings-modal"
            role="dialog"
            aria-label="项目设置"
          >
            <header>
              <div>
                <h2>{connection ? "项目设置" : "打开项目，进入 Global"}</h2>
                <p>配置一次，下次启动会自动打开此项目。</p>
              </div>
              {connection && (
                <button onClick={() => setSetup(false)} aria-label="关闭设置">
                  ×
                </button>
              )}
            </header>
            {(
              [
                ["project", "项目目录"],
                ["python", "Python 可执行文件"],
                ["source", "UCAgent 源码根目录"],
                ["config", "配置文件（可选）"],
              ] as const
            ).map(([key, title]) => (
              <label key={key}>
                {title}
                <div className="path-input">
                  <input
                    aria-label={title}
                    value={settings[key]}
                    disabled={launching || !!connection}
                    onChange={(e) =>
                      setSettings({ ...settings, [key]: e.target.value })
                    }
                  />
                  <button
                    disabled={launching || !!connection}
                    onClick={() => void choose(key)}
                  >
                    选择
                  </button>
                </div>
              </label>
            ))}
            <label>
              模型后端（留空使用 UCAgent 配置）
              <input
                value={settings.backend}
                disabled={launching || !!connection}
                onChange={(e) =>
                  setSettings({ ...settings, backend: e.target.value })
                }
                placeholder="例如 opencode"
              />
            </label>
            <label>
              工具目录（可选，多个目录用冒号分隔）
              <input
                value={settings.toolPath}
                disabled={launching || !!connection}
                onChange={(e) =>
                  setSettings({ ...settings, toolPath: e.target.value })
                }
                placeholder="例如 /home/user/.opencode/bin"
              />
            </label>
            <p className="subtle">
              使用现有 UCAgent
              模型和工具环境。源码目录可在已安装包时留空；项目目录对应 TUI 的
              Global 项目。
            </p>
            {error && <div className="turn-error">{error}</div>}
            {launchLog && (
              <details open={launching}>
                <summary>Global 启动日志</summary>
                <pre className="launch-log">{launchLog}</pre>
              </details>
            )}
            <footer>
              {connection ? (
                <button onClick={() => setSetup(false)}>完成</button>
              ) : (
                <button
                  className="primary"
                  disabled={launching || !settings.project || !settings.python}
                  onClick={() => void launch(settings)}
                >
                  {launching ? "正在启动 Global…" : "打开 Global"}
                </button>
              )}
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}

const grants: Record<string, string> = {
  planning_revisions: "规划修订次数",
  supervisor_backend_turns: "Super 回合",
  supervisor_model_rounds: "Super 模型调用",
  supervisor_tool_calls: "Super 工具调用",
  supervisor_timeout_seconds: "Super 每回合秒数",
  worker_backend_turns: "Sub 回合",
  worker_model_rounds: "Sub 模型调用",
  worker_tool_calls: "Sub 工具调用",
  worker_timeout_seconds: "Sub 执行秒数",
  task_max_attempts: "Sub 尝试次数",
};
function AgentPage({
  connection,
  target,
  cache,
  navigate,
  setChildren,
}: {
  connection: Connection;
  target: PageTarget;
  cache: Map<string, PageCache>;
  navigate: (t: PageTarget) => void;
  setChildren: (a: AgentSnapshot[]) => void;
}) {
  const cacheKey = [target.taskId, target.clientId, target.workerId].join("/");
  const saved = cache.get(cacheKey);
  const [snapshot, setSnapshot] = useState<AgentSnapshot | null>(null),
    [events, setEvents] = useState<Transcript>(saved?.activity ?? empty()),
    [system, setSystem] = useState<Transcript>(saved?.system ?? empty()),
    [draft, setDraft] = useState(saved?.draft ?? ""),
    [mode, setMode] = useState<"guidance" | "command">(
      saved?.mode ?? "guidance",
    );
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [online, setOnline] = useState(false),
    [detail, setDetail] = useState<"" | "mission" | "files" | "console">("");
  const [logs, setLogs] = useState<any>(null),
    [operations, setOperations] = useState<any[]>([]),
    [files, setFiles] = useState<any[]>([]),
    [directory, setDirectory] = useState(""),
    [file, setFile] = useState<{ path: string; content: string } | null>(null);
  const [recovery, setRecovery] = useState<{
      kind: string;
      snapshot: AgentSnapshot;
    } | null>(null),
    [resolution, setResolution] = useState(""),
    [grant, setGrant] = useState<Record<string, number>>({});
  const refs = useRef({
    activity: saved?.activity ?? empty(),
    system: saved?.system ?? empty(),
    streamId: saved?.streamId,
    draft,
    mode,
    scroll: saved?.scroll ?? 0,
  });
  refs.current.draft = draft;
  refs.current.mode = mode;
  const viewport = useRef<HTMLDivElement>(null),
    follow = useRef(!saved),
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
  const workers = useRef({ after: "", before: "" });
  useEffect(() => {
    live.current = true;
    let disposed = false,
      running = false;
    let timer: ReturnType<typeof setTimeout>;
    let logIdentity = "";
    async function poll() {
      if (disposed || running) return;
      running = true;
      try {
        const next = await call<AgentSnapshot>({
          action: "snapshot",
          ...workers.current,
        });
        if (disposed) return;
        const streamId =
          next.stream_id ??
          `${next.client_id}/${next.worker_id ?? ""}/${next.attempt ?? ""}`;
        if (refs.current.streamId && refs.current.streamId !== streamId) {
          refs.current.activity = empty();
          refs.current.system = empty();
          opIds.current.clear();
          setOperations([]);
          setRecovery(null);
          setLogs(null);
          setFile(null);
          setFiles([]);
          readEpoch.current++;
          setNotice("任务已进入新的执行，当前显示该次执行的内容。");
        }
        refs.current.streamId = streamId;
        snapRef.current = next;
        setSnapshot(next);
        setOnline(true);
        if (!target.workerId) setChildren(next.children);
        for (const channel of ["activity", "system"] as const) {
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
                notice: page.message || "此执行没有结构化历史输出",
              };
              break;
            }
            refs.current[channel] = appendPage(tr, page);
            if (!page.has_more) break;
          }
        }
        setEvents(refs.current.activity);
        setSystem(refs.current.system);
        const logKey = `${next.client_id}/${next.attempt}/${next.readonly}`;
        if (next.readonly && logIdentity !== logKey) {
          const data = await call({ action: "logs", clientId: next.client_id });
          if (disposed) return;
          setLogs(data);
          logIdentity = logKey;
        }
        if (!next.readonly) {
          const results = [];
          for (const id of [...opIds.current].slice(-10)) {
            try {
              results.push(
                await call({
                  action: "operation",
                  operationId: id,
                  clientId: next.client_id,
                }),
              );
            } catch (e) {
              if (/HTTP 404/.test((e as Error).message)) {
                opIds.current.delete(id);
                setNotice("较早操作已离开后端保留范围。");
              } else throw e;
            }
            if (disposed) return;
          }
          setOperations(results);
        }
      } catch (e) {
        if (!disposed) {
          setOnline(false);
          setError((e as Error).message);
        }
      } finally {
        running = false;
        if (!disposed) timer = setTimeout(poll, 1500);
      }
    }
    refresh.current = () => {
      clearTimeout(timer);
      void poll();
    };
    void poll();
    if (viewport.current) viewport.current.scrollTop = refs.current.scroll;
    return () => {
      disposed = true;
      live.current = false;
      clearTimeout(timer);
      cache.delete(cacheKey);
      cache.set(cacheKey, { ...refs.current });
      while (cache.size > 6) cache.delete(cache.keys().next().value!);
    };
  }, []);
  useEffect(() => {
    if (viewport.current && follow.current)
      viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [events.rows, logs]);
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
        body: {
          ...fields,
          expected_client_id: current.client_id,
          control_id: crypto.randomUUID(),
          ...(target.workerId ? { worker_id: target.workerId } : {}),
        },
      });
      if (!live.current) return false;
      if (result.accepted === false) throw new Error(pretty(result));
      const op = result.operation_id;
      if (op) {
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
      setDraft("");
      follow.current = true;
    }
  }
  async function openRecovery(kind: string) {
    setBusy(true);
    setError("");
    try {
      const fresh = await call<AgentSnapshot>({ action: "snapshot" });
      if (!live.current) return;
      snapRef.current = fresh;
      setSnapshot(fresh);
      if (fresh.readonly)
        throw new Error("当前执行已结束，请从 Global 继续任务");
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
    try {
      const r = await call<{ path: string; content: string }>({
        action: "file",
        path: f.path,
      });
      if (live.current && epoch === readEpoch.current) setFile(r);
    } catch (e) {
      if (live.current) setError((e as Error).message);
    }
  }
  const s = snapshot,
    sub = !!target.workerId,
    issue = s?.recovery?.issue,
    canAct = online && !busy && !s?.readonly;
  const stages = s?.mission?.stages ?? s?.stages ?? [];
  return (
    <div className="agent-page">
      <header className="page-header">
        <div>
          <button
            className="text-button"
            onClick={() => navigate(sub ? { taskId: target.taskId } : {})}
          >
            ← {sub ? "Super" : "Global"}
          </button>
          <strong>
            {sub
              ? s?.display_name || target.workerId
              : s?.task_name || s?.dut_name || target.taskId}
          </strong>
          <span>
            {sub ? "Sub" : "Super"} · {label(s?.status)}
          </span>
        </div>
        <div className="header-actions">
          <button
            aria-pressed={detail === "mission"}
            onClick={() => setDetail(detail === "mission" ? "" : "mission")}
          >
            任务详情
          </button>
          <button
            aria-pressed={detail === "console"}
            onClick={() => setDetail(detail === "console" ? "" : "console")}
          >
            Console
          </button>
          {!sub && <button onClick={() => void browse("")}>文件</button>}
        </div>
      </header>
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
              {label(s?.status)} · {issue.kind}
            </strong>
            <p>{issue.summary}</p>
            <small>{issue.next_action}</small>
          </div>
          <div>
            {(s?.recovery?.actions ?? []).map((a) => (
              <button
                key={a}
                disabled={!canAct}
                onClick={() => void openRecovery(a)}
              >
                {(
                  {
                    resume: "恢复执行",
                    reply: "回复并继续",
                    grant: "追加预算",
                    review: "人工审核",
                  } as Record<string, string>
                )[a] || a}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="agent-body">
        <div className="agent-main">
          <div
            className="conversation"
            ref={viewport}
            onScroll={() => {
              const el = viewport.current!;
              refs.current.scroll = el.scrollTop;
              follow.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 100;
            }}
          >
            <div className="message-column">
              {!events.rows.length && !logs && (
                <div className="page-empty">
                  <h2>
                    {s?.preparation_progress ||
                      (!s ? "正在打开 Agent…" : "等待此 Agent 的消息")}
                  </h2>
                  <p>
                    {sub
                      ? "这里仅显示该 Sub 的输出。"
                      : "这个 Super 独立执行任务；返回 Global 不会停止它。"}
                  </p>
                </div>
              )}
              {events.notice && <p className="history-note">{events.notice}</p>}
              <Events rows={events.rows} />
              {logs && (
                <section className="saved-logs">
                  <h3>保存的文本日志</h3>
                  <p className="subtle">
                    执行已结束，以下为后端保留的文本，不是结构化对话回放。
                  </p>
                  {Object.entries(logs).map(([name, data]) => (
                    <details key={name} open={name === "messages"}>
                      <summary>{name}</summary>
                      <pre>
                        {strip(
                          typeof (data as any)?.text === "string"
                            ? (data as any).text
                            : pretty(data),
                        )}
                      </pre>
                      {(data as any)?.truncated && (
                        <p className="history-note">这里只展示日志尾部。</p>
                      )}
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
          <div className="composer-wrap">
            {!sub && (
              <div className="task-controls">
                <button
                  disabled={!canAct}
                  onClick={() => void act({ action: "pause" })}
                >
                  暂停
                </button>
                <button
                  disabled={!online || busy}
                  onClick={() => void act({ action: "continue" })}
                >
                  继续任务
                </button>
                <button
                  disabled={
                    !online ||
                    busy ||
                    ["stopped", "failed"].includes(s?.process_status || "")
                  }
                  onClick={() => {
                    if (
                      window.confirm(
                        "结束该 Super 及其 Subs 的本次执行？文件和历史会保留。",
                      )
                    )
                      void act({ action: "cancel" });
                  }}
                >
                  结束执行
                </button>
                {s?.stages?.some(
                  (x) => x.index === s.stage_index && x.needs_human_check,
                ) &&
                  !issue && (
                    <button
                      disabled={!canAct}
                      onClick={() => void openRecovery("review")}
                    >
                      人工审核
                    </button>
                  )}
                <span className="spacer" />
                <select
                  aria-label="输入类型"
                  value={mode}
                  onChange={(e) => setMode(e.target.value as typeof mode)}
                >
                  <option value="guidance">补充指导</option>
                  <option value="command">Console 命令</option>
                </select>
              </div>
            )}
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
                    : "向当前 Super 补充指导…"
              }
            >
              <span className="composer-role">
                {sub
                  ? "↳ 指导交给父 Super"
                  : mode === "command"
                    ? "> Console"
                    : "◈ Super"}
              </span>
            </Composer>
            <p className="composer-hint">
              {notice ||
                (s?.readonly
                  ? "此执行为只读；继续任务后可再次交互。"
                  : "指导在安全规划边界交付；不会自动恢复已暂停的任务。")}
            </p>
          </div>
        </div>
        {detail && (
          <aside className="detail-panel">
            <header>
              <strong>
                {detail === "mission"
                  ? "Mission & Subs"
                  : detail === "files"
                    ? "工作区文件"
                    : "Console 输出"}
              </strong>
              <button onClick={() => setDetail("")} aria-label="关闭详情">
                ×
              </button>
            </header>
            {detail === "mission" ? (
              <>
                <h3>{s?.mission?.mission_name || s?.dut_name}</h3>
                {stages.map((stage, i) => (
                  <details
                    className="stage"
                    key={stage.index ?? i}
                    open={stage.index === s?.stage_index}
                  >
                    <summary>
                      {stage.is_completed
                        ? "✓"
                        : stage.index === s?.stage_index
                          ? "●"
                          : "○"}{" "}
                      {stage.title || stage.name}
                    </summary>
                    <pre>{pretty(stage)}</pre>
                  </details>
                ))}
                {!sub && (
                  <>
                    <h3>Sub Agents</h3>
                    {s?.children.map((child) => (
                      <button
                        className="worker-row"
                        key={child.client_id + child.worker_id}
                        onClick={() =>
                          navigate({
                            taskId: target.taskId,
                            workerId: child.worker_id,
                            clientId: child.client_id,
                          })
                        }
                      >
                        {child.display_name || child.worker_id}
                        <small>
                          {label(child.status)}
                          {child.historical ? " · 历史" : ""}
                        </small>
                      </button>
                    ))}
                    <div className="paging">
                      <button
                        disabled={!s?.workers_has_previous}
                        onClick={() => {
                          workers.current = {
                            after: "",
                            before: s!.worker_first!,
                          };
                          refresh.current();
                        }}
                      >
                        上一页
                      </button>
                      <button
                        disabled={!s?.workers_has_more}
                        onClick={() => {
                          workers.current = {
                            after: s!.worker_next!,
                            before: "",
                          };
                          refresh.current();
                        }}
                      >
                        下一页
                      </button>
                    </div>
                  </>
                )}
                {s?.statistics && (
                  <details>
                    <summary>运行统计</summary>
                    <pre>{pretty(s.statistics)}</pre>
                  </details>
                )}
                {s?.warnings?.length ? (
                  <details>
                    <summary>警告</summary>
                    <pre>{pretty(s.warnings)}</pre>
                  </details>
                ) : null}
              </>
            ) : detail === "files" ? (
              <>
                <div className="file-path">
                  <button
                    onClick={() =>
                      void browse(directory.split("/").slice(0, -1).join("/"))
                    }
                  >
                    ↑
                  </button>
                  <span>{directory || "/"}</span>
                </div>
                {files.map((f) => (
                  <button
                    className="file-row"
                    key={f.path}
                    onClick={() => void read(f)}
                  >
                    {f.is_dir ? "▸" : "·"} {f.name}
                  </button>
                ))}
                {file && (
                  <section className="file-preview">
                    <h4>{file.path}</h4>
                    <pre>{file.content}</pre>
                  </section>
                )}
              </>
            ) : (
              <>
                <p className="history-note">{system.notice}</p>
                <pre className="console-text">
                  {strip(system.rows.map((r) => r.text).join(""))}
                </pre>
              </>
            )}
          </aside>
        )}
      </div>
      {recovery && (
        <div className="modal-backdrop">
          <section
            className="recovery-modal"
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
                      (!k.startsWith("worker_") && k !== "task_max_attempts"),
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
    </div>
  );
}
