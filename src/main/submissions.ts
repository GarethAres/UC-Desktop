/** One unresolved workflow per authority. Persist only opaque IDs and a request digest. */
import { createHash, randomUUID } from "node:crypto";
import { readFile, mkdir, unlink, writeFile, link } from "node:fs/promises";
import path from "node:path";
import type { LaunchRequest } from "../shared/types";

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
type Pending = { id: string; key: string };
export class Submissions {
  private current?: Pending;
  private busy = false;
  private readonly file?: string;
  constructor(directory?: string, authority?: string[]) {
    if (directory)
      this.file = path.join(
        directory,
        "submissions",
        digest(authority) + ".json",
      );
  }
  private async read(): Promise<Pending | undefined> {
    if (!this.file) return this.current;
    let data: string;
    try {
      data = await readFile(this.file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    const p = JSON.parse(data);
    if (
      !p ||
      typeof p.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(p.id) ||
      typeof p.key !== "string" ||
      !/^[0-9a-f]{64}$/.test(p.key) ||
      Object.keys(p).length !== 2
    )
      throw new Error("待确认提交记录损坏，请核对任务后检查本地记录");
    return p;
  }
  async pending() {
    return (await this.read())?.id ?? null;
  }
  private async store(p: Pending) {
    if (!this.file) {
      this.current = p;
      return;
    }
    await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = this.file + "." + randomUUID();
    await writeFile(temp, JSON.stringify(p), { flag: "wx", mode: 0o600 });
    try {
      await link(temp, this.file);
    } finally {
      await unlink(temp);
    }
  }
  private async clear(id: string) {
    if ((await this.pending()) !== id)
      throw new Error("提交记录已变更，请重新查询");
    if (this.file) await unlink(this.file);
    else this.current = undefined;
  }
  async dismiss(id: string) {
    if (this.busy) throw new Error("正在提交，暂不能清除记录");
    this.busy = true;
    try {
      await this.clear(id);
    } finally {
      this.busy = false;
    }
  }
  async submit(
    workflow: LaunchRequest,
    id: string,
    post: (key: string) => Promise<any>,
  ) {
    if (this.busy) throw new Error("正在提交，请等待结果");
    this.busy = true;
    try {
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error("提交标识无效");
      const key = digest(
        Object.entries(workflow).sort(([a], [b]) => a.localeCompare(b, "en")),
      );
      const pending = await this.read();
      if (pending && pending.key !== key)
        throw new Error("存在未确认的提交，请先查询回执或明确放弃原请求");
      const token = pending?.id ?? id;
      if (!pending) await this.store({ id: token, key });
      const response = await post(token);
      if (
        !response ||
        (!(typeof response.task_id === "string" && response.task_id.length) &&
          response.accepted !== false)
      )
        throw new Error("未收到有效的任务回执，请核对任务状态");
      await this.clear(token);
      return response;
    } finally {
      this.busy = false;
    }
  }
}
