import type { Changes, Request, TaskPage } from "../shared/types";
type Query = (
  request: Omit<Request, "connectionId">,
) => Promise<TaskPage | Changes>;
export async function refreshTasks(
  request: Query,
  selection: { after: string; before: string; query?: string; filter?: string },
  previous?: TaskPage,
) {
  const reload = () =>
    request({ action: "tasks", ...selection }) as Promise<TaskPage>;
  if (!previous) return reload();
  let page = previous;
  for (let i = 0; i < 4; i++) {
    const delta = (await request({
      action: "changes",
      after: page.watermark,
      visible: page.agents.map((row) => row.task_id),
    })) as Changes;
    if (delta.reload_page) return reload();
    const updates = new Map(delta.updated.map((row) => [row.task_id, row]));
    const removed = new Set(delta.removed);
    page = {
      ...page,
      watermark: delta.cursor,
      agents: page.agents
        .filter((row) => !removed.has(row.task_id))
        .map((row) => updates.get(row.task_id) ?? row),
    };
    if (!delta.has_more) break;
  }
  return page;
}
