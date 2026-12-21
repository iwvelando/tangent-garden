#!/bin/sh
# Make a faulted copy of a gallery for the candidate to start from (#889):
# a deleted overlay and loom card, a truncated WebP, another card's pixels,
# an obsolete pair and a spurious 3D SVG that the 3D loader prefers.
#
#   research/889/seed-base.sh GALLERY OUT
set -eu
[ ! -e "$2" ] || { echo "refusing: $2 already exists" >&2; exit 1; }
mkdir -p "$(dirname "$2")" && cp -R "$1" "$2"
e=$2
rm "$e/2d/triangles-made-of-triangles.svg" "$e/2d/a-lattice-stretches.svg"
head -c 100 "$1/3d/cinquefoil-2-5-light.webp" >"$e/3d/cinquefoil-2-5-light.webp"
cp "$1/3d/trefoil-2-3-dark.webp" "$e/3d/woven-orbit-3-4-dark.webp"
cp "$1/3d/trefoil-2-3-light.webp" "$e/3d/no-such-card-light.webp"
cp "$1/3d/trefoil-2-3-dark.webp" "$e/3d/no-such-card-dark.webp"
cp "$1/2d/ellipse-its-evolute.svg" "$e/3d/trefoil-2-3.svg"
cp "$1/2d/unwinding-a-circle.svg" "$e/2d/ellipse-its-evolute.svg"
