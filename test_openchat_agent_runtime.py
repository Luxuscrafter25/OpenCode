import copy
import hashlib
import json
import unittest
from unittest import mock

from openchat_agent import planner, runtime


def _plan():
    first = {
        "id": "task-1-1",
        "title": "Datei erstellen",
        "description": "Erzeuge eine Datei im Chat-Arbeitsbereich.",
        "type": "tool",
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
        "type": "verification",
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
    def run_agent(self, responses, executor=None, should_stop=None, plan=None,
                  task_text="Erstelle und prüfe eine Datei.", max_rounds=8):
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
            if name in ("create_workspace_file", "update_workspace_file"):
                content = arguments["content"]
                return {
                    "ok": True,
                    "path": arguments["path"],
                    "size": len(content.encode("utf-8")),
                    "sha256": hashlib.sha256(content.encode("utf-8")).hexdigest(),
                }
            if name == "validate_workspace_files":
                return {
                    "ok": True,
                    "checks": [
                        {"path": path, "ok": True}
                        for path in arguments["files"]
                    ],
                }
            if name == "inspect_workspace":
                return {"ok": True, "files": []}
            return {"ok": True, "path": arguments.get("path", "checked")}

        plan_result = copy.deepcopy(plan if plan is not None else _plan())
        with mock.patch.object(runtime, "create_plan", return_value=plan_result), \
                mock.patch.object(runtime.urllib.request, "urlopen", side_effect=fake_urlopen):
            state = runtime.run_agent(
                "https://example.invalid/v1",
                "not-a-real-key",
                "test-model",
                [{"role": "user", "content": task_text}],
                task_text,
                execute_tool,
                events.append,
                max_rounds=max_rounds,
                on_plan=lambda plan: None,
                on_result=lambda result: 77,
                should_stop=should_stop,
            )
        return state, events, requests, tool_calls

    def test_planner_infers_registered_file_tool_for_unassigned_file_task(self):
        source = {
            "title": "Website",
            "phases": [{
                "title": "Frontend",
                "tasks": [{
                    "title": "HTML-Grundgerüst erstellen",
                    "description": "Erzeuge die Startseite der Datenanalyse-Anwendung.",
                    "expected_output": {"type": "file", "path": "frontend/index.html"},
                    "dependencies": [],
                }],
            }],
        }
        available = {
            item["function"]["name"] for item in runtime.tool_definitions()
        }

        plan = planner._response_plan(json.dumps(source), available)
        task = plan["phases"][0]["tasks"][0]

        self.assertEqual(task["type"], "tool")
        self.assertEqual(task["required_tools"], ["create_workspace_file"])
        self.assertEqual(task["required_tool"], "create_workspace_file")
        self.assertEqual(
            task["expected_output_spec"],
            {"type": "file", "path": "frontend/index.html"},
        )

    def test_planner_preserves_reasoning_task_as_a_result_bearing_task(self):
        source = {
            "title": "Analyse",
            "phases": [{
                "title": "Planung",
                "tasks": [{
                    "title": "Technologie auswählen",
                    "type": "reasoning",
                    "description": "Vergleiche die geeigneten Browser-Technologien.",
                    "required_tools": [],
                    "dependencies": [],
                    "expected_output": "Eine begründete Technologieauswahl.",
                }],
            }],
        }
        available = {
            item["function"]["name"] for item in runtime.tool_definitions()
        }

        plan = planner._response_plan(json.dumps(source), available)

        self.assertEqual(plan["phases"][0]["tasks"][0]["type"], "reasoning")
        self.assertEqual(plan["phases"][0]["tasks"][0]["required_tools"], [])

    def test_parse_and_validate_plan_accepts_markdown_and_intro_text(self):
        source = {
            "title": "Analyse",
            "summary": "Eine Analyse durchführen.",
            "phases": [{
                "id": "phase-1",
                "title": "Prüfung",
                "tasks": [{
                    "id": "task-1-1",
                    "title": "Ergebnis formulieren",
                    "description": "Fasse das Ergebnis zusammen.",
                    "type": "reasoning",
                    "required_tools": [],
                    "status": "pending",
                }],
            }],
        }
        available = set()
        markdown = "```json\n%s\n```" % json.dumps(source)
        intro = "Hier ist der Plan:\n%s" % json.dumps(source)

        self.assertEqual(
            planner.parse_and_validate_plan(markdown, available)["title"],
            "Analyse",
        )
        self.assertEqual(
            planner.parse_and_validate_plan(intro, available)["title"],
            "Analyse",
        )

    def test_parse_and_validate_plan_rejects_empty_truncated_and_missing_fields(self):
        available = set()
        with self.assertRaisesRegex(planner.PlanValidationError, "leer"):
            planner.parse_and_validate_plan("", available)
        with self.assertRaisesRegex(planner.PlanValidationError, "abgeschnitten"):
            planner.parse_and_validate_plan('{"title":"x","phases":[', available)
        with self.assertRaisesRegex(planner.PlanValidationError, "Titel"):
            planner.parse_and_validate_plan(
                json.dumps({"summary": "x", "phases": []}), available)
        with self.assertRaisesRegex(planner.PlanValidationError, "Phasen"):
            planner.parse_and_validate_plan(
                json.dumps({"title": "x", "summary": "x", "phases": []}), available)

    def test_parse_and_validate_plan_uses_content_not_reasoning_content(self):
        source = {
            "title": "Analyse",
            "summary": "Eine Analyse durchführen.",
            "phases": [{
                "id": "phase-1",
                "title": "Prüfung",
                "tasks": [{
                    "id": "task-1-1",
                    "title": "Ergebnis formulieren",
                    "description": "Fasse das Ergebnis zusammen.",
                    "type": "reasoning",
                    "required_tools": [],
                    "status": "pending",
                }],
            }],
        }
        response = {
            "choices": [{
                "finish_reason": "stop",
                "message": {
                    "content": json.dumps(source),
                    "reasoning_content": "Interne Überlegung",
                },
            }],
        }

        plan = planner.parse_and_validate_plan(response, set())

        self.assertEqual(plan["title"], "Analyse")
        with self.assertRaisesRegex(planner.PlanValidationError, "Antwortfeld"):
            planner.parse_and_validate_plan({
                "choices": [{
                    "finish_reason": "stop",
                    "message": {"reasoning_content": "nur interne Überlegung"},
                }],
            }, set())

    def test_parse_and_validate_plan_rejects_length_finish_reason(self):
        response = {
            "choices": [{
                "finish_reason": "length",
                "message": {"content": '{"title":"abgeschnitten"}'},
            }],
        }
        with self.assertRaisesRegex(planner.PlanValidationError, "abgeschnitten"):
            planner.parse_and_validate_plan(response, set())

    def test_planner_classifies_workspace_updates_as_approval_tasks(self):
        source = {
            "title": "Datei ändern",
            "phases": [{
                "title": "Änderung",
                "tasks": [{
                    "title": "Konfiguration ändern",
                    "description": "Lies die Konfiguration und passe sie an.",
                    "required_tools": ["update_workspace_file"],
                    "dependencies": [],
                    "expected_output": "Die Datei wurde angepasst.",
                }],
            }],
        }
        available = {
            item["function"]["name"] for item in runtime.tool_definitions()
        }

        plan = planner._response_plan(json.dumps(source), available)

        self.assertEqual(
            plan["phases"][0]["tasks"][0]["type"], "approval")

    def test_planner_prompt_includes_write_consent_and_preserves_percent_text(self):
        response_plan = {
            "title": "Analyse",
            "phases": [{
                "title": "Prüfung",
                "tasks": [{
                    "title": "Ergebnis formulieren",
                    "type": "reasoning",
                    "description": "Fasse das Ergebnis zusammen.",
                    "required_tools": [],
                    "dependencies": [],
                    "expected_output": "Eine kurze Zusammenfassung.",
                }],
            }],
        }
        response = _Response({"choices": [{
            "message": {"content": json.dumps(response_plan)},
        }]})
        with mock.patch.object(
                planner, "urlopen_with_timeouts", return_value=response) as urlopen:
            planner.create_plan(
                "https://integrate.api.nvidia.com/v1", "not-a-real-key", "test-model",
                [], "Analysiere 50% der Datensätze.", set(),
                allow_writes=False,
            )

        payload = json.loads(urlopen.call_args.args[0].data.decode("utf-8"))
        prompt = payload["messages"][-1]["content"]
        self.assertIn("Freigabestatus: nicht erteilt", prompt)
        self.assertIn("50% der Datensätze", prompt)
        self.assertEqual(
            payload["response_format"]["type"], "json_schema")
        self.assertEqual(
            payload["response_format"]["json_schema"]["name"], "openchat_plan")

    def test_create_plan_falls_back_after_invalid_original_and_repair_responses(self):
        invalid = _Response({"choices": [{
            "message": {"content": '{"title":"","phases":[]}'},
            "finish_reason": "stop",
        }]})
        available = {
            item["function"]["name"] for item in runtime.tool_definitions()
        }

        with mock.patch.object(
                planner, "urlopen_with_timeouts",
                side_effect=lambda request, **kwargs: invalid):
            plan = planner.create_plan(
                "https://integrate.api.nvidia.com/v1", "not-a-real-key",
                "test-model", [], "Mache mir eine Data-Analyse-Website.",
                available,
            )

        self.assertEqual(
            plan["recovery"]["mode"], "deterministic_fallback")
        self.assertIn("create_workspace_file", {
            tool
            for phase in plan["phases"]
            for task in phase["tasks"]
            for tool in task["required_tools"]
        })
        self.assertTrue(any(
            task["required_tools"] == ["validate_workspace_files"]
            for phase in plan["phases"]
            for task in phase["tasks"]
        ))

    def test_create_plan_repair_request_contains_schema_and_validation_error(self):
        invalid = _Response({"choices": [{
            "message": {"content": '{"title":"","phases":[]}'},
            "finish_reason": "stop",
        }]})
        valid_plan = {
            "title": "Analyse",
            "summary": "Analyse durchführen.",
            "phases": [{
                "id": "phase-1",
                "title": "Prüfung",
                "tasks": [{
                    "id": "task-1-1",
                    "title": "Ergebnis formulieren",
                    "description": "Fasse das Ergebnis zusammen.",
                    "type": "reasoning",
                    "required_tools": [],
                    "status": "pending",
                }],
            }],
        }
        valid = _Response({"choices": [{
            "message": {"content": json.dumps(valid_plan)},
            "finish_reason": "stop",
        }]})
        requests = []

        def fake_urlopen(request, **kwargs):
            requests.append(json.loads(request.data.decode("utf-8")))
            return invalid if len(requests) == 1 else valid

        with mock.patch.object(
                planner, "urlopen_with_timeouts", side_effect=fake_urlopen):
            plan = planner.create_plan(
                "https://integrate.api.nvidia.com/v1", "not-a-real-key",
                "test-model", [], "Analysiere die Daten.", set(),
            )

        self.assertEqual(plan["title"], "Analyse")
        repair_prompt = requests[1]["messages"][-1]["content"]
        self.assertIn("Validierungsfehler", repair_prompt)
        self.assertIn("JSON-Schema", repair_prompt)

    def test_deterministic_fallback_plan_executes_real_registered_tool_sequence(self):
        available = {
            item["function"]["name"] for item in runtime.tool_definitions()
        }
        plan = planner._create_fallback_plan(
            "Mache mir eine Data-Analyse-Website.", available)
        responses = [
            {"choices": [{"message": {"content": "Anforderungen festgelegt."}}]},
            {"choices": [{"message": {"content": "Browser-Technologie ausgewählt."}}]},
            {"choices": [{"message": {"content": "Projektstruktur festgelegt."}}]},
            _tool_call("call-html", "create_workspace_file", {
                "path": "index.html", "content": "<html></html>",
            }),
            _tool_call("call-css", "create_workspace_file", {
                "path": "style.css", "content": "body {}",
            }),
            _tool_call("call-js", "create_workspace_file", {
                "path": "app.js", "content": "console.log('ok');",
            }),
            _tool_call("call-read-html", "read_workspace_file", {
                "path": "index.html",
            }),
            _tool_call("call-read-css", "read_workspace_file", {
                "path": "style.css",
            }),
            _tool_call("call-read-js", "read_workspace_file", {
                "path": "app.js",
            }),
            _tool_call("call-validate", "validate_workspace_files", {
                "files": ["index.html", "style.css", "app.js"],
            }),
            {"choices": [{"message": {"content": "Website erstellt und geprüft."}}]},
        ]

        def execute(name, arguments):
            if name == "create_workspace_file":
                content = arguments["content"]
                return {
                    "ok": True,
                    "path": arguments["path"],
                    "size": len(content.encode("utf-8")),
                    "sha256": hashlib.sha256(content.encode("utf-8")).hexdigest(),
                }
            if name == "read_workspace_file":
                content = "gespeicherter Inhalt"
                return {
                    "ok": True,
                    "path": arguments["path"],
                    "content": content,
                    "size": len(content.encode("utf-8")),
                    "sha256": hashlib.sha256(content.encode("utf-8")).hexdigest(),
                }
            if name == "validate_workspace_files":
                return {
                    "ok": True,
                    "checks": [
                        {"path": path, "ok": True}
                        for path in arguments["files"]
                    ],
                }
            return {"ok": False, "error": "Unbekanntes Testwerkzeug."}

        state, events, _, calls = self.run_agent(
            responses, executor=execute, plan=plan,
            task_text="Mache mir eine Data-Analyse-Website.",
            max_rounds=16,
        )

        self.assertEqual(state, "COMPLETED")
        self.assertEqual(
            [name for name, _ in calls],
            [
                "create_workspace_file",
                "create_workspace_file",
                "create_workspace_file",
                "read_workspace_file",
                "read_workspace_file",
                "read_workspace_file",
                "validate_workspace_files",
            ],
        )
        self.assertTrue(any(
            event.get("event_type") == "agent.plan_created"
            for event in events
        ))

    def test_planner_rejects_unknown_tools_and_file_reasoning_tasks(self):
        available = {
            item["function"]["name"] for item in runtime.tool_definitions()
        }
        unknown_tool_plan = {
            "title": "Website",
            "phases": [{
                "title": "Frontend",
                "tasks": [{
                    "title": "HTML-Datei schreiben",
                    "type": "tool",
                    "description": "Schreibe die HTML-Datei.",
                    "required_tools": ["make_html_file"],
                    "dependencies": [],
                    "expected_output": "index.html",
                }],
            }],
        }
        reasoning_file_plan = copy.deepcopy(unknown_tool_plan)
        reasoning_file_plan["phases"][0]["tasks"][0].update({
            "title": "HTML-Datei erstellen",
            "type": "reasoning",
            "required_tools": [],
        })

        with self.assertRaisesRegex(ValueError, "unbekanntes Werkzeug"):
            planner._response_plan(json.dumps(unknown_tool_plan), available)
        with self.assertRaisesRegex(ValueError, "Reasoning markiert"):
            planner._response_plan(json.dumps(reasoning_file_plan), available)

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
        self.assertEqual(final_plan["status"], "completed")

    def test_text_response_cannot_complete_plan_with_pending_tool_task(self):
        state, events, _, calls = self.run_agent([
            {"choices": [{"message": {"content": "Fertig."}}]},
            {"choices": [{"message": {"content": "Ich erstelle die Datei jetzt."}}]},
            {"choices": [{"message": {"content": "Datei wurde erstellt."}}]},
        ])

        self.assertEqual(state, "BLOCKED")
        self.assertEqual(calls, [])
        self.assertNotIn(
            "COMPLETED",
            [event.get("state") for event in events if event.get("type") == "agent_state"],
        )

    def test_reasoning_task_requires_and_persists_a_model_result(self):
        plan = {
            "title": "Analyse",
            "description": "Analysiere Anforderungen.",
            "status": "pending",
            "phases": [{
                "id": "phase-1",
                "title": "Planung",
                "status": "pending",
                "tasks": [{
                    "id": "task-1-1",
                    "title": "Technologie auswählen",
                    "description": "Wähle passende Browser-Technologien.",
                    "type": "reasoning",
                    "phase_id": "phase-1",
                    "required_tools": [],
                    "dependencies": [],
                    "expected_output": "Begründete Auswahl.",
                    "actual_output": "",
                    "output_summary": "",
                    "completed_tools": [],
                    "error": "",
                    "status": "pending",
                }],
            }],
        }
        state, events, requests, calls = self.run_agent([
            {"choices": [{"message": {"content": "HTML, CSS und JavaScript passen."}}]},
            {"choices": [{"message": {"content": "Technologie begründet ausgewählt."}}]},
        ], plan=plan, task_text="Analysiere Anforderungen.")

        self.assertEqual(state, "COMPLETED")
        self.assertEqual(calls, [])
        self.assertEqual(requests[0]["tool_choice"], "none")
        final_plan = next(
            event["plan"] for event in reversed(events)
            if event.get("type") == "agent_plan_update"
        )
        result_task = final_plan["phases"][0]["tasks"][0]
        self.assertEqual(result_task["status"], "completed")
        self.assertIn("HTML, CSS", result_task["actual_output"])

    def test_missing_tool_call_is_retried_and_then_executes_task(self):
        state, events, requests, calls = self.run_agent([
            {"choices": [{"message": {"content": "Ich erstelle die Datei."}}]},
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
        self.assertEqual(
            [name for name, _ in calls],
            ["create_workspace_file", "validate_workspace_files"],
        )
        self.assertIn("genau das registrierte Werkzeug", requests[1]["messages"][-1]["content"])
        self.assertTrue(any(event.get("event_type") == "agent.tool_retry" for event in events))

    def test_independent_task_runs_after_failure_but_dependent_task_is_blocked(self):
        plan = _plan()
        blocked_task = copy.deepcopy(plan["phases"][0]["tasks"][1])
        blocked_task.update({
            "id": "task-1-2",
            "title": "Datei abhängige Prüfung",
            "type": "verification",
            "required_tools": ["validate_workspace_files"],
            "dependencies": ["task-1-1"],
            "status": "pending",
        })
        independent_task = copy.deepcopy(blocked_task)
        independent_task.update({
            "id": "task-1-3",
            "title": "Workspace untersuchen",
            "type": "tool",
            "required_tools": ["inspect_workspace"],
            "dependencies": [],
            "status": "pending",
        })
        plan["phases"][0]["tasks"] = [
            plan["phases"][0]["tasks"][0], blocked_task, independent_task,
        ]
        state, events, _, calls = self.run_agent([
            _tool_call("call-1", "create_workspace_file", {
                "path": "never-created.txt",
                "content": "content",
            }),
            _tool_call("call-2", "create_workspace_file", {
                "path": "never-created.txt",
                "content": "content",
            }),
            _tool_call("call-3", "create_workspace_file", {
                "path": "never-created.txt",
                "content": "content",
            }),
            _tool_call("call-4", "inspect_workspace", {}),
        ], executor=lambda name, arguments: (
            {"ok": False, "error": "Workspace write failed"}
            if name == "create_workspace_file"
            else {"ok": True, "files": ["existing.txt"]}
        ), plan=plan)

        self.assertEqual(state, "BLOCKED")
        self.assertEqual(calls[-1][0], "inspect_workspace")
        final_plan = next(
            event["plan"] for event in reversed(events)
            if event.get("type") == "agent_plan_update"
        )
        self.assertEqual(final_plan["phases"][0]["tasks"][1]["status"], "blocked")
        self.assertEqual(final_plan["phases"][0]["tasks"][2]["status"], "completed")

    def test_incomplete_success_result_cannot_complete_file_task(self):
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
        ], executor=lambda name, arguments: {"ok": True})

        self.assertEqual(state, "BLOCKED")
        self.assertEqual(len(calls), 3)
        self.assertTrue(any(
            event.get("error", "").startswith("Werkzeugergebnis") for event in events
        ))

    def test_file_tool_result_must_match_expected_plan_path(self):
        plan = _plan()
        plan["phases"][0]["tasks"][0]["expected_output_spec"] = {
            "type": "file",
            "path": "frontend/index.html",
        }
        state, events, _, calls = self.run_agent([
            _tool_call("call-1", "create_workspace_file", {
                "path": "index.html",
                "content": "hello",
            }),
            _tool_call("call-2", "create_workspace_file", {
                "path": "index.html",
                "content": "hello",
            }),
            _tool_call("call-3", "create_workspace_file", {
                "path": "index.html",
                "content": "hello",
            }),
        ], plan=plan)

        self.assertEqual(state, "BLOCKED")
        self.assertEqual(len(calls), 3)
        self.assertTrue(any(
            "erwarteten Dateipfad" in event.get("error", "") for event in events
        ))

    def test_unknown_tool_call_is_never_dispatched_and_ends_blocked(self):
        state, events, _, calls = self.run_agent([
            _tool_call("call-1", "make_html_file", {"path": "index.html"}),
            _tool_call("call-2", "make_html_file", {"path": "index.html"}),
            _tool_call("call-3", "make_html_file", {"path": "index.html"}),
        ])

        self.assertEqual(state, "BLOCKED")
        self.assertEqual(calls, [])
        self.assertTrue(any(
            "Unbekanntes Werkzeug" in event.get("error", "") for event in events
        ))

    def test_artifact_approval_is_required_before_artifact_tool_runs(self):
        names = {
            item["function"]["name"] for item in runtime.tool_definitions(False)
        }
        plan = _plan()
        plan["phases"][0]["tasks"] = [dict(
            plan["phases"][0]["tasks"][0],
            title="Artefakt speichern",
            type="approval",
            required_tools=["create_artifact"],
            dependencies=[],
        )]
        state, events, requests, calls = self.run_agent([], plan=plan)

        self.assertEqual(state, "BLOCKED")
        self.assertIn("create_artifact", names)
        self.assertEqual(requests, [])
        self.assertEqual(calls, [])
        self.assertTrue(any(
            event.get("event_type") == "agent.approval_required" for event in events
        ))

    def test_workspace_deletion_is_a_gated_approval_tool(self):
        plan = _plan()
        plan["phases"][0]["tasks"] = [dict(
            plan["phases"][0]["tasks"][0],
            title="Datei löschen",
            type="approval",
            required_tools=["delete_workspace_file"],
            dependencies=[],
        )]
        state, events, requests, calls = self.run_agent([], plan=plan)

        self.assertEqual(state, "BLOCKED")
        self.assertEqual(requests, [])
        self.assertEqual(calls, [])
        self.assertTrue(any(
            event.get("event_type") == "agent.approval_required" for event in events
        ))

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
