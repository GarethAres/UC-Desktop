import type {
  AgentSnapshot,
  PageTarget,
  Request,
  Connection,
  Catalog,
  LaunchRequest,
  TaskPage,
} from "../shared/types";
import { useEffect, useState, useRef, type ReactNode } from "react";
import { label, unwrap, ErrorBanner } from "./conversation";
import { startPoller } from "./poller";
export type Query = <T>(r: Omit<Request, "connectionId">) => Promise<T>;
export type Navigate = (p: PageTarget) => void;
export function Icon({
  name,
  size = 17,
}: {
  name: keyof typeof paths;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={paths[name]} />
    </svg>
  );
}
export const title = (s: AgentSnapshot) =>
  s.task_name || s.dut_name || s.display_name || s.task_id;
export const targetOf = (s: AgentSnapshot): PageTarget => ({
  taskId: s.task_id,
  clientId: s.client_id,
  subId: s.sub_id,
  subAttempt: s.sub_attempt,
  historical: s.historical,
});
export function Status({ state }: { state?: string }) {
  const [color, name] = (
    ["verified", "succeeded", "completed"].includes(state ?? "")
      ? ["green", "ok"]
      : state === "waiting_human" || state === "needs_attention"
        ? ["amber", "alert"]
        : state === "failed"
          ? ["red", "alert"]
          : state === "running"
            ? ["green", "run"]
            : ["gray", "time"]
  ) as [string, keyof typeof paths];
  return (
    <span className={"pill " + color}>
      <Icon name={name} size={14} />
      {label(state)}
    </span>
  );
}
export function usePanels() {
  const [left, setLeft] = useState(innerWidth > 750),
    [right, setRight] = useState(innerWidth > 1000);
  useEffect(() => {
    const l = matchMedia("(min-width:751px)"),
      r = matchMedia("(min-width:1001px)");
    const onLeft = () => setLeft(l.matches);
    const onRight = () => setRight(r.matches);
    l.addEventListener("change", onLeft);
    r.addEventListener("change", onRight);
    return () => {
      l.removeEventListener("change", onLeft);
      r.removeEventListener("change", onRight);
    };
  }, []);
  return {
    left,
    right,
    setLeft,
    setRight,
    collapse() {
      if (innerWidth <= 750) setLeft(false);
      if (innerWidth <= 1000) setRight(false);
    },
  };
}
export type Panels = ReturnType<typeof usePanels>;
export function Frame({
  panels,
  heading,
  actions,
  inspector,
  bottom,
  children,
}: {
  panels: Panels;
  heading: ReactNode;
  actions?: ReactNode;
  inspector: ReactNode;
  bottom?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <header className="between">
        <div className="row grow">
          <button
            className="icon"
            title="切换导航栏"
            onClick={() => panels.setLeft(!panels.left)}
          >
            <Icon name="leftBar" />
          </button>
          {heading}
        </div>
        <div className="row">
          {actions}
          <i className="divider wide" />
          <button
            className="icon"
            aria-label="任务详情"
            title="切换详情栏"
            onClick={() => panels.setRight(!panels.right)}
          >
            <Icon name="rightBar" />
          </button>
        </div>
      </header>
      <div className={"work" + (panels.right ? "" : " no-right")}>
        <div className="middle">{children}</div>
        <div
          className="shade right-shade"
          onClick={() => panels.setRight(false)}
        />
        <div className="inspector scroll">{inspector}</div>
      </div>
      {bottom}
    </>
  );
}
export function Section({
  title,
  children,
  extra,
}: {
  title: string;
  children: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <section>
      <div className="between title">
        <h3>{title}</h3>
        {extra}
      </div>
      {children}
    </section>
  );
}
export function TaskCard({
  t,
  navigate,
}: {
  t: AgentSnapshot;
  navigate: Navigate;
}) {
  return (
    <button className="item" onClick={() => navigate(targetOf(t))}>
      <span className="square green">
        <Icon name="chip" />
      </span>
      <span className="grow">
        <b>{title(t)}</b>
        <small>
          {t.task_id} · {t.workflow}
        </small>
      </span>
      <Status state={t.status} />
      <Icon name="right" size={14} />
    </button>
  );
}
export function useProject(
  connection: Connection | null,
  request: Query,
  showIssues: boolean,
  waiting?: number,
  search = "",
) {
  const [catalog, setCatalog] = useState<Catalog>(),
    [filteredCatalog, setFilteredCatalog] = useState<Catalog>(),
    [issues, setIssues] = useState<AgentSnapshot[]>([]);
  const [problem, setProblem] = useState(""),
    [issueError, setIssueError] = useState(""),
    [revision, update] = useState(0);
  const lastConnection = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (lastConnection.current !== connection?.id) {
      lastConnection.current = connection?.id;
      setCatalog(undefined);
      setFilteredCatalog(undefined);
    }
    setProblem("");
    if (!connection) return;
    if (!connection.capabilities.includes("workbench")) {
      setProblem("服务端未启用工作台扩展，请通过 Global 操作");
      return;
    }
    let stale = false;
    void request<Catalog>({ action: "catalog", query: "" })
      .then((c) => {
        if (!stale) setCatalog(c);
      })
      .catch((e) => {
        if (!stale) setProblem(e.message);
      });
    return () => {
      stale = true;
    };
  }, [connection, revision]);
  useEffect(() => {
    const trimmed = search.trim();
    if (!connection || !connection.capabilities.includes("workbench")) return;
    if (!trimmed) {
      setFilteredCatalog(undefined);
      return;
    }
    let stale = false;
    const timer = setTimeout(
      () =>
        void request<Catalog>({ action: "catalog", query: trimmed })
          .then((c) => {
            if (!stale) {
              setFilteredCatalog(c);
              setProblem("");
            }
          })
          .catch((e) => {
            if (!stale) setProblem(e.message);
          }),
      250,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [connection, revision, search]);
  useEffect(() => {
    if (!connection?.capabilities.includes("workbench")) {
      setIssues([]);
      setIssueError("");
      return;
    }
    if (!showIssues && !waiting) {
      setIssues([]);
      setIssueError("");
      return;
    }
    let stale = false;
    const poller = startPoller(
      async () => {
        try {
          const rows: AgentSnapshot[] = [];
          let after = "";
          let pages = 0;
          do {
            const p = await request<TaskPage>({ action: "issues", after });
            if (stale) return;
            rows.push(...p.agents);
            after = p.has_more ? p.cursor : "";
            pages++;
          } while (after && pages < 20);
          if (!stale) {
            setIssues(rows);
            setIssueError("");
          }
        } catch (e) {
          if (!stale) setIssueError((e as Error).message);
        }
      },
      () => (showIssues ? 2500 : 6500),
    );
    return () => {
      stale = true;
      poller.stop();
    };
  }, [connection, waiting, showIssues, revision]);
  return {
    catalog,
    searchCatalog: search.trim() ? (filteredCatalog ?? catalog) : catalog,
    issues,
    problem,
    issueError,
    refresh: () => update((n) => n + 1),
  };
}
export function NewTask({
  catalog,
  connection,
  request,
  navigate,
  close,
  initial,
}: {
  catalog: Catalog;
  connection: Connection;
  request: Query;
  navigate: Navigate;
  close: () => void;
  initial: number | Catalog["duts"][number];
}) {
  const dutList = (() => {
    if (typeof initial === "number") return catalog.duts;
    const exists = catalog.duts.some(
      (d) =>
        d.dut_name === initial.dut_name &&
        d.source_workspace === initial.source_workspace,
    );
    return exists ? catalog.duts : [initial, ...catalog.duts];
  })();
  const initialIndex =
    typeof initial === "number"
      ? initial
      : Math.max(
          0,
          dutList.findIndex(
            (d) =>
              d.dut_name === initial.dut_name &&
              d.source_workspace === initial.source_workspace,
          ),
        );
  const [dut, select] = useState(initialIndex),
    [workflow, setWorkflow] = useState(
      catalog.workflows.find(
        (x) => !x.unavailable && !Object.keys(x.inputs).length,
      )?.workflow ?? "",
    );
  const [profile, setProfile] = useState(
      "standard" in catalog.launch_profiles
        ? "standard"
        : Object.keys(catalog.launch_profiles)[0],
    ),
    [mode, setMode] = useState<LaunchRequest["agent_mode"]>("multi");
  const [message, change] = useState(""),
    [independent, separate] = useState(false),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    status: string;
    receipt?: AgentSnapshot;
  } | null>(null);
  const [checking, check] = useState(true);
  const lookup = connection.capabilities.includes("submission_query");
  async function inspect() {
    check(true);
    try {
      const id = await request<string | null>({ action: "pending" });
      setPending(id);
      setReceipt(null);
      if (id && lookup)
        setReceipt(await request({ action: "submission", submissionId: id }));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      check(false);
    }
  }
  useEffect(() => {
    void inspect();
  }, []);
  async function clear() {
    if (!pending) return;
    const row = receipt?.receipt;
    if (
      !row &&
      !window.confirm(
        "尚未确认服务器是否已经创建任务。清除本地记录后再次提交可能重复执行，确定已核对任务列表？",
      )
    )
      return;
    setBusy(true);
    try {
      await request({ action: "dismiss", submissionId: pending });
      setPending(null);
      setReceipt(null);
      fail("");
      if (row?.task_id) {
        close();
        navigate(targetOf(row));
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const selected = dutList[dut],
    spec = catalog.workflows.find((x) => x.workflow === workflow);
  async function submit() {
    const requestData: LaunchRequest = {
      dut_name: selected.dut_name,
      source_workspace: selected.source_workspace,
      agent_mode: mode,
      workflow,
      launch_profile: profile,
      instruction:
        message.trim() || `使用 ${workflow} 验证 ${selected.dut_name}`,
      independent,
    };
    setBusy(true);
    fail("");
    try {
      const row = await request<
        AgentSnapshot & { accepted?: boolean; next_action?: string }
      >({
        action: "start",
        workflow: requestData,
        submissionId: crypto.randomUUID(),
      });
      if (!row.task_id || row.accepted === false)
        throw new Error(
          String(
            row.error ||
              row.next_action ||
              "工作流未受理，请核对任务或选择独立创建",
          ),
        );
      close();
      navigate(targetOf(row));
    } catch (e) {
      fail((e as Error).message);
      await inspect();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="modal-backdrop">
      <section
        role="dialog"
        aria-label="新建验证任务"
        className="settings-modal stack"
      >
        <div className="between">
          <h2>新建验证任务</h2>
          <button disabled={busy} onClick={close}>
            <Icon name="x" />
          </button>
        </div>
        {pending && (
          <div className="warning stack">
            <strong>
              {receipt?.status === "blocked"
                ? "任务未受理，请查看原任务"
                : receipt?.receipt?.task_id
                  ? "已收到任务回执 · " + receipt.receipt.task_id
                  : receipt?.status === "unknown"
                    ? "未查到回执，请先核对任务列表"
                    : "上次提交尚未确认"}
            </strong>
            <small>
              {pending} · 相同内容重试将沿用原编号。
              {!lookup && "服务端不支持回执查询。"}
            </small>
            <div className="row">
              {lookup && (
                <button
                  disabled={busy || checking}
                  onClick={() => void inspect()}
                >
                  查询回执
                </button>
              )}
              <button disabled={busy || checking} onClick={() => void clear()}>
                {receipt?.receipt?.task_id ? "打开对应任务" : "清除提交记录"}
              </button>
            </div>
          </div>
        )}
        <fieldset disabled={busy} className="stack">
          <label>
            选择 DUT
            <select value={dut} onChange={(e) => select(+e.target.value)}>
              {dutList.map((d, i) => (
                <option key={i} value={i}>
                  {d.dut_name} · {d.source_workspace}
                </option>
              ))}
            </select>
          </label>
          {!selected && (
            <small>没有在允许的源目录中发现 DUT，请检查项目路径。</small>
          )}
          <label>
            工作流
            <select
              value={workflow}
              onChange={(e) => setWorkflow(e.target.value)}
            >
              {catalog.workflows.map((w) => (
                <option
                  key={w.workflow}
                  value={w.workflow}
                  disabled={!!w.unavailable || !!Object.keys(w.inputs).length}
                >
                  {w.workflow}
                  {w.unavailable
                    ? " · 不可用"
                    : Object.keys(w.inputs).length
                      ? " · 需要上游产物，请通过 Global 启动"
                      : ""}
                </option>
              ))}
            </select>
            <small>{spec?.purpose}</small>
          </label>
          <div className="row">
            <label className="grow">
              执行模式
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as typeof mode)}
              >
                <option value="multi">Multi · Super + Sub</option>
                <option value="single">Single</option>
              </select>
            </label>
            <label className="grow">
              启动配置
              <select
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
              >
                {Object.keys(catalog.launch_profiles).map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            补充要求
            <textarea
              value={message}
              rows={3}
              maxLength={32000}
              onChange={(e) => change(e.target.value)}
            />
          </label>
          <label className="row inline">
            <input
              type="checkbox"
              checked={independent}
              onChange={(e) => separate(e.target.checked)}
            />
            独立创建任务
          </label>
          <small>默认按 Global 规则复用兼容任务，可能继续已有执行。</small>
        </fieldset>
        <ErrorBanner error={error} clear={() => fail("")} />
        <footer>
          <button disabled={busy} onClick={close}>
            取消
          </button>
          <button
            disabled={
              busy ||
              checking ||
              !!receipt?.receipt ||
              !selected ||
              !workflow ||
              !profile
            }
            className="primary"
            onClick={submit}
          >
            {busy ? "正在提交…" : "创建并打开"}
          </button>
        </footer>
      </section>
    </div>
  );
}

export const recoveryLabel = (a: string) =>
  (
    ({
      review: "人工审核",
      grant: "追加预算",
      resume: "恢复执行",
      reply: "回复并继续",
    }) as Record<string, string>
  )[a] ||
  a ||
  "等待处理";

const paths = {
  chip: "M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  spark: "M10 3Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 3ZM19 2v6m-3-3h6",
  inbox: "M3 14l4-10h10l4 10v6H3zM3 14h5l2 3h4l2-3h5",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  plus: "M5 12h14M12 5v14",
  right: "M9 6l6 6-6 6",
  down: "M6 9l6 6 6-6",
  up: "M6 15l6-6 6 6",
  folder: "M3 19V5h7l3 3h8v11z",
  file: "M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6m-6 4h5",
  check: "M5 12l5 5L20 7",
  ok: "M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9 M8 12l3 3 5-6",
  run: "M19 7a9 9 0 1 1-7-4 M12 8v4l3 2",
  time: "M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9 M12 7v5l3 2",
  history: "M3 11a9 9 0 1 1 2.4 7M3 5v6h6 M12 7v5l3 2",
  help: "M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9M9 9a3 3 0 1 1 4 3l-1 1v1m0 3h.01",
  pause: "M8 5v14M16 5v14",
  play: "M6 4l13 8-13 8z",
  stop: "M5 5h14v14H5z",
  leftBar: "M3 4h18v16H3z M9 4v16",
  rightBar: "M3 4h18v16H3z M15 4v16",
  chat: "M3 5q0-2 2-2h14q2 0 2 2v11q0 2-2 2H9l-6 4z M8 9h8m-8 4h5",
  flow: "M3 3h6v6H3z M15 15h6v6h-6z M6 9v6q0 3 3 3h6 M16 3v6m-3-3h6",
  chart: "M3 3v18h18 M8 16v-5m5 5V5m5 11V8",
  terminal: "M4 6l6 6-6 6m9 0h7",
  send: "M12 20V4m-7 7 7-7 7 7",
  x: "M6 6l12 12M6 18 18 6",
  layers: "M2 7l10-5 10 5-10 5z M2 12l10 5 10-5M2 17l10 5 10-5",
  alert: "M12 3L2 20h20z M12 9v4m0 3h.01",
  git: "M5 9V3m0 18v-6m0 0a3 3 0 1 1 0-6 3 3 0 0 1 0 6m3-3h5q5 0 5-4M18 8a3 3 0 1 1 0-6 3 3 0 0 1 0 6",
  box: "M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10",
  edit: "M4 16l12-12 4 4-12 12H4z M14 6l4 4",
  more: "M5 12h.3M12 12h.3M19 12h.3",
  sliders: "M3 7h7m4 0h7M3 17h12m4 0h2M10 5h4v4h-4z M15 15h4v4h-4z",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  branch: "M12 9v4m-7 3v-3h14v3M9 3h6v6H9z M2 16h6v5H2z M16 16h6v5h-6z",
};
