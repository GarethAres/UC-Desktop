/** Bundle the already-built app with the pinned Electron Linux runtime. */
import { cp, mkdir, writeFile, chmod, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { execFileSync } from "node:child_process";
const require = createRequire(import.meta.url);
if (process.platform !== "linux")
  throw new Error("This release script currently packages Linux only.");
const { version } = require("../package.json");
const electron = require("electron");
const output = path.resolve(`release/UC-DeskTop-linux-${process.arch}`);
// Replace only this script's generated package so removed application assets do not survive.
await rm(output, { recursive: true, force: true });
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
    "release/wheels",
    output,
  ],
  { stdio: "inherit" },
);
execFileSync(
  "tar",
  [
    "-czf",
    output + ".tar.gz",
    "-C",
    path.dirname(output),
    path.basename(output),
  ],
  { stdio: "inherit" },
);
console.log(output + "\n" + output + ".tar.gz");
