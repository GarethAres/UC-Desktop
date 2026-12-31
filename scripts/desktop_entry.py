"""Launch the client with its interpreter, preserving explicit UCAgent CLI ownership."""

from importlib import machinery, metadata
import json
import os
from pathlib import Path
import sys
import sysconfig


def _interpreter_search_paths(site: Path) -> list[str]:
    """Return sys.path entries belonging to this interpreter, excluding foreign PYTHONPATH."""
    foreign = set()
    for raw in os.environ.get("PYTHONPATH", "").split(os.pathsep):
        if raw:
            try:
                foreign.add(os.path.realpath(raw))
            except OSError:
                pass
    paths: list[str] = []
    for candidate in (str(site), sysconfig.get_path("purelib"), sysconfig.get_path("platlib"), *sys.path):
        if not candidate:
            continue
        try:
            real = os.path.realpath(candidate)
        except OSError:
            continue
        if real in foreign and real != os.path.realpath(str(site)):
            continue
        if candidate not in paths:
            paths.append(candidate)
    return paths


def installed_runtime():
    """Resolve the paired distribution from this interpreter, even with foreign PYTHONPATH entries."""
    site = Path(__file__).resolve().parents[1]
    pair = next(metadata.distributions(name="uc-desktop", path=[str(site)]), None)
    if pair is not None:
        version, = (dep.split("==", 1)[1] for dep in pair.requires if dep.lower().startswith("ucagent=="))
        if (site / "ucagent" / "__init__.py").is_file():
            source = site
        else:
            spec = machinery.PathFinder.find_spec("ucagent", _interpreter_search_paths(site))
            if spec is None or not spec.origin:
                return None
            source = Path(spec.origin).resolve().parents[1]
        kind = "bundled"
    else:
        search = _interpreter_search_paths(site)
        spec = machinery.PathFinder.find_spec("ucagent", search)
        if spec is None or not spec.origin:
            return None
        source = Path(spec.origin).resolve().parents[1]
        kind = "installed"
        dist = next(metadata.distributions(name="UCAgent", path=search), None)
        if dist is None:
            return None
        version = dist.version
    return dict(kind=kind, python=sys.executable, source=str(source), version=version)


def main():
    launcher = Path(__file__).with_name("uc-desktop")
    if "UC_DESKTOP_RUNTIME" not in os.environ and sys.argv[1:2] not in (["--help"], ["-h"]):
        runtime = installed_runtime()
        if runtime:
            os.environ["UC_DESKTOP_RUNTIME"] = json.dumps(runtime)
    os.execv(launcher, ["uc-desktop", *sys.argv[1:]])
