"""Offline regression tests for the appfilter import workflows."""
import contextlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1] / ".github" / "workflows"


def load(relative_path):
    spec = importlib.util.spec_from_file_location(relative_path, ROOT / relative_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


AUTO = load("appfilter_auto_updater/appfilter_auto_updater.py")
CROWD = load("crowdsource_appfilter/crowdsource.py")


def entry(name):
    return f"ComponentInfo{{org.example/{name}}}"


def data(drawable):
    return {"packagename": "org.example", "drawable": drawable}


class ImportersTest(unittest.TestCase):
    def test_auto_updater_keeps_one_row_per_component(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "appfilter.xml"
            file.write_text(
                '<resources>\n'
                f'<item component="{entry("Main")}" drawable="mail"/>\n'
                '</resources>\n',
                encoding="utf-8",
            )
            candidates = {"org.example": {
                "org.example/Main": {"drawable": "mail", "activityname": "Main"},
                "org.example/Inbox": {"drawable": "mail", "activityname": "Inbox"},
            }}
            with contextlib.redirect_stdout(io.StringIO()):
                # Repeating the import must not repeat either entry.
                for _ in range(2):
                    AUTO.create_appfilter_entries(file, candidates, [])
            items = ET.parse(file).getroot().findall("item")
            self.assertEqual([item.get("component") for item in items],
                             [entry("Main"), entry("Inbox")])

    def test_crowdsource_ignores_anchor_with_disagreeing_icons(self):
        local = {entry("Main"): data("mail")}
        remote = {entry("Main"): data("browser"), entry("New"): data("browser")}
        shared, different = CROWD.compare(local, remote)
        self.assertEqual(CROWD.find_matching_package_and_drawable(shared, different), {})
        self.assertNotIn(entry("Main"), different)

    def test_crowdsource_keeps_matching_anchors(self):
        local = {entry("Main"): data("mail")}
        remote = {entry("Main"): data("mail"), entry("Inbox"): data("mail")}
        shared, different = CROWD.compare(local, remote)
        self.assertEqual(CROWD.find_matching_package_and_drawable(shared, different),
                         {entry("Main"): {entry("Inbox"): data("mail")}})


if __name__ == "__main__":
    unittest.main()
