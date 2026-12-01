import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from test_legacy import sample


class CliTests(unittest.TestCase):
    def run_cli(self, *args):
        return subprocess.run([sys.executable, "-m", "research.pio_cfr", *map(str, args)],
                              capture_output=True, text=True, cwd=Path(__file__).resolve().parents[2])

    def test_inspect_provenance_and_output(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source.cfr"
            output = Path(directory) / "result.json"
            source.write_bytes(sample(2000))
            result = self.run_cli("inspect", source, "--output", output)
            self.assertEqual(result.returncode, 0, result.stderr)
            report = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(report["sourceSha256"], hashlib.sha256(sample(2000)).hexdigest())
            self.assertEqual(report["effectiveStackBB"], 200)
            self.assertFalse(report["strategySemanticsCertified"])

    def test_input_cannot_be_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source.cfr"
            source.write_bytes(sample())
            result = self.run_cli("inspect", source, "--output", source)
            self.assertEqual(result.returncode, 1)
            self.assertIn("overwrite an input", json.loads(result.stderr)["error"])
            self.assertEqual(source.read_bytes(), sample())

    def test_empty_file_is_rejected_without_success_report(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "empty.cfr"
            output = Path(directory) / "result.json"
            source.write_bytes(b"")
            result = self.run_cli("inspect", source, "--output", output)
            self.assertEqual(result.returncode, 1)
            self.assertIn("empty file", json.loads(result.stderr)["error"])
            self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
