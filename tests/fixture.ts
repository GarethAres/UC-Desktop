/** Disposable project with a real Global/Master/Super/Sub stack and a scripted model only. */
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
export async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "uc-desktop-global-"));
  const project = path.join(root, "project");
  await mkdir(project);
  for (const dut of ["Alpha", "Beta"]) {
    await mkdir(path.join(project, dut));
    await writeFile(
      path.join(project, dut, dut + ".v"),
      `module ${dut}; endmodule\n`,
    );
  }
  const source = path.resolve(process.env.UCAGENT_SOURCE || "../UCAgent");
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
        multi: {
          global: {
            launch: { no_embed_tools: true },
            policy: {
              allowed_workflows: ["desktop-fixture:verify"],
              application_selectors: [fixturePath],
              max_parallel_supers: 2,
            },
            launch_profiles: {
              standard: {
                super: {
                  agent: { backend: { key_name: "desktop_fixture" } },
                  launch: { no_embed_tools: true },
                },
                resources: [],
              },
            },
          },
          super: { launch: { no_embed_tools: true } },
          sub: {
            roles: {
              worker: { agent: { backend: { key_name: "desktop_fixture" } } },
            },
          },
        },
      },
      null,
      2,
    ),
  );
  return {
    root,
    project,
    settings: {
      project,
      source,
      python:
        process.env.UCAGENT_PYTHON || path.join(source, ".venv/bin/python"),
      config,
      backend: "",
      toolPath: "",
    },
    env: {
      ...process.env,
      PYTHONPATH: [fixturePath, process.env.PYTHONPATH]
        .filter(Boolean)
        .join(path.delimiter),
    },
    clean: () => rm(root, { recursive: true, force: true }),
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
