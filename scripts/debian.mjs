/** Ubuntu 24.04+ system install. Never change host policy while building. */
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  cp,
  writeFile,
  rm,
  readFile,
  chmod,
} from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";

if (process.platform !== "linux" || process.arch !== "x64")
  throw new Error("The Ubuntu package requires Linux x64.");
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const root = await mkdtemp(path.join(tmpdir(), "uc-deb-"));
async function file(name, content, mode = 0o644) {
  const target = path.join(root, name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content, { mode });
}
try {
  const dest = path.join(root, "opt/uc-desktop");
  await cp("release/UC-DeskTop-linux-x64", dest, {
    recursive: true,
    verbatimSymlinks: true,
  });
  await file(
    "usr/bin/uc-desktop",
    '#!/bin/sh\nexec /opt/uc-desktop/uc-desktop "$@"\n',
    0o755,
  );
  await file(
    "usr/share/applications/uc-desktop.desktop",
    `[Desktop Entry]
Type=Application
Name=UCAgent
Exec=/usr/bin/uc-desktop
Terminal=false
Categories=Development;
`,
  );
  await file(
    "DEBIAN/control",
    `Package: uc-desktop
Version: ${version}
Architecture: amd64
Maintainer: GarethAres <GarethAres@users.noreply.github.com>
Depends: libgtk-3-0t64, libnss3, libasound2t64, libgbm1, libxss1, libx11-xcb1, libatk-bridge2.0-0t64, libcups2t64, libdrm2, libxkbcommon0, libxrandr2, libxcomposite1, libxdamage1, libxfixes3, libpango-1.0-0, libcairo2, apparmor (>= 4)
Recommends: openssh-client
Description: UCAgent desktop workbench for local and remote projects
`,
  );
  await file(
    "etc/apparmor.d/uc-desktop",
    `abi <abi/4.0>,
include <tunables/global>
profile uc-desktop /opt/uc-desktop/electron flags=(unconfined) {
  userns,
}
`,
  );
  await file("DEBIAN/conffiles", "/etc/apparmor.d/uc-desktop\n");
  for (const [name, action, option, suffix] of [
    ["postinst", "configure", "-r", ""],
    ["prerm", "remove", "-R", " || true"],
  ]) {
    await file(
      "DEBIAN/" + name,
      `#!/bin/sh
set -eu
if [ "$1" = "${action}" ] && [ -f /etc/apparmor.d/uc-desktop ] && aa-enabled --quiet; then
  apparmor_parser ${option} /etc/apparmor.d/uc-desktop${suffix}
fi
`,
      0o755,
    );
  }
  await chmod(root, 0o755);
  execFileSync("chmod", ["-R", "a+rX,go-w", root]);
  execFileSync(
    "dpkg-deb",
    [
      "--root-owner-group",
      "-Zxz",
      "-z2",
      "--build",
      root,
      `release/uc-desktop_${version}_amd64.deb`,
    ],
    { stdio: "inherit" },
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
