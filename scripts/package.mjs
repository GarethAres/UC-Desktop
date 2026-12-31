/** Bundle the already-built app with the pinned Electron Linux runtime. */
import { cp, mkdir, writeFile, chmod } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { buildRelease } from "./release.mjs";
const require = createRequire(import.meta.url);
if (process.platform !== "linux")
  throw new Error("This release script currently packages Linux only.");
const { version } = require("../package.json");
const electron = require("electron");
const bundle = `UC-DeskTop-linux-${process.arch}`;
const deb = process.argv.includes("--deb");
await buildRelease(
  path.resolve("release"),
  bundle,
  deb ? `uc-desktop_${version}_amd64.deb` : undefined,
  async (stage) => {
    for (const file of ["setup.py", "pyproject.toml", "package.json"]) {
      await cp(file, path.join(stage, file));
    }
    const output = path.join(stage, "release", bundle);
    await mkdir(output, { recursive: true });
    await cp(path.dirname(electron), output, { recursive: true });
    const appRoot = path.join(output, "resources/app");
    await mkdir(appRoot, { recursive: true });
    await cp("dist", path.join(appRoot, "dist"), { recursive: true });
    await writeFile(
      path.join(appRoot, "package.json"),
      JSON.stringify({
        name: "uc-desktop",
        version,
        main: "dist/main/index.cjs",
      }),
    );
    await cp("scripts/desktop_entry.py", path.join(output, "__init__.py"));
    await cp("uc-desktop", path.join(output, "uc-desktop"));
    await chmod(path.join(output, "uc-desktop"), 0o755);
    await cp("README.md", path.join(output, "README.md"));
    await cp("docs", path.join(output, "docs"), { recursive: true });
    // Normalize permissions before building the client wheel so restrictive umasks (e.g. 0077)
    // do not produce unreadable files inside the wheel or portable tarball.
    execFileSync("chmod", ["-R", "a+rX,go-w", output]);
    execFileSync(
      "uv",
      [
        "run",
        "--no-project",
        "--isolated",
        "--python",
        "3.12",
        "--with",
        "setuptools-scm",
        "--with",
        "packaging",
        "--with",
        "tomlkit",
        "python",
        "scripts/package_runtime.py",
        output,
      ],
      { stdio: "inherit" },
    );
    execFileSync("chmod", ["-R", "a+rX,go-w", output]);
    execFileSync(
      "tar",
      [
        "--owner=0",
        "--group=0",
        "-czf",
        output + ".tar.gz",
        "-C",
        path.dirname(output),
        path.basename(output),
      ],
      { stdio: "inherit" },
    );
    if (deb)
      execFileSync(process.execPath, [path.resolve("scripts/debian.mjs")], {
        cwd: stage,
        stdio: "inherit",
      });
  },
);
console.log("Built", bundle, "and matching wheels in release/");
