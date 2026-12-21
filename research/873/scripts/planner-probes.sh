#!/bin/bash
# Plan a one-line edit to each Batch C helper and to the app paths #881's
# faults touch, and list the Chromium spec files selected: every one when
# there are 30 or fewer, otherwise those among Batch C's files.
# Run from a disposable worktree at the tested revision with node_modules
# available.
set -u
base=$(git rev-parse HEAD)
dir=$(mktemp -d); plan="$dir/plan.json"
for f in tests/preset-study.ts tests/help-tiers.ts tests/pair-sweep.ts tests/scalar-field-helpers.ts tests/proved-region.ts tests/gallery-helpers.ts web/spatial/CutPanel.tsx web/spatial/SightPanel.tsx web/export-quality.ts web/spatial/story.ts ARTWORK; do
  git checkout -q --detach "$base"
  if [ "$f" = ARTWORK ]; then f=$(git ls-files web/examples | grep -E '\.webp$' | head -1); printf x >> "$f"; else echo "// probe" >> "$f"; fi
  git -c user.email=probe@example.invalid -c user.name=probe commit -qam probe
  node scripts/verify-plan.mjs --base "$base" --head HEAD --json "$plan" --quiet > /dev/null 2>&1
  python3 -I -c '
import json,sys
p=json.load(open(sys.argv[1]))
ch=sorted(u["unit"].split(":",1)[1].replace("tests/","") for u in p["selected"] if u["unit"].startswith("chromium:"))
w={"gallery.spec.ts","atlas.spec.ts","finite-engraving.spec.ts","help-text.spec.ts","layout.spec.ts","layout-pairs-2d.spec.ts","layout-pairs-3d.spec.ts","layout-pairs-4d.spec.ts","notebook-consistency.spec.ts","preset-study.spec.ts","preset-study-3d-first.spec.ts","preset-study-3d-second.spec.ts","preset-study-3d-third.spec.ts","scalar-fields.spec.ts","scalar-fields-3d.spec.ts","scalar-fields-4d.spec.ts","scalar-fields-relief.spec.ts","spatial-event-catalog.spec.ts","spatial-events.spec.ts","spatial-strokes.spec.ts"}
print(sys.argv[2], "class="+p["class"], "full="+str(p["full"]), str(len(ch))+" chromium files")
if len(ch) <= 30:
    print("    all:", " ".join(ch))
else:
    print("    among the Batch C files:", " ".join(c for c in ch if c in w), "(" + str(len([c for c in ch if c in w])) + " of 20)")
' "$plan" "$f"
done
git checkout -q --detach "$base"
rm -rf "$dir"
