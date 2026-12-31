import type { Request } from "./types";

export const featureLabels = {
  task_changes: "增量更新",
  actor_files: "工作区文件",
  actor_history: "执行历史",
  actor_logs: "日志",
  operation_query: "操作回执",
  review: "人工审核",
  command_confirmation: "Console 命令",
  guidance: "发送指导",
  workbench: "工作台扩展",
  submission_query: "提交查询",
  related_tasks: "跨页关联任务",
  result_view: "应用结果摘要",
  task_search: "任务筛选",
};
export function requiredFeature(
  r: Request,
): keyof typeof featureLabels | undefined {
  switch (r.action) {
    case "tasks":
      return r.query || r.filter ? "task_search" : undefined;
    case "changes":
      return "task_changes";
    case "history":
      return "actor_history";
    case "logs":
      return "actor_logs";
    case "file":
    case "files":
      return "actor_files";
    case "operation":
    case "operations":
      return "operation_query";
    case "related":
      return "related_tasks";
    case "result":
      return "result_view";
    case "submission":
      return "submission_query";
    case "start":
    case "catalog":
    case "issues":
    case "artifact":
    case "stage":
      return "workbench";
    case "act":
      switch (r.body?.action) {
        case "review":
          return "review";
        case "guidance":
          return "guidance";
        case "command":
          return "command_confirmation";
      }
  }
}
