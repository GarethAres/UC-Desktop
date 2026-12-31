"""Temporary integration workflow: real file checks and human review, no DUT simulation."""
from pathlib import Path
from ucagent import Plugin, PluginWorkflow


def result_view(paths, read):
    """Render only the test workflow's verified acceptance file."""
    return {"title": "Fixture result", "status": "INFO", "run": "fixture",
            "metrics": {"Artifacts": len(paths)}, "percentages": {}, "report": "out/result.md",
            "sections": [{"title": "Evidence", "detail": read("out/result.md"), "links": []}]}


def get_plugin():
    """Declare the deterministic fixture through the normal workflow plugin protocol."""
    root = Path(__file__).parent
    return Plugin(name="desktop-fixture", version="0.1.0", description="Desktop integration fixture",
        root=root, workflows=(PluginWorkflow(name="verify", result_view=result_view, config_file=root / "workflow.yaml",
            purpose="Exercise Global/Super/Sub desktop controls", outputs={"out/result.md": "Checked evidence"}),))
