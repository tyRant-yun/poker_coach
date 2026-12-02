"""Exact range-weighted value of the IP shove after a check on the saved flop."""
from fractions import Fraction
import json
from pathlib import Path

from .chance_kernel import read_evidence
from .hand_trace import CARDS
from .oracle import hand_class


def closing_shove(reach, check, call, outcomes, *, stack, invested, blind, denominator=65535):
    """The common preflop range denominator cancels in every conditional ratio."""
    check_mass = call_mass = called_twice_wins = 0
    for weight, checked, called, wins in zip(reach, check, call, outcomes, strict=True):
        if weight < 0 or not (0 <= checked <= denominator and 0 <= called <= denominator):
            raise ValueError("invalid range or action code")
        if wins == -1:
            continue
        if type(wins) is not int or not 0 <= wins <= 1980:
            raise ValueError("invalid showdown count")
        mass = weight * checked
        check_mass += mass
        call_mass += mass * called
        called_twice_wins += mass * called * wins
    if not check_mass:
        return dict(status="unavailable-zero-compatible-check-reach")
    total = check_mass * denominator
    call_probability = Fraction(call_mass, total)
    equity = Fraction(called_twice_wins, 1980 * call_mass) if call_mass else None
    # Global payoffs in a heads-up zero-rake, zero-dead-money game.
    global_ev = (Fraction(called_twice_wins * 2 * stack, 1980) - stack * call_mass
                 + invested * (total - call_mass)) / total
    return dict(status="conditional-model", callProbability=call_probability,
                foldProbability=1 - call_probability, equityWhenCalled=equity,
                globalEVBB=global_ev / blind, decisionEVBB=(global_ev + invested) / blind)


def export(directory, classes, hands, output):
    graph, jobs, outcomes = read_evidence(directory)
    nodes = graph["nodes"]
    pairs = [(CARDS.index(h[:2]), CARDS.index(h[2:])) for h in hands]
    oop = graph["preflopReach"]["numerators"][0]
    reach = [oop[classes.index(hand_class(h))] for h in hands]
    records = []
    for job in jobs:
        root = nodes[job["root"]]
        def branch(parent, action):
            choices = [nodes[idx] for idx in parent["children"] if nodes[idx]["action"] == action]
            if len(choices) != 1:
                raise ValueError("missing or ambiguous action")
            return choices[0]
        checked = branch(root, "check")
        shoved = branch(checked, "raise")
        called = branch(shoved, "call")
        folded = branch(shoved, "fold")
        cutoff = branch(checked, "check")
        column, stack = job["column"], graph["stack"]
        invested = root["contributions"][0]
        if ([root["kind"], checked["kind"], shoved["kind"], called["kind"], folded["kind"], cutoff["kind"]]
                != [0, 1, 0, 3, 3, 2] or root["contributions"] != [invested, invested, 0]
                or checked["contributions"] != root["contributions"] or shoved["contributions"] != [invested, stack, 0]
                or called["contributions"] != [stack, stack, 0] or folded["contributions"] != shoved["contributions"]):
            raise ValueError("terminal ledger or action roles disagree")
        counts = outcomes[job["tag"]]
        dead = set(job["board"] + job["pair"])
        if (hands[column] != job["hand"] or list(pairs[column]) != job["pair"] or len(dead) != 5
                or job["board"] != [51 - c for c in root["board"]]
                or any((w == -1) != bool(dead.intersection(pair)) for w, pair in zip(counts, pairs))):
            raise ValueError("hand, board or native blocked mask disagrees with source query")
        values = closing_shove(reach, root["policyNumerators"][checked["childIndex"]],
                               shoved["policyNumerators"][called["childIndex"]], counts,
                               stack=stack, invested=invested, blind=graph["bigBlind"])
        records.append(dict(board=[CARDS[c] for c in job["board"]], hand=job["hand"],
                            column=column, ipNodeOffset=checked["offset"], checkCacheOffset=cutoff["offset"],
                            ipShoveCode=checked["policyNumerators"][shoved["childIndex"]][column],
                            checkRawPlane1=cutoff["cache"]["planes"][1][column],
                            **{k: str(v) if isinstance(v, Fraction) else v for k, v in values.items()}))
    report = dict(source=graph["source"], sourceSha256=graph["sha256"], schema="riverline-cfr-hand-cashflow/1",
                  scope="first preflop exit, BB checks, evaluate IP shove against decoded call/fold range",
                  assumptions=["current UPI hand/class orders", "action-major u16/65535 and residual",
                               "zero rake and zero dead money", "990 equiprobable runouts per legal opponent"],
                  checkValueUnitIdentified=False, sourceActionEVRecovered=False, rows=records)
    with Path(output).open("x", encoding="utf-8") as stream:
        json.dump(report, stream, separators=(",", ":"))
        stream.write("\n")
    return report


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--class-order-log", required=True, type=Path)
    parser.add_argument("--hand-order-log", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    classes = args.class_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[1].split()
    hands = args.hand_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[2].split()
    report = export(args.directory, classes, hands, args.output)
    print(json.dumps({"rows": len(report["rows"]), "source": report["source"]}))
