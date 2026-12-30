import { Icon } from "./Workbench";
import ReactMarkdown from "react-markdown";
import type { EventRow, Reply } from "../shared/types";
import { grouped, type Transcript } from "./events";
export const empty = (): Transcript => ({ rows: [], notice: "" });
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
export const label = (s?: string) => (s ? names[s] || s : "未知");
export const pretty = (x: unknown) =>
  typeof x === "string" ? x : JSON.stringify(x, null, 2);
export const strip = (s: string) => s.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
export async function unwrap<T>(p: Promise<Reply<T>>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
export function Markdown({ text }: { text: string }) {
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
export function Events({ rows, role }: { rows: EventRow[]; role: string }) {
  return (
    <>
      {grouped(rows).map((row) => {
        if (
          row.message_role === "user" ||
          row.source === "user" ||
          row.kind === "user_input"
        )
          return (
            <article key={row.id} className="user-message">
              <div className="sender">你</div>
              <Markdown text={row.content ?? row.text} />
              {row.truncated && <small>此条消息已截断</small>}
            </article>
          );
        const message =
          row.kind === "message" &&
          !["tool", "tool_call", "system", "user"].includes(
            row.message_role || "",
          );
        return message ? (
          <article className="assistant-message" key={row.id}>
            <div className="sender">
              <span className="avatar">
                <Icon
                  name={
                    role === "Super"
                      ? "layers"
                      : role === "Global"
                        ? "spark"
                        : "box"
                  }
                />
              </span>
              {row.source === "model" || row.source === "backend"
                ? role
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
export function ErrorBanner({
  error,
  clear,
}: {
  error: string;
  clear: () => void;
}) {
  return error ? (
    <div className="error-banner" role="alert">
      <span>{error}</span>
      <button onClick={clear} aria-label="关闭错误提示">
        ×
      </button>
    </div>
  ) : null;
}
export function Composer({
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
    <div className="inputbox">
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
      <div className="composer-footer between">
        <div>{children}</div>
        <button
          className="send primary"
          disabled={disabled || busy || !value.trim()}
          onClick={send}
          aria-label="发送消息"
        >
          <Icon name="send" size={19} />
        </button>
      </div>
    </div>
  );
}
