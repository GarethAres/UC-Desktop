import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  initialProject,
  localLaunch,
  rememberLaunch,
  resolveRuntime,
} from "../src/main/runtime";
import type {
  LocalRuntime,
  Preferences,
  ProjectSettings,
} from "../src/shared/types";

const caller: LocalRuntime = {
  kind: "caller",
  python: "/env/bin/python",
  source: "/src",
  version: "1.2.3",
};
const defaults: ProjectSettings = {
  project: "/project",
  useDefault: true,
  python: "",
  source: "",
  config: "",
  toolPath: "",
  backend: "",
};
const custom = {
  project: "/project",
  python: "/custom/bin/python",
  source: "/other",
  config: "",
  toolPath: "",
  backend: "",
};

test("the caller takes priority over the bundle and defaults to the working directory", async () => {
  const resolve = (value: unknown) =>
    resolveRuntime(JSON.stringify(value), true, "/app", "/app/electron");
  assert.deepEqual(await resolve(caller), caller);
  assert.equal(initialProject(undefined, caller), process.cwd());
  assert.equal(initialProject("/another", caller), "/another");
  assert.equal(
    initialProject(undefined, { ...caller, kind: "bundled" }),
    undefined,
  );
  for (const invalid of [
    { python: "relative" },
    { source: "" },
    { version: "" },
    { kind: "other" },
    { extra: true },
  ]) {
    await assert.rejects(resolve({ ...caller, ...invalid }));
  }
});

test("a moved bundle resolves paths relative to Electron and rejects escaping paths", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "desktop-runtime-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  async function load(python: string) {
    await writeFile(
      path.join(dir, "runtime.json"),
      JSON.stringify({ python, source: "runtime/lib", version: "1.0" }),
    );
    return resolveRuntime(
      undefined,
      true,
      "/other",
      path.join(dir, "electron"),
    );
  }
  assert.deepEqual(await load("runtime/bin/python"), {
    kind: "bundled",
    python: path.join(dir, "runtime/bin/python"),
    source: path.join(dir, "runtime/lib"),
    version: "1.0",
  });
  for (const invalid of [
    "runtime/../python",
    "/env/bin/python",
    "somewhere/python",
  ])
    await assert.rejects(load(invalid), /应用目录/);
});

test("the launcher override lasts one session and explicit local choices still work", () => {
  const prefs: Preferences = { project: custom, defaults, saved: [custom] };
  assert.throws(() => localLaunch(prefs, defaults), /默认 UCAgent 环境不可用/);
  assert.throws(
    () => localLaunch(prefs, { ...defaults, python: custom.python }),
    /默认环境/,
  );
  prefs.runtime = caller;
  const launch = localLaunch(prefs, defaults);
  assert.equal(launch.effective.python, caller.python);
  assert.equal(launch.effective.source, caller.source);
  rememberLaunch(prefs, launch.settings);
  assert.deepEqual(prefs.saved, [custom]);
  assert.deepEqual(localLaunch(prefs, custom).effective, custom);
  prefs.runtime = { ...caller, kind: "bundled" };
  rememberLaunch(prefs, defaults);
  assert.deepEqual(prefs.saved, [defaults]);
  rememberLaunch(prefs, custom);
  assert.deepEqual(prefs.saved, [custom]);
});
