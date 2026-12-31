"""Build the platform-specific UI wheel in an isolated staging directory."""

import json
from pathlib import Path

from setuptools import setup
from setuptools.command.bdist_wheel import bdist_wheel


class DesktopWheel(bdist_wheel):
    """Electron is platform-specific but independent of the Python ABI."""

    def finalize_options(self):
        super().finalize_options()
        self.root_is_pure = False

    def get_tag(self):
        return "py3", "none", super().get_tag()[2]


setup(
    name="uc-desktop-client",
    version=json.loads(Path("uc_desktop/resources/app/package.json").read_text())["version"],
    description="Standalone Linux UI for UCAgent",
    python_requires=">=3.11",
    packages=["uc_desktop"],
    package_data={"uc_desktop": ["**/*"]},
    entry_points={"console_scripts": ["uc-desktop=uc_desktop:main"]},
    cmdclass={"bdist_wheel": DesktopWheel},
)
