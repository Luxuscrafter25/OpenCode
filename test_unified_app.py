import copy
import http.client
import json
import threading
import unittest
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

    def test_feature_api_prefixes_keep_their_own_auth_handlers(self):
        with mock.patch.object(server, "user_for_token", return_value=None):
            learn = self.request("GET", "/api/lern/chats")
            code = self.request("GET", "/api/code/chats")
        self.assertEqual(learn[0], 401)
        self.assertIn("Nicht angemeldet", learn[2].decode("utf-8"))
        self.assertEqual(code[0], 401)
        self.assertIn("Bitte melde dich zuerst", code[2].decode("utf-8"))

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
