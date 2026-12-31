import { useState } from "react";
import { App } from "./App";
import type { DesktopAPI, Reply } from "../shared/types";

function bridge(code: string): DesktopAPI {
  async function invoke<T>(method: string, input?: unknown): Promise<Reply<T>> {
    const res = await fetch("/bridge", {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      headers: {
        Authorization: "Bearer " + code,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ method, input }),
    });
    if (!res.ok) throw new Error("访问被拒绝，请检查访问码和预览地址");
    return res.json();
  }
  return {
    preferences: () => invoke("preferences"),
    manage: async () => ({ ok: false, error: "预览项目由服务端管理" }),
    attach: async () => ({ ok: false, error: "预览服务仅允许访问指定项目" }),
    launch: () => invoke("launch"),
    stop: (id) => invoke("stop", id),
    request: (r) => invoke("request", r),
    launchLog: () => invoke("launchLog"),
    choose: async () => ({ ok: false, error: "浏览器项目由服务端指定" }),
  };
}
export function BrowserGate() {
  const [ready, setReady] = useState(false),
    [error, fail] = useState(""),
    [code, setCode] = useState(""),
    [busy, setBusy] = useState(false);
  if (ready) return <App />;
  async function enter() {
    const trimmed = code.trim();
    if (busy || !trimmed) return;
    setBusy(true);
    fail("");
    try {
      const api = bridge(trimmed);
      const reply = await api.preferences();
      if (!reply.ok) throw new Error(reply.error);
      window.desktop = api;
      setCode("");
      setReady(true);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="modal-backdrop">
      <section className="settings-modal stack">
        <div className="row">
          <span className="uc-shell-brand-mark">UC</span>
          <h2>UCAgent</h2>
        </div>
        <p>输入预览服务指定的访问码，打开该服务绑定的项目。</p>
        <input
          type="password"
          aria-label="访问码"
          autoComplete="off"
          disabled={busy}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) void enter();
          }}
        />
        {error && (
          <p role="alert" className="red">
            {error}
          </p>
        )}
        <button
          className="primary"
          disabled={busy || !code.trim()}
          onClick={enter}
        >
          {busy ? "正在连接…" : "连接项目"}
        </button>
      </section>
    </div>
  );
}
