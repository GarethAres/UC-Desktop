import { useState, useEffect } from "react";
import type {
  AgentSnapshot,
  Stage,
  HistoryPage,
  FilePreview,
} from "../shared/types";
import {
  Icon,
  Status,
  Section,
  targetOf,
  type Navigate,
  type Query,
} from "./Workbench";
import { label, pretty } from "./conversation";
import { parseResult, type ResultView } from "./results";

const stagesOf = (s: AgentSnapshot) => s.mission?.stages ?? s.stages ?? [];
export function StageList({
  s,
  select,
  expanded = false,
}: {
  s: AgentSnapshot;
  select: (n: number) => void;
  expanded?: boolean;
}) {
  const stages = stagesOf(s);
  const current = (st: Stage) => st.is_current ?? st.index === s.stage_index;
  return (
    <>
      <div className="between">
        <small>{s.workflow}</small>
        <small>
          {stages.filter((x) => x.is_completed).length} / {stages.length} 已完成
        </small>
      </div>
      <div className="meter">
        {stages.map((x) => (
          <i
            key={x.index}
            className={x.is_completed ? "done" : current(x) ? "now" : ""}
          />
        ))}
      </div>
      <div>
        {stages.map((x, i) => {
          const done = x.is_completed,
            now = !done && current(x) && !x.is_skipped;
          return (
            <button
              key={x.index}
              className={
                "step " +
                (done ? "done" : now ? "current" : "") +
                (now && s.status === "waiting_human" ? " amber" : "")
              }
              onClick={() => select(x.index)}
            >
              <span className="mark">
                {done ? (
                  <Icon name="check" size={12} />
                ) : now ? (
                  <i className="dot" />
                ) : (
                  i + 1
                )}
              </span>
              <span className="grow">
                {x.title || x.name}
                {expanded && (
                  <small className="block">
                    {String(x.desc ?? x.description ?? "")}
                  </small>
                )}
              </span>
              <small>
                {x.is_skipped
                  ? "跳过"
                  : now
                    ? label(s.status)
                    : String(x.time_cost ?? "")}
              </small>
            </button>
          );
        })}
      </div>
      {!stages.length && <small>暂无阶段快照</small>}
    </>
  );
}
export function Children({
  s,
  navigate,
  flip,
}: {
  s: AgentSnapshot;
  navigate: Navigate;
  flip: (after: string, before: string) => void;
}) {
  if (!s.children?.length && !s.page?.has_previous && !s.page?.has_more)
    return null;
  return (
    <div className="card">
      <div className="between cardhead">
        <span className="row">
          <Icon name="branch" />
          子任务进度
        </span>
        <small>
          本页 {s.children?.filter((x) => x.status === "verified").length} /{" "}
          {s.children?.length} 已通过
        </small>
      </div>
      {s.children?.map((c) => (
        <button
          key={[c.client_id, c.sub_id, c.sub_attempt].join("/")}
          className="item"
          onClick={() => navigate({ ...targetOf(c), taskId: s.task_id })}
        >
          <span className="square">
            <Icon name="box" />
          </span>
          <span className="grow">
            <b>{c.display_name || c.sub_id}</b>
            <small>
              尝试 {c.sub_attempt} {c.historical ? "· 历史" : ""}　
              {c.instruction || c.summary}
            </small>
          </span>
          <Status state={c.status} />
          <Icon name="right" size={15} />
        </button>
      ))}
      {s.page?.has_previous && (
        <button onClick={() => flip("", s.page!.first)}>上一页</button>
      )}
      {s.page?.has_more && (
        <button onClick={() => flip(s.page!.cursor, "")}>下一页</button>
      )}
    </div>
  );
}
export function Files({
  changes,
  open,
}: {
  changes: Record<string, string>;
  open: (path: string) => void;
}) {
  return (
    <>
      {Object.entries(changes).map(([path, state]) => (
        <button
          className="file"
          key={path}
          disabled={state === "deleted"}
          title={path}
          onClick={() => open(path)}
        >
          <Icon name="file" size={16} />
          <span className="grow mono">{path}</span>
          <small
            className={
              state === "modified"
                ? "amber"
                : state === "deleted"
                  ? "red"
                  : "green"
            }
          >
            {(
              { added: "A", modified: "M", deleted: "D" } as Record<
                string,
                string
              >
            )[state] ?? state}
          </small>
        </button>
      ))}
    </>
  );
}
function artifactPaths(artifacts: AgentSnapshot["artifacts"]): string[] {
  if (!artifacts) return [];
  return Array.isArray(artifacts) ? artifacts : Object.keys(artifacts);
}
export function Artifacts({
  s,
  open,
}: {
  s: AgentSnapshot;
  open: (p: string) => void;
}) {
  if (s.evidence_status !== "accepted") return <small>暂无已验收产物</small>;
  const files = artifactPaths(s.artifacts);
  return files.length ? (
    <Files
      changes={Object.fromEntries(files.map((f) => [f, "↗"]))}
      open={open}
    />
  ) : (
    <small>未列出验收产物</small>
  );
}
export function Statistics({ s }: { s: AgentSnapshot }) {
  const stats = s.statistics;
  return (
    <Section title="运行统计">
      <div className="metrics">
        {[
          ["执行时长", stats?.["Run Time"]],
          ["工具调用", s.tools?.reduce((n, t) => n + t.call_count, 0)],
          ["AI 消息", stats?.["AI-Message"]],
          ["消息总数", stats?.MessageCount],
        ].map(([k, v]) => (
          <div key={String(k)}>
            <small>{String(k)}</small>
            <b>{String(v ?? "—")}</b>
          </div>
        ))}
      </div>
      <details>
        <summary>模型与上下文</summary>
        {Object.entries(stats ?? {}).map(([k, v]) => (
          <div className="between small" key={k}>
            <small>{k}</small>
            {pretty(v)}
          </div>
        ))}
      </details>
      <details>
        <summary>工具调用明细</summary>
        {s.tools?.map((t) => (
          <div key={t.name} className="between small">
            <span>{t.name}</span>
            <span>
              {t.is_hot ? "执行中 " : ""}
              {t.call_count}
            </span>
          </div>
        ))}
      </details>
      {!!s.warnings?.length && (
        <details>
          <summary>警告 · {s.warnings.length}</summary>
          <pre>{pretty(s.warnings)}</pre>
        </details>
      )}
    </Section>
  );
}
export function History({
  s,
  call,
  navigate,
}: {
  s: AgentSnapshot;
  call: Query;
  navigate: Navigate;
}) {
  const [subs, toggle] = useState(!!s.sub_id),
    [cursor, setCursor] = useState({ after: "", before: "" });
  const [page, setPage] = useState<HistoryPage>(),
    [err, fail] = useState("");
  useEffect(() => {
    let stale = false;
    setPage(undefined);
    fail("");
    call<HistoryPage>({
      action: "history",
      clientId: subs ? s.client_id : undefined,
      subId: undefined,
      subAttempt: undefined,
      ...cursor,
    })
      .then((p) => {
        if (!stale) setPage(p);
      })
      .catch((e) => {
        if (!stale) fail(e.message);
      });
    return () => {
      stale = true;
    };
  }, [subs, cursor, s.client_id]);
  const rows = page?.history ?? page?.subs;
  return (
    <>
      <div className="between">
        <h2>{subs ? "子任务尝试" : "执行历史"}</h2>
        {s.agent_role !== "single" && (
          <button
            className="btn"
            onClick={() => {
              toggle(!subs);
              setCursor({ after: "", before: "" });
            }}
          >
            {subs ? "所有执行" : "查看本次 Sub 尝试"}
          </button>
        )}
      </div>
      {err && <p className="red">{err}</p>}
      <p className="small dim">当前查看　{s.client_id}</p>
      <div className="card">
        {rows?.map((r) => {
          return (
            <button
              key={[r.client_id, r.sub_id, r.sub_attempt].join("/")}
              className="item"
              onClick={() =>
                navigate({
                  ...targetOf(r),
                  taskId: s.task_id,
                  historical: true,
                })
              }
            >
              <Icon name="history" />
              <span className="grow">
                <b>
                  {subs
                    ? `${r.display_name || r.sub_id} · 尝试 ${r.sub_attempt}`
                    : r.client_id}
                </b>
                <small>
                  {r.started_at
                    ? new Date(r.started_at * 1000).toLocaleString()
                    : r.workflow}{" "}
                  {r.evidence_status}
                </small>
              </span>
              <Status state={r.status} />
              <Icon name="right" />
            </button>
          );
        })}
      </div>
      {rows && !rows.length && <small>尚无归档记录</small>}
      <div className="row">
        {page?.has_previous && (
          <button onClick={() => setCursor({ before: page.first, after: "" })}>
            上一页
          </button>
        )}
        {page?.has_more && (
          <button onClick={() => setCursor({ before: "", after: page.cursor })}>
            下一页
          </button>
        )}
      </div>
    </>
  );
}
export function Results({
  summaryEnabled,
  filesEnabled,
  s,
  call,
  open,
}: {
  s: AgentSnapshot;
  call: Query;
  open: (p: string) => void;
  summaryEnabled: boolean;
  filesEnabled: boolean;
}) {
  const [data, set] = useState<ResultView>(),
    [err, fail] = useState("");
  const accepted =
    s.evidence_status === "accepted" && s.task_outcome === "succeeded";
  const summary = accepted && summaryEnabled;
  const report = data?.report;
  const stage = stagesOf(s).find((st) => st.index === s.stage_index);
  useEffect(() => {
    let stale = false;
    set(undefined);
    fail("");
    if (summary)
      call<unknown>({ action: "result" })
        .then((value) => {
          if (!stale && value !== null) set(parseResult(value));
        })
        .catch((e) => {
          if (!stale) fail(e.message);
        });
    return () => {
      stale = true;
    };
  }, [summary, s.client_id]);
  return (
    <>
      <div className="between">
        <h2>{s.dut_name} 验证结果</h2>
        {filesEnabled && report && artifactPaths(s.artifacts).includes(report) && (
          <button className="btn" onClick={() => open(report)}>
            <Icon name="file" />
            查看报告
          </button>
        )}
      </div>
      {!accepted && stage && (
        <div className="card padded stack">
          <h3>当前阶段 · {stage.title || stage.name}</h3>
          <p>{s.recovery?.issue?.summary || "本次执行尚未通过验收。"}</p>
        </div>
      )}
      <div className="row wrap">
        <Status state={s.status} />
        <span>
          {accepted
            ? "工作流执行完成 · 产物已验收"
            : `任务结果 ${s.task_outcome ?? "未定"} · 证据 ${s.evidence_status ?? "未验收"}`}
        </span>
      </div>
      {err && <p className="red">{err}</p>}
      {data && (
        <>
          <div
            className={
              "note " +
              (["FAIL", "INCOMPLETE"].includes(data.status) ? "reject" : "")
            }
          >
            <b>
              {data.title} · {data.status}
            </b>
            　{data.run}
          </div>
          <div className="stats">
            {Object.entries(data.metrics).map(([key, value]) => (
              <div key={key}>
                <small>{key}</small>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          {Object.keys(data.percentages).length > 0 && (
            <section className="card padded stack">
              {Object.entries(data.percentages).map(([key, v]) => (
                <div key={key}>
                  <div className="between">
                    {key}
                    <b>{v === null ? "未采集" : v.toFixed(2) + "%"}</b>
                  </div>
                  {v !== null && (
                    <div className="bar">
                      <div style={{ width: v + "%" }} />
                    </div>
                  )}
                </div>
              ))}
            </section>
          )}
          {data.sections.map((section, index) => (
            <details key={index} className="card padded">
              <summary>{section.title}</summary>
              <pre>{section.detail}</pre>
              {filesEnabled &&
                section.links.map((path) => (
                  <button
                    className="file"
                    key={path}
                    onClick={() => open(path)}
                  >
                    <Icon name="file" />
                    {path}
                  </button>
                ))}
            </details>
          ))}
        </>
      )}
      <section className="card padded">
        <h3>验收产物</h3>
        {filesEnabled ? (
          <Artifacts s={s} open={open} />
        ) : (
          <small>服务器未提供产物预览</small>
        )}
      </section>
      {!data && (
        <small>
          任务验收仅说明交付状态。DUT 验证结论请以本次执行的报告为准。
        </small>
      )}
    </>
  );
}
