"""Independent preflop ledger gate using the project's fixed PokerKit adapter.

Run with .venv-rules/Scripts/python.exe; no solver or product state is changed.
Only publicly reconstructed preflop actions are replayed. The fixed deck is a
rule-test fixture, never reference strategy or evidence of source hand order.
"""
from __future__ import annotations

import importlib.util
from pathlib import Path


def verify_model(model: dict, replay) -> dict:
    root = model["root"]
    if root["pot"] != [10, 5, 0]:
        raise ValueError("rule gate currently requires source blinds10/5 and no dead money")
    scale = 10  # Adapter BB100 / source BB10.
    stack = root["stack"] * scale
    deck = [r + s for r in "23456789TJQKA" for s in "cdhs"]
    nodes = {node["path"]: node for node in model["nodes"]}
    prefixes = {}
    failures = []
    checked = 0
    for node in model["nodes"]:
        path = node["path"]
        actions = []
        if path != "0":
            parent_path = path.rsplit(".", 1)[0]
            parent = nodes[parent_path]
            actor = parent["actor"]
            # PokerKit's HU blind posting makes index0 BB, index1 SB,
            # matching the observed CFR OOP/IP indices directly.
            command = {"actor": actor, "kind": node["action"]}
            if node["action"] == "raise":
                command["amount"] = node["contributions"][actor] * scale
            actions = prefixes[parent_path] + [command]
        prefixes[path] = actions
        try:
            state = replay(dict(players=2, stacks=[stack, stack], deck=deck, actions=actions))
            expected_stacks = [n * scale for n in node["remainingStacks"]]
            errors = []
            if node["continuation"] == "terminal":
                if not state["complete"]:
                    errors.append("terminal did not close in PokerKit")
            else:
                if state["complete"]:
                    errors.append("nonterminal closed in PokerKit")
                if state["stacks"] != expected_stacks:
                    errors.append("remaining stacks mismatch")
                if state["pot"] != node["pot"] * scale:
                    errors.append("pot mismatch")
                if node["continuation"] == "decision":
                    if state["street"] != 0 or state["actor"] != node["actor"]:
                        errors.append("preflop street/actor mismatch")
                    if state["bets"] != [n * scale for n in node["contributions"][:2]]:
                        errors.append("preflop contributions mismatch")
                elif state["street"] != 1 or state["actor"] != 0:
                    errors.append("split did not become flop OOP turn")
            if errors:
                failures.append(dict(path=path, errors=errors))
        except (ValueError, AssertionError) as error:
            failures.append(dict(path=path, errors=[str(error)]))
        checked += 1
    return dict(status="passed" if not failures else "failed", nodesReplayed=checked,
                failures=failures, gate="PokerKit0.7.8 public preflop prefixes",
                sourceChipsScale=scale, strategySemanticsCertified=False,
                terminalPayoffsCompared=False)


def load_replay():
    path = Path(__file__).resolve().parents[2] / "engines/rules/helper.py"
    spec = importlib.util.spec_from_file_location("pio_rules_reference", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.replay
