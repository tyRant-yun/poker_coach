"""Test a conditional-value interpretation using exact joint reach weights.

This is conservation evidence, not recovery of value units, origin, or BR.
Point residuals compare a fixed catalogue; they cannot certify an arbitrary
169-label permutation. Cache coefficients stay unchanged throughout.
"""
import math
from statistics import median
import struct

from .frequency_audit import class_orders, decode_strategy
from .oracle import hand_class
from .recovery import CfrReader


def compatible_masses(weights, pairs, cards=52):
    if len(weights) != len(pairs) or any(type(w) is not int or w < 0 for w in weights):
        raise ValueError("nonnegative integer combo weights required")
    if len({tuple(sorted(pair)) for pair in pairs}) != len(pairs):
        raise ValueError("duplicate private pair")
    totals = [0] * cards
    for weight, pair in zip(weights, pairs):
        a, b = pair
        if not 0 <= a < cards or not 0 <= b < cards or a == b:
            raise ValueError("invalid private pair")
        totals[a] += weight
        totals[b] += weight
    total = sum(weights)
    # Exact inclusion-exclusion, including the identical private-pair term.
    return [total - totals[a] - totals[b] + w for (a, b), w in zip(pairs, weights)]


def raw_policy(reader, node):
    hands, children = node["hands"], node["children"]
    count = (children - 1) * hands
    flat = struct.unpack_from(f"<{count}H", reader.data, node["strategyOffset"]) if count else ()
    raw = [list(flat[a * hands:(a + 1) * hands]) for a in range(children - 1)]
    spec = dict(layout="action-major", endian="little", encoding="unsigned16", denominator=65535,
                residual="last", reverseStored=False, reverseActions=False)
    return decode_strategy(raw, children, spec, hands=hands)[0]


def balance(planes, weights, pairs):
    joint = [[w * mass for w, mass in zip(weights[p], compatible_masses(weights[1 - p], pairs))] for p in range(2)]
    if sum(joint[0]) != sum(joint[1]):
        raise ValueError("joint private-pair mass asymmetry")
    scale = max(max(joint[0]), max(joint[1]))
    if not scale:
        return None
    terms = [value * (weight / scale) for p in range(2) for value, weight in zip(planes[p], joint[p])]
    magnitude = math.fsum(map(abs, terms))
    return abs(math.fsum(terms)) / magnitude if magnitude else None


def audit_postflop(entries, collected, current_order, hand_order):
    orders = class_orders(current_order)
    cards = [r + s for r in "23456789TJQKA" for s in "cdhs"]
    pairs = [(51 - cards.index(h[:2]), 51 - cards.index(h[2:])) for h in hand_order]
    indices = {name: [order.index(hand_class(h)) for h in hand_order] for name, order in orders.items()}
    rows, withheld_rake = [], 0
    for entry, source in zip(entries, collected):
        if entry["identity"].startswith("HU_Rake/"):
            withheld_rake += len(source["samples"])
            continue
        with CfrReader(entry["source"]) as reader:
            if reader.path.stat().st_size != entry["bytes"]:
                raise ValueError("source size changed")
            # Source SHA was checked during collection. Every policy read here
            # is from those same strict-record offsets, not a guessed header.
            pref = [[1] * 169 for _ in range(2)]
            prefix = source["preflopPrefix"]
            for node, child in zip(prefix, prefix[1:]):
                chosen = raw_policy(reader, node)[child["childIndex"]]
                pref[node["kind"]] = [a * b for a, b in zip(pref[node["kind"]], chosen)]
            for sample in source["samples"]:
                cache = struct.unpack_from("<5304f", reader.data, sample["cacheOffset"] + 4)
                planes = [cache[:1326], cache[1326:2652]]
                path = sample["flopPath"]
                try:
                    policies = [raw_policy(reader, node) for node in path[:-1]]
                except ValueError as error:
                    rows.append(dict(source=entry["identity"], offset=sample["nodeOffset"],
                                     status="unavailable-invalid-flop-policy", reason=str(error)))
                    continue
                scores = {}
                for name, index in indices.items():
                    weights = [[pref[p][i] if not set(pair).intersection(sample["boardCodes"]) else 0
                                for i, pair in zip(index, pairs)] for p in range(2)]
                    for node, child, policy in zip(path, path[1:], policies):
                        actor = node["kind"]
                        weights[actor] = [a * b for a, b in zip(weights[actor], policy[child["childIndex"]])]
                    scores[name] = balance(planes, weights, pairs)
                rows.append(dict(source=entry["identity"], offset=sample["nodeOffset"], status="conditional-conservation-diagnostic",
                                 boardCodes=sample["boardCodes"], relativeBalance=scores))
    valid = [row for row in rows if row["status"] == "conditional-conservation-diagnostic"]
    summary = {}
    for name in orders:
        errors = [row["relativeBalance"][name] for row in valid if row["relativeBalance"][name] is not None]
        summary[name] = dict(cases=len(errors), maximum=max(errors, default=None), median=median(errors) if errors else None)
    return dict(schema="riverline-postflop-conditional-cache/1", comparedCases=len(valid),
                invalidPolicyCases=len(rows) - len(valid), rakeCasesWithheld=withheld_rake,
                summaries=summary, cases=rows,
                interpretation="joint-marginal weighting supports a conditional-value hypothesis; scale, origin and BR remain unknown",
                sourceClassOrderCertified=False, actionEVRecovered=False, sourceFrequencyCertified=False,
                scope="fixed ten orders; no new independent engine or unique permutation proof")
