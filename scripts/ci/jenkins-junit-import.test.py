import io
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from xml.etree import ElementTree


IMPORTER = Path(__file__).with_name("jenkins-junit-import.py")


class JUnitImportTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.archive = self.root / "worker-reports.tar"
        self.output = self.root / "junit"

    def write_archive(self, members):
        with tarfile.open(self.archive, "w", format=tarfile.PAX_FORMAT) as archive:
            for name, contents in members:
                entry = tarfile.TarInfo(name)
                if isinstance(contents, tuple):
                    entry.type, entry.linkname = contents
                    archive.addfile(entry)
                else:
                    if isinstance(contents, str):
                        contents = contents.encode()
                    entry.size = len(contents)
                    archive.addfile(entry, io.BytesIO(contents))

    def run_import(self):
        return subprocess.run(
            [sys.executable, str(IMPORTER), str(self.archive), str(self.output)],
            capture_output=True, text=True, timeout=10,
        )

    def read_suites(self):
        return [ElementTree.parse(path).getroot() for path in sorted(self.output.glob("*.xml"))]

    def test_normalizes_vitest_playwright_and_node_reports(self):
        self.write_archive([
            ("./junit/package-tests/package-a.xml", """
                <testsuites name="vitest" tests="9000">
                  <testsuite name="tests/a.test.ts">
                    <testcase name="makes &amp; checks a value" classname="same.test.ts" time="0.125"/>
                    <testcase name="makes &amp; checks a value" classname="same.test.ts" time="0.125"/>
                  </testsuite>
                </testsuites>"""),
            ("junit/package-tests/package-b.xml", """
                <testsuite name="vitest">
                  <testcase name="makes &amp; checks a value" classname="same.test.ts" time="0.5"/>
                </testsuite>"""),
            ("junit/web-e2e/playwright.xml", """
                <testsuites>
                  <testsuite name="browser">
                    <testcase name="runs the browser" classname="flow.spec.ts" time="2.25">
                      <failure message="Assertion failed" type="FAILURE"><![CDATA[Expected <button>]]></failure>
                      <system-out>path to private screenshot</system-out>
                    </testcase>
                  </testsuite>
                </testsuites>"""),
            ("junit/ci-runtime-tests/node.xml", """
                <testsuites>
                  <testcase name="is skipped" classname="test" time="4.2e-6"><skipped message="reason"/></testcase>
                  <testsuite name="nested">
                    <testcase name="raises" time="nan"><error message="Unexpected error">trace</error></testcase>
                  </testsuite>
                </testsuites>"""),
        ])

        original_archive = self.archive.read_bytes()
        result = self.run_import()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.archive.read_bytes(), original_archive)
        self.assertIn("4 report", result.stdout)
        self.assertIn("6 test", result.stdout)
        vitest_a, vitest_b, playwright, node = self.read_suites()
        self.assertEqual(vitest_a.get("tests"), "2")
        self.assertEqual(vitest_a.get("time"), "0.25")
        cases = vitest_a.findall("testcase") + vitest_b.findall("testcase")
        self.assertEqual(len({(case.get("classname"), case.get("name")) for case in cases}), 3)
        self.assertTrue(all(case.get("classname").startswith("package-tests/") for case in cases))
        self.assertEqual(cases[0].get("name"), "makes & checks a value")
        self.assertEqual(playwright.get("failures"), "1")
        self.assertEqual(playwright.findtext("testcase/failure"), "Expected <button>")
        self.assertEqual(playwright.find("testcase/failure").get("message"), "Assertion failed")
        self.assertIsNone(playwright.find("testcase/system-out"))
        self.assertEqual(node.get("errors"), "1")
        self.assertEqual(node.get("skipped"), "1")
        self.assertEqual(node.find("testcase").get("time"), "0.0000042")
        self.assertEqual(node.find("testcase/error").get("message"), "Unexpected error")

    def test_ignores_other_paths_links_devices_and_metadata(self):
        self.write_archive([
            ("junit/browser/../../outside.xml", "non-XML"),
            ("/junit/browser/absolute.xml", "non-XML"),
            ("junit/browser/subdir/nested.xml", "non-XML"),
            ("junit/browser/\\escaped.xml", "non-XML"),
            ("./junit/browser/.hidden.xml", "non-XML"),
            ("./junit/browser/bad..parts.xml", "non-XML"),
            ("./junit/browser/" + "a" * 130 + ".xml", "non-XML"),
            ("junit/browser/symlink.xml", (tarfile.SYMTYPE, "actual.xml")),
            ("junit/browser/hardlink.xml", (tarfile.LNKTYPE, "junit/browser/actual.xml")),
            ("junit/browser/device.xml", (tarfile.CHRTYPE, "")),
            ("logs/worker.log", "opaque data"),
            ("./junit/browser/actual.xml", '<testsuite><testcase name="real"/></testsuite>'),
        ])

        result = self.run_import()
        self.assertEqual(result.returncode, 0, result.stderr)
        suites = self.read_suites()
        self.assertEqual(len(suites), 1)
        self.assertEqual(suites[0].find("testcase").get("name"), "real")
        self.assertEqual(sorted(path.name for path in self.root.iterdir()), ["junit", "worker-reports.tar"])

    def test_accepts_valid_pax_name_without_using_it_as_output_path(self):
        name = "a" * 105
        self.write_archive([("./junit/browser/" + name + ".xml", '<testsuite><testcase name="real"/></testsuite>')])
        result = self.run_import()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.read_suites()[0].get("name"), "browser/" + name)
        self.assertEqual([path.name for path in self.output.iterdir()], ["report-0001.xml"])

    def test_drops_worker_output_and_redacts_sensitive_failure_values(self):
        self.write_archive([("junit/browser/browser.xml", """
            <testsuite>
              <properties><property name="environment" value="metadata-placeholder"/></properties>
              <testcase name="login" classname="api">
                <failure message="Authorization: Bearer auth-placeholder" type="Failure"><![CDATA[
                expected a success response
                Cookie: cookie-placeholder
                Try https://user:url-placeholder@example.invalid/path
                X-Api-Key: api-key-placeholder
                at login (file.test.ts:6)
                ]]></failure>
                <system-out>stdout-placeholder</system-out>
                <system-err>stderr-placeholder</system-err>
              </testcase>
            </testsuite>""")])

        result = self.run_import()
        self.assertEqual(result.returncode, 0, result.stderr)
        output_text = next(self.output.glob("*.xml")).read_text()
        self.assertNotIn("-placeholder", output_text + result.stdout + result.stderr)
        self.assertIn("expected a success response", output_text)
        self.assertIn("file.test.ts:6", output_text)
        self.assertIn("[redacted]", output_text)

    def test_rejects_malformed_xml_and_dtds_but_keeps_valid_reports(self):
        valid = '<testsuite><testcase name="real"/></testsuite>'
        dtd = '<!DOCTYPE testsuite []><testsuite/>'
        for invalid in ("<testsuite>report-placeholder", "<html/>", dtd, dtd.encode("utf-16")):
            with self.subTest(invalid=invalid):
                self.write_archive([
                    ("junit/browser/before.xml", valid),
                    ("junit/browser/malformed.xml", invalid),
                    ("junit/server-tests/after.xml", valid),
                ])
                result = self.run_import()
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertEqual([suite.get("name") for suite in self.read_suites()],
                                 ["browser/before", "server-tests/after"])
                self.assertNotIn("report-placeholder", result.stderr)
                self.assertNotIn("Traceback", result.stderr)
                for path in self.output.iterdir():
                    path.unlink()
                self.output.rmdir()

    def test_rejects_duplicate_sources_and_truncated_archives(self):
        valid = '<testsuite><testcase name="real"/></testsuite>'
        for contents in (
            [("junit/browser/good.xml", valid), ("./junit/browser/good.xml", valid)],
            [("junit/browser/good.xml", valid)],
        ):
            self.write_archive(contents)
            if len(contents) == 1:
                self.archive.write_bytes(self.archive.read_bytes()[:1024])
            result = self.run_import()
            self.assertEqual(result.returncode, 1, result.stderr)
            self.assertFalse(self.output.exists())

    def test_rejects_unexpected_trailing_data_and_oversized_metadata(self):
        self.write_archive([("junit/browser/good.xml", "<testsuite/>")])
        with self.archive.open("ab") as file:
            file.write(b"unexpected")
        result = self.run_import()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertFalse(self.output.exists())

        self.write_archive([("junit/browser/" + "a" * 66_000 + ".xml", "<testsuite/>")])
        result = self.run_import()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("metadata limit", result.stderr)
        self.assertFalse(self.output.exists())

    def test_rejects_reports_over_size_depth_and_case_limits(self):
        for data in (
            b"<testsuite>" + b" " * (8 * 1024 * 1024),
            "<testsuite>" * 50 + "</testsuite>" * 50,
            "<testsuite>" + "<testcase/>" * 50_001 + "</testsuite>",
        ):
            self.write_archive([("junit/browser/large.xml", data)])
            result = self.run_import()
            self.assertEqual(result.returncode, 1, result.stderr)
            self.assertFalse(self.output.exists())

    def test_rejects_oversized_reports_but_keeps_valid_reports(self):
        valid = '<testsuite><testcase name="real"/></testsuite>'
        oversized = b" " * (8 * 1024 * 1024 + 1)
        oversized_reports = [(f"junit/browser/large-{index}.xml", oversized) for index in range(4)]
        self.write_archive([
            ("junit/browser/before.xml", valid),
            *oversized_reports,
            ("junit/server-tests/after.xml", valid),
        ])

        result = self.run_import()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(result.stderr.count("JUnit report size limit exceeded."), 4, result.stderr)
        self.assertEqual([suite.get("name") for suite in self.read_suites()],
                         ["browser/before", "server-tests/after"])

    def test_existing_output_and_archive_are_left_alone(self):
        self.write_archive([("junit/step/report.xml", "<testsuite/>")])
        self.output.mkdir()
        existing = self.output / "existing.xml"
        existing.write_text("existing contents")
        result = self.run_import()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(existing.read_text(), "existing contents")
        self.assertEqual(list(self.output.iterdir()), [existing])

    def test_archive_can_contain_no_junit_results(self):
        self.write_archive([("logs/worker.log", "opaque data")])
        result = self.run_import()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(self.output.is_dir())
        self.assertEqual(list(self.output.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
