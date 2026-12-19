import io
import json
import unittest
from unittest import mock

from lxml import etree
from pptx import Presentation
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from pptx.util import Inches, Pt

import pptx_design
from pptx_intelligence import infer_layout, infer_theme_key
import server
from server import _is_reusable_wikimedia_license


class PowerPointDesignTests(unittest.TestCase):
    def test_theme_inference_is_deterministic_for_clear_topics(self):
        self.assertEqual(
            infer_theme_key(
                "Climate transition strategy",
                "Renewable energy and ecosystem restoration reduce emissions.",
            ),
            "natur-wald",
        )
        self.assertIsNone(infer_theme_key("A useful overview", "Several general points."))

    def test_layout_inference_selects_timeline_from_dated_items(self):
        slide = {
            "title": "Product milestones",
            "items": [
                {"type": "bullet", "text": "2019: Research"},
                {"type": "bullet", "text": "2021: Launch"},
                {"type": "bullet", "text": "2024: Expansion"},
            ],
        }
        self.assertEqual(infer_layout(slide), "timeline")

    def test_five_concise_labeled_points_select_infographic_layout(self):
        slide = {
            "title": "Operating model",
            "items": [
                {"type": "bullet", "text": "Plan the work", "raw": "Plan: Set goals"},
                {"type": "bullet", "text": "Build the system", "raw": "Build: Create tools"},
                {"type": "bullet", "text": "Measure outcomes", "raw": "Measure: Track results"},
                {"type": "bullet", "text": "Improve quality", "raw": "Improve: Fix gaps"},
                {"type": "bullet", "text": "Share learning", "raw": "Share: Spread insights"},
            ],
        }
        self.assertEqual(infer_layout(slide), "infographic")

    def test_ordered_markdown_steps_select_process_layout(self):
        content = (
            "## Deployment\n"
            "1. Prepare the environment\n"
            "2. Deploy the application\n"
            "3. Verify service health\n"
        )
        _, slides = pptx_design.parse_deck(content, "Release")
        self.assertEqual(infer_layout(slides[0]), "process")
        self.assertEqual(
            pptx_design.choose_kind(slides[0], 0, 1),
            "process",
        )

    def test_explicit_timeline_uses_timeline_renderer(self):
        content = (
            "## Product history\n"
            "**Layout:** Timeline\n"
            "- 2019: Research\n"
            "- 2021: Launch\n"
            "- 2024: Expansion\n"
        )
        _, slides = pptx_design.parse_deck(content, "History")
        self.assertEqual(pptx_design.choose_kind(slides[0], 0, 1), "timeline")

    def test_numeric_table_produces_an_editable_native_chart(self):
        content = (
            "## Quarterly adoption\n"
            "| Quarter | Active users | Revenue |\n"
            "| --- | ---: | ---: |\n"
            "| Q1 2024 | 20 | 120 |\n"
            "| Q2 2024 | 35 | 180 |\n"
            "| Q3 2024 | 51 | 245 |\n"
        )
        output, report = pptx_design.build_presentation("Adoption", content)
        presentation = Presentation(io.BytesIO(output))
        self.assertEqual(len(presentation.slides), 1)
        self.assertTrue(
            any(shape.has_chart for shape in presentation.slides[0].shapes)
        )
        self.assertTrue(any("Qualitätsprüfung" in line for line in report))

    def test_quality_audit_repairs_off_slide_text_and_reports_collisions(self):
        presentation = Presentation()
        slide = presentation.slides.add_slide(presentation.slide_layouts[6])
        first = slide.shapes.add_textbox(Inches(-1), Inches(-1), Inches(3), Inches(3))
        first.text_frame.text = "First text box"
        first.text_frame.paragraphs[0].runs[0].font.size = Pt(20)
        second = slide.shapes.add_textbox(Inches(2.5), Inches(2.5), Inches(2), Inches(2))
        second.text_frame.text = "Overlapping text box"
        second.text_frame.paragraphs[0].runs[0].font.size = Pt(20)

        metrics = pptx_design._repair_and_audit_presentation(presentation, [])

        self.assertGreaterEqual(metrics["repairs"], 1)
        self.assertGreaterEqual(metrics["collisions"], 1)
        self.assertGreaterEqual(first.left, 0)
        self.assertGreaterEqual(first.top, 0)

    def test_existing_deck_improvement_preserves_editable_chart(self):
        source, _ = pptx_design.build_presentation(
            "Quarterly adoption",
            (
                "## Adoption\n"
                "| Quarter | Users |\n"
                "| --- | ---: |\n"
                "| Q1 2024 | 20 |\n"
                "| Q2 2024 | 35 |\n"
                "| Q3 2024 | 51 |\n"
            ),
        )

        improved, report = pptx_design.improve_existing_presentation(
            source, title="Restyled adoption report"
        )
        presentation = Presentation(io.BytesIO(improved))

        self.assertEqual(presentation.core_properties.title, "Restyled adoption report")
        self.assertTrue(any(
            shape.has_chart for slide in presentation.slides for shape in slide.shapes
        ))
        self.assertTrue(any("Qualitätsprüfung" in line for line in report))

    def test_deck_selects_timeline_process_infographic_and_chart_layouts(self):
        content = (
            "## Overview\n\n"
            "## Milestones\n"
            "- 2019: Research\n"
            "- 2021: Launch\n"
            "- 2024: Expansion\n\n"
            "## Deployment\n"
            "1. Prepare the environment\n"
            "2. Deploy the application\n"
            "3. Verify service health\n\n"
            "## Operating model\n"
            "- Plan: Set clear goals\n"
            "- Build: Create useful tools\n"
            "- Measure: Track outcomes\n"
            "- Improve: Fix quality gaps\n"
            "- Share: Spread learning\n\n"
            "## Quarterly adoption\n"
            "| Quarter | Active users | Revenue |\n"
            "| --- | ---: | ---: |\n"
            "| Q1 2024 | 20 | 120 |\n"
            "| Q2 2024 | 35 | 180 |\n"
            "| Q3 2024 | 51 | 245 |\n"
        )
        _, slides = pptx_design.parse_deck(content, "Product")
        theme = pptx_design._finalize_theme(
            pptx_design._THEME_DEFS[pptx_design.DEFAULT_THEME]
        )
        plan = pptx_design.plan_slides(slides, theme, [])
        self.assertEqual(
            [slide["kind"] for slide in plan],
            ["cover", "timeline", "process", "infographic", "chart"],
        )

        output, _ = pptx_design.build_presentation("Product", content)
        presentation = Presentation(io.BytesIO(output))
        self.assertEqual(len(presentation.slides), 5)
        self.assertTrue(any(
            shape.name.startswith("Zeitstrahl-Marker")
            for shape in presentation.slides[1].shapes
        ))
        process_texts = {
            shape.text.strip()
            for shape in presentation.slides[2].shapes
            if shape.has_text_frame
        }
        self.assertTrue({"1", "2", "3"}.issubset(process_texts))
        self.assertTrue(any(
            shape.name.startswith("Infografik-Punkt")
            for shape in presentation.slides[3].shapes
        ))
        self.assertTrue(any(
            shape.has_chart for shape in presentation.slides[4].shapes
        ))

    def test_automatically_selected_theme_is_written_to_the_powerpoint_theme(self):
        output, report = pptx_design.build_presentation(
            "Climate transition strategy",
            "## Priorities\n- Renewable energy\n- Ecosystem restoration",
        )
        presentation = Presentation(io.BytesIO(output))
        theme_part = presentation.slide_master.part.part_related_by(RT.THEME)
        theme_root = etree.fromstring(theme_part.blob)
        self.assertEqual(theme_root.get("name"), "Natur Wald")
        self.assertTrue(any("automatisch" in line for line in report))

    def test_explicit_theme_remains_authoritative(self):
        output, _ = pptx_design.build_presentation(
            "Climate transition strategy",
            "Theme: Business Blau\n\n## Priorities\n- Renewable energy",
        )
        presentation = Presentation(io.BytesIO(output))
        theme_part = presentation.slide_master.part.part_related_by(RT.THEME)
        theme_root = etree.fromstring(theme_part.blob)
        self.assertEqual(theme_root.get("name"), "Business Blau")

    def test_sources_include_a_clickable_license_url(self):
        source = {
            "id": "1",
            "title": "Open image",
            "url": "https://commons.wikimedia.org/wiki/File:Open_image.jpg",
            "domain": "commons.wikimedia.org",
            "license": "CC BY 4.0",
            "license_url": "https://creativecommons.org/licenses/by/4.0/",
        }
        output, _ = pptx_design.build_presentation(
            "Source notes",
            "## Findings\n- One finding",
            sources=[source],
        )
        presentation = Presentation(io.BytesIO(output))
        links = {
            run.hyperlink.address
            for slide in presentation.slides
            for shape in slide.shapes
            if shape.has_text_frame
            for paragraph in shape.text_frame.paragraphs
            for run in paragraph.runs
            if run.hyperlink.address
        }
        self.assertIn(source["url"], links)
        self.assertIn(source["license_url"], links)

    def test_wikimedia_license_allowlist_accepts_only_supported_public_licenses(self):
        self.assertTrue(_is_reusable_wikimedia_license(
            "CC BY-SA 4.0",
            "https://creativecommons.org/licenses/by-sa/4.0/",
        ))
        self.assertTrue(_is_reusable_wikimedia_license(
            "Public domain",
            "https://creativecommons.org/publicdomain/mark/1.0/",
        ))
        self.assertFalse(_is_reusable_wikimedia_license(
            "CC BY-NC 4.0",
            "https://creativecommons.org/licenses/by-nc/4.0/",
        ))
        self.assertFalse(_is_reusable_wikimedia_license(
            "Unknown",
            "https://example.com/license",
        ))
        self.assertFalse(_is_reusable_wikimedia_license(
            "CC BY 4.0",
            "https://user@creativecommons.org/licenses/by/4.0/",
        ))
        self.assertFalse(_is_reusable_wikimedia_license(
            "CC BY 4.0",
            "https://creativecommons.org:8443/licenses/by/4.0/",
        ))

    def test_wikimedia_search_keeps_only_supported_license_results(self):
        pages = {
            "1": {
                "title": "File:Reusable.jpg",
                "imageinfo": [{
                    "thumburl": "https://upload.wikimedia.org/reusable.jpg",
                    "extmetadata": {
                        "LicenseShortName": {"value": "CC BY 4.0"},
                        "LicenseUrl": {
                            "value": "https://creativecommons.org/licenses/by/4.0/"
                        },
                        "Artist": {"value": "A. Creator"},
                    },
                }],
            },
            "2": {
                "title": "File:Restricted.jpg",
                "imageinfo": [{
                    "thumburl": "https://upload.wikimedia.org/restricted.jpg",
                    "extmetadata": {
                        "LicenseShortName": {"value": "CC BY-NC 4.0"},
                        "LicenseUrl": {
                            "value": "https://creativecommons.org/licenses/by-nc/4.0/"
                        },
                    },
                }],
            },
        }

        def parse_search(kind, query, url, headers, parse_response):
            payload = json.dumps({"query": {"pages": pages}}).encode("utf-8")
            return parse_response(payload), None

        with mock.patch.object(server, "_search_request", side_effect=parse_search):
            results, error = server.search_wikimedia_images("renewable energy")

        self.assertIsNone(error)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["license_url"],
                         "https://creativecommons.org/licenses/by/4.0/")
        self.assertEqual(results[0]["author"], "A. Creator")


if __name__ == "__main__":
    unittest.main()
