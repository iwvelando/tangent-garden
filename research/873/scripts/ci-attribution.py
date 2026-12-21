"""Batch C's share of CI Chromium test-seconds, from the archived summaries.

    python3 -I research/873/scripts/ci-attribution.py research/873/ci

Reads each summary's inventory.specFiles: a spec file's mean test-seconds
over the runs in its cohort that recorded it (Verify runs 1300-1318 before,
1331-1338 after). Batch C's files are the ones timed locally (timing/*.tsv):
12 before and 20 after. Every other file's drift between the cohorts, which
Batch C did not change, scales the before figure to the after cohort's
runner speed. Test-seconds sum each test's own time; with two workers per
shard they are not runner-seconds, which the job medians in README section 2
give.
"""
import csv, gzip, json, os, sys

ci = sys.argv[1]
here = os.path.dirname(os.path.abspath(ci))

def files(sample):
    with open(os.path.join(here, "timing", sample + ".tsv")) as fh:
        return {r["file"] for r in csv.DictReader(fh, delimiter="\t")}

def spec_files(name):
    with gzip.open(os.path.join(ci, name)) as fh:
        d = json.load(fh)
    return {f["file"]: f for f in d["inventory"]["specFiles"]}

before = spec_files("runs-1300-1318.json.gz")
after = spec_files("runs-1331-1338.json.gz")
batch_before, batch_after = files("before-2"), files("after-1")
missing = (batch_before - before.keys()) | (batch_after - after.keys())
assert not missing, missing

def total(inv, names):
    return sum(inv[n]["seconds"] for n in names)

cb, ca = total(before, batch_before), total(after, batch_after)
others = sorted((before.keys() & after.keys()) - batch_before - batch_after)
ob, oa = total(before, others), total(after, others)
drift = oa / ob
runs = lambda inv, names: sorted({inv[n]["runs"] for n in names})
print(f"Batch C files: {len(batch_before)} before, {len(batch_after)} after")
print(f"  mean test-seconds per run: {cb:.2f} before, {ca:.2f} after (runs per file: {runs(before, batch_before)} / {runs(after, batch_after)})")
print(f"Other files ({len(others)}, in both cohorts): {ob:.2f} before, {oa:.2f} after, drift {100 * (drift - 1):+.2f}%")
print(f"  only before: {sorted(before.keys() - after.keys() - batch_before)}")
print(f"  only after:  {sorted(after.keys() - before.keys() - batch_after)}")
print(f"Batch C saving at the after cohort's speed: {cb * drift - ca:.0f} test-seconds per run")
print(f"Unadjusted: {cb - ca:.0f} test-seconds per run")
