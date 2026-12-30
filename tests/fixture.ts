/** Disposable project with a real Global/Master/Super/Sub stack and a scripted model only. */
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import path from "node:path";
export async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "uc-desktop-global-"));
  const project = path.join(root, "project");
  await mkdir(project);
  for (const dut of ["Alpha", "Beta", "Gamma"]) {
    await mkdir(path.join(project, dut));
    await writeFile(
      path.join(project, dut, dut + ".v"),
      `module ${dut}; endmodule\n`,
    );
  }
  const source = path.resolve(process.env.UCAGENT_SOURCE || "UCAgent");
  const fixturePath = path.resolve("tests/fixture");
  const config = path.join(root, "fixture.yaml");
  await writeFile(
    config,
    JSON.stringify(
      {
        applications: [],
        common: {
          agent: {
            backend: {
              key_name: "desktop_fixture",
              desktop_fixture: { clss: "fixture_backend.FixtureBackend" },
            },
            langfuse: { enable: false },
          },
        },
        plugin: { search_paths: [fixturePath] },
        management: {
          catalog: {
            allowed_workflows: ["desktop-fixture:verify"],
            application_selectors: [fixturePath],
          },
          max_parallel_supers: 2,
        },
      },
      null,
      2,
    ),
  );
  const python =
    process.env.UCAGENT_PYTHON || path.join(source, ".venv/bin/python");
  const marker = crypto.randomUUID();
  await writeFile(path.join(root, ".fixture-id"), marker, {
    flag: "wx",
    mode: 0o600,
  });
  return {
    root,
    project,
    settings: {
      project,
      source,
      python,
      config,
      backend: "",
      toolPath: "",
    },
    env: {
      ...process.env,
      HOME: root,
      PYTHONPATH: [fixturePath, process.env.PYTHONPATH]
        .filter(Boolean)
        .join(path.delimiter),
    },
    async clean() {
      // Global can detach while the fixture's automatic Master still has pending tasks.
      await promisify(execFile)(
        python,
        [path.resolve("tests/stop_fixture.py"), root, marker],
        {
          cwd: source,
          env: { ...process.env, PYTHONPATH: source },
          timeout: 60000,
        },
      );
      await rm(root, { recursive: true, force: true });
    },
  };
}
export async function until<T>(
  get: () => Promise<T>,
  test: (value: T) => boolean,
  timeout = 90000,
): Promise<T> {
  const end = Date.now() + timeout;
  let value: T;
  do {
    value = await get();
    if (test(value)) return value;
    await new Promise((r) => setTimeout(r, 400));
  } while (Date.now() < end);
  throw new Error("Timed out: " + JSON.stringify(value));
}
