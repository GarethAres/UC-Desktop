/** Bound visible events and aggregate only explicitly correlated stream fragments. */
import type { EventPage, EventRow } from "../shared/types";
export interface Transcript {
  generation?: string;
  cursor?: number;
  rows: EventRow[];
  notice: string;
  unavailable?: string;
}
export function appendPage(previous: Transcript, page: EventPage): Transcript {
  const switched =
    page.reset ||
    (!!previous.generation && previous.generation !== page.generation);
  let rows = switched ? [] : [...previous.rows];
  const ids = new Set(rows.map((r) => r.id));
  for (const row of page.data)
    if (!ids.has(row.id)) {
      rows.push(row);
      ids.add(row.id);
    }
  let notice = page.reset
    ? "服务已重启，当前显示新执行的输出。"
    : page.gap
      ? "较早输出已不在实时缓冲中，当前记录不完整。"
      : switched
        ? ""
        : previous.notice;
  let size = rows.reduce((n, r) => n + (r.content ?? r.text).length, 0);
  while (rows.length > 1200 || (rows.length > 1 && size > 600000)) {
    const removed = rows.shift()!;
    size -= (removed.content ?? removed.text).length;
    notice = "已移除较早的界面输出；请在工作区查看完整日志。";
  }
  return { generation: page.generation, cursor: page.cursor, rows, notice };
}
export function grouped(rows: EventRow[]): EventRow[] {
  const output: EventRow[] = [];
  for (const row of rows) {
    const last = output.at(-1);
    const body = row.content ?? row.text;
    if (
      last &&
      row.message_id &&
      row.message_id === last.message_id &&
      row.message_role === last.message_role &&
      row.tool_call_id === last.tool_call_id &&
      row.kind === last.kind &&
      row.client_id === last.client_id &&
      row.task_id === last.task_id &&
      row.sub_id === last.sub_id &&
      row.sub_attempt === last.sub_attempt &&
      row.operation_id === last.operation_id &&
      (last.content ?? last.text).length + body.length < 100000
    ) {
      last.content = (last.content ?? last.text) + body;
      last.truncated ||= row.truncated;
    } else output.push({ ...row });
  }
  return output;
}
