import json
import shutil
import subprocess
import unittest
from pathlib import Path


NODE_DRIVER = r"""
const fs = require("fs");
const vm = require("vm");
const inputs = JSON.parse(fs.readFileSync(0, "utf8"));
const context = {};
vm.runInNewContext(
  fs.readFileSync("public/js/chat-renderer.js", "utf8"),
  context,
  { filename: "public/js/chat-renderer.js" }
);
const results = {};
Object.keys(inputs).forEach(function (name) {
  results[name] = context.PiMD.render(inputs[name]);
});
process.stdout.write(JSON.stringify(results));
"""


@unittest.skipUnless(shutil.which("node"), "Node.js is required for renderer regression tests")
class ChatRendererTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        long_text = "long response " * 20000
        inputs = {
            "xss": (
                'Text <img src=x onerror="alert(1)"> '
                '[click](javascript:alert(1)) '
                '![image](data:image/svg+xml,<svg onload=alert(1)>)'
            ),
            "incomplete": "```javascript\nconst unfinished = '<script>alert(1)</script>",
            "long": long_text,
            "malformed_diagram": "```mermaid\ngraph TD\nA --> B\nthis is not valid\n```",
            "latex": "Equation: $x^2 + y$",
        }
        project_dir = Path(__file__).resolve().parent
        completed = subprocess.run(
            ["node", "-e", NODE_DRIVER],
            cwd=str(project_dir),
            input=json.dumps(inputs),
            text=True,
            capture_output=True,
            check=True,
        )
        cls.rendered = json.loads(completed.stdout)

    def test_untrusted_html_and_unsafe_urls_remain_inert(self):
        rendered = self.rendered["xss"]
        self.assertNotIn("<img", rendered.lower())
        self.assertNotIn("<svg", rendered.lower())
        self.assertNotIn('href="javascript:', rendered.lower())
        self.assertIn("&lt;img", rendered)
        self.assertIn("javascript:alert(1)", rendered)

    def test_incomplete_code_fence_is_rendered_without_executing_markup(self):
        rendered = self.rendered["incomplete"]
        self.assertIn('class="codeblock"', rendered)
        self.assertNotIn("<script>", rendered.lower())
        self.assertIn("&lt;", rendered.lower())

    def test_long_response_renders_without_truncation(self):
        rendered = self.rendered["long"]
        self.assertEqual(rendered.count("long response"), 20000)

    def test_malformed_mermaid_falls_back_to_escaped_code(self):
        rendered = self.rendered["malformed_diagram"]
        self.assertIn('class="codeblock"', rendered)
        self.assertNotIn('class="flowchart"', rendered)

    def test_simple_latex_exponent_and_text_are_rendered(self):
        rendered = self.rendered["latex"]
        self.assertIn("<sup>2</sup>", rendered)
        self.assertIn(" + y", rendered)


if __name__ == "__main__":
    unittest.main()
