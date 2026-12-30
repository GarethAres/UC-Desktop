"""Invoke the installed UCAgent CLI using private startup input, never a shell."""
import json
import os
import runpy
import sys

request = json.loads(sys.stdin.readline())
source = request.get("source")
if source:
    if not os.path.isfile(os.path.join(source, "ucagent", "__init__.py")):
        raise ValueError("Source root must contain ucagent/__init__.py")
    sys.path.insert(0, source)
sys.argv = ["ucagent", *request["args"]]
runpy.run_module("ucagent", run_name="__main__")
