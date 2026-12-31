/** The process that launched the desktop supplies the default. Projects persist the selection only. */
import path from "node:path";
import { access, readFile } from "node:fs/promises";
import type {
  LocalRuntime,
  Preferences,
  ProjectSettings,
} from "../shared/types";
import { localSettings, remember } from "./preferences";
import { text } from "./client";

function validate(value: LocalRuntime): LocalRuntime {
  if (
    !value ||
    Object.keys(value).length !== 4 ||
    !["bundled", "installed", "caller"].includes(value.kind) ||
    !path.isAbsolute(text(value.python, "Python", 4096)) ||
    !path.isAbsolute(text(value.source, "UCAgent", 4096)) ||
    !text(value.version, "UCAgent 版本", 200)
  )
    throw new Error("UCAgent 启动环境无效");
  return value;
}

export async function resolveRuntime(
  binding: string | undefined,
  packaged: boolean,
  appRoot: string,
  exe: string,
): Promise<LocalRuntime | undefined> {
  if (binding !== undefined) return validate(JSON.parse(binding));
  const root = path.dirname(exe);
  if (packaged) {
    const manifest = JSON.parse(
      await readFile(path.join(root, "runtime.json"), "utf8"),
    );
    if (!manifest || Object.keys(manifest).length !== 3)
      throw new Error("配套运行环境清单无效");
    function relative(value: string) {
      if (
        typeof value !== "string" ||
        !value.startsWith("runtime/") ||
        value.split("/").includes("..")
      )
        throw new Error("配套环境必须位于应用目录下");
      return path.join(root, value);
    }
    return validate({
      kind: "bundled",
      version: manifest.version,
      python: relative(manifest.python),
      source: relative(manifest.source),
    });
  }
  const source = path.join(appRoot, "UCAgent");
  const python = path.join(source, ".venv/bin/python");
  try {
    await access(path.join(source, "ucagent/__init__.py"));
    await access(python);
    return { kind: "development", version: "", source, python };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function initialProject(
  project: string | undefined,
  runtime?: LocalRuntime,
) {
  return project || (runtime?.kind === "caller" ? process.cwd() : undefined);
}

export function localLaunch(prefs: Preferences, input: ProjectSettings) {
  const settings = localSettings(input);
  if (!settings.useDefault) return { settings, effective: settings };
  const runtime = prefs.runtime;
  if (!runtime)
    throw new Error("默认 UCAgent 环境不可用，请选择自定义本地环境");
  const { useDefault, ...base } = settings;
  return {
    settings,
    runtime,
    effective: { ...base, python: runtime.python, source: runtime.source },
  };
}

export function rememberLaunch(prefs: Preferences, settings: ProjectSettings) {
  // Opening through ucagent desktop is a one-time override of saved custom paths.
  const previous = prefs.saved?.find(
    (p) => "project" in p && p.project === settings.project,
  );
  if (
    prefs.runtime?.kind === "caller" &&
    settings.useDefault &&
    previous &&
    "project" in previous &&
    !previous.useDefault
  )
    remember(prefs, {
      ...previous,
      config: settings.config,
      backend: settings.backend,
      toolPath: settings.toolPath,
    });
  else remember(prefs, settings);
}
