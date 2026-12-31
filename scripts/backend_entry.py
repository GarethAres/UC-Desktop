"""Invoke the installed UCAgent CLI using private startup input, never a shell."""
import json
import os
import runpy
import sys
import sysconfig

request = json.loads(sys.stdin.readline())
os.environ["UCAGENT_CMD_PASSWORD"] = request["password"]
explicit_source = request.get("source")
site = sysconfig.get_path("purelib")
source = explicit_source
if not source:
    # Prefer the selected interpreter's installation over unrelated inherited PYTHONPATH entries.
    if os.path.isfile(os.path.join(site, "ucagent", "__init__.py")):
        source = site
if source:
    if not os.path.isfile(os.path.join(source, "ucagent", "__init__.py")):
        raise ValueError("Source root must contain ucagent/__init__.py")
    sys.path.insert(0, source)
    # Only propagate an explicit source checkout (not site-packages) so child Python
    # processes using other interpreters or virtualenvs are not polluted by bundled packages.
    if explicit_source and not (os.path.isdir(site) and os.path.samefile(source, site)):
        os.environ["PYTHONPATH"] = os.pathsep.join(filter(None, (source, os.environ.get("PYTHONPATH"))))
import ucagent

if source and not os.path.samefile(ucagent.__file__, os.path.join(source, "ucagent", "__init__.py")):
    raise RuntimeError("Loaded UCAgent does not match the selected source directory")
expected = request.get("expectedVersion")
if expected and ucagent.__version__ != expected:
    raise RuntimeError(f"Expected UCAgent {expected}, loaded {ucagent.__version__} from {ucagent.__file__}")
sys.argv = ["ucagent", *request["args"]]
runpy.run_module("ucagent", run_name="__main__")
