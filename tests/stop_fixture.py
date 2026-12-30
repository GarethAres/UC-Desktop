"""Drain the verified disposable project before its creating test removes it."""
import sys
import tempfile
import time
from pathlib import Path

from ucagent.interfaces.server.api_client import RequestError
from ucagent.interfaces.server.api_master.task_client import MasterTaskClient

fixture = Path(sys.argv[1])
root = fixture / "project" / "workspace"
if (fixture.parent != Path(tempfile.gettempdir()).resolve() or not fixture.name.startswith("uc-desktop-global-")
        or root.resolve() != root or (fixture / ".fixture-id").read_text() != sys.argv[2]):
    raise ValueError("Expected the originating desktop fixture")
client = MasterTaskClient.discover(root)
if client:
    if not client.automatic:
        raise RuntimeError("Fixture must own its automatic Master")
    for task in client.tasks():
        if task["workflow"] != "desktop-fixture:verify":
            raise RuntimeError("Unexpected workflow in fixture")
        if task["process_status"] not in ("stopped", "failed"):
            client.stop_task(task["task_id"], expected_client_id=task["client_id"])
    deadline = time.monotonic() + 40
    while True:
        try:
            client.local("stop")
            break
        except RequestError as error:
            if "Master still has" not in str(error) or time.monotonic() > deadline:
                raise
            time.sleep(.25)
    while MasterTaskClient.discover(root) is not None:
        if time.monotonic() > deadline:
            raise TimeoutError("Test Master did not stop")
        time.sleep(.2)
