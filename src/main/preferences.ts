/** Validate and persist only connection descriptions. Credentials never enter the history. */
import type { Preferences, ProjectSettings, Recent } from "../shared/types";
import { parseTarget } from "./attachment";
import { text } from "./client";

const localKeys = [
  "project",
  "python",
  "source",
  "config",
  "backend",
  "toolPath",
] as const;

export function localSettings(value: ProjectSettings): ProjectSettings {
  if (
    !value ||
    Object.keys(value).some(
      (k) => k !== "useDefault" && !localKeys.some((key) => key === k),
    )
  )
    throw new Error("本地项目设置无效");
  for (const key of localKeys) text(value[key], key, 4096);
  const { project, python, source, config, backend, toolPath } = value;
  if ("useDefault" in value && (value.useDefault !== true || python || source))
    throw new Error("默认环境不能同时指定 Python 或源码路径");
  if (
    ![
      project,
      ...(value.useDefault ? [] : [python]),
      ...[source, config].filter(Boolean),
      ...(toolPath ? toolPath.split(":") : []),
    ].every((p) => p.startsWith("/"))
  )
    throw new Error("请填写本地项目、Python 和其他已选文件或目录的绝对路径");
  return {
    project,
    python,
    source,
    config,
    backend,
    toolPath,
    ...(value.useDefault ? { useDefault: true as const } : {}),
  };
}

function recentItem(value: Recent): Recent {
  if (!("target" in value)) return localSettings(value);
  const { target, workspace } = value;
  parseTarget(target);
  if (
    Object.keys(value).length !== 2 ||
    !text(workspace, "管理根", 4096).startsWith("/")
  )
    throw new Error("已有实例记录无效");
  return { target, workspace };
}

export function readSettings(raw: string) {
  const data = JSON.parse(raw);
  if (
    !data ||
    Object.keys(data).some(
      (k) => k !== "project" && k !== "recent" && k !== "saved",
    )
  )
    throw new Error("项目设置格式无效");
  const project = data.project === null ? null : localSettings(data.project);
  const recent: Recent[] =
    data.recent === undefined ? [] : data.recent.map(recentItem);
  if (recent.length > 8) throw new Error("最近使用列表无效");
  const saved: Recent[] =
    data.saved === undefined ? [] : data.saved.map(recentItem);
  for (const item of [...recent, ...(project ? [project] : [])]) {
    if (!saved.some((old) => same(old, item))) saved.push(item);
  }
  return { project, recent, saved };
}

function same(a: Recent, b: Recent) {
  return "target" in a
    ? "target" in b && a.target === b.target && a.workspace === b.workspace
    : "project" in b && a.project === b.project;
}

export function manage(prefs: Preferences, value: Recent, remove: boolean) {
  const item = recentItem(value);
  if (typeof remove !== "boolean") throw new Error("无效的设置操作");
  const saved = (prefs.saved ?? []).filter((old) => !same(item, old));
  prefs.saved = remove ? saved : [item, ...saved];
  if (prefs.project && same(item, prefs.project))
    prefs.project = remove ? null : (item as ProjectSettings);
  prefs.recent = (prefs.recent ?? []).flatMap((old) =>
    same(old, item) ? (remove ? [] : [item]) : [old],
  );
}

export function remember(prefs: Preferences, value: Recent) {
  const item = recentItem(value);
  manage(prefs, item, false);
  if (!("target" in item)) prefs.project = item;
  prefs.recent = [
    item,
    ...(prefs.recent ?? []).filter((old) => !same(old, item)),
  ].slice(0, 8);
}
