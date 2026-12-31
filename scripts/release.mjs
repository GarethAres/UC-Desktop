/** Assemble one release on the destination filesystem. Only replace generated artifacts. */
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";

async function checkWheels(directory, requireComplete) {
  const missing = new Set([
    "desktop-extra.txt",
    "ucagent",
    "uc_desktop",
    "uc_desktop_client",
  ]);
  for (const file of await readdir(directory, { withFileTypes: true })) {
    const name =
      file.name === "desktop-extra.txt"
        ? file.name
        : /^(ucagent|uc_desktop|uc_desktop_client)-[0-9][^-]*-[^-]+-[^-]+-[^-]+\.whl$/i
            .exec(file.name)?.[1]
            .toLowerCase();
    if (!file.isFile() || !name)
      throw new Error("Unexpected file in " + directory + ": " + file.name);
    if (!missing.delete(name) && requireComplete)
      throw new Error("Duplicate wheel for " + name);
  }
  if (requireComplete && missing.size)
    throw new Error("Missing release files: " + [...missing].join(", "));
}

export async function buildRelease(destination, bundle, deb, build) {
  await mkdir(destination, { recursive: true });
  const stage = await mkdtemp(path.join(destination, ".build-"));
  const next = path.join(stage, "release");
  const previous = path.join(stage, "previous");
  let keepStage = false;
  try {
    await build(stage);
    const outputs = [bundle, bundle + ".tar.gz", "wheels"];
    if (deb) outputs.push(deb);
    const existing = await readdir(destination);
    const replacing = existing.filter(
      (name) =>
        outputs.includes(name) ||
        (deb && /^uc-desktop_[0-9][\w.+~-]*_amd64\.deb$/.test(name)),
    );
    await checkWheels(path.join(next, "wheels"), true);
    if (existing.includes("wheels"))
      await checkWheels(path.join(destination, "wheels"), false);
    await mkdir(previous);
    const moves = [];
    async function move(from, to, name) {
      const src = path.join(from, name),
        dest = path.join(to, name);
      await rename(src, dest);
      moves.push([dest, src]);
    }
    try {
      for (const name of replacing) await move(destination, previous, name);
      for (const name of outputs) await move(next, destination, name);
    } catch (error) {
      try {
        for (const [from, to] of moves.reverse()) await rename(from, to);
      } catch (rollbackError) {
        keepStage = true;
        throw new AggregateError(
          [error, rollbackError],
          "Release recovery required in " + stage,
        );
      }
      throw error;
    }
  } finally {
    if (!keepStage) await rm(stage, { recursive: true, force: true });
  }
}
