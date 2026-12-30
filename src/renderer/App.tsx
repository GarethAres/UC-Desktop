import {
  Frame,
  Icon,
  NewTask,
  Section,
  Status,
  TaskCard,
  recoveryLabel,
  targetOf,
  title,
  usePanels,
  useProject,
} from "./Workbench";
import { useEffect, useRef, useState } from "react";
import type {
  AgentSnapshot,
  Connection,
  Counts,
  EventPage,
  GlobalState,
  Inbox,
  InboxMessage,
  PageTarget,
  ProjectSettings,
  Request,
  TaskPage,
} from "../shared/types";
import { appendPage, type Transcript } from "./events";
import { refreshTasks } from "./taskTree";
import {
  empty,
  label,
  pretty,
  strip,
  unwrap,
  Markdown,
  Events,
  ErrorBanner,
  Composer,
} from "./conversation";
import { AgentPage, streamKey, type PageCache } from "./AgentPage";

export function App() {
  const preview = location.protocol !== "file:";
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
    [counts, setCounts] = useState<Counts>(),
    [latest, setLatest] = useState<Inbox>(),
    [olderPage, setOlderPage] = useState<Inbox>(),
    [tasks, setTasks] = useState<TaskPage | null>(null),
    [pageAfter, setPageAfter] = useState(""),
    [pageBefore, setPageBefore] = useState("");
  const [selected, setSelected] = useState<PageTarget>({}),
    [children, setChildren] = useState<AgentSnapshot[]>([]);
  const history = olderPage ?? latest,
    turns = history?.messages;
  const [globalEvents, setGlobalEvents] = useState<Transcript>(empty),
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
  const active = useRef<string | undefined>(undefined);
  const request = <T,>(r: Omit<Request, "connectionId">) =>
    unwrap(window.desktop.request<T>({ ...r, connectionId: connection!.id }));
  async function launch(value: ProjectSettings) {
    setLaunching(true);
    setError("");
    setLaunchLog("");
    try {
      const c = await unwrap(window.desktop.launch(value));
      active.current = c.id;
      setDraft("");
      setSending(false);
      submission.current = null;
      setChildren([]);
      setCounts(undefined);
      setOlderPage(undefined);
      globalScroll.current = 0;
      follow.current = true;
      setConnection(c);
      setInboxOpen(false);
      setCreating(null);
      setSetup(false);
      setSelected({});
      setGlobal(null);
      setLatest(undefined);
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
    let last: TaskPage | undefined;
    let location = "";
    async function poll() {
      try {
        const selection = taskPageRef.current;
        const key = JSON.stringify(selection);
        const [state, stats, inbox, page] = await Promise.all([
          request<GlobalState>({ action: "global" }),
          request<Counts>({ action: "counts" }),
          request<Inbox>({ action: "messages" }),
          refreshTasks(request, selection, key === location ? last : undefined),
        ]);
        if (disposed) return;
        setGlobal(state);
        setGlobalOnline(true);
        setCounts(stats);
        setLatest(inbox);
        if (key === JSON.stringify(taskPageRef.current)) {
          last = page;
          location = key;
          setTasks(page);
        }
        for (let i = 0; i < 4; i++) {
          const tr = globalTranscript.current;
          const ev = await request<EventPage>({
            action: "events",
            channel: "message",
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
    if (
      target.taskId !== selected.taskId ||
      target.clientId !== selected.clientId
    )
      setChildren([]);
    if (!selected.taskId && viewport.current)
      globalScroll.current = viewport.current.scrollTop;
    setSelected(target);
    setInboxOpen(false);
    panels.collapse();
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
      if (active.current !== connection.id) return;
      setOlderPage(undefined);
      setLatest((old) =>
        old && !old.messages.some((m) => m.id === accepted.id)
          ? { ...old, messages: [...old.messages, accepted] }
          : old,
      );
      setDraft((value) => (value === item.text ? "" : value));
      submission.current = null;
      follow.current = true;
    } catch (e) {
      if (active.current === connection.id) setError((e as Error).message);
    } finally {
      if (active.current === connection.id) setSending(false);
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
    if (!window.confirm("关闭当前 Global？Master 托管的任务可继续运行。"))
      return;
    setClosing(true);
    try {
      await unwrap(window.desktop.stop(connection.id));
      active.current = undefined;
      setDraft("");
      setLatest(undefined);
      setOlderPage(undefined);
      setGlobalEvents(empty());
      setChildren([]);
      setCounts(undefined);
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
        before: history?.first,
      });
      if (!connection || active.current !== connection.id) return;
      setOlderPage(p);
    } catch (e) {
      if (connection?.id !== active.current) return;
      setOlderPage(undefined);
      setError((e as Error).message);
    }
  }
  const selectedKey =
    streamKey(selected) + (selected.historical ? ":history" : "");

  const panels = usePanels();
  const [inboxOpen, setInboxOpen] = useState(false),
    [creating, setCreating] = useState<number | null>(null);
  const { catalog, issues, problem, issueError, refresh } = useProject(
    connection,
    request,
    inboxOpen,
    counts?.waiting_human,
  );
  const project =
    connection?.project.split("/").filter(Boolean).at(-1) || "选择项目";
  const create = (index = 0) => {
    panels.collapse();
    setCreating(index);
  };
  const showInbox = () => {
    navigate({});
    setInboxOpen(true);
  };
  const backHome = () => navigate({});
  const issueList = issues.map((t) => (
    <div key={t.task_id} className="card">
      <TaskCard t={t} navigate={navigate} />
      <div className="padded stack">
        <p>{t.recovery?.issue?.summary || "等待人工处理"}</p>
        <small>{t.recovery?.issue?.next_action}</small>
        <div className="row wrap">
          {t.orchestrated &&
            t.recovery?.actions?.map((a) => (
              <button
                key={a}
                className="btn primary"
                onClick={() =>
                  navigate({
                    ...targetOf(t),
                    openIssue: { kind: a, id: t.recovery!.issue!.id },
                  })
                }
              >
                {recoveryLabel(a)}
              </button>
            ))}
          <button className="btn" onClick={() => navigate(targetOf(t))}>
            查看任务
          </button>
        </div>
      </div>
    </div>
  ));
  const inspector = (
    <>
      <Section title="项目概览">
        <div className="metrics">
          {[
            ["活动任务", counts?.active],
            ["等待处理", counts?.waiting_human],
            ["工作流", catalog?.workflows.length],
            [
              "DUT",
              catalog &&
                String(catalog.duts.length) + (catalog.truncated ? "+" : ""),
            ],
          ].map(([k, v]) => (
            <div key={k}>
              <small>{k}</small>
              <b>{v ?? "—"}</b>
            </div>
          ))}
        </div>
      </Section>
      <Section
        title="待处理事项"
        extra={
          <button className="link compact" onClick={showInbox}>
            查看全部 <Icon name="right" size={12} />
          </button>
        }
      >
        {issueError && <p className="red">{issueError}</p>}
        {issues.slice(0, 5).map((t) => (
          <button
            key={t.task_id}
            className="file"
            onClick={() => navigate(targetOf(t))}
          >
            <span className="amber">
              <Icon name="alert" />
            </span>
            <span className="grow">
              {title(t)} · {recoveryLabel(t.recovery?.issue?.kind ?? "")}
            </span>
            <Icon name="right" size={14} />
          </button>
        ))}
        {!issues.length && !issueError && (
          <small>
            {counts?.waiting_human ? "正在同步…" : "暂无待处理事项"}
          </small>
        )}
      </Section>
      <Section
        title="项目资源"
        extra={
          <button className="link compact" onClick={refresh}>
            刷新
          </button>
        }
      >
        {problem && <p className="red">{problem}</p>}
        {catalog?.duts.map((d, i) => (
          <button
            className="file"
            key={i}
            title={d.source_workspace}
            onClick={() => create(i)}
          >
            <Icon name="chip" />
            <span className="grow">{d.dut_name}</span>
            <Icon name="plus" size={15} />
          </button>
        ))}
        {catalog?.truncated && (
          <small>仅展示部分 DUT，可在 Global 中按名称查询。</small>
        )}
        {catalog && !catalog.duts.length && <small>未发现 DUT</small>}
      </Section>
      <Section title="工作流">
        {catalog?.workflows.map((w) => (
          <details key={w.workflow}>
            <summary>{w.workflow}</summary>
            <p className="small">{w.purpose}</p>
            {w.unavailable && <p className="red">{w.unavailable}</p>}
          </details>
        ))}
      </Section>
    </>
  );
  return (
    <div id="app" className={panels.left ? "" : "no-left"}>
      <div className="shade left-shade" onClick={() => panels.setLeft(false)} />
      <aside>
        <div className="brand">
          <span className="uc-shell-brand-mark">UC</span>
          <b>
            UC<span className="green">Agent</span>
          </b>
        </div>
        <button
          className="btn project"
          title={connection?.project}
          onClick={() => setSetup(true)}
        >
          <span className="tile">
            <Icon name="folder" />
          </span>
          <b className="grow">{project}</b>
          <Icon name="down" size={14} />
        </button>
        <nav>
          <button
            className={"nav " + (!inboxOpen && !selected.taskId ? "on" : "")}
            onClick={backHome}
          >
            <Icon name="spark" />
            Global
          </button>
          <button
            disabled={!connection}
            className={"nav " + (inboxOpen ? "on" : "")}
            onClick={showInbox}
          >
            <Icon name="inbox" />
            <span className="grow">待处理</span>
            {!!counts?.waiting_human && (
              <span className="count">{counts.waiting_human}</span>
            )}
          </button>
        </nav>
        <div className="section between">
          <span>工作流任务　{counts?.active ?? 0} 活动</span>
          <button
            className="icon"
            title="新建验证任务"
            disabled={!catalog}
            onClick={() => create()}
          >
            <Icon name="plus" />
          </button>
        </div>
        <div className="tasks grow scroll">
          {tasks?.agents.map((t) => (
            <div key={t.task_id}>
              <button
                className={
                  "task-item nav task " +
                  (selected.taskId === t.task_id && !selected.subId ? "on" : "")
                }
                title={t.display_name || t.task_id}
                onClick={() => navigate(targetOf(t))}
              >
                <span className="square">
                  <Icon name={t.agent_role === "single" ? "box" : "layers"} />
                </span>
                <span className="grow">
                  <b>{title(t)}</b>
                  <small>
                    {t.agent_role === "single" ? "Single" : "Super"} ·{" "}
                    {label(t.status)}
                    {t.orchestrated === false ? " · 只读" : ""}
                  </small>
                  <small>{t.task_id}</small>
                </span>
                <Status state={t.status} />
              </button>
              {selected.taskId === t.task_id && children.length > 0 && (
                <div className="tree">
                  {children.map((c) => (
                    <button
                      key={
                        c.stream_id ||
                        [c.client_id, c.sub_id, c.sub_attempt].join("/")
                      }
                      className={
                        "sub-item nav " +
                        (c.sub_id === selected.subId &&
                        c.client_id === selected.clientId &&
                        c.sub_attempt === selected.subAttempt
                          ? "on"
                          : "")
                      }
                      title={label(c.status)}
                      onClick={() =>
                        navigate({ ...targetOf(c), taskId: t.task_id })
                      }
                    >
                      <Status state={c.status} />
                      <span className="grow">
                        {c.display_name || c.sub_id} · #{c.sub_attempt}
                        {c.historical ? " 历史" : ""}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
          {tasks && !tasks.agents.length && (
            <div className="note">
              在 Global 中描述需求，或点击 + 新建验证任务。
            </div>
          )}
          {tasks && (tasks.has_previous || tasks.has_more) && (
            <div className="row">
              <button
                disabled={!tasks.has_previous}
                onClick={() => {
                  setPageAfter("");
                  setPageBefore(tasks.first);
                }}
              >
                上一页
              </button>
              <button
                disabled={!tasks.has_more}
                onClick={() => {
                  setPageBefore("");
                  setPageAfter(tasks.cursor);
                }}
              >
                下一页
              </button>
            </div>
          )}
        </div>
        <div className="foot">
          <button className="nav" onClick={() => setSetup(true)}>
            <Icon name="sliders" />
            项目设置
          </button>
          {connection && (
            <button className="nav" disabled={closing} onClick={closeProject}>
              <Icon name="x" />
              {closing ? "正在安全收尾…" : "关闭项目"}
            </button>
          )}
        </div>
      </aside>
      <main>
        <ErrorBanner error={error} clear={() => setError("")} />
        {selected.taskId && connection ? (
          <AgentPage
            key={selectedKey}
            panels={panels}
            connection={connection}
            target={selected}
            cache={caches.current}
            navigate={navigate}
            setChildren={setChildren}
          />
        ) : (
          <Frame
            panels={panels}
            heading={
              <>
                <span className="dim wide small">{project}　/</span>
                <span className="crumb">
                  {inboxOpen ? "待处理事项" : "Global"}
                </span>
              </>
            }
            actions={
              <button
                className="btn"
                disabled={!catalog}
                onClick={() => create()}
              >
                <Icon name="plus" size={15} />
                新建任务
              </button>
            }
            inspector={inspector}
            bottom={
              <div className="between dock">
                <small className="row">
                  <i className={"dot " + (globalOnline ? "green" : "amber")} />
                  {globalOnline
                    ? "Global 已连接"
                    : launching
                      ? "正在启动…"
                      : "未连接"}
                  　{global?.backend}
                </small>
                <small>UCAgent {connection?.version}</small>
              </div>
            }
          >
            {inboxOpen ? (
              <div className="scroll grow">
                <div className="content stack">
                  <div className="between">
                    <h2>需要你处理 · {issues.length}</h2>
                    <button className="btn" onClick={refresh}>
                      刷新
                    </button>
                  </div>
                  {issueError && <p className="red">{issueError}</p>}
                  {issueList}
                  {!issues.length && !issueError && (
                    <p className="note">
                      {counts?.waiting_human
                        ? "正在同步…"
                        : "暂无需要处理的任务"}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div
                  className="conversation scroll grow"
                  ref={viewport}
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    follow.current =
                      el.scrollHeight - el.scrollTop - el.clientHeight < 100;
                  }}
                >
                  <div className="content chat">
                    {!turns?.length ? (
                      <>
                        <div className="hero">
                          <span className="tile">
                            <Icon name="spark" size={28} />
                          </span>
                          <div>
                            <h1>今天要验证什么？</h1>
                            <p className="dim">
                              在 {project} 中启动工作流，或跟进已有任务。
                            </p>
                          </div>
                        </div>
                        <div className="row wrap">
                          <button
                            className="btn"
                            disabled={!catalog}
                            onClick={() => create()}
                          >
                            验证一个 DUT <Icon name="arrow" size={14} />
                          </button>
                          <button
                            className="btn"
                            onClick={() =>
                              setDraft("查看当前项目有哪些可用 DUT 和工作流")
                            }
                          >
                            查看项目与工作流
                          </button>
                        </div>
                        {!!tasks?.agents.length && (
                          <div className="card">
                            {tasks.agents.map((t) => (
                              <TaskCard
                                key={t.task_id}
                                t={t}
                                navigate={navigate}
                              />
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="message-column">
                        {olderPage && (
                          <button
                            className="history-note"
                            onClick={() => setOlderPage(undefined)}
                          >
                            返回最新消息
                          </button>
                        )}
                        {history?.has_previous ? (
                          <button
                            className="history-note"
                            onClick={() => void older()}
                          >
                            读取较早的恢复记录
                          </button>
                        ) : history?.history_limited ? (
                          <p className="history-note">
                            早期回合仅保留投递凭据，无法恢复正文。
                          </p>
                        ) : null}
                        {turns.map((m) => {
                          const live = globalEvents.rows.filter(
                            (e) =>
                              e.operation_id === m.operation_id &&
                              m.operation_id &&
                              !["user", "system"].includes(
                                e.message_role || "",
                              ) &&
                              e.source !== "user" &&
                              e.kind !== "input",
                          );
                          const related = tasks?.agents.filter(
                            (t) =>
                              t.request_id === m.request_id && m.request_id,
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
                                <Markdown
                                  text={m.text || "此条历史只保留投递记录"}
                                />
                              </article>
                              {live.length ? (
                                <Events rows={live} role="Global" />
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
                              {!!related?.length && (
                                <div className="card">
                                  {related.map((t) => (
                                    <TaskCard
                                      key={t.task_id}
                                      t={t}
                                      navigate={navigate}
                                    />
                                  ))}
                                </div>
                              )}
                              {!!m.error && (
                                <div className="turn-error">
                                  {pretty(m.error)}
                                </div>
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
                </div>
                <div className="composer-wrap">
                  <div className="row chips">
                    <button disabled={!catalog} onClick={() => create()}>
                      启动验证 <Icon name="arrow" size={12} />
                    </button>
                    <button onClick={showInbox}>
                      处理待办 <Icon name="arrow" size={12} />
                    </button>
                    {!!global?.inbox.queued && (
                      <small>{global.inbox.queued} 条排队中</small>
                    )}
                  </div>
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
                </div>
              </>
            )}
          </Frame>
        )}
      </main>
      {creating !== null && catalog && connection && (
        <NewTask
          catalog={catalog}
          request={request}
          initial={creating}
          navigate={navigate}
          close={() => setCreating(null)}
        />
      )}

      {setup && (
        <div className="modal-backdrop">
          <section
            className="settings-modal stack"
            role="dialog"
            aria-label="项目设置"
          >
            <header>
              <div>
                <h2>{connection ? "项目设置" : "打开项目，进入 Global"}</h2>
                <p>
                  {preview
                    ? "预览项目由服务器启动参数指定。"
                    : "配置一次，下次启动会自动打开此项目。"}
                </p>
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
                    disabled={preview || launching || !!connection}
                    onChange={(e) =>
                      setSettings({ ...settings, [key]: e.target.value })
                    }
                  />
                  <button
                    disabled={preview || launching || !!connection}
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
                disabled={preview || launching || !!connection}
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
                disabled={preview || launching || !!connection}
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
