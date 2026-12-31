"""Build paired wheels and a private relocatable Linux runtime."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tomllib
from tempfile import TemporaryDirectory

from packaging.requirements import Requirement
from packaging.version import Version
from setuptools_scm import get_version

ROOT = Path(__file__).resolve().parents[1]
HOST = ROOT / "UCAgent"
sys.path.insert(0, str(HOST / "make"))
from build_local import snapshot, pin_application


def build_backend(tree, wheels):
    """Use UCAgent's canonical snapshot including tracked edits and new package files."""
    base = Version(get_version(root=str(HOST))).public
    build_id = f"src.{snapshot(tree, base)}"
    version = f"{base}+{build_id}"
    client = json.loads((ROOT / "package.json").read_text())["version"]
    extras = tomllib.loads((tree / "pyproject.toml").read_text())["project"]["optional-dependencies"]
    reqs = [Requirement(spec) for spec in extras.get("desktop", [])]
    if (len(reqs) != 1 or reqs[0].name.lower() != "uc-desktop-client"
            or Version(client) not in reqs[0].specifier):
        raise ValueError("UCAgent[desktop] must accept this client version")
    for project in (tree / "ucagent/applications").glob("*/pyproject.toml"):
        pin_application(project.parent, version, build_id)
    subprocess.run(["uv", "build", "--wheel", "--no-create-gitignore", "--out-dir", str(wheels), str(tree)],
                   env=dict(os.environ, SETUPTOOLS_SCM_PRETEND_VERSION_FOR_UCAGENT=version), check=True)
    return version


def install_runtime(stage, wheels, version, output):
    """Combine a clean uv-managed CPython and freshly resolved, relocatable wheel scripts."""
    executable = Path(subprocess.check_output(
        ["uv", "python", "find", "--system", "--managed-python", "3.12"], text=True).strip()).resolve()
    base = executable.parents[1]
    if not (base / "BUILD").is_file() or executable.name != "python3.12":
        raise RuntimeError("Expected uv-managed standalone CPython 3.12")
    env = stage / "venv"
    subprocess.run(["uv", "venv", "--relocatable", "--python", executable, env], check=True)
    subprocess.run(["uv", "pip", "install", "--python", env / "bin/python", "--strict",
                    "--link-mode", "copy", "--find-links", wheels, f"UCAgent=={version}"], check=True)
    runtime = output / "runtime"
    shutil.copytree(base, runtime, symlinks=True,
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "site-packages", "pip", "pip3", "pip3.12"))
    site = Path("lib/python3.12/site-packages")
    shutil.copytree(env / site, runtime / site, symlinks=True,
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "_virtualenv.*"))
    for script in (env / "bin").iterdir():
        if not script.is_symlink() and not script.name.startswith(("activate", "deactivate")):
            shutil.copy2(script, runtime / "bin" / script.name)
    subprocess.run([runtime / "bin/python", "-IB", "-c",
                    "import sys, ucagent, pathlib; "
                    "assert pathlib.Path(ucagent.__file__).resolve().is_relative_to(pathlib.Path(sys.argv[1])); "
                    "assert ucagent.__version__ == sys.argv[2]; print(ucagent.__file__, ucagent.__version__)",
                    runtime, version], check=True)
    (output / "runtime.json").write_text(json.dumps({"version": version,
        "python": "runtime/bin/python", "source": str(Path("runtime") / site)}) + "\n")


def build_client(stage, output, wheels):
    """Package the Electron files only. The extra must never install a second UCAgent."""
    client = stage / "client"
    client.mkdir()
    shutil.copy2(ROOT / "scripts/client_setup.py", client / "setup.py")
    shutil.copytree(output, client / "uc_desktop", symlinks=True)
    subprocess.run(["uv", "build", "--wheel", "--no-create-gitignore", "--out-dir", wheels, client], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    args = parser.parse_args()
    output = args.bundle.resolve()
    wheels = output.parent / "wheels"
    with TemporaryDirectory(prefix="desktop-backend-") as tmp:
        stage = Path(tmp)
        version = build_backend(stage / "tree", wheels)
        build_client(stage, output, wheels)
        install_runtime(stage, wheels, version, output)
        # The staged project has its own release/ manifest and cannot see checkout build caches.
        subprocess.run(["uv", "build", "--wheel", "--no-create-gitignore", "--out-dir", wheels, output.parents[1]], check=True)
        (wheels / "desktop-extra.txt").write_text(f"UCAgent[desktop]=={version}\n", encoding="utf-8")
        print(f"Built desktop wheels in {wheels} for UCAgent {version}")


if __name__ == "__main__":
    main()
