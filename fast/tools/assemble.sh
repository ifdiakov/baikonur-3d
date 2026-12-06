#!/usr/bin/env bash
# Assemble the museum source tree (repository root + fast/overlay) into $1.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; OUT="$1"
rm -rf "$OUT"; mkdir -p "$OUT"
for p in museum.html index.html credits.html encyclopedia.html archive.html preloader.html baykonur-plan.png src assets data; do cp -r "$ROOT/$p" "$OUT/"; done
rm -rf "$OUT"/data/qa-* "$OUT"/data/osm/*.overpassql "$OUT"/data/osm/river-source-*.osm.gz "$OUT"/data/osm/source-overview.*
cp -r "$ROOT/fast/overlay/." "$OUT/"
cp "$OUT/museum.html" "$OUT/index.html"
