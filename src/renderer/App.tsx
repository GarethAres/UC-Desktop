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
  AttachSettings,
  Endpoint,
  Recent,
  Connection,
  Counts,
  EventPage,
  GlobalState,
  Inbox,
  InboxMessage,
  PageTarget,
  ProjectSettings,
  LocalRuntime,
  Request,
  TaskPage,
} from "../shared/types";
import { appendPage, type Transcript } from "./events";
import { featureLabels } from "../shared/features";
import { refreshTasks } from "./taskTree";
import { startPoller } from "./poller";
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
  const [runtime, setRuntime] = useState<LocalRuntime>();
  const ready = Boolean(
    settings.project && (settings.useDefault ? runtime : settings.python),
  );
  const [endpoint, setEndpoint] = useState<Endpoint | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [saved, setSaved] = useState<Recent[]>([]);
  const [managing, setManaging] = useState(false);
  const [taskSearch, setTaskSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [syncErrors, setSyncErrors] = useState<Record<string, string>>({});
  const [dutSearch, setDutSearch] = useState("");
  const background = useRef(false);
  const has = (name: string) =>
    connection?.capabilities.includes(name) === true;
  async function manageEntry(item: Recent, remove = false) {
    if (
      remove &&
      !window.confirm("从工作台移除此记录？项目文件和服务不受影响。")
    )
      return;
    setSavingEntry(true);
    try {
      const p = await unwrap(window.desktop.manage({ item, remove }));
      setSaved(p.saved ?? []);
      setRecent(p.recent ?? []);
      setError("");
      if (remove) {
        if ("project" in item && settings.project === item.project)
          setSettings(p.project ?? p.defaults);
        if ("target" in item && endpoint?.target === item.target)
          setEndpoint({ target: "", workspace: "" });
      }
      setManaging(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingEntry(false);
    }
  }
  const [setup, setSetup] = useState(false),
    [launching, setLaunching] = useState(false),
    [savingEntry, setSavingEntry] = useState(false),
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
  background.current = !!selected.taskId;
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(taskSearch.trim());
      setPageAfter("");
      setPageBefore("");
    }, 250);
    return () => clearTimeout(timer);
  }, [taskSearch]);
  const active = useRef<string | undefined>(undefined);
  const request = <T,>(r: Omit<Request, "connectionId">) =>
    unwrap(window.desktop.request<T>({ ...r, connectionId: connection!.id }));
  async function launch(value: ProjectSettings | AttachSettings) {
    setLaunching(true);
    setError("");
    setLaunchLog("");
    try {
      const c = await unwrap(
        "target" in value
          ? window.desktop.attach(value)
          : window.desktop.launch(value),
      );
      setManaging(false);
      setEndpoint(c.attached ?? null);
      setFilter("");
      setQuery("");
      setTaskSearch("");
      setDutSearch("");
      setSyncErrors({});
      setGlobalOnline(true);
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
        setRuntime(p.runtime);
        const value = p.activeProject ?? p.project ?? p.defaults;
        setSettings(value);
        setRecent(p.recent ?? []);
        setSaved(p.saved ?? []);
        if (p.active) {
          active.current = p.active.id;
          setEndpoint(p.active.attached ?? null);
          setConnection(p.active);
          const selection = sessionStorage.getItem("selection:" + p.active.id);
          if (selection) {
            try {
              const parsed = JSON.parse(selection);
              if (
                parsed &&
                typeof parsed === "object" &&
                !Array.isArray(parsed)
              )
                setSelected(parsed);
            } catch {
              sessionStorage.removeItem("selection:" + p.active.id);
            }
          }
          return;
        }
        if (preview && p.project) {
          void launch(p.project);
          return;
        }
        if (p.initial && "target" in p.initial) {
          setEndpoint({ target: p.initial.target, workspace: "" });
        } else if (p.initial) {
          const path = p.initial.project;
          const known = p.saved?.find(
            (item) => "project" in item && item.project === path,
          );
          const profile =
            known && "project" in known
              ? known
              : p.project?.project === path
                ? p.project
                : { ...p.defaults, project: path };
          const local =
            p.runtime?.kind === "caller"
              ? {
                  ...profile,
                  python: "",
                  source: "",
                  useDefault: true as const,
                }
              : profile;
          setSettings(local);
          if (local.python || local.useDefault) {
            void launch(local);
            return;
          }
        }
        setSetup(true);
      })
      .catch((e) => {
        setError(e.message);
        setSetup(true);
      });
  }, []);
  useEffect(() => {
    if (!launching || endpoint) return;
    const timer = setInterval(() => {
      void unwrap(window.desktop.launchLog())
        .then((r) => setLaunchLog(strip(r.text)))
        .catch((e) => setError(e.message));
    }, 700);
    return () => clearInterval(timer);
  }, [launching, endpoint]);
  // Each resource recovers separately. Only the authenticated identity poll decides connectivity.
  function watch<T>(
    key: string,
    read: () => Promise<T>,
    apply: (v: T) => void,
    period: number,
    conversation = false,
  ) {
    let stale = false,
      failures = 0;
    function report(message: string) {
      setSyncErrors((prev) =>
        prev[key] === message ? prev : { ...prev, [key]: message },
      );
    }
    const poller = startPoller(
      async () => {
        try {
          const value = await read();
          if (stale) return;
          apply(value);
          failures = 0;
          report("");
        } catch (e) {
          if (!stale) {
            failures++;
            if (key === "连接") setGlobalOnline(false);
            report((e as Error).message);
          }
        }
      },
      () =>
        Math.min(
          30000,
          period *
            Math.max(
              document.hidden
                ? 4
                : conversation && background.current
                  ? 3
                  : 1,
              2 ** Math.min(failures, 3),
            ),
        ),
    );
    return () => {
      stale = true;
      poller.stop();
    };
  }
  useEffect(() => {
    if (!connection) return;
    const stop = [
      watch(
        "连接",
        async () => {
          const state = await request<GlobalState>({ action: "global" });
          if (state.instance !== "ready") throw new Error("Global 尚未就绪");
          return state;
        },
        (state) => {
          setGlobal(state);
          setGlobalOnline(true);
        },
        2000,
      ),
      watch(
        "统计",
        () => request<Counts>({ action: "counts" }),
        setCounts,
        4000,
      ),
      watch(
        "消息",
        () => request<Inbox>({ action: "messages" }),
        setLatest,
        1600,
        true,
      ),
      watch(
        "输出",
        async () => {
          let tr = globalTranscript.current;
          for (let i = 0; i < 4 && connection.id === active.current; i++) {
            const ev = await request<EventPage>({
              action: "events",
              channel: "message",
              after: tr.cursor ?? 0,
              generation: tr.generation,
            });
            tr = appendPage(tr, ev);
            if (!ev.has_more) break;
          }
          return tr;
        },
        (tr) => {
          globalTranscript.current = tr;
          setGlobalEvents(tr);
        },
        1600,
        true,
      ),
    ];
    return () => stop.forEach((f) => f());
  }, [connection]);
  const lastTasksConnection = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!connection) return;
    let previous: TaskPage | undefined;
    if (lastTasksConnection.current !== connection.id) {
      lastTasksConnection.current = connection.id;
      setTasks(null);
    }
    const selection = { after: pageAfter, before: pageBefore, query, filter };
    const delta = has("task_changes") && !query && !filter;
    return watch(
      "任务",
      () => refreshTasks(request, selection, delta ? previous : undefined),
      (page) => {
        previous = page;
        setTasks(page);
      },
      delta ? 1800 : 4000,
    );
  }, [connection, pageAfter, pageBefore, query, filter]);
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
    if (connection && !preview) {
      const { openIssue, ...position } = target;
      sessionStorage.setItem(
        "selection:" + connection.id,
        JSON.stringify(position),
      );
    }
    setSelected(target);
    setInboxOpen(false);
    panels.collapse();
    if (!target.taskId && !follow.current)
      setTimeout(() => {
        if (viewport.current && !follow.current)
          viewport.current.scrollTop = globalScroll.current;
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
      olderEpoch.current++;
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
    if (
      !connection.attached &&
      !window.confirm("关闭当前 Global？Master 托管的任务可继续运行。")
    )
      return;
    setClosing(true);
    try {
      await unwrap(window.desktop.stop(connection.id));
      sessionStorage.removeItem("selection:" + connection.id);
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
      setError("");
      setLaunchLog("");
      setSetup(true);
      const prefs = await unwrap(window.desktop.preferences());
      setRecent(prefs.recent ?? []);
      setSaved(prefs.saved ?? []);
      setSyncErrors({});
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
  const olderEpoch = useRef(0);
  const loadingOlder = useRef(false);
  async function older() {
    if (loadingOlder.current) return;
    loadingOlder.current = true;
    const epoch = ++olderEpoch.current;
    try {
      const p = await request<Inbox>({
        action: "messages",
        before: history?.first,
      });
      if (
        !connection ||
        active.current !== connection.id ||
        epoch !== olderEpoch.current
      )
        return;
      setOlderPage(p);
    } catch (e) {
      if (connection?.id !== active.current || epoch !== olderEpoch.current)
        return;
      setOlderPage(undefined);
      setError((e as Error).message);
    } finally {
      loadingOlder.current = false;
    }
  }
  const [relatedTasks, setRelatedTasks] = useState<AgentSnapshot[]>([]);
  const messageKeys = JSON.stringify(
    [...new Set(turns?.map((m) => m.request_id).filter(Boolean))].slice(-20),
  );
  useEffect(() => {
    setSyncErrors((old) => (old.关联任务 ? { ...old, 关联任务: "" } : old));
    if (!connection || !has("related_tasks") || messageKeys === "[]") {
      setRelatedTasks([]);
      return;
    }
    return watch(
      "关联任务",
      () =>
        request<AgentSnapshot[]>({
          action: "related",
          requestIds: JSON.parse(messageKeys),
        }),
      setRelatedTasks,
      5000,
      true,
    );
  }, [connection, messageKeys]);
  const selectedKey =
    (connection?.id ?? "") +
    ":" +
    streamKey(selected) +
    (selected.historical ? ":history" : "");

  const panels = usePanels();
  const [inboxOpen, setInboxOpen] = useState(false),
    [creating, setCreating] = useState<
      number | import("../shared/types").Catalog["duts"][number] | null
    >(null);
  const { catalog, searchCatalog, issues, problem, issueError, refresh } =
    useProject(connection, request, inboxOpen, counts?.waiting_human, dutSearch);
  const basename = connection?.project.split("/").filter(Boolean).at(-1);
  const project = connection?.attached
    ? connection.attached.target + " · " + (basename || "/")
    : basename || "选择项目";
  function selectRecent(item: Recent) {
    setLaunchLog("");
    setError("");
    setManaging(false);
    if ("target" in item) setEndpoint(item);
    else {
      setEndpoint(null);
      setSettings(item);
      void launch(item);
    }
  }
  const create = (
    initial: number | import("../shared/types").Catalog["duts"][number] = 0,
  ) => {
    panels.collapse();
    setCreating(initial);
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
            t.recovery?.actions
              ?.filter((a) => a !== "review" || has("review"))
              .map((a) => (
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
          <button
            className="link compact"
            disabled={!has("workbench")}
            onClick={showInbox}
          >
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
            {!has("workbench")
              ? "工作台扩展未启用"
              : !counts || counts.waiting_human
                ? "正在同步…"
                : "暂无待处理事项"}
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
        {has("workbench") && (
          <input
            className="resource-search"
            aria-label="搜索 DUT"
            placeholder="按名称搜索 DUT"
            maxLength={128}
            value={dutSearch}
            onChange={(e) => setDutSearch(e.target.value)}
          />
        )}
        {problem && <p className="red">{problem}</p>}
        {searchCatalog?.duts.map((d, i) => (
          <button
            className="file"
            key={d.dut_name + ":" + d.source_workspace + ":" + i}
            title={d.source_workspace}
            onClick={() => create(d)}
          >
            <Icon name="chip" />
            <span className="grow">{d.dut_name}</span>
            <Icon name="plus" size={15} />
          </button>
        ))}
        {searchCatalog?.truncated && (
          <small>扫描结果已截断，请细化搜索或通过 Global 指定路径。</small>
        )}
        {searchCatalog && !searchCatalog.duts.length && (
          <small>未发现 DUT</small>
        )}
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
            disabled={!has("workbench")}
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
          <span>工作流任务　{counts?.active ?? "—"} 活动</span>
          <button
            className="icon"
            title="新建验证任务"
            disabled={!catalog || !globalOnline}
            onClick={() => create()}
          >
            <Icon name="plus" />
          </button>
        </div>
        {has("task_search") && (
          <div className="task-filters">
            <input
              placeholder="任务、DUT 或工作流"
              aria-label="搜索任务"
              value={taskSearch}
              maxLength={128}
              onChange={(e) => setTaskSearch(e.target.value)}
            />
            <select
              aria-label="任务筛选"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPageBefore("");
                setPageAfter("");
              }}
            >
              <option value="">全部</option>
              <option value="active">活动</option>
              <option value="waiting_human">待处理</option>
              <option value="ended">已结束</option>
              <option value="single">Single</option>
              <option value="super">Super</option>
            </select>
          </div>
        )}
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
              {query || filter
                ? "本页没有匹配任务"
                : "在 Global 中描述需求，或点击 + 新建验证任务。"}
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
              {closing
                ? "正在断开…"
                : connection.attached
                  ? "断开连接"
                  : "关闭项目"}
            </button>
          )}
        </div>
      </aside>
      <main>
        <ErrorBanner error={error} clear={() => setError("")} />
        {connection && Object.entries(syncErrors).some(([, v]) => v) && (
          <div className="sync-warning" role="status">
            {Object.entries(syncErrors)
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  {k} · {v}
                </div>
              ))}
          </div>
        )}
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
                disabled={!catalog || !globalOnline}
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
                      {!counts || counts.waiting_human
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
                            disabled={!catalog || !globalOnline}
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
                            onClick={() => {
                              olderEpoch.current++;
                              setOlderPage(undefined);
                            }}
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
                          const related = [
                            ...new Map(
                              [...relatedTasks, ...(tasks?.agents ?? [])]
                                .filter(
                                  (t) =>
                                    t.request_id === m.request_id &&
                                    m.request_id,
                                )
                                .map((t) => [t.task_id, t]),
                            ).values(),
                          ];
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
                    <button
                      disabled={!catalog || !globalOnline}
                      onClick={() => create()}
                    >
                      启动验证 <Icon name="arrow" size={12} />
                    </button>
                    <button disabled={!has("workbench")} onClick={showInbox}>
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
          connection={connection}
          request={request}
          initial={creating}
          navigate={navigate}
          close={() => setCreating(null)}
        />
      )}

      {setup && (
        <div className="modal-backdrop">
          <section
            className={
              "settings-modal stack" +
              (!preview && !connection ? " connect-modal" : "")
            }
            role="dialog"
            aria-label="项目设置"
          >
            <header>
              <div>
                <h2>
                  {connection
                    ? "项目设置"
                    : preview
                      ? "打开项目，进入 Global"
                      : "打开工作台"}
                </h2>
                <p>
                  {preview
                    ? "预览项目由服务器启动参数指定。"
                    : connection
                      ? connection.attached
                        ? "已连接到外部 Global，断开连接后服务继续运行。"
                        : "此 Global 由本窗口启动。"
                      : "在本机启动 Global，或连接已经运行的实例。"}
                </p>
              </div>
              {connection && (
                <button onClick={() => setSetup(false)} aria-label="关闭设置">
                  ×
                </button>
              )}
            </header>
            {connection && (
              <small className="connection-root">
                UCAgent {connection.version} · Session {connection.protocol}
                {Object.keys(featureLabels).some((k) => !has(k)) && (
                  <p>
                    此版本未提供 ·{" "}
                    {Object.entries(featureLabels)
                      .filter(([k]) => !has(k))
                      .map(([, label]) => label)
                      .join("、")}
                  </p>
                )}
              </small>
            )}
            {!preview && !connection && (
              <>
                <div className="between">
                  <small>
                    {managing ? "已保存的项目与服务器" : "最近使用"}
                  </small>
                  <button
                    className="link compact"
                    disabled={launching}
                    onClick={() => setManaging(!managing)}
                  >
                    {managing ? "返回最近使用" : "管理项目与服务器"}
                  </button>
                </div>
                {managing && (
                  <div className="saved-list">
                    {!saved.length && (
                      <small>
                        可保存本地项目配置。服务器在成功连接后自动保存。
                      </small>
                    )}
                    {saved.map((item, i) => (
                      <div className="row" key={i}>
                        <button
                          className="grow"
                          disabled={launching}
                          title={
                            "project" in item ? item.project : item.workspace
                          }
                          onClick={() => {
                            setError("");
                            setLaunchLog("");
                            setManaging(false);
                            if ("target" in item) setEndpoint(item);
                            else {
                              setEndpoint(null);
                              setSettings(item);
                            }
                          }}
                        >
                          {"project" in item
                            ? "本机 · " + item.project
                            : item.target + " · " + item.workspace}
                        </button>
                        <button
                          disabled={launching || savingEntry}
                          onClick={() => void manageEntry(item, true)}
                        >
                          移除
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {!managing && !!recent.length && (
                  <div className="recent-projects">
                    <div>
                      {recent.map((item, i) => {
                        const external = "target" in item;
                        const root = external ? item.workspace : item.project;
                        return (
                          <button
                            type="button"
                            key={i}
                            disabled={launching}
                            title={root}
                            onClick={() => selectRecent(item)}
                          >
                            <Icon
                              name={external ? "arrow" : "folder"}
                              size={16}
                            />
                            <span>
                              <b>
                                {external
                                  ? item.target
                                  : root.split("/").filter(Boolean).at(-1) ||
                                    "/"}
                              </b>
                              <small>{root}</small>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div className="connection-tabs">
                  {["本地项目", "连接已有实例"].map((name, index) => (
                    <button
                      type="button"
                      key={name}
                      aria-pressed={!!endpoint === !!index}
                      disabled={launching}
                      onClick={() => {
                        if (!!index === !!endpoint) return;
                        setEndpoint(
                          index ? { target: "", workspace: "" } : null,
                        );
                        setError("");
                        setLaunchLog("");
                      }}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </>
            )}
            {endpoint ? (
              <form
                key={JSON.stringify(endpoint)}
                id="attach-global"
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (launching || connection) return;
                  const data = new FormData(e.currentTarget);
                  const target = String(data.get("target")).trim();
                  const workspace =
                    target === endpoint.target ? endpoint.workspace : "";
                  void launch({
                    target,
                    workspace,
                    password: String(data.get("password")),
                  });
                  e.currentTarget.reset();
                  setEndpoint({ target, workspace });
                }}
              >
                <label>
                  Global 地址
                  <input
                    name="target"
                    defaultValue={endpoint.target}
                    disabled={launching || !!connection}
                    placeholder="127.0.0.1:8765 或 user@server:8765"
                    required
                    autoComplete="off"
                  />
                </label>
                {endpoint.workspace && (
                  <small className="connection-root">
                    管理根 · {endpoint.workspace}
                  </small>
                )}
                {!connection && (
                  <>
                    <label>
                      Global 服务密码
                      <input
                        name="password"
                        type="password"
                        autoComplete="off"
                        disabled={launching}
                        required
                        placeholder="仅用于本次连接"
                      />
                    </label>
                    <p className="subtle">
                      本机使用 localhost 或 127.0.0.1。其他主机通过 SSH
                      连接，请先在终端验证主机密钥并配置免交互登录。端口为
                      Global 服务端口，默认 8765。
                    </p>
                  </>
                )}
              </form>
            ) : (
              <>
                {!preview && (runtime || settings.useDefault) && (
                  <>
                    <label>
                      UCAgent 运行环境
                      <select
                        aria-label="UCAgent 运行环境"
                        value={settings.useDefault ? "default" : "custom"}
                        disabled={launching || !!connection}
                        onChange={(e) => {
                          const { useDefault, ...profile } = settings;
                          setSettings(
                            e.target.value === "default"
                              ? {
                                  ...profile,
                                  useDefault: true,
                                  python: "",
                                  source: "",
                                }
                              : {
                                  ...profile,
                                  python: runtime?.python ?? "",
                                  source:
                                    runtime?.kind === "development"
                                      ? runtime.source
                                      : "",
                                },
                          );
                        }}
                      >
                        <option value="default" disabled={!runtime}>
                          {runtime
                            ? {
                                caller: "当前 UCAgent 环境",
                                bundled: "配套 UCAgent 环境",
                                installed: "已安装的 UCAgent 环境",
                                development: "本仓库开发环境",
                              }[runtime.kind]
                            : "默认环境不可用"}{" "}
                          {runtime?.version}
                        </option>
                        <option value="custom">自定义本地环境</option>
                      </select>
                    </label>
                    {settings.useDefault && runtime && (
                      <small className="connection-root">
                        {runtime.python}
                        <br />
                        {runtime.source}
                      </small>
                    )}
                  </>
                )}
                {(
                  [
                    ["project", "项目目录"],
                    ["python", "Python 可执行文件"],
                    ["source", "UCAgent 源码根目录"],
                    ["config", "配置文件（可选）"],
                  ] as const
                )
                  .filter(
                    ([key]) =>
                      !settings.useDefault ||
                      (key !== "python" && key !== "source"),
                  )
                  .map(([key, title]) => (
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
                  {settings.useDefault
                    ? "选择项目目录即可启动 Global。切换到自定义本地环境可指定其他 Python 或源码路径。"
                    : "使用所选 Python 环境中的 UCAgent，填写源码根目录可切换至指定源码。"}
                </p>
              </>
            )}
            {error && <div className="turn-error">{error}</div>}
            {launchLog && (
              <details open={launching}>
                <summary>Global 启动日志</summary>
                <pre className="launch-log">{launchLog}</pre>
              </details>
            )}
            <footer>
              {!connection && !preview && !endpoint && (
                <button
                  disabled={launching || savingEntry || !ready}
                  onClick={() => void manageEntry(settings)}
                >
                  {savingEntry ? "正在保存…" : "保存项目配置"}
                </button>
              )}
              {connection ? (
                <button onClick={() => setSetup(false)}>完成</button>
              ) : endpoint ? (
                <button
                  className="primary"
                  type="submit"
                  form="attach-global"
                  disabled={launching}
                >
                  {launching ? "正在连接…" : "连接 Global"}
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={launching || !ready}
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
