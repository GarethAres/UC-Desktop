"""Scripted model replacement; all task admission, subprocesses, tools and gates remain real."""
import json
import time
from uuid import uuid4
from ucagent.core.backends.base import AgentBackendBase, BackendCapabilities
from ucagent.util.output import output_context


class FixtureBackend(AgentBackendBase):
    """Exercise production Global tools, Super planning and Sub tools without paid inference."""
    capabilities = BackendCapabilities(managed_sessions=True, resume=True)

    def init(self):
        """Keep a minimal display history for the deterministic fixture."""
        self.messages = []
        self.turn = 0

    def get_human_message(self, text, *, display_text=None):
        """Return the exact execution prompt without inventing a model response."""
        return text

    def get_system_message(self, text):
        """Keep the system prompt shape accepted by this fixture backend."""
        return text

    def messages_get_raw(self):
        """Return no private model objects to ordinary status rendering."""
        return []

    def model_name(self):
        """Clearly identify deterministic testing rather than a real provider."""
        return "Scripted desktop integration model"

    def emit(self, text):
        """Publish genuine framework output with assistant identity for UI verification."""
        with output_context(source="model", kind="message", message_role="assistant", message_id=uuid4().hex):
            self.vagent.message_echo(text)

    def invoke(self, name, **args):
        """Call the actual bound tool and fail on a rejected fixture action."""
        tool = next(tool for tool in self.vagent.test_tools if tool.name == name)
        result = tool.invoke(args)
        if isinstance(result, dict) and (result.get("accepted") is False or result.get("success") is False or result.get("error")):
            raise RuntimeError(f"{name}: {result}")
        return result

    def do_work_values(self, instructions, config):
        """Run a deterministic decision through the real owner selected for this actor."""
        self.turn += 1
        agent = self.vagent
        if hasattr(agent, "global_service"):
            owner = agent.runtime_host.agent_sessions
            item = owner.inbox.active
            if item["event_id"]:
                self.emit("Received task update: " + item["text"][:1200])
                return
            name = next((name for name in ("Alpha", "Beta", "Gamma") if name in item["text"]), None)
            if not name:
                self.emit("体验项目仅支持脚本流程。请发送 Verify Alpha、Verify Beta 或 Verify Gamma，或点击「新建任务」。")
                return
            self.invoke("ListWorkflows")
            self.invoke("ListDUTs")
            result = self.invoke("StartWorkflowTask", agent_mode="single" if name == "Gamma" else "multi", workflow="desktop-fixture:verify", dut_name=name,
                source_workspace=str(owner.workspace.parent / name), instruction=item["text"])
            self.emit("Global started " + name + " as " + result["task_id"])
        elif any(tool.name == "Complete" for tool in agent.test_tools):
            self.emit("Single is inspecting " + agent.dut_name)
            self.invoke("EditTextFile", path="out/result.md", content="Single evidence for " + agent.dut_name)
            self.invoke("SetCurrentStageJournal", journal="Wrote Single evidence")
            self.invoke("Complete")
        elif hasattr(agent, "record"):
            self.emit("Sub is inspecting actual evidence for " + agent.parent.dut_name)
            for _ in range(20):
                if agent.is_break():
                    return
                time.sleep(.1)
            self.invoke("EditTextFile", path="out/result.md", content="Verified desktop fixture evidence for " + agent.parent.dut_name)
            self.invoke("Check")
            self.invoke("SetCurrentStageJournal", journal="Created and checked real out/result.md")
            self.invoke("SubmitTaskResult", summary="Produced and checked desktop fixture evidence")
        else:
            context = json.loads(instructions["messages"][-1])
            if context["workflow_complete"]:
                self.emit("All fixture stage checks completed.")
                return
            self.emit("Super delegates evidence inspection for " + agent.dut_name)
            self.invoke("SubAgentTool", plan_id="plan-" + str(self.turn), planning_token=context["planning_token"],
                tasks=[{"task_ref": "evidence", "instruction": "Write actual out/result.md evidence, Check and submit."}])

    def do_work_stream(self, instructions, config):
        """Use the same deterministic decision while publishing normal live output events."""
        return self.do_work_values(instructions, config)
