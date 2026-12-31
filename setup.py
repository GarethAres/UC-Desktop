"""The standalone install selects both halves of one tested release."""

import json
from pathlib import Path
import platform
from tempfile import TemporaryDirectory

from setuptools import setup

architecture = {"x86_64": "x64", "aarch64": "arm64"}.get(platform.machine())
bundle = Path("release") / f"UC-DeskTop-linux-{architecture}"
manifest = bundle / "runtime.json"
if platform.system() != "Linux" or not manifest.is_file():
    raise RuntimeError("Run pnpm package with the paired UCAgent checkout before building this wheel.")
client = json.loads((bundle / "resources/app/package.json").read_text())["version"]
backend = json.loads(manifest.read_text())["version"]
with TemporaryDirectory(prefix="uc-desktop-meta-") as staging:
    setup(version=client, install_requires=[f"uc-desktop-client=={client}", f"UCAgent=={backend}"],
          options={"build": {"build_base": staging}})
