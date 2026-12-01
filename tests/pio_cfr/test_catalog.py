"""Tests use synthetic templates; no proprietary CFR content is embedded."""

import tempfile
import unittest
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from research.pio_cfr.catalog import parse_template, scan_archive


TEMPLATE = """#PreflopConfiguration
#PreflopRangeOOP#1 0.5 0
#PreflopRangeIP#0 1 0.25
#Pot#10 5 0
#Stack#875
#FutureSetting#keep#the#delimiters
#Nodes
#0.0#Limp
#0.0.0#CheckCall
#0.0.1#Raise_40
#0.1#Fold
#FlopConfigs
#Node#0.0.0
#Range0#0.3 0.7
#Range1#
#Pot#20
#EffectiveStacks#865
#NovelOption#value
#EndFlop
#Node#0.0.1
#Pot#80
#EffectiveStacks#835
#EndFlop
"""


class TemplateTests(unittest.TestCase):
    def test_root_is_not_overwritten_by_postflop_pots_or_ranges(self):
        parsed = parse_template(TEMPLATE)
        self.assertEqual(parsed["root"], {
            "pot": [10, 5, 0], "stack": 875,
            "ranges": {"OOP": [1, 0.5, 0], "IP": [0, 1, 0.25]},
        })
        self.assertEqual(parsed["root"]["stack"] / 10, 87.5)
        self.assertEqual([c["pot"] for c in parsed["postflopConfigurations"]], [20, 80])
        self.assertEqual([c["nodePath"] for c in parsed["postflopConfigurations"]],
                         ["0.0.0", "0.0.1"])
        self.assertEqual(parsed["preflopNodes"][1], {
            "path": "0.0.0", "parentPath": "0.0", "index": 0,
            "label": "CheckCall", "line": 9,
        })
        self.assertEqual(parsed["preflopNodes"][0]["label"], "Limp")

    def test_preserves_unknown_keys_duplicates_and_unstructured_lines(self):
        text = TEMPLATE.replace("#NovelOption#value", "#NovelOption#value\n#NovelOption#other\nfree text\n")
        parsed = parse_template(text)
        entries = [entry for section in parsed["sections"] for entry in section["entries"]]
        self.assertIn({"key": "FutureSetting", "value": "keep#the#delimiters", "line": 6}, entries)
        self.assertEqual([e["value"] for e in entries if e["key"] == "NovelOption"], ["value", "other"])
        self.assertEqual([r["text"] for r in parsed["rawMetadata"]], text.splitlines())
        self.assertIn("free text", [r["text"] for r in parsed["rawMetadata"]])

    def test_explicit_postflop_configuration_is_separate(self):
        parsed = parse_template(TEMPLATE.replace("#FlopConfigs", "#PostflopConfiguration"))
        self.assertEqual(parsed["root"]["pot"], [10, 5, 0])
        self.assertEqual(len(parsed["postflopConfigurations"]), 2)
        self.assertEqual(parsed["postflopConfigurations"][0]["pot"], 20)

    def test_invalid_duplicate_and_orphan_paths_are_rejected(self):
        for old, new, error in [
            ("#0.0#Limp", "#0..0#Limp", "invalid preflop node path"),
            ("#0.0#Limp", "#0.00#Limp", "invalid preflop node path"),
            ("#0.0#Limp", "#1.0#Limp", "invalid preflop node path"),
            ("#0.1#Fold", "#0.0#Fold", "duplicate node path"),
            ("#0.1#Fold", "#0.2.0#Fold", "missing parent 0.2"),
            ("#Node#0.0.1", "#Node#0.5", "absent from Nodes"),
        ]:
            with self.subTest(new=new), self.assertRaisesRegex(ValueError, error):
                parse_template(TEMPLATE.replace(old, new))

    def test_parent_validation_does_not_require_parent_first(self):
        parsed = parse_template(TEMPLATE.replace("#0.0#Limp\n#0.0.0#CheckCall", "#0.0.0#CheckCall\n#0.0#Limp"))
        self.assertEqual(parsed["preflopNodes"][0]["parentPath"], "0.0")

    def test_invalid_or_missing_root_fields_are_rejected(self):
        for old, new in [("#Pot#10 5 0", "#Pot#10"), ("#Stack#875", "#Stack#87.5"),
                         ("#Stack#875", ""), ("#PreflopRangeIP#0 1 0.25", "#PreflopRangeIP#nan"),
                         ("#PreflopRangeOOP#1 0.5 0", "#PreflopRangeOOP#1 -1 0"),
                         ("#Stack#875", "#Stack#875\n#Stack#1000")]:
            with self.subTest(new=new), self.assertRaises(ValueError):
                parse_template(TEMPLATE.replace(old, new))


class ArchiveTests(unittest.TestCase):
    def test_directory_prefix_and_small_template_without_extraction(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "catalog.zip"
            body = bytes.fromhex("fe7954d5") + b"x" * 200000
            with ZipFile(path, "w", ZIP_DEFLATED) as archive:
                archive.writestr("Templates/", b"")
                archive.writestr("87bb_HU.cfr", body)
                archive.writestr("Templates/HU_87bb.txt", TEMPLATE)
                archive.writestr("Templates/unknown.txt", "arbitrary input")
                archive.writestr("Templates/large.txt", b"x" * (512 * 1024 + 1))
            result = scan_archive(path)
            self.assertEqual(len(result["members"]), 5)
            self.assertTrue(result["members"][0]["isDirectory"])
            self.assertEqual(result["members"][1]["header32Hex"], body[:32].hex())
            self.assertFalse(result["cfrCrcVerified"])
            self.assertFalse(result["templateCfrIdentityVerified"])
            parsed, rejected, skipped = result["templates"]
            self.assertEqual(parsed["root"]["rangeCounts"], {"OOP": 3, "IP": 3})
            self.assertEqual(parsed["preflopNodeCount"], 4)
            self.assertTrue(parsed["textCrcVerified"])
            self.assertNotIn("ranges", parsed["root"])
            self.assertEqual(rejected["status"], "rejected")
            self.assertEqual(skipped["status"], "skipped")
            self.assertEqual([p.name for p in Path(tmp).iterdir()], ["catalog.zip"])


if __name__ == "__main__":
    unittest.main()
