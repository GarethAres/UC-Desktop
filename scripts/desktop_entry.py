"""Launch the client with its interpreter, preserving explicit UCAgent CLI ownership."""

from importlib import metadata, util
import json
import os
from pathlib import Path
import sys


def installed_runtime():
    """Resolve the paired distribution from this interpreter, even with foreign PYTHONPATH entries."""
    site = Path(__file__).resolve().parents[1]
    pair = next(metadata.distributions(name="uc-desktop", path=[str(site)]), None)
    if pair is not None:
        version, = (dep.split("==", 1)[1] for dep in pair.requires if dep.lower().startswith("ucagent=="))
        source = site
        kind = "bundled"
    else:
        spec = util.find_spec("ucagent")
        if spec is None:
            return None
        source = Path(spec.origin).resolve().parents[1]
        kind = "installed"
        version = metadata.version("UCAgent")
    return dict(kind=kind, python=sys.executable, source=str(source), version=version)


def main():
    launcher = Path(__file__).with_name("uc-desktop")
    if "UC_DESKTOP_RUNTIME" not in os.environ and sys.argv[1:2] not in (["--help"], ["-h"]):
        runtime = installed_runtime()
        if runtime:
            os.environ["UC_DESKTOP_RUNTIME"] = json.dumps(runtime)
    os.execv(launcher, ["uc-desktop", *sys.argv[1:]])
