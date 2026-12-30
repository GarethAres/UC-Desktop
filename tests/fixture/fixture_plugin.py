"""Temporary integration workflow: real file checks and human review, no DUT simulation."""
from pathlib import Path
from ucagent import Plugin, PluginWorkflow


def get_plugin():
    """Declare the deterministic fixture through the normal workflow plugin protocol."""
    root = Path(__file__).parent
    return Plugin(name="desktop-fixture", version="0.1.0", description="Desktop integration fixture",
        root=root, workflows=(PluginWorkflow(name="verify", config_file=root / "workflow.yaml",
            purpose="Exercise Global/Super/Sub desktop controls", outputs={"out/result.md": "Checked evidence"}),))
