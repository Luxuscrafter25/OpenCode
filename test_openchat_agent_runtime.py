import copy
import json
import unittest
from unittest import mock

from openchat_agent import runtime


def _plan():
    first = {
        "id": "task-1-1",
        "title": "Datei erstellen",
        "description": "Erzeuge eine Datei im Chat-Arbeitsbereich.",
        "phase_id": "phase-1",
        "required_tools": ["create_workspace_file"],
        "dependencies": [],
        "expected_output": "Die Datei liegt im isolierten Workspace.",
        "actual_output": "",
        "completed_tools": [],
        "error": "",
        "status": "pending",
    }
    second = {
        "id": "task-1-2",
        "title": "Datei prüfen",
        "description": "Validiere die erstellte Workspace-Datei.",
        "phase_id": "phase-1",
        "required_tools": ["validate_workspace_files"],
        "dependencies": ["task-1-1"],
        "expected_output": "Die Datei besteht die Validierung.",
        "actual_output": "",
        "completed_tools": [],
        "error": "",
        "status": "pending",
    }
    return {
        "title": "Datei erstellen und prüfen",
        "description": "Erzeuge und validiere eine Datei.",
        "status": "pending",
        "phases": [{
            "id": "phase-1",
            "title": "Umsetzung",
            "status": "pending",
            "tasks": [first, second],
        }],
    }


def _tool_call(call_id, name, arguments):
    return {
        "choices": [{
            "message": {
                "tool_calls": [{
                    "id": call_id,
                    "function": {
                        "name": name,
                        "arguments": json.dumps(arguments),
                    },
                }],
            },
        }],
    }


class _Response:
    def __init__(self, value):
        self.value = json.dumps(value).encode("utf-8")

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def read(self):
        return self.value


class AgentRuntimeTests(unittest.TestCase):
    def run_agent(self, responses, executor=None, should_stop=None, plan=None):
        response_queue = list(responses)
        requests = []
        events = []
        tool_calls = []

        def fake_urlopen(request, timeout):
            requests.append(json.loads(request.data.decode("utf-8")))
            return _Response(response_queue.pop(0))

        def execute_tool(name, arguments):
            tool_calls.append((name, arguments))
            if executor:
                return executor(name, arguments)
            return {"ok": True, "path": arguments.get("path", "checked")}

        plan_result = copy.deepcopy(plan if plan is not None else _plan())
        with mock.patch.object(runtime, "create_plan", return_value=plan_result), \
                mock.patch.object(runtime.urllib.request, "urlopen", side_effect=fake_urlopen):
            state = runtime.run_agent(
                "https://example.invalid/v1",
                "not-a-real-key",
                "test-model",
                [{"role": "user", "content": "Erstelle und prüfe eine Datei."}],
                "Erstelle und prüfe eine Datei.",
                execute_tool,
                events.append,
                max_rounds=8,
                on_plan=lambda plan: None,
                on_result=lambda result: 77,
                should_stop=should_stop,
            )
        return state, events, requests, tool_calls

    def test_plan_continues_through_tools_and_completes_only_after_results(self):
        state, events, requests, calls = self.run_agent([
            _tool_call("call-1", "create_workspace_file", {
                "path": "hello.txt",
                "content": "hello",
            }),
            _tool_call("call-2", "validate_workspace_files", {
                "files": ["hello.txt"],
            }),
            {"choices": [{"message": {"content": "Datei erstellt und geprüft."}}]},
        ])

        self.assertEqual(state, "COMPLETED")
        self.assertEqual([name for name, _ in calls], [
            "create_workspace_file", "validate_workspace_files",
        ])
        self.assertEqual(
            [request["tool_choice"]["function"]["name"] for request in requests[:2]],
            ["create_workspace_file", "validate_workspace_files"],
        )
        self.assertTrue(any(
            message.get("role") == "tool"
            for message in requests[2]["messages"]
        ))
        final_plan = next(
            event["plan"] for event in reversed(events)
            if event.get("type") == "agent_plan_update"
        )
        self.assertTrue(all(
            task["status"] == "completed"
            for task in final_plan["phases"][0]["tasks"]
        ))
        self.assertEqual(
            [event["state"] for event in events if event.get("type") == "agent_state"][-1],
            "COMPLETED",
        )

    def test_text_response_cannot_complete_plan_with_pending_tool_task(self):
        state, events, _, calls = self.run_agent([
            {"choices": [{"message": {"content": "Fertig."}}]},
        ])

        self.assertEqual(state, "BLOCKED")
        self.assertEqual(calls, [])
        self.assertNotIn(
            "COMPLETED",
            [event.get("state") for event in events if event.get("type") == "agent_state"],
        )

    def test_execution_request_with_no_registered_plan_tools_is_blocked(self):
        plan = _plan()
        for task in plan["phases"][0]["tasks"]:
            task["required_tools"] = []

        state, events, requests, calls = self.run_agent([], plan=plan)

        self.assertEqual(state, "BLOCKED")
        self.assertEqual(requests, [])
        self.assertEqual(calls, [])
        self.assertIn(
            "BLOCKED",
            [event.get("state") for event in events if event.get("type") == "agent_state"],
        )

    def test_invalid_tool_arguments_never_reach_executor_or_complete(self):
        invalid_call = _tool_call("call-invalid", "create_workspace_file", {
            "path": "x" * 513,
            "content": "must not be written",
        })
        state, events, _, calls = self.run_agent([
            copy.deepcopy(invalid_call),
            copy.deepcopy(invalid_call),
            copy.deepcopy(invalid_call),
            {"choices": [{"message": {"content": "Fertig."}}]},
        ])

        self.assertEqual(state, "BLOCKED")
        self.assertEqual(calls, [])
        self.assertNotIn(
            "COMPLETED",
            [event.get("state") for event in events if event.get("type") == "agent_state"],
        )

    def test_failed_tool_is_retried_with_a_limit_and_never_completes(self):
        state, events, _, calls = self.run_agent([
            _tool_call("call-1", "create_workspace_file", {
                "path": "hello.txt",
                "content": "hello",
            }),
            _tool_call("call-2", "create_workspace_file", {
                "path": "hello.txt",
                "content": "hello",
            }),
            _tool_call("call-3", "create_workspace_file", {
                "path": "hello.txt",
                "content": "hello",
            }),
            {"choices": [{"message": {"content": "Fertig."}}]},
        ], executor=lambda name, arguments: {
            "ok": False,
            "error": "Workspace write failed",
        })

        self.assertEqual(state, "BLOCKED")
        self.assertEqual(len(calls), 3)
        self.assertNotIn(
            "COMPLETED",
            [event.get("state") for event in events if event.get("type") == "agent_state"],
        )

    def test_cancellation_stops_before_first_model_execution_call(self):
        state, events, requests, calls = self.run_agent(
            [],
            should_stop=lambda: True,
        )

        self.assertEqual(state, "CANCELLED")
        self.assertEqual(requests, [])
        self.assertEqual(calls, [])
        self.assertIn(
            "CANCELLED",
            [event.get("state") for event in events if event.get("type") == "agent_state"],
        )


if __name__ == "__main__":
    unittest.main()
