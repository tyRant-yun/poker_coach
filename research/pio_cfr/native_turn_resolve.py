"""Re-solve two observed small-save turn subgames using the native CFR reader and DCFR."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import subprocess

from .hand_trace import CARDS
from .native_source_audit import fetch


def read_subtree(exe, entry, offset, request):
    nodes, pending = {}, [offset]
    while pending:
        if len(nodes)+len(pending)>64:
            raise ValueError("turn example exceeds validated small skeleton")
        batch = fetch(exe,entry,[dict(offset=o) for o in pending],request)
        pending = []
        for node in batch:
            if node["nextChildStart"] is not None:
                raise ValueError("unsupported wide continuation")
            nodes[node["offset"]] = node
            pending.extend(c["offset"] for c in node["children"])
    return nodes


def menus(nodes, start, stack):
    """Verify both players' entire jam/check street, including call/fold terminals."""
    node = nodes[start]
    flags = []
    for p, kind in enumerate(("BB/OOP","SB/IP")):
        if (node["kind"] != kind or node["strategyStorage"] not in ("omitted-in-save", "single-action-no-array")
                or (node["strategyStorage"] == "single-action-no-array" and node["childCount"] != 1)):
            raise ValueError("unexpected actor or stored strategy")
        actions = {c["action"]:c for c in node["children"]}
        if len(actions)!=node["childCount"] or set(actions) not in ({"check"},{"check","raise"}):
            raise ValueError("unsupported current-street menu")
        flags.append("raise" in actions)
        if "raise" in actions:
            jam = nodes[actions["raise"]["offset"]]
            if jam["contributions"][p]!=stack or sorted(c["action"] for c in jam["children"])!=["call","fold"]:
                raise ValueError("non-shove or nonterminal response")
            if any(nodes[c["offset"]]["kind"]!="terminal" for c in jam["children"]):
                raise ValueError("shove response continues")
        node = nodes[actions["check"]["offset"]]
    return flags,node


def resolve(exe,entry,offset,output):
    output.mkdir(exist_ok=False)
    request = output/"query.json"
    nodes = read_subtree(exe,entry,offset,request)
    root = nodes[offset]
    def query(*q):
        return fetch(exe,entry,list(q),request)
    request.write_text(json.dumps(dict(expectedSha256=entry["sha256"],queries=[])),encoding="utf-8")
    results = json.loads(subprocess.check_output([exe,"query-cfr",entry["source"],request]))
    bb = results["bigBlindSourceChips"]
    stack = results["stackSourceChips"]
    paid,other,dead = root["contributions"]
    if paid!=other or dead!=0 or len(root["boardRaw"])!=4:
        raise ValueError("turn model requires matched contributions and zero dead chips")
    def centibb(chips):
        if chips*100%bb:
            raise ValueError("fractional centibb")
        return chips*100//bb
    amount = centibb(stack-paid)
    turn, deal = menus(nodes,offset,stack)
    if deal["kind"]!="chance" or deal["childCount"]!=1:
        raise ValueError("expected single saved representative river")
    river, end = menus(nodes,deal["children"][0]["offset"],stack)
    if end["kind"]!="terminal":
        raise ValueError("river check/check must terminate")
    qs = [dict(offset=offset,rangePlayer=p,rangeStart=i) for p in (0,1) for i in range(0,1326,64)]
    ranges = [{},{}]
    for node in query(*qs):
        page = node["rangePage"]
        for r in page["rows"]:
            if r["status"] not in ("candidate-player-reach","zero-player-reach-under-hypotheses","blocked-private-hand"):
                raise ValueError(f"unavailable range input: {r}")
            ranges[page["player"]][r["hand"]] = r["point"]
    if any(len(r)!=1326 for r in ranges):
        raise ValueError("incomplete combo domain")
    jam = dict(kind="all-in",amount=amount)
    lines = ([[jam]] if turn[0] else []) + ([[dict(kind="check"),jam]] if turn[1] else [])
    spec = dict(schemaVersion=7,caseId=f"derived-turn-{entry['sha256'][:12]}-{offset}",
                board=[CARDS[51-c] for c in root["boardRaw"]],pot=centibb(paid+other),stack=amount,
                ranges=ranges,treeLines=lines,turnBets=[0,0],riverBets=[amount if v else 0 for v in river],
                locks=[],limits=dict(maxIterations=4000,targetExploitability=1.0,maxSeconds=300,maxMemoryBytes=2**31))
    model, result = output/"input.json", output/"solution.json"
    model.write_text(json.dumps(spec,separators=(",",":")),encoding="utf-8")
    preflight = json.loads(subprocess.check_output([exe,"preflight-wide-postflop-page",model]))
    with (output/"progress.log").open("xb") as log:
        subprocess.run([exe,"measure-wide-postflop",model,result],stderr=log,check=True,timeout=330)
    solution = json.loads(result.read_text(encoding="utf-8"))
    positive = [sum(v>0 for v in r.values()) for r in ranges]
    if [len(cards) for cards in solution["privateCards"]] != positive:
        raise ValueError("solver changed positive input cardinality")
    receipt = dict(source=entry["identity"],sha256=entry["sha256"],offset=offset,path=root["path"],
                   board=spec["board"],potCentibb=spec["pot"],stackCentibb=amount,
                   turnCanJam=turn,riverCanJam=river,comboSlotsPerPlayer=1326,positiveCombos=positive,
                   preflight=preflight,iterations=solution["iterations"],stopReason=solution["stopReason"],
                   halfNashConvCentibb=solution["exploitability"],elapsedMs=solution["elapsedMs"],
                   memoryBytes=solution["memoryBytes"],inputSha256=sha256(model.read_bytes()).hexdigest(),
                   solutionSha256=sha256(result.read_bytes()).hexdigest(),
                   targetReached=solution["stopReason"]=="quality-target" and solution["exploitability"]<=spec["limits"]["targetExploitability"],
                   assumptions=["zero rake","decoded candidate ranges","apply saved river menu to all legal river cards"],
                   sourcePolicyRecovered=False,cacheValuesUsed=False)
    (output/"receipt.json").write_text(json.dumps(receipt,indent=2)+"\n",encoding="utf-8")
    return receipt


if __name__ == "__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for key in ("exe","index","traces","output"):
        p.add_argument(key,type=Path)
    args=p.parse_args()
    entries={e["identity"]:e for e in json.loads(args.index.read_text(encoding="utf-8"))["files"]}
    args.output.mkdir(exist_ok=False)
    for t in json.loads(args.traces.read_text(encoding="utf-8"))["traces"]:
        first=t["selectedFlopBranch"]["storedFutureSkeleton"]["records"][0]
        e=entries[t["source"]]
        if t["sourceSha256"]!=e["sha256"]:
            raise ValueError("turn trace and source identity differ")
        evidence=resolve(args.exe,e,first["nodeOffset"],args.output/e["sha256"][:12])
        print(json.dumps(evidence),flush=True)
