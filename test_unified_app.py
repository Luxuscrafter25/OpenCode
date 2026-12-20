import copy
import http.client
import io
import json
import os
import shutil
import sqlite3
import tempfile
import threading
import time
import unittest
import zipfile
from contextlib import redirect_stdout
from unittest import mock

from openchat_agent import runtime as agent_runtime
import server


class UnifiedAppRoutingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.UnifiedHandler)
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.port = cls.httpd.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=2)

    def setUp(self):
        sandbox_creation = mock.patch.object(server, "code_sandbox_create", return_value={})
        sandbox_creation.start()
        self.addCleanup(sandbox_creation.stop)

    def test_chat_document_export_detection_requires_creation_intent(self):
        requests = {
            "Erstelle mir eine PowerPoint über Solarenergie.": "pptx",
            "Kannst du eine Excel-Datei für meine Ausgaben machen?": "xlsx",
            "Ich brauche ein Word-Dokument über erneuerbare Energie.": "docx",
            "Bitte erstelle einen PDF-Bericht zu den Ergebnissen.": "pdf",
        }
        for question, expected in requests.items():
            with self.subTest(question=question):
                self.assertEqual(server.chat_document_export_format(question), expected)
        for question in (
            "Was ist eine PDF-Datei?",
            "Erstelle eine Tabelle mit den Ergebnissen.",
            "Welche Funktionen hat Excel?",
        ):
            with self.subTest(question=question):
                self.assertIsNone(server.chat_document_export_format(question))

    def test_chat_export_route_supports_pdf(self):
        origin = "http://127.0.0.1:%d" % self.port
        with (
            mock.patch.object(
                server, "user_for_token", return_value={"id": 7, "username": "test"}),
            mock.patch.object(
                server, "create_pdf_export",
                return_value=(b"%PDF-test", "application/pdf", "pi-lern.pdf"),
            ) as pdf_export,
        ):
            status, content_type, body = self.request(
                "POST",
                "/api/chat/export",
                body={"format": "pdf", "title": "Bericht", "content": "## Ergebnis"},
                headers={
                    "Origin": origin,
                    "Cookie": "pi_chat_session=test-token",
                },
            )
        self.assertEqual(status, 200)
        self.assertEqual(content_type, "application/pdf")
        self.assertEqual(body, b"%PDF-test")
        pdf_export.assert_called_once_with("Bericht", "## Ergebnis")

    def test_completed_chat_persists_document_export_metadata(self):
        class FakeResponse:
            def __iter__(self):
                return iter((
                    b'data: {"choices":[{"delta":{"content":"## Ergebnis\\n\\nText"}}]}\n',
                    b"data: [DONE]\n",
                ))

            def close(self):
                pass

        with tempfile.TemporaryDirectory() as directory:
            database = os.path.join(directory, "chat.db")
            with mock.patch.object(server, "DB_PATH", database):
                server.init_db()
                connection = server.db()
                try:
                    now = time.time()
                    cursor = connection.execute(
                        "INSERT INTO chats(user_id,title,created_at,updated_at) VALUES(?,?,?,?)",
                        (7, "Bericht", now, now),
                    )
                    chat_id = str(cursor.lastrowid)
                    connection.commit()
                finally:
                    connection.close()

                events = []
                with (
                    mock.patch.object(server, "get_key", return_value="offline-test-key"),
                    mock.patch.object(
                        server, "urlopen_with_timeouts", return_value=FakeResponse()),
                ):
                    server.run_stream({
                        "user_id": 7,
                        "chat_id": chat_id,
                        "model": "offline-test-model",
                        "history": [
                            {"role": "system", "content": "Erstelle ein PDF."},
                            {"role": "user", "content": "Erstelle ein PDF."},
                        ],
                        "thinking": False,
                        "level": "medium",
                        "research_question": "",
                        "export_format": "pdf",
                        "export_title": "Bericht",
                        "stop": False,
                    }, events.append)

                connection = server.db()
                try:
                    row = connection.execute(
                        "SELECT content,meta FROM messages WHERE chat_id=? AND role='assistant'",
                        (chat_id,),
                    ).fetchone()
                finally:
                    connection.close()
        self.assertIn("## Ergebnis", row["content"])
        self.assertEqual(json.loads(row["meta"])["export_format"], "pdf")
        self.assertEqual(json.loads(row["meta"])["export_title"], "Bericht")
        self.assertEqual(events[-1]["type"], "done")
        self.assertEqual(events[-1]["export_format"], "pdf")

    def request(self, method, path, body=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            encoded = None if body is None else json.dumps(body).encode("utf-8")
            request_headers = dict(headers or {})
            if encoded is not None:
                request_headers["Content-Type"] = "application/json"
                request_headers["Content-Length"] = str(len(encoded))
            connection.request(method, path, body=encoded, headers=request_headers)
            response = connection.getresponse()
            return response.status, response.getheader("Content-Type"), response.read()
        finally:
            connection.close()

    def response_header(self, path, header_name, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            connection.request("GET", path, headers=headers or {})
            response = connection.getresponse()
            status = response.status
            value = response.getheader(header_name)
            response.read()
            return status, value
        finally:
            connection.close()

    def test_profile_response_instructions_migrate_persist_and_reach_each_ai_surface(self):
        with tempfile.TemporaryDirectory() as directory:
            database = os.path.join(directory, "chat.db")
            connection = sqlite3.connect(database)
            connection.execute(
                "CREATE TABLE user_profiles("
                "user_id INTEGER PRIMARY KEY,display_name TEXT NOT NULL DEFAULT '',"
                "memory_text TEXT NOT NULL DEFAULT '',personalization_enabled INTEGER NOT NULL DEFAULT 0,"
                "updated_at REAL NOT NULL)"
            )
            connection.close()
            with mock.patch.object(server, "DB_PATH", database):
                server.init_db()
                status, result = server.user_feature_post(7, "/api/user/profile", {
                    "display_name": "Alex",
                    "memory_text": "Wird ohne Einwilligung entfernt.",
                    "response_instructions": "Antworte auf Deutsch und in kurzen Absätzen.",
                    "personalization_enabled": False,
                })
                self.assertEqual(status, 200)
                self.assertEqual(result["profile"]["memory_text"], "")
                self.assertEqual(
                    result["profile"]["response_instructions"],
                    "Antworte auf Deutsch und in kurzen Absätzen.",
                )
                for surface in ("index", "learn", "code"):
                    with self.subTest(surface=surface):
                        prompt = server.personalization_prompt(7, surface)
                        self.assertIn("Antworte auf Deutsch und in kurzen Absätzen.", prompt)
                history = [{"role": "system", "content": "Basisanweisung"}]
                server._apply_code_preferences(history, 7)
                server._apply_code_preferences(history, 7)
                self.assertEqual(history[0]["content"].count("<response-style>"), 1)

                status, result = server.user_feature_post(7, "/api/user/profile", {
                    "display_name": "Alex",
                    "personalization_enabled": False,
                })
                self.assertEqual(status, 200)
                self.assertEqual(
                    result["profile"]["response_instructions"],
                    "Antworte auf Deutsch und in kurzen Absätzen.",
                )

                status, result = server.user_feature_post(7, "/api/user/profile", {
                    "response_instructions": "x" * 2001,
                    "personalization_enabled": False,
                })
                self.assertEqual(status, 400)
                self.assertIn("2.000", result["error"])

    def test_profile_post_route_reaches_the_profile_handler(self):
        with tempfile.TemporaryDirectory() as directory:
            with mock.patch.object(
                server, "DB_PATH", os.path.join(directory, "chat.db")
            ):
                server.init_db()
                origin = "http://127.0.0.1:%d" % self.port
                with mock.patch.object(
                    server, "user_for_token", return_value={"id": 7, "username": "test"}
                ):
                    status, _, body = self.request(
                        "POST",
                        "/api/user/profile",
                        body={
                            "display_name": "Alex",
                            "memory_text": "",
                            "response_instructions": "Antworte klar und knapp.",
                            "personalization_enabled": False,
                        },
                        headers={
                            "Origin": origin,
                            "Cookie": "pi_chat_session=test-token",
                        },
                    )
                self.assertEqual(status, 200)
                profile = json.loads(body.decode("utf-8"))["profile"]
                self.assertEqual(profile["response_instructions"], "Antworte klar und knapp.")

    def test_three_application_pages_are_served_on_one_listener(self):
        expected = (
            ("/", b"<title>OpenChat</title>"),
            ("/lernen", b"<title>OpenChat Lernen</title>"),
            ("/code", b"<title>OpenChat Code</title>"),
        )
        for path, marker in expected:
            with self.subTest(path=path):
                status, content_type, body = self.request("GET", path)
                self.assertEqual(status, 200)
                self.assertTrue(content_type.startswith("text/html"))
                self.assertIn(marker, body)

    def test_http_request_logs_include_status_but_not_query_parameters(self):
        terminal = io.StringIO()
        with redirect_stdout(terminal):
            status, _, _ = self.request("GET", "/code?token=private-query-value")

        self.assertEqual(status, 200)
        output = terminal.getvalue()
        self.assertIn("[HTTP] request", output)
        self.assertIn('method="GET"', output)
        self.assertIn('path="/code"', output)
        self.assertIn('status="200"', output)
        self.assertIn("duration_ms=", output)
        self.assertNotIn("private-query-value", output)

    def test_http_request_logs_cover_each_unified_page(self):
        terminal = io.StringIO()
        with redirect_stdout(terminal):
            responses = [self.request("GET", path)[0] for path in ("/", "/lernen", "/code")]

        self.assertEqual(responses, [200, 200, 200])
        output = terminal.getvalue()
        for path in ("/", "/lernen", "/code"):
            with self.subTest(path=path):
                self.assertIn('path="%s"' % path, output)
                self.assertIn('status="200"', output)

    def test_agent_runtime_logs_actions_without_diagnostic_payloads(self):
        terminal = io.StringIO()
        with redirect_stdout(terminal):
            server._console_agent_event(
                "run-1234567890",
                42,
                {
                    "type": "agent_event",
                    "event_type": "agent.file_created",
                    "status": "completed",
                    "path": "src/ü.html",
                    "size": 37,
                    "diagnostics": "private generated contents",
                },
            )

        output = terminal.getvalue()
        self.assertIn("[AGENT] agent.file_created", output)
        self.assertIn('run="run-1234"', output)
        self.assertIn('path="src/\\u00fc.html"', output)
        self.assertIn('size="37"', output)
        self.assertNotIn("private generated contents", output)

    def test_sse_stream_logs_start_and_completion(self):
        terminal = io.StringIO()

        class FakeHandler:
            def __init__(self):
                self.wfile = io.BytesIO()
                self.close_connection = False
                self.responses = []

            def _user(self):
                return {"id": 7}

            def send_response(self, status):
                self.responses.append(status)

            def send_header(self, name, value):
                pass

            def end_headers(self):
                pass

        context = {
            "user_id": 7,
            "chat_id": 12,
            "agent_mode": True,
            "started": False,
        }
        handler = FakeHandler()
        with (
            mock.patch.dict(server.STREAMS, {"test-stream": context}),
            mock.patch.object(
                server,
                "run_stream",
                side_effect=lambda ctx, write: write({"type": "done", "stopped": False}),
            ),
            redirect_stdout(terminal),
        ):
            server.ChatHandler._handle_stream(handler, {"id": ["test-stream"]})

        output = terminal.getvalue()
        self.assertIn('[STREAM] started stream="test-str" chat="12"', output)
        self.assertIn('[STREAM] finished stream="test-str" result="completed"', output)
        self.assertIn("duration_ms=", output)
        self.assertEqual(handler.responses, [200])

    def test_agent_workspace_file_is_written_reread_and_persisted_by_chat(self):
        content = (
            "<!doctype html>\n<html><head><title>Data Analyse</title></head>"
            "<body><main>Analyse</main></body></html>\n"
        )
        with tempfile.TemporaryDirectory() as directory:
            with (
                mock.patch.object(server, "DB_PATH", os.path.join(directory, "chat.db")),
                mock.patch.object(server, "BASE_DIR", directory),
                mock.patch.object(server, "ARTIFACT_DIR", os.path.join(directory, "artifacts")),
                mock.patch.object(
                    server, "load_config", return_value={"CODE_DIR": "code_workspace"}),
            ):
                server.init_db()
                events = []
                result = server.agent_workspace_write(
                    "501", "run-501", "frontend/index.html", content, False,
                    lambda event_type, description, **details: events.append({
                        "event_type": event_type,
                        "description": description,
                        **details,
                    }),
                )
                failed_write = server.agent_workspace_write(
                    "501", "run-501", "frontend/index.html", "must not overwrite", False,
                    lambda event_type, description, **details: events.append({
                        "event_type": event_type,
                        "description": description,
                        **details,
                    }),
                )
                with self.assertRaisesRegex(ValueError, "Ungültiger oder unsicherer"):
                    server.agent_workspace_file("501", "../502/frontend/index.html")
                _, isolated_chat_path, _ = server.agent_workspace_file(
                    "502", "frontend/index.html")
                _, full_path, _ = server.agent_workspace_file(
                    "501", "frontend/index.html")
                with open(full_path, "r", encoding="utf-8") as saved:
                    saved_content = saved.read()
                connection = server.db()
                try:
                    snapshot = connection.execute(
                        "SELECT path,after_content,after_sha256 FROM agent_file_changes "
                        "WHERE run_id=?",
                        ("run-501",),
                    ).fetchone()
                finally:
                    connection.close()

        self.assertTrue(result["ok"])
        self.assertFalse(failed_write["ok"])
        self.assertEqual(saved_content, content)
        self.assertEqual(snapshot["path"], "frontend/index.html")
        self.assertEqual(snapshot["after_content"], content)
        self.assertEqual(snapshot["after_sha256"], result["sha256"])
        self.assertIn("agent.file_created", [event["event_type"] for event in events])
        self.assertFalse(os.path.exists(isolated_chat_path))

    def test_agent_workspace_file_delete_is_recorded_as_a_real_diff(self):
        content = "line one\nline two\n"
        with tempfile.TemporaryDirectory() as directory:
            with (
                mock.patch.object(server, "DB_PATH", os.path.join(directory, "chat.db")),
                mock.patch.object(server, "BASE_DIR", directory),
                mock.patch.object(
                    server, "load_config", return_value={"CODE_DIR": "code_workspace"}),
            ):
                server.init_db()
                events = []
                server.agent_workspace_write(
                    "502", "run-502", "frontend/index.html", content, False,
                    lambda event_type, description, **details: events.append({
                        "event_type": event_type,
                        "description": description,
                        **details,
                    }),
                )
                result = server.agent_workspace_delete(
                    "502", "run-502", "frontend/index.html",
                    lambda event_type, description, **details: events.append({
                        "event_type": event_type,
                        "description": description,
                        **details,
                    }),
                )
                _, full_path, _ = server.agent_workspace_file(
                    "502", "frontend/index.html")
                connection = server.db()
                try:
                    snapshot = connection.execute(
                        "SELECT before_content,after_content,removed_lines "
                        "FROM agent_file_changes WHERE run_id=? "
                        "ORDER BY created_at DESC LIMIT 1",
                        ("run-502",),
                    ).fetchone()
                finally:
                    connection.close()

        self.assertTrue(result["ok"])
        self.assertTrue(result["deleted"])
        self.assertFalse(os.path.exists(full_path))
        self.assertEqual(snapshot["before_content"], content)
        self.assertEqual(snapshot["after_content"], "")
        self.assertEqual(snapshot["removed_lines"], 2)
        self.assertEqual(events[-1]["event_type"], "agent.file_deleted")

    @unittest.skipUnless(shutil.which("node"), "Node.js is required for JavaScript syntax checks")
    def test_agent_workspace_validation_checks_html_css_references_and_js_syntax(self):
        with tempfile.TemporaryDirectory() as directory:
            with (
                mock.patch.object(server, "BASE_DIR", directory),
                mock.patch.object(
                    server, "load_config", return_value={"CODE_DIR": "code_workspace"}),
            ):
                workspace = server.agent_workspace_for_chat("503")
                os.makedirs(os.path.join(workspace, "css"))
                os.makedirs(os.path.join(workspace, "js"))
                files = {
                    "index.html": (
                        '<!doctype html><link rel="stylesheet" href="css/style.css">'
                        '<script src="js/app.js"></script>'
                    ),
                    "css/style.css": "body { color: #222; }",
                    "js/app.js": "const rows = []; console.log(rows.length);",
                }
                for relative, content in files.items():
                    with open(os.path.join(workspace, *relative.split("/")),
                              "w", encoding="utf-8") as output:
                        output.write(content)

                valid = server.agent_workspace_validate_files(
                    "503", list(files))
                with open(os.path.join(workspace, "css", "style.css"),
                          "w", encoding="utf-8") as output:
                    output.write("body { background: url(../missing.png); }")
                with open(os.path.join(workspace, "js", "app.js"),
                          "w", encoding="utf-8") as output:
                    output.write("const = ;")
                invalid = server.agent_workspace_validate_files(
                    "503", list(files))

        self.assertTrue(valid["ok"])
        self.assertEqual(
            [check["validation"] for check in valid["checks"]],
            ["valid_html_references", "valid_css_references", "valid_javascript"],
        )
        self.assertFalse(invalid["ok"])
        self.assertTrue(any("Referenzierte Ressource fehlt" in check.get("error", "")
                            for check in invalid["checks"]))
        self.assertFalse(invalid["checks"][2]["ok"])

    def test_javascript_validation_reports_missing_node_without_success_fallback(self):
        with tempfile.TemporaryDirectory() as directory:
            with (
                mock.patch.object(server, "BASE_DIR", directory),
                mock.patch.object(
                    server, "load_config", return_value={"CODE_DIR": "code_workspace"}),
                mock.patch.object(
                    server.subprocess, "run", side_effect=FileNotFoundError("node")),
            ):
                workspace = server.agent_workspace_for_chat("504")
                app_path = os.path.join(workspace, "app.js")
                with open(app_path, "w", encoding="utf-8") as output:
                    output.write("const app = true;")
                result = server.agent_workspace_validate_files("504", ["app.js"])

        self.assertFalse(result["ok"])
        self.assertIn("node", result["checks"][0]["error"].lower())

    def test_agent_stream_creates_and_persists_a_verified_data_analysis_website(self):
        html = (
            '<!doctype html><html lang="de"><head><meta charset="utf-8">'
            '<link rel="stylesheet" href="style.css">'
            '<script defer src="app.js"></script></head><body>'
            '<main><h1>Datenanalyse</h1><input id="csv-file" type="file" '
            'accept=".csv,text/csv"><canvas id="chart"></canvas></main>'
            '</body></html>'
        )
        css = "body { font-family: system-ui; } main { max-width: 960px; }"
        javascript = (
            "function summarize(values) {"
            " const numbers = values.map(Number).filter(Number.isFinite);"
            " return {count: numbers.length, total: numbers.reduce((a, b) => a + b, 0)};"
            "}"
        )
        files = [
            {"path": "index.html", "content": html},
            {"path": "style.css", "content": css},
            {"path": "app.js", "content": javascript},
        ]

        def make_task(task_id, title, task_type, required_tools, dependencies, expected):
            return {
                "id": task_id,
                "title": title,
                "description": "Erledige: " + title,
                "type": task_type,
                "phase_id": "phase-1",
                "required_tools": required_tools,
                "required_tool": required_tools[0] if required_tools else "",
                "dependencies": dependencies,
                "expected_output": expected,
                "actual_output": "",
                "output_summary": "",
                "completed_tools": [],
                "error": "",
                "status": "pending",
            }

        plan = {
            "title": "Datenanalyse-Website",
            "description": "Erstellen und prüfen einer lokalen Datenanalyse-Website.",
            "status": "pending",
            "phases": [{
                "id": "phase-1",
                "title": "Website erstellen und prüfen",
                "status": "pending",
                "tasks": [
                    make_task(
                        "task-1-1", "Anforderungen analysieren", "reasoning", [], [],
                        "Zusammengefasste Anforderungen.",
                    ),
                    make_task(
                        "task-1-2", "HTML-Grundgerüst erstellen", "tool",
                        ["create_workspace_file"], ["task-1-1"], "index.html",
                    ),
                    make_task(
                        "task-1-3", "Stylesheet erstellen", "tool",
                        ["create_workspace_file"], ["task-1-2"], "style.css",
                    ),
                    make_task(
                        "task-1-4", "Datenanalyse-Skript erstellen", "tool",
                        ["create_workspace_file"], ["task-1-3"], "app.js",
                    ),
                    make_task(
                        "task-1-5", "Website-Dateien validieren", "verification",
                        ["validate_workspace_files"], ["task-1-4"],
                        "Alle drei Dateien und Verweise sind gültig.",
                    ),
                    make_task(
                        "task-1-6", "Website-Artefakt speichern", "approval",
                        ["create_artifact"], ["task-1-5"],
                        "Vorschau und dauerhafte Projektdateien sind verfügbar.",
                    ),
                ],
            }],
        }

        def tool_response(call_id, name, arguments):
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

        model_responses = [
            {"choices": [{"message": {
                "content": "Die Seite benötigt HTML, Styles, CSV-Auswertung und eine Vorschau."
            }}]},
            tool_response("call-html", "create_workspace_file", {
                "path": "index.html", "content": html,
            }),
            tool_response("call-css", "create_workspace_file", {
                "path": "style.css", "content": css,
            }),
            tool_response("call-js", "create_workspace_file", {
                "path": "app.js", "content": javascript,
            }),
            tool_response("call-verify", "validate_workspace_files", {
                "files": ["index.html", "style.css", "app.js"],
            }),
            tool_response("call-artifact", "create_artifact", {
                "title": "Datenanalyse",
                "type": "website",
                "files": files,
            }),
            {"choices": [{"message": {
                "content": "Die Datenanalyse-Website wurde gespeichert und geprüft."
            }}]},
        ]
        model_requests = []

        class ModelResponse:
            def __init__(self, value):
                self.body = json.dumps(value).encode("utf-8")

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self):
                return self.body

        def fake_urlopen(request, timeout):
            model_requests.append(json.loads(request.data.decode("utf-8")))
            return ModelResponse(model_responses.pop(0))

        with tempfile.TemporaryDirectory() as directory:
            with (
                mock.patch.object(server, "DB_PATH", os.path.join(directory, "chat.db")),
                mock.patch.object(server, "BASE_DIR", directory),
                mock.patch.object(server, "ARTIFACT_DIR", os.path.join(directory, "artifacts")),
                mock.patch.object(
                    server, "load_config", return_value={"CODE_DIR": "code_workspace"}),
                mock.patch.object(server, "get_key", return_value="offline-test-key"),
                mock.patch.object(agent_runtime, "create_plan", return_value=copy.deepcopy(plan)),
                mock.patch.object(
                    agent_runtime.urllib.request, "urlopen", side_effect=fake_urlopen),
            ):
                server.init_db()
                connection = server.db()
                try:
                    now = time.time()
                    cursor = connection.execute(
                        "INSERT INTO chats(user_id,title,created_at,updated_at) VALUES(?,?,?,?)",
                        (7, "Datenanalyse", now, now),
                    )
                    chat_id = str(cursor.lastrowid)
                    connection.commit()
                finally:
                    connection.close()

                events = []
                with redirect_stdout(io.StringIO()):
                    server.run_stream({
                        "user_id": 7,
                        "chat_id": chat_id,
                        "model": "offline-test-model",
                        "history": [
                            {"role": "system", "content": server.chat_creation_mode_instruction(
                                "website", agent_mode=True, agent_write_allowed=True)},
                            {"role": "user", "content": "Mache eine Website für Data Analyse."},
                        ],
                        "research_question": "Mache eine Website für Data Analyse.",
                        "agent_mode": True,
                        "agent_write_allowed": True,
                        "stop": False,
                    }, events.append)

                connection = server.db()
                try:
                    run = connection.execute(
                        "SELECT id,state,plan FROM agent_runs WHERE chat_id=?",
                        (chat_id,),
                    ).fetchone()
                    change_count = connection.execute(
                        "SELECT COUNT(*) FROM agent_file_changes WHERE run_id=?",
                        (run["id"],),
                    ).fetchone()[0]
                finally:
                    connection.close()
                workspace = server.agent_workspace_for_chat(chat_id)
                saved_files = {}
                for path in ("index.html", "style.css", "app.js"):
                    with open(os.path.join(workspace, path), "r", encoding="utf-8") as saved:
                        saved_files[path] = saved.read()
                artifacts = server.artifact_service.list_artifacts(
                    server.DB_PATH, 7, "website")
                artifact = server.artifact_service.get_artifact(
                    server.DB_PATH, 7, artifacts[0]["id"])

        self.assertEqual(run["state"], "COMPLETED")
        self.assertEqual(change_count, 3)
        self.assertEqual(saved_files, {
            "index.html": html,
            "style.css": css,
            "app.js": javascript,
        })
        self.assertEqual(artifact["chat_id"], chat_id)
        self.assertEqual(artifact["metadata"]["entry"], "index.html")
        self.assertEqual(
            {item["path"] for item in artifact["files"]},
            {"index.html", "style.css", "app.js"},
        )
        self.assertTrue(all(
            task["status"] == "completed"
            for task in json.loads(run["plan"])["phases"][0]["tasks"]
        ))
        self.assertEqual(
            [request["tool_choice"]["function"]["name"]
             for request in model_requests[1:6]],
            [
                "create_workspace_file",
                "create_workspace_file",
                "create_workspace_file",
                "validate_workspace_files",
                "create_artifact",
            ],
        )
        self.assertTrue(any(
            event.get("event_type") == "agent.artifact_created" for event in events
        ))

    def test_code_file_creation_and_update_are_logged_without_contents(self):
        terminal = io.StringIO()
        with tempfile.TemporaryDirectory() as working_directory:
            with (
                mock.patch.object(
                    server, "code_safe_path",
                    side_effect=lambda relative, workspace=None: os.path.join(
                        working_directory, relative),
                ),
                mock.patch.object(server, "code_dir", return_value=working_directory),
                redirect_stdout(terminal),
            ):
                created = server.code_run_tool({
                    "tool": "write",
                    "path": "site/index.html",
                    "content": "private generated page",
                })
                updated = server.code_run_tool({
                    "tool": "edit",
                    "path": "site/index.html",
                    "old": "private",
                    "new": "public",
                })

        self.assertTrue(created["ok"])
        self.assertTrue(updated["ok"])
        output = terminal.getvalue()
        self.assertIn('[FILE] created path="site/index.html"', output)
        self.assertIn('[FILE] updated path="site/index.html"', output)
        self.assertNotIn("private generated page", output)
        self.assertNotIn("public generated page", output)

    def test_shared_design_system_stylesheet_is_served_locally(self):
        status, content_type, body = self.request("GET", "/css/design-system.css")
        self.assertEqual(status, 200)
        self.assertTrue(content_type.startswith("text/css"))
        stylesheet = body.decode("utf-8")
        self.assertIn("--motion-normal", stylesheet)
        self.assertIn("#plusMenu", stylesheet)

    def test_page_styles_and_scripts_are_served_as_local_assets(self):
        assets = (
            ("/css/chat.css", "text/css"),
            ("/css/learn.css", "text/css"),
            ("/css/code.css", "text/css"),
            ("/css/design-system.css", "text/css"),
            ("/js/chat-renderer.js", "application/javascript"),
            ("/js/chat-app.js", "application/javascript"),
            ("/js/openchat-ui.js", "application/javascript"),
            ("/js/learn-app.js", "application/javascript"),
            ("/js/code-app.js", "application/javascript"),
        )
        for path, expected_type in assets:
            with self.subTest(path=path):
                status, content_type, body = self.request("GET", path)
                self.assertEqual(status, 200)
                self.assertTrue(content_type.startswith(expected_type))
                self.assertGreater(len(body), 0)

        page_assets = {
            "/": (
                b"/css/chat.css", b"/css/design-system.css",
                b"/js/chat-renderer.js", b"/js/chat-app.js", b"/js/openchat-ui.js",
            ),
            "/lernen": (
                b"/css/learn.css", b"/css/design-system.css",
                b"/js/learn-app.js", b"/js/openchat-ui.js",
            ),
            "/code": (
                b"/css/code.css", b"/css/design-system.css",
                b"/js/code-app.js", b"/js/openchat-ui.js",
            ),
        }
        for path, references in page_assets.items():
            with self.subTest(page=path):
                status, _, body = self.request("GET", path)
                self.assertEqual(status, 200)
                for reference in references:
                    self.assertIn(reference, body)

    def test_learning_sidebar_has_desktop_collapse_and_mobile_drawer_controls(self):
        status, _, page = self.request("GET", "/lernen")
        self.assertEqual(status, 200)
        self.assertIn(b'id="learnSidebarToggle"', page)
        self.assertIn(b'id="menuBtn"', page)
        status, _, script = self.request("GET", "/js/openchat-ui.js")
        self.assertEqual(status, 200)
        self.assertIn(b"wireLearnSidebar();", script)
        self.assertIn(b"openchat_learn_sidebar_collapsed", script)

    def test_learn_and_code_management_actions_mount_in_the_shared_sidebar(self):
        expected_actions = {
            "/lernen": (b"skillPickerBtn", b"skillsBtn", b"profileBtn", b"artifactsBtn"),
            "/code": (b"skillPickerBtn", b"skillImportBtn"),
        }
        for path, action_ids in expected_actions.items():
            with self.subTest(path=path):
                status, _, page = self.request("GET", path)
                self.assertEqual(status, 200)
                for action_id in action_ids:
                    self.assertIn(b'id="' + action_id + b'"', page)

        status, _, script = self.request("GET", "/js/openchat-ui.js")
        self.assertEqual(status, 200)
        self.assertIn(b"function mountSidebarActions(page)", script)
        self.assertIn(b"sidebar.insertBefore(tools, insertionPoint)", script)
        self.assertIn(b"mountSidebarActions(page)", script)

    def test_navigation_uses_minimal_icons_and_mobile_controls_move_to_sidebar(self):
        status, _, chat_page = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b'id="openchat-mobile-brand"', chat_page)
        status, _, code_page = self.request("GET", "/code")
        self.assertEqual(status, 200)
        self.assertIn(b'id="areaTitle">Code</span>', code_page)
        self.assertIn(b'role="status" aria-live="polite"', code_page)

        status, _, script = self.request("GET", "/js/openchat-ui.js")
        self.assertEqual(status, 200)
        self.assertIn(b"function mountResponsiveSidebarControls(page)", script)
        self.assertIn(b'["modelBtn", "modeBtn"]', script)
        self.assertIn(b'["themeBtn"]', script)
        self.assertIn(b"min-height:44px", script)
        self.assertIn(b"width:44px;min-width:44px", script)
        self.assertIn(b"width:38px;min-width:38px", script)
        self.assertIn(b"#openchat-floating-nav:before{display:none}", script)
        self.assertIn(b".openchat-nav-label{display:none}", script)
        self.assertIn(b"function mountResponsiveNavigationPlacement(page)", script)
        self.assertIn(b"openchat-sidebar-navigation", script)
        self.assertIn(b"OpenChat Lernen", script)
        self.assertIn(b"sidebar.insertBefore(learnSidebarNavRow, sidebar.firstChild)", script)
        self.assertNotIn(b"order:100", script)

    def test_legacy_frontend_asset_urls_remain_available(self):
        aliases = (
            "/design-system.css",
            "/openchat-ui.js",
            "/chat.css",
            "/learn.css",
            "/code.css",
            "/chat-renderer.js",
            "/chat-app.js",
            "/learn-app.js",
            "/code-app.js",
        )
        for path in aliases:
            with self.subTest(path=path):
                status, _, body = self.request("GET", path)
                self.assertEqual(status, 200)
                self.assertGreater(len(body), 0)

    def test_frontend_package_contains_shared_local_assets_only(self):
        with tempfile.TemporaryDirectory() as directory:
            archive_path = os.path.join(directory, "frontend.zip")
            with mock.patch.object(server, "ZIP_PATH", archive_path):
                server.make_zip()
            with zipfile.ZipFile(archive_path) as archive:
                names = set(archive.namelist())
        self.assertTrue({
                "public/index.html", "public/lern.html", "public/code.html",
                "public/js/openchat-ui.js", "public/css/design-system.css",
                "public/css/chat.css", "public/css/learn.css", "public/css/code.css",
                "public/js/chat-renderer.js", "public/js/chat-app.js",
                "public/js/learn-app.js", "public/js/code-app.js",
        }.issubset(names))
        self.assertNotIn("server.py", names)

    def test_creation_modes_are_allowlisted_and_have_real_prompt_instructions(self):
        expected_modes = (
            "artifact", "website", "code_project", "document",
            "presentation", "spreadsheet", "diagram",
        )
        self.assertEqual(server.chat_creation_mode_instruction(None), "")
        for mode in expected_modes:
            with self.subTest(mode=mode):
                self.assertIn(mode, server.CHAT_CREATION_MODES)
                self.assertIn(
                    "Creation mode:",
                    server.chat_creation_mode_instruction(mode),
                )
        agent_instruction = server.chat_creation_mode_instruction(
            "website", agent_mode=True, agent_write_allowed=True)
        self.assertIn("real files", agent_instruction)
        self.assertIn("create_artifact", agent_instruction)
        readonly_instruction = server.chat_creation_mode_instruction(
            "website", agent_mode=True, agent_write_allowed=False)
        self.assertIn("not approved", readonly_instruction)
        for invalid in ("shell", [], {"mode": "website"}):
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    server.chat_creation_mode_instruction(invalid)

    def test_chat_send_rejects_an_unknown_creation_mode_before_persisting(self):
        origin = "http://127.0.0.1:%d" % self.port
        with mock.patch.object(
            server, "user_for_token", return_value={"id": 7, "username": "test"}
        ), mock.patch.object(server, "_resolve_skills", return_value=[]):
            status, _, body = self.request(
                "POST",
                "/api/chat/send",
                body={
                    "text": "Draft something",
                    "model": "not-used",
                    "skill_ids": [],
                    "images": [],
                    "creation_mode": "untrusted-prompt-injection",
                },
                headers={
                    "Origin": origin,
                    "Cookie": "pi_chat_session=test-token",
                },
            )
        self.assertEqual(status, 400)
        self.assertIn("Erstellungsmodus", body.decode("utf-8"))

    def test_chat_page_wires_creation_mode_and_attachment_menu(self):
        status, _, body = self.request("GET", "/")
        self.assertEqual(status, 200)
        page = body.decode("utf-8")
        for mode in server.CHAT_CREATION_MODES:
            self.assertIn('data-creation-mode="%s"' % mode, page)
        self.assertIn('aria-haspopup="menu"', page)
        status, _, script = self.request("GET", "/js/chat-app.js")
        self.assertEqual(status, 200)
        self.assertIn(b"creation_mode: creationMode", script)

    def test_feature_api_prefixes_keep_their_own_auth_handlers(self):
        with mock.patch.object(server, "user_for_token", return_value=None):
            learn = self.request("GET", "/api/lern/chats")
            code = self.request("GET", "/api/code/chats")
        self.assertEqual(learn[0], 401)
        self.assertIn("Nicht angemeldet", learn[2].decode("utf-8"))
        self.assertEqual(code[0], 401)
        self.assertIn("Bitte melde dich zuerst", code[2].decode("utf-8"))

    def test_code_website_files_are_saved_as_owned_previewable_artifacts(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = os.path.join(directory, "workspace")
            database = os.path.join(directory, "code.db")
            with mock.patch.object(server, "CODE_DB_PATH", database), \
                    mock.patch.object(server, "load_config", return_value={"CODE_DIR": workspace}), \
                    mock.patch.object(server, "DB_PATH", os.path.join(directory, "chat.db")):
                server.init_db()
                server.init_code_db()
                chat_id, _ = server.code_start_chat(
                    "Create a cafe website", "test-model", "medium", "accept", user_id=7)
                chat_workspace = server.code_workspace_for_chat(chat_id)
                os.makedirs(os.path.join(chat_workspace, "cafe", "css"))
                html_path = os.path.join(chat_workspace, "cafe", "index.html")
                css_path = os.path.join(chat_workspace, "cafe", "css", "style.css")
                with open(html_path, "w", encoding="utf-8") as website:
                    website.write(
                        "<!doctype html><html><head><title>Cafe Aroma</title>"
                        "<link rel='stylesheet' href='css/style.css'></head><body>"
                        "<h1>Welcome</h1></body></html>")
                with open(css_path, "w", encoding="utf-8") as stylesheet:
                    stylesheet.write("body { color: #333; }")
                artifact = server.code_sync_website_artifact({
                    "user_id": 7,
                    "chat_id": chat_id,
                    "changed_files": ["cafe/index.html"],
                })
                self.assertIsNotNone(artifact)
                self.assertEqual(artifact["title"], "Cafe Aroma")
                self.assertEqual(artifact["entry_path"], chat_id + "/cafe/index.html")
                listed = server.code_list_artifacts(7)
                self.assertEqual(len(listed), 1)
                artifact_id = artifact["id"]

                origin = "http://127.0.0.1:%d" % self.port
                headers = {
                    "Cookie": "pi_chat_session=test-token",
                    "Origin": origin,
                }
                with mock.patch.object(
                    server, "user_for_token", return_value={"id": 7, "username": "test"}
                ):
                    status, _, body = self.request(
                        "GET", "/api/code/artifacts/%d" % artifact_id, headers=headers)
                    self.assertEqual(status, 200)
                    payload = json.loads(body.decode("utf-8"))["artifact"]
                    self.assertIn("Welcome", next(
                        file["content"] for file in payload["files"]
                        if file["path"] == chat_id + "/cafe/index.html"))
                    self.assertIn("/files/index.html", payload["preview_url"])

                    status, content_type, preview = self.request(
                        "GET", payload["preview_url"], headers=headers)
                    self.assertEqual(status, 200)
                    self.assertTrue(content_type.startswith("text/html"))
                    self.assertIn(b"Cafe Aroma", preview)
                    status, csp = self.response_header(
                        payload["preview_url"], "Content-Security-Policy", headers=headers)
                    self.assertEqual(status, 200)
                    self.assertIn("sandbox allow-scripts", csp)
                    status, content_type, stylesheet = self.request(
                        "GET", "/api/code/artifacts/%d/files/css/style.css" % artifact_id,
                        headers=headers)
                    self.assertEqual(status, 200)
                    self.assertTrue(content_type.startswith("text/css"))
                    self.assertIn(b"color: #333", stylesheet)

                    with mock.patch.object(
                        server, "user_for_token", return_value={"id": 8, "username": "other"}
                    ):
                        denied = self.request(
                            "GET", "/api/code/artifacts/%d" % artifact_id,
                            headers={"Cookie": "pi_chat_session=other"})
                        self.assertEqual(denied[0], 404)
                    escaped = self.request(
                        "GET", "/api/code/artifacts/%d/files/../outside.js" % artifact_id,
                        headers=headers)
                    self.assertEqual(escaped[0], 404)

                self.assertIsNone(server.code_artifact_source(8, artifact_id))

    def test_code_ui_exposes_preview_and_source_for_sandboxed_website_artifacts(self):
        status, _, page = self.request("GET", "/code")
        self.assertEqual(status, 200)
        self.assertIn(b'id="downloadWorkspaceBtn"', page)
        self.assertIn(b'id="websiteArtifactModal"', page)
        self.assertIn(b'id="websitePreviewTab"', page)
        self.assertIn(b'id="websiteCodeTab"', page)
        self.assertIn(b'sandbox="allow-scripts"', page)
        status, _, script = self.request("GET", "/js/code-app.js")
        self.assertEqual(status, 200)
        self.assertIn(b"/api/code/artifacts", script)
        self.assertIn(b"Vorschau", script)
        self.assertIn(b"isHtmlArtifactRequest", script)
        self.assertIn(b"/download", script)
        self.assertIn(b"HTML-Datei oder Website", script)
        self.assertIn("Bei Website-Aufgaben", server.CODE_SYSTEM_TPL)
        self.assertIn("erstelle ein vollständiges, gültiges HTML-Dokument", server.CODE_SYSTEM_TPL)

    def test_code_agent_emits_previewable_artifact_after_writing_html_file(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = os.path.join(directory, "workspace")
            os.makedirs(workspace)
            with mock.patch.object(
                server, "CODE_DB_PATH", os.path.join(directory, "code.db")
            ), mock.patch.object(
                server, "load_config", return_value={"CODE_DIR": workspace}
            ), mock.patch.object(
                server, "DB_PATH", os.path.join(directory, "chat.db")
            ):
                server.init_db()
                server.init_code_db()
                chat_id, history = server.code_start_chat(
                    "Create an HTML file", "test-model", "medium", "accept", user_id=7)
                tool_text = "```tool\n%s\n```" % json.dumps({
                    "tool": "write",
                    "path": "site/index.html",
                    "content": "<!doctype html><html><head><title>Generated</title></head><body>OK</body></html>",
                })
                tool_text += "\n```tool\n%s\n```" % json.dumps({
                    "tool": "ls",
                    "path": "site",
                })
                sess = {
                    "id": "test-stream",
                    "chat_id": chat_id,
                    "user_id": 7,
                    "model": "test-model",
                    "effort": "medium",
                    "mode": "accept",
                    "hist": history,
                    "stop": False,
                    "changed_files": [],
                }
                events = []
                terminal = io.StringIO()
                with mock.patch.object(
                    server, "code_call_model", side_effect=[tool_text, "Website fertig."]
                ), redirect_stdout(terminal):
                    server.code_agent_loop(sess, events.append)

                artifact_events = [event for event in events if event["type"] == "artifact"]
                self.assertEqual(len(artifact_events), 1)
                self.assertEqual(artifact_events[0]["artifact"]["title"], "Generated")
                self.assertEqual(events[-1]["type"], "done")
                self.assertEqual(len(server.code_list_artifacts(7)), 1)
                self.assertIn('[FILE] created path="site/index.html"', terminal.getvalue())
                self.assertIn('[CODE] tool_finished tool="ls"', terminal.getvalue())

    def test_code_chat_workspaces_are_isolated_by_chat_id(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace_root = os.path.join(directory, "workspace")
            os.makedirs(workspace_root)
            with mock.patch.object(
                server, "CODE_DB_PATH", os.path.join(directory, "code.db")
            ), mock.patch.object(
                server, "load_config", return_value={"CODE_DIR": workspace_root}
            ), mock.patch.object(
                server, "DB_PATH", os.path.join(directory, "chat.db")
            ):
                server.init_db()
                server.init_code_db()
                first_id, first_history = server.code_start_chat(
                    "First workspace", "test-model", "medium", "accept", user_id=7)
                second_id, second_history = server.code_start_chat(
                    "Second workspace", "test-model", "medium", "accept", user_id=7)
                first_workspace = server.code_workspace_for_chat(first_id)
                second_workspace = server.code_workspace_for_chat(second_id)

                self.assertNotEqual(first_workspace, second_workspace)
                self.assertIn(first_id, first_history[0]["content"])
                self.assertIn(second_id, second_history[0]["content"])
                self.assertTrue(server.code_run_tool({
                    "tool": "write", "path": "same.txt", "content": "first",
                }, first_workspace)["ok"])
                self.assertTrue(server.code_run_tool({
                    "tool": "write", "path": "same.txt", "content": "second",
                }, second_workspace)["ok"])

                with open(os.path.join(first_workspace, "same.txt"), encoding="utf-8") as file:
                    self.assertEqual(file.read(), "first")
                with open(os.path.join(second_workspace, "same.txt"), encoding="utf-8") as file:
                    self.assertEqual(file.read(), "second")
                self.assertIsNone(server.code_safe_path(
                    "../%s/same.txt" % second_id, first_workspace))

    def test_code_sandbox_cd_persists_container_root_and_previous_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace_root = os.path.join(directory, "workspace")
            os.makedirs(workspace_root)
            with mock.patch.object(
                server, "CODE_DB_PATH", os.path.join(directory, "code.db")
            ), mock.patch.object(
                server, "load_config", return_value={"CODE_DIR": workspace_root}
            ), mock.patch.object(
                server, "DB_PATH", os.path.join(directory, "chat.db")
            ):
                server.init_db()
                server.init_code_db()
                chat_id, _ = server.code_start_chat(
                    "Sandbox shell", "test-model", "medium", "accept", user_id=7)
                workspace = server.code_workspace_for_chat(chat_id)
                now = time.time()
                conn = server.code_db()
                try:
                    conn.execute(
                        "INSERT INTO code_sandbox("
                        "chat_id,sandbox_id,owner_user_id,runtime_id,workspace_path,status,"
                        "visibility,current_cwd,previous_cwd,created_at,last_activity,preview_status"
                        ") VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                        (chat_id, "sandbox-" + chat_id, 7, server.CODE_SANDBOX_IMAGE,
                         workspace, "running", "private", "/workspace", "/workspace",
                         now, now, "none"),
                    )
                    conn.commit()
                finally:
                    conn.close()

                with mock.patch.object(
                    server, "code_sandbox_status",
                    side_effect=lambda current_chat, user_id: server.code_sandbox_row(current_chat, user_id),
                ), mock.patch.object(
                    server, "code_docker_json",
                    return_value=type("DockerResult", (), {"returncode": 0, "stdout": "", "stderr": ""})(),
                ):
                    root = server.code_sandbox_exec(chat_id, 7, "cd /")
                    self.assertTrue(root["ok"])
                    self.assertEqual(root["cwd"], "/")
                    self.assertEqual(server.code_sandbox_row(chat_id, 7)["current_cwd"], "/")

                    previous = server.code_sandbox_exec(chat_id, 7, "cd -")
                    self.assertTrue(previous["ok"])
                    self.assertEqual(previous["cwd"], "/workspace")
                    self.assertEqual(server.code_sandbox_row(chat_id, 7)["previous_cwd"], "/")

    def test_terminal_server_command_uses_auto_detected_execution(self):
        chat_id = "a" * 24
        process = {"id": "exec-test", "status": "healthy", "process_type": "webserver"}
        output = {
            "status": "healthy", "process_type": "webserver",
            "stdout": "", "stderr": "", "exit_code": None,
            "stdout_offset": 0, "stderr_offset": 0,
        }
        with tempfile.TemporaryDirectory() as directory:
            with mock.patch.object(
                server, "code_sandbox_status",
                return_value={
                    "status": "running",
                    "current_cwd": "/workspace",
                    "workspace_path": directory,
                },
            ), mock.patch.object(
                server, "code_sandbox_start_execution", return_value=process,
            ) as start_execution, mock.patch.object(
                server, "code_sandbox_process_output", return_value=output,
            ), mock.patch.object(
                server, "CODE_DB_PATH", os.path.join(directory, "code.db")
            ):
                server.init_code_db()
                result = server.code_sandbox_exec(chat_id, 7, "python3 server.py")

        start_execution.assert_called_once_with(
            chat_id, 7, "python3 server.py", timeout=60, auto_preview=True)
        self.assertTrue(result["ok"])
        self.assertIs(result["process"], process)
        self.assertEqual(result["status"], "healthy")
        self.assertIn("Anwendung ist erreichbar", result["out"])

    def test_preview_candidates_only_trigger_detection_not_preview_registration(self):
        for command in (
            "python3 server.py",
            "python3 app.py",
            "python3 -m http.server",
            "npm start",
            "npm run dev",
            "node server.js",
            "uvicorn app:app",
        ):
            with self.subTest(command=command):
                self.assertTrue(server.code_is_preview_command(command))
        self.assertFalse(server.code_is_preview_command("python3 -c 'print(1)'"))
        self.assertFalse(server.code_is_preview_command("python3 count_to_trillion.py"))

    def test_failed_candidate_execution_returns_process_output_and_exit_code(self):
        chat_id = "c" * 24
        process = {
            "id": "exec-failed",
            "status": "failed",
            "process_type": "execution",
        }
        output = {
            "status": "failed", "process_type": "execution",
            "stdout": "", "stderr": "Traceback: import failed",
            "exit_code": 1, "stdout_offset": 0, "stderr_offset": 0,
        }
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
            server, "code_sandbox_status",
            return_value={
                "status": "running", "current_cwd": "/workspace",
                "workspace_path": directory,
            },
        ), mock.patch.object(
            server, "code_sandbox_start_execution", return_value=process,
        ), mock.patch.object(
            server, "code_sandbox_process_output", return_value=output,
        ), mock.patch.object(
            server, "CODE_DB_PATH", os.path.join(directory, "code.db")
        ):
            server.init_code_db()
            result = server.code_sandbox_exec(chat_id, 7, "python3 server.py")
        self.assertFalse(result["ok"])
        self.assertEqual(result["exit_code"], 1)
        self.assertEqual(result["stderr"], "Traceback: import failed")
        self.assertEqual(result["status"], "failed")
        self.assertNotIn("Prozess läuft, aber", result["out"])

    def test_execution_output_keeps_streams_separate_and_supports_offsets(self):
        chat_id = "d" * 24
        process_id = "exec-" + "e" * 24
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
            server, "CODE_DB_PATH", os.path.join(directory, "code.db")
        ):
            server.init_code_db()
            now = time.time()
            conn = server.code_db()
            try:
                conn.execute(
                    "INSERT INTO code_chats(id,title,context,model,effort,mode,created_at,updated_at) "
                    "VALUES(?,?,?,?,?,?,?,?)",
                    (chat_id, "Terminal", "", "test", "medium", "accept", now, now),
                )
                conn.execute(
                    "INSERT INTO code_sandbox_process("
                    "id,chat_id,owner_user_id,command,cwd,log_path,created_at,updated_at"
                    ") VALUES(?,?,?,?,?,?,?,?)",
                    (process_id, chat_id, 7, "python script.py", "/workspace",
                     "/tmp/" + process_id + ".stdout.log", now, now),
                )
                conn.commit()
            finally:
                conn.close()
            payload = {
                "stdout": "new output\n",
                "stderr": "warning\n",
                "stdout_offset": 21,
                "stderr_offset": 14,
            }
            docker_result = type("DockerResult", (), {
                "returncode": 0, "stdout": json.dumps(payload), "stderr": "",
            })()
            with mock.patch.object(
                server, "code_sandbox_name", return_value="sandbox-" + chat_id,
            ), mock.patch.object(
                server, "code_sandbox_process_snapshot",
                return_value={
                    "status": "running", "process_type": "execution",
                    "exit_code": None, "last_error": "",
                },
            ), mock.patch.object(
                server, "code_docker_json", return_value=docker_result,
            ) as docker_call:
                output = server.code_sandbox_process_output(
                    chat_id, 7, process_id, stdout_offset=9, stderr_offset=4)

        self.assertEqual(output["stdout"], "new output\n")
        self.assertEqual(output["stderr"], "warning\n")
        self.assertEqual(output["stdout_offset"], 21)
        self.assertEqual(output["stderr_offset"], 14)
        self.assertEqual(output["process_type"], "execution")
        self.assertIn("9", docker_call.call_args.args[0])

    def test_virtual_preview_supervisor_scripts_are_valid_python(self):
        compile(server.CODE_PROCESS_SUPERVISOR_SCRIPT, "supervisor.py", "exec")
        compile(server.CODE_PROCESS_STATE_SCRIPT, "process_state.py", "exec")

    def test_sandbox_public_view_hides_internal_endpoint_details(self):
        view = server.code_sandbox_public_view("a" * 24, {
            "status": "running",
            "visibility": "private",
            "preview_status": "healthy",
            "preview_port": 43719,
            "preview_host": "127.0.0.1",
            "workspace_path": "C:\\private\\workspace",
        })
        self.assertEqual(view["preview_status"], "healthy")
        self.assertEqual(view["preview_url"], "/preview/" + "a" * 24 + "/")
        self.assertNotIn("preview_port", view)
        self.assertNotIn("preview_host", view)
        self.assertNotIn("workspace_path", view)

    def test_preview_health_probe_rejects_non_loopback_endpoint_hosts(self):
        with mock.patch.object(server, "code_docker_json") as docker_call:
            self.assertFalse(server.code_sandbox_http_probe("a" * 24, 43719, "169.254.169.254"))
        docker_call.assert_not_called()

    def test_chat_uuid_preview_alias_dispatches_to_code_proxy(self):
        handler = server.UnifiedHandler.__new__(server.UnifiedHandler)
        handler.path = "/" + "a" * 24 + "/assets/site.css"
        self.assertIs(server.UnifiedHandler._handler_for_path(handler), server.CodeHandler)

    def test_sandbox_rejects_a_container_mounted_to_another_workspace(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace_root = os.path.join(directory, "workspace")
            chat_id = "b" * 24
            workspace = os.path.join(workspace_root, chat_id)
            os.makedirs(workspace)
            docker_result = type("DockerResult", (), {
                "returncode": 0,
                "stdout": "C:\\old-workspace\\chat|/workspace|true\n",
                "stderr": "",
            })()
            with mock.patch.object(
                server, "load_config", return_value={"CODE_DIR": workspace_root}
            ), mock.patch.object(
                server, "code_docker_json", return_value=docker_result
            ):
                with self.assertRaisesRegex(RuntimeError, "Workspace-Mount"):
                    server.code_sandbox_validate_binding(
                        chat_id, server.code_sandbox_name(chat_id), workspace, 1000, 1000)

    def test_code_chat_workspace_download_is_zip_and_checks_ownership(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace_root = os.path.join(directory, "workspace")
            os.makedirs(workspace_root)
            with mock.patch.object(
                server, "CODE_DB_PATH", os.path.join(directory, "code.db")
            ), mock.patch.object(
                server, "load_config", return_value={"CODE_DIR": workspace_root}
            ), mock.patch.object(
                server, "DB_PATH", os.path.join(directory, "chat.db")
            ):
                server.init_db()
                server.init_code_db()
                chat_id, _ = server.code_start_chat(
                    "Make a file", "test-model", "medium", "accept", user_id=7)
                chat_workspace = server.code_workspace_for_chat(chat_id)
                os.makedirs(os.path.join(chat_workspace, "src"))
                with open(os.path.join(chat_workspace, "src", "app.py"), "w", encoding="utf-8") as file:
                    file.write("print('owned')\n")
                headers = {"Cookie": "pi_chat_session=test-token"}
                download_path = "/api/code/chat/%s/download" % chat_id

                with mock.patch.object(
                    server, "user_for_token", return_value={"id": 7, "username": "owner"}
                ):
                    status, content_type, body = self.request(
                        "GET", download_path, headers=headers)
                self.assertEqual(status, 200)
                self.assertEqual(content_type, "application/zip")
                with zipfile.ZipFile(io.BytesIO(body)) as archive:
                    self.assertEqual(archive.namelist(), ["src/app.py"])
                    self.assertEqual(
                        archive.read("src/app.py").decode("utf-8").replace("\r\n", "\n"),
                        "print('owned')\n",
                    )

                with mock.patch.object(
                    server, "user_for_token", return_value={"id": 8, "username": "other"}
                ):
                    denied = self.request("GET", download_path, headers=headers)
                unauthenticated = self.request("GET", download_path)
                self.assertEqual(denied[0], 404)
                self.assertEqual(unauthenticated[0], 401)

    def test_same_origin_guard_rejects_cross_origin_mutations(self):
        status, _, body = self.request(
            "POST",
            "/api/code/chat",
            headers={"Origin": "http://attacker.invalid"},
        )
        self.assertEqual(status, 403)
        self.assertIn("Origin", body.decode("utf-8"))

    def test_post_and_delete_dispatch_to_feature_handlers(self):
        origin = "http://127.0.0.1:%d" % self.port
        with mock.patch.object(server, "user_for_token", return_value=None):
            code = self.request(
                "POST", "/api/code/chat", headers={"Origin": origin}
            )
            learn = self.request(
                "DELETE", "/api/lern/chats/123", headers={"Origin": origin}
            )
        self.assertEqual(code[0], 401)
        self.assertIn("Bitte melde dich zuerst", code[2].decode("utf-8"))
        self.assertEqual(learn[0], 401)
        handler = object.__new__(server.UnifiedHandler)
        handler.path = "/api/lern/chats/123"
        self.assertIs(handler._handler_for_path(), server.LernHandler)

    def test_ui_routes_use_same_origin_paths_and_three_items(self):
        status, _, body = self.request("GET", "/api/ui-config")
        self.assertEqual(status, 200)
        payload = json.loads(body.decode("utf-8"))
        self.assertEqual(
            payload["routes"],
            {"chat": "/", "learn": "/lernen", "code": "/code"},
        )
        self.assertEqual(
            [item["id"] for item in payload["config"]["navigation"]],
            ["chat", "learn", "code"],
        )

    def test_legacy_four_item_navigation_migrates_to_three_primary_areas(self):
        config = copy.deepcopy(server.default_ui_config())
        icons = server._default_navigation_icons()
        config["navigation"] = [
            {
                "id": item_id,
                "label": label,
                "target": item_id,
                "visible": True,
                "outlineSvg": icons[item_id]["outline"],
                "filledSvg": icons[item_id]["filled"],
            }
            for item_id, label in (
                ("settings", "Einstellungen"),
                ("account", "Account"),
                ("learn", "Lernen"),
                ("code", "Code"),
            )
        ]
        normalized = server.validate_ui_config(config)
        self.assertEqual(
            [item["id"] for item in normalized["navigation"]],
            ["chat", "learn", "code"],
        )

    def test_invalid_navigation_values_are_rejected_cleanly(self):
        config = server.default_ui_config()
        config["navigation"][0]["id"] = []
        with self.assertRaises(ValueError):
            server.validate_ui_config(config)

        config = server.default_ui_config()
        config["navigation"][0]["target"] = []
        with self.assertRaises(ValueError):
            server.validate_ui_config(config)


if __name__ == "__main__":
    unittest.main()
