"""Research for #881: predict the twelve Chromium shards under each proposal.

    python3 research/881/pack.py <report.json[.gz]> [proposals.json] [--check <tests/test-durations.json>]

--as-scheduled packs each case as CI would before any refresh: by the
committed tests/test-durations.json, a file it lacks at the mean of the known
files (packShards' rule for an unrecorded file), and scores each shard with
the measured seconds. Without it, each case is packed by its own measured
seconds: the schedule a refresh would give, a scenario rather than an
expected delivery step.

The branch keeps the report's inventory as research/881/ci-means-1300-1316.json.gz
and the proposals as research/881/proposals.json.

A port of packShards and shardSeconds (tests/shards.ts): greedy packing by
duration, then balanceOrder's swaps, with each shard's two workers taking its
files in name order. Durations are the per-file means of a verification
report's runs (make verification-report ... ARGS="--json FILE"), which is what
a refresh would record. Each proposal adjusts those seconds as the research
measured; the output gives the total and the predicted slowest shard.
--check packs the committed durations too, for comparison with the
TypeScript packer's own prediction.
"""
import copy, gzip, json, sys


def shard_seconds(files, d):
    workers = [0.0, 0.0]
    for f in sorted(files):
        free = 0 if workers[0] <= workers[1] else 1
        workers[free] += d[f]
    return max(workers)


def balance(shards, d):
    ends = [shard_seconds(s, d) for s in shards]
    while True:
        slow = ends.index(max(ends))
        best = ends[slow]
        change = None
        for other in range(len(shards)):
            if other == slow:
                continue
            for mine in shards[slow]:
                for theirs in [None] + shards[other]:
                    def swap(files, out, add):
                        return [f for f in files if f != out] + ([add] if add else [])
                    a = swap(shards[slow], mine, theirs)
                    after = [shard_seconds(a, d)]
                    if after[0] >= best:
                        continue
                    b = swap(shards[other], theirs, mine)
                    after.append(shard_seconds(b, d))
                    if after[1] >= best:
                        continue
                    best = max(after)
                    change = (other, sorted(a), sorted(b), after)
        if not change:
            return shards
        other, a, b, after = change
        shards[slow], shards[other] = a, b
        ends[slow], ends[other] = after


def pack(d, total=12):
    order = sorted(d, key=lambda f: (-d[f], f))
    shards = [{"load": 0.0, "files": []} for _ in range(total)]
    for f in order:
        best = shards[0]
        for s in shards[1:]:
            if s["load"] < best["load"] or (
                s["load"] == 0 and best["load"] == 0 and len(s["files"]) < len(best["files"])
            ):
                best = s
        best["load"] += d[f]
        best["files"].append(f)
    packed = [sorted(s["files"]) for s in shards]
    return balance(packed, d)


SCHEDULE = None  # committed durations: when set, pack as CI would before a refresh


def describe(name, d):
    if SCHEDULE is not None:
        known = [SCHEDULE[f] for f in d if f in SCHEDULE]
        mean = sum(known) / len(known)
        sched = {f: SCHEDULE.get(f, mean) for f in d}
        shards = pack(sched)
    else:
        shards = pack(d)
    ends = sorted((shard_seconds(s, d) for s in shards), reverse=True)
    print(f"{name:44s} total {sum(d.values()):7.0f} s  slowest {ends[0]:5.0f} s  next {ends[1]:5.0f} s  mean {sum(ends)/len(ends):5.0f} s")
    return ends


def apply(d, change):
    d = copy.deepcopy(d)
    for f, s in change.items():
        if s is None:
            d.pop(f, None)
        elif isinstance(s, str):  # "+12" or "-342": relative seconds
            d[f] = d[f] + float(s)
        else:
            d[f] = s
    return d


def main():
    args = sys.argv[1:]
    check = None
    if "--check" in args:
        i = args.index("--check")
        check = args[i + 1]
        del args[i : i + 2]
    opener = gzip.open if args[0].endswith(".gz") else open
    report = json.load(opener(args[0], "rt"))
    base = {f["file"]: f["seconds"] for f in report["inventory"]["specFiles"]}
    global SCHEDULE
    if check:
        describe("committed durations (check)", json.load(open(check)))
    if "--as-scheduled" in sys.argv:
        SCHEDULE = json.load(open("tests/test-durations.json"))
    describe("measured means (runs in report)", base)
    if len(args) > 1:
        proposals = json.load(open(args[1]))
        together = proposals.pop("_together", [])
        for name, change in proposals.items():
            describe(name, apply(base, change))
        if together:
            d = base
            for name in together:
                d = apply(d, proposals[name])
            describe("together: " + ", ".join(together), d)


if __name__ == "__main__":
    main()
