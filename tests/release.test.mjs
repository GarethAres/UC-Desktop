import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  writeFile,
  rm,
} from "node:fs/promises";
import { buildRelease } from "../scripts/release.mjs";

test("publish complete versions, preserve unrelated files and roll back incomplete builds", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "desktop-release-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bundle = "UC-DeskTop-linux-x64";
  await writeFile(path.join(root, "notes"), "keep");
  function build(v, { omitDeb, extra, omit } = {}) {
    const deb = `uc-desktop_${v}_amd64.deb`;
    return buildRelease(root, bundle, deb, async (stage) => {
      const out = path.join(stage, "release");
      await mkdir(path.join(out, bundle), { recursive: true });
      await mkdir(path.join(out, "wheels"));
      for (const file of [
        bundle + "/runtime.json",
        bundle + ".tar.gz",
        "wheels/desktop-extra.txt",
        ...["ucagent", "uc_desktop", "uc_desktop_client"].map(
          (n) => `wheels/${n}-${v}-py3-none-any.whl`,
        ),
      ]) {
        if (file !== omit) await writeFile(path.join(out, file), v);
      }
      if (extra) await writeFile(path.join(out, "wheels", extra), v);
      if (!omitDeb) await writeFile(path.join(out, deb), v);
    });
  }
  await build("1.0");
  await build("2.0");
  await assert.rejects(build("3.0", { omitDeb: true }), { code: "ENOENT" });
  await assert.rejects(
    build("3.0", { extra: ".gitignore" }),
    /Unexpected file/,
  );
  await assert.rejects(
    build("3.0", { extra: "ucagent-1-py3-none-any.whl" }),
    /Duplicate wheel/,
  );
  await assert.rejects(
    build("3.0", { omit: "wheels/desktop-extra.txt" }),
    /Missing release files/,
  );
  assert.deepEqual(
    (await readdir(root)).sort(),
    [
      bundle,
      bundle + ".tar.gz",
      "notes",
      "uc-desktop_2.0_amd64.deb",
      "wheels",
    ].sort(),
  );
  const files = await readdir(path.join(root, "wheels"));
  assert.equal(files.length, 4);
  for (const file of [
    ...files.map((n) => "wheels/" + n),
    bundle + "/runtime.json",
    bundle + ".tar.gz",
    "uc-desktop_2.0_amd64.deb",
  ]) {
    assert.equal(await readFile(path.join(root, file), "utf8"), "2.0");
  }
  await writeFile(path.join(root, "wheels", "my.notes"), "keep");
  await assert.rejects(build("4.0"), /my.notes/);
  assert.equal(
    await readFile(path.join(root, "wheels", "my.notes"), "utf8"),
    "keep",
  );
});
