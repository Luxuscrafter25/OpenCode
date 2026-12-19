import email.message
import http.client
import io
import json
import os
import tempfile
import unittest
import urllib.error
from contextlib import redirect_stdout
from unittest import mock
from urllib.parse import parse_qs, urlparse

import server


class WebResearchTests(unittest.TestCase):
    def test_search_logs_are_emitted_to_terminal_without_query_text(self):
        event = {
            "time": "2026-12-19T02:00:00Z",
            "request_id": "test-request",
            "kind": "web",
            "query": "private search phrase",
            "status": "failed",
            "result_count": 0,
            "error": "private error detail",
        }
        with tempfile.TemporaryDirectory() as temporary_directory:
            log_path = os.path.join(temporary_directory, "suche.log")
            terminal = io.StringIO()
            with (
                mock.patch.object(server, "SEARCH_LOG_PATH", log_path),
                redirect_stdout(terminal),
            ):
                server._append_search_log(event)

            with open(log_path, "r", encoding="utf-8") as log_file:
                saved_event = json.loads(log_file.readline())

        terminal_line = terminal.getvalue()
        self.assertIn("[WebResearch] event", terminal_line)
        self.assertIn('request="test-request"', terminal_line)
        self.assertIn('kind="web"', terminal_line)
        self.assertIn('status="failed"', terminal_line)
        self.assertIn('error="True"', terminal_line)
        self.assertNotIn("private search phrase", terminal_line)
        self.assertNotIn("private error detail", terminal_line)
        self.assertEqual(saved_event["query"], "private search phrase")

    def test_search_plan_parser_handles_json_surrounded_by_model_text(self):
        plan = server._extract_search_plan(
            'Antwort: ```json\n{"search":true,"web_queries":["Wetter heute"],'
            '"image_queries":[]}\n```'
        )

        self.assertEqual(plan, {
            "search": True,
            "web_queries": ["Wetter heute"],
            "image_queries": [],
        })

    def test_forced_search_uses_original_question_if_model_plan_is_invalid(self):
        question = "Bitte suche im Internet nach aktuellen Python 3.14 release notes"
        results = [{
            "title": "Python 3.14 release notes",
            "url": "https://docs.example.org/python",
            "snippet": "Official release notes.",
        }]
        with (
            mock.patch.object(
                server, "plan_learning_web_search",
                return_value=([], [], "Die Suchplanung hat kein gültiges Suchformat geliefert."),
            ),
            mock.patch.object(server, "search_web", return_value=(results, None)) as search,
            mock.patch.object(
                server, "read_webpage",
                return_value=("Official release notes " * 8, None),
            ),
        ):
            sources, _, errors = server.research_learning_sources(
                question, "", "test-model", "test-key", force_search=True,
            )

        self.assertEqual(search.call_args.args[0], question)
        self.assertEqual(len(sources), 1)
        self.assertEqual(errors, [])

    def test_plan_learning_web_search_accepts_fenced_json_response(self):
        response_body = json.dumps({
            "choices": [{
                "message": {
                    "content": '```json\n{"search":true,"web_queries":["Python 3.14"],'
                               '"image_queries":[]}\n```'
                }
            }]
        }).encode("utf-8")
        response = mock.MagicMock()
        response.__enter__.return_value = response
        response.read.return_value = response_body

        with mock.patch.object(server.urllib.request, "urlopen", return_value=response):
            web_queries, image_queries, error = server.plan_learning_web_search(
                "Search Python 3.14", "", "test-model", "test-key", force_search=True,
            )

        self.assertEqual(web_queries, ["Python 3.14"])
        self.assertEqual(image_queries, [])
        self.assertIsNone(error)

    def test_forced_plan_with_unusable_model_output_returns_fallback_signal(self):
        response_body = json.dumps({
            "choices": [{"message": {"content": "I will search the web now."}}]
        }).encode("utf-8")
        response = mock.MagicMock()
        response.__enter__.return_value = response
        response.read.return_value = response_body

        with mock.patch.object(server.urllib.request, "urlopen", return_value=response):
            web_queries, image_queries, error = server.plan_learning_web_search(
                "Search for current release notes", "", "test-model", "test-key",
                force_search=True,
            )

        self.assertEqual(web_queries, [])
        self.assertEqual(image_queries, [])
        self.assertIsNone(error)

    def test_search_plan_query_count_is_bounded(self):
        web_queries, image_queries = server._normalize_search_plan({
            "search": True,
            "web_queries": ["topic %d" % index for index in range(10)],
            "image_queries": [],
        })

        self.assertEqual(len(web_queries) + len(image_queries), 6)

    def test_openverse_image_search_filters_and_preserves_license_attribution(self):
        response_body = json.dumps({
            "results": [
                {
                    "title": "Open image",
                    "url": "https://images.example.org/open.jpg",
                    "foreign_landing_url": "https://photos.example.org/open",
                    "license": "by",
                    "license_version": "4.0",
                    "license_url": "https://creativecommons.org/licenses/by/4.0/",
                    "creator": "A. Creator",
                    "filetype": "jpg",
                    "mature": False,
                },
                {
                    "title": "Restricted image",
                    "url": "https://images.example.org/restricted.jpg",
                    "foreign_landing_url": "https://photos.example.org/restricted",
                    "license": "by-nc",
                    "license_version": "4.0",
                    "license_url": "https://creativecommons.org/licenses/by-nc/4.0/",
                    "filetype": "jpg",
                    "mature": False,
                },
            ]
        }).encode("utf-8")
        captured = {}

        def fake_search(kind, query, url, headers, parse_response):
            captured.update({
                "kind": kind,
                "url": url,
                "headers": headers,
            })
            return parse_response(response_body), None

        with mock.patch.object(server, "_search_request", side_effect=fake_search):
            results, error = server.search_openverse_images("renewable energy")

        query = parse_qs(urlparse(captured["url"]).query)
        self.assertEqual(error, None)
        self.assertEqual(captured["kind"], "openverse_image")
        self.assertEqual(urlparse(captured["url"]).hostname, "api.openverse.org")
        self.assertEqual(query["license"], ["cc0,pdm,by,by-sa"])
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["license"], "CC BY 4.0")
        self.assertEqual(results[0]["author"], "A. Creator")
        self.assertEqual(results[0]["search_provider"], "Openverse")

    def test_reusable_image_search_falls_back_to_wikimedia(self):
        commons_result = {
            "title": "Commons image",
            "url": "https://commons.wikimedia.org/wiki/File:Image.jpg",
            "image_url": "https://upload.wikimedia.org/image.jpg",
            "license": "CC BY 4.0",
        }
        with (
            mock.patch.object(
                server, "search_openverse_images",
                return_value=([], "Openverse unavailable"),
            ),
            mock.patch.object(
                server, "search_wikimedia_images",
                return_value=([commons_result], None),
            ) as commons_search,
        ):
            results, error = server.search_reusable_images("renewable energy")

        self.assertEqual(results, [commons_result])
        self.assertIsNone(error)
        commons_search.assert_called_once_with("renewable energy")

    def test_reusable_image_download_accepts_public_non_wikimedia_urls(self):
        from PIL import Image

        encoded = io.BytesIO()
        Image.new("RGB", (4, 3), (30, 80, 120)).save(encoded, format="PNG")
        image_data = encoded.getvalue()
        response = mock.MagicMock()
        response.__enter__.return_value = response
        response.read.return_value = image_data
        response.geturl.return_value = "https://images.example.org/photo.png"
        opener = mock.MagicMock()
        opener.open.return_value = response

        with (
            mock.patch.object(
                server, "_validate_public_http_url",
                side_effect=lambda value: urlparse(value),
            ),
            mock.patch.object(
                server.urllib.request, "build_opener", return_value=opener,
            ),
            mock.patch.object(server, "_search_log_event"),
            mock.patch.object(
                server, "_web_research_user_agent",
                return_value="OpenChat/1.0",
            ),
        ):
            downloaded = server.download_reusable_image(
                "https://images.example.org/photo.png"
            )

        self.assertEqual(downloaded, image_data)

    def test_reusable_image_download_converts_webp_for_powerpoint(self):
        from PIL import Image

        encoded = io.BytesIO()
        Image.new("RGB", (4, 3), (30, 80, 120)).save(encoded, format="WEBP")
        response = mock.MagicMock()
        response.__enter__.return_value = response
        response.read.return_value = encoded.getvalue()
        response.geturl.return_value = "https://images.example.org/photo.webp"
        opener = mock.MagicMock()
        opener.open.return_value = response

        with (
            mock.patch.object(
                server, "_validate_public_http_url",
                side_effect=lambda value: urlparse(value),
            ),
            mock.patch.object(
                server.urllib.request, "build_opener", return_value=opener,
            ),
            mock.patch.object(server, "_search_log_event"),
            mock.patch.object(
                server, "_web_research_user_agent",
                return_value="OpenChat/1.0",
            ),
        ):
            downloaded = server.download_reusable_image(
                "https://images.example.org/photo.webp"
            )

        self.assertTrue(downloaded.startswith(b"\x89PNG\r\n\x1a\n"))

    def test_presentation_research_adds_images_from_reusable_provider(self):
        image_result = {
            "title": "A licensed image",
            "url": "https://photos.example.org/image",
            "image_url": "https://images.example.org/image.jpg",
            "license": "CC BY 4.0",
            "license_url": "https://creativecommons.org/licenses/by/4.0/",
            "author": "A. Creator",
            "credit": "A. Creator via Openverse",
            "search_provider": "Openverse",
        }
        with (
            mock.patch.object(
                server, "plan_learning_web_search",
                return_value=(["solar power"], ["solar panels"], None),
            ),
            mock.patch.object(server, "search_web", return_value=([], None)),
            mock.patch.object(
                server, "search_reusable_images",
                return_value=([image_result], None),
            ) as search_images,
        ):
            sources, images, errors = server.research_learning_sources(
                "Create a presentation about solar power", "", "test-model", "test-key",
                presentation=True,
            )

        self.assertEqual(errors, [])
        self.assertEqual(len(images), 1)
        self.assertEqual(images[0]["image_url"], image_result["image_url"])
        self.assertEqual(sources[0]["search_provider"], "Openverse")
        search_images.assert_called_once_with("solar panels")

    def test_incomplete_html_read_salvages_available_page_content(self):
        html = (
            "<html><body><main><h1>Release notes</h1><p>"
            + ("Readable release information. " * 8)
            + "</p></main></body></html>"
        ).encode("utf-8")
        response = mock.MagicMock()
        response.__enter__.return_value = response
        response.read.side_effect = http.client.IncompleteRead(html, 128)
        response.geturl.return_value = "https://example.org/release"
        response.headers.get_content_type.return_value = "text/html"
        response.headers.get_content_charset.return_value = "utf-8"
        opener = mock.MagicMock()
        opener.open.return_value = response

        with (
            mock.patch.object(
                server, "_validate_public_http_url",
                side_effect=lambda value: urlparse(value),
            ),
            mock.patch.object(
                server.urllib.request, "build_opener", return_value=opener,
            ),
        ):
            text, final_url = server._fetch_readable_webpage(
                "https://example.org/release"
            )

        self.assertIn("Readable release information", text)
        self.assertEqual(final_url, "https://example.org/release")

    def test_unreadable_page_uses_search_snippet_without_failing_research(self):
        search_result = {
            "title": "Useful source",
            "url": "https://example.org/article",
            "snippet": "A useful search-result excerpt.",
        }
        with (
            mock.patch.object(
                server, "plan_learning_web_search",
                return_value=(["useful source"], [], None),
            ),
            mock.patch.object(
                server, "search_web", return_value=([search_result], None),
            ),
            mock.patch.object(
                server, "read_webpage",
                return_value=("", "Die Webseite enthält nicht genügend lesbaren Text."),
            ),
        ):
            sources, _, errors = server.research_learning_sources(
                "Find a useful source", "", "test-model", "test-key",
                force_search=True,
            )

        self.assertEqual(errors, [])
        self.assertEqual(sources[0]["page_status"], "snippet_only")
        context = server.learning_research_context(sources, [])
        self.assertIn("A useful search-result excerpt.", context)
        self.assertIn("Seiteninhalt nicht verfügbar", context)

    def test_research_reads_only_a_small_set_of_result_pages(self):
        results = [
            {
                "title": "Source %d" % index,
                "url": "https://source%d.example.org/article" % index,
                "snippet": "Useful excerpt %d." % index,
            }
            for index in range(6)
        ]
        with (
            mock.patch.object(
                server, "plan_learning_web_search",
                return_value=(["several sources"], [], None),
            ),
            mock.patch.object(
                server, "search_web", return_value=(results, None),
            ),
            mock.patch.object(
                server, "read_webpage",
                return_value=("Readable source content " * 8, None),
            ) as read_page,
        ):
            sources, _, errors = server.research_learning_sources(
                "Find several sources", "", "test-model", "test-key",
                force_search=True,
            )

        self.assertEqual(len(sources), 6)
        self.assertEqual(read_page.call_count, 4)
        self.assertEqual(errors, [])

    def test_bing_search_excludes_wikipedia_and_labels_results(self):
        html = b"""
        <ol id="b_results">
          <li class="b_algo"><h2><a href="https://en.wikipedia.org/wiki/Example">Wikipedia</a></h2>
            <p class="b_lineclamp2">Encyclopedia result.</p></li>
          <li class="b_algo"><h2><a href="https://www.example.org/article">Example Org</a></h2>
            <p class="b_lineclamp2">Independent source one.</p></li>
          <li class="b_algo"><h2><a href="https://example.org/another-article">Example Org duplicate</a></h2>
            <p class="b_lineclamp2">Another page from the same domain.</p></li>
          <li class="b_algo"><h2><a href="https://news.example.net/report">Example News</a></h2>
            <p class="b_lineclamp2">Independent source two.</p></li>
        </ol>
        """

        results = server._parse_bing_search_results(html)

        self.assertEqual(
            [result["url"] for result in results],
            [
                "https://www.example.org/article",
                "https://example.org/another-article",
                "https://news.example.net/report",
            ],
        )
        self.assertTrue(all(result["search_provider"] == "Bing" for result in results))

    def test_web_search_uses_bing_as_its_search_engine(self):
        with (
            mock.patch.object(server, "_web_research_user_agent",
                              return_value="PiLernKI/1.0 (web research)"),
            mock.patch.object(server, "_search_request", return_value=([], None)) as request,
        ):
            server.search_web("current technology news")

        self.assertEqual(request.call_args.args[0], "web")
        self.assertEqual(
            urlparse(request.call_args.args[2]).hostname,
            "www.bing.com",
        )
        self.assertIn(
            "PiLernKI/1.0",
            request.call_args.args[3]["User-Agent"],
        )

    def test_research_aggregator_excludes_wikipedia_and_repeated_domains(self):
        search_results = [
            {"title": "Wikipedia", "url": "https://en.wikipedia.org/wiki/Topic"},
            {"title": "First source", "url": "https://www.example.org/first"},
            {"title": "Duplicate domain", "url": "https://example.org/second"},
            {"title": "Second source", "url": "https://news.example.net/report"},
        ]
        with (
            mock.patch.object(
                server, "plan_learning_web_search",
                return_value=(["current topic"], [], None),
            ),
            mock.patch.object(
                server, "search_web",
                return_value=(search_results, None),
            ),
            mock.patch.object(
                server, "read_webpage",
                return_value=("Readable source content " * 10, None),
            ),
        ):
            sources, images, errors = server.research_learning_sources(
                "search current topic", "", "test-model", "test-key",
                force_search=True,
            )

        self.assertEqual(
            [source["url"] for source in sources],
            ["https://www.example.org/first", "https://news.example.net/report"],
        )
        self.assertEqual(images, [])
        self.assertEqual(errors, [])

    def test_chat_search_context_is_injected_into_model_user_message(self):
        source = {
            "id": "1",
            "kind": "web",
            "title": "Current independent report",
            "url": "https://example.org/report",
            "snippet": "The report contains current findings.",
            "page_text": "The full page confirms those findings.",
            "search_provider": "Bing",
        }
        context = {
            "research_question": "Find current findings.",
            "research_context": "",
            "model": "test-model",
            "history": [{"role": "user", "content": "Find current findings."}],
            "force_web_search": True,
        }

        with mock.patch.object(
            server, "research_learning_sources",
            return_value=([source], [], []),
        ):
            result = server._prepare_chat_research(context, "test-key", lambda event: None)

        self.assertEqual(result, [source])
        prompt = context["history"][0]["content"]
        self.assertIn("Internetrecherche via Bing", prompt)
        self.assertIn("Current independent report", prompt)
        self.assertIn("The report contains current findings.", prompt)
        self.assertIn("The full page confirms those findings.", prompt)

    def test_wikipedia_article_url_maps_to_mediawiki_api(self):
        article_url = urlparse("https://de.wikipedia.org/wiki/HTTP_429")

        api_url = server._mediawiki_api_url(article_url)
        parsed_api_url = urlparse(api_url)
        query = parse_qs(parsed_api_url.query)

        self.assertEqual(parsed_api_url.path, "/w/api.php")
        self.assertEqual(query["action"], ["query"])
        self.assertEqual(query["titles"], ["HTTP_429"])
        self.assertEqual(query["prop"], ["extracts"])
        self.assertEqual(query["explaintext"], ["1"])

    def test_wikimedia_article_fetch_uses_api_and_application_user_agent(self):
        article_url = "https://en.wikipedia.org/wiki/HTTP_429"
        api_payload = json.dumps({
            "query": {"pages": [{"extract": "Article text " * 20}]}
        }).encode("utf-8")
        response = mock.MagicMock()
        response.__enter__.return_value = response
        response.read.return_value = api_payload
        response.geturl.return_value = (
            "https://en.wikipedia.org/w/api.php?action=query"
        )
        response.headers.get_content_type.return_value = "application/json"
        response.headers.get_content_charset.return_value = "utf-8"
        opener = mock.MagicMock()
        opener.open.return_value = response

        with (
            mock.patch.object(
                server, "_validate_public_http_url",
                side_effect=lambda value: urlparse(value),
            ),
            mock.patch.object(server, "_wait_for_wikimedia_request"),
            mock.patch.object(
                server.urllib.request, "build_opener", return_value=opener
            ),
            mock.patch.object(
                server, "_web_research_user_agent",
                return_value="PiLernKI/1.0 (web research)",
            ),
        ):
            text, final_url = server._fetch_readable_webpage(article_url)

        request = opener.open.call_args.args[0]
        self.assertEqual(urlparse(request.full_url).path, "/w/api.php")
        self.assertIn("PiLernKI/1.0", request.get_header("User-agent"))
        self.assertEqual(final_url, article_url)
        self.assertIn("Article text", text)

    def test_429_is_reported_without_retrying(self):
        url = "https://en.wikipedia.org/wiki/HTTP_429"
        headers = email.message.Message()
        headers["Retry-After"] = "120"
        error = urllib.error.HTTPError(
            url, 429, "Too Many Requests", headers, io.BytesIO(b"")
        )
        with (
            mock.patch.object(server, "_search_log_event"),
            mock.patch.object(
                server, "_fetch_readable_webpage", side_effect=error
            ) as fetch,
        ):
            text, message = server.read_webpage(url)

        self.assertEqual(text, "")
        self.assertIn("Wikimedia", message)
        self.assertIn("120", message)
        fetch.assert_called_once_with(url)

    def test_mediawiki_user_agent_supports_a_configured_contact(self):
        with (
            mock.patch.dict("os.environ", {}, clear=True),
            mock.patch.object(
                server, "load_config",
                return_value={"WEB_RESEARCH_CONTACT": "ops@example.org"},
            ),
        ):
            user_agent = server._web_research_user_agent()

        self.assertIn("PiLernKI/1.0", user_agent)
        self.assertIn("ops@example.org", user_agent)


if __name__ == "__main__":
    unittest.main()
