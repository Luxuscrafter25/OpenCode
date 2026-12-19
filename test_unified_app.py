import copy
import http.client
import io
import json
import os
import sqlite3
import tempfile
import threading
import unittest
import zipfile
from contextlib import redirect_stdout
from unittest import mock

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
                with mock.patch.object(
                    server, "code_call_model", side_effect=[tool_text, "Website fertig."]
                ):
                    server.code_agent_loop(sess, events.append)

                artifact_events = [event for event in events if event["type"] == "artifact"]
                self.assertEqual(len(artifact_events), 1)
                self.assertEqual(artifact_events[0]["artifact"]["title"], "Generated")
                self.assertEqual(events[-1]["type"], "done")
                self.assertEqual(len(server.code_list_artifacts(7)), 1)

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
