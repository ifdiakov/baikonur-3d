#!/bin/sh
# Packs v2 for a claude.ai artifact: the artifact host refuses .glb, so models are served with a .wasm suffix
# (fetch() reads the bytes unchanged). Usage: sh v2/tools/make-artifact.sh <outDir>
set -e
OUT=${1:-/tmp/v2dist}; V2=$(cd "$(dirname "$0")/.." && pwd)
rm -rf "$OUT"; mkdir -p "$OUT"; cp "$V2/index.html" "$V2/app.js" "$OUT/"; cp -r "$V2/data" "$OUT/"
find "$OUT/data" -name '*.glb' -exec mv {} {}.wasm \;
sed -i 's/\.glb"/.glb.wasm"/g' "$OUT/data/scene.json"
