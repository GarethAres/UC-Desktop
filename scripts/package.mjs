/** Bundle the already-built app with the pinned Electron Linux runtime. */
import { cp, mkdir, writeFile, chmod, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { execFileSync } from "node:child_process";
const require = createRequire(import.meta.url);
if (process.platform !== "linux")
  throw new Error("This release script currently packages Linux only.");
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
    version: "0.2.0",
    main: "dist/main/index.cjs",
  }),
);
const launcher =
  '#!/bin/sh\nAPP_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$APP_DIR/electron" "$@"\n';
await writeFile(path.join(output, "UC-DeskTop"), launcher);
await chmod(path.join(output, "UC-DeskTop"), 0o755);
await cp("README.md", path.join(output, "README.md"));
await cp("docs", path.join(output, "docs"), { recursive: true });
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
