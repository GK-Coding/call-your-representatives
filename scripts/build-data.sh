#!/usr/bin/env sh
# Rebuild data/us-districts.js from U.S. Census Bureau boundary files.
#
#   sh scripts/build-data.sh
#
# Needs curl, unzip and Node (mapshaper is installed into a temp folder).
#
# Layers in the output TopoJSON (projected to Albers USA, Alaska and Hawaii inset):
#   states       state outlines, dissolved from the 119th Congress districts
#   congress     119th Congress districts (2024 elections): the base House map
#   congress118  118th Congress districts (2022 elections), only for states whose lines differ
#   congress120  120th Congress districts (2026 elections), only for states whose lines differ
# The script finds the states that differ by comparing each district's land area with the
# 119th Congress plan, so it needs no hand-kept list of redistricted states.
set -eu

SIMPLIFY_METERS="${SIMPLIFY_METERS:-120}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
npm install --silent --no-save --prefix "$WORK/npm" mapshaper@0.6 >/dev/null
MAPSHAPER="$WORK/npm/node_modules/.bin/mapshaper"

fetch() { # url dir
  mkdir -p "$WORK/$2"
  curl -sSf "$1" -o "$WORK/$2.zip"
  unzip -oq "$WORK/$2.zip" -d "$WORK/$2"
}

CD119=cb_2025_us_cd119_500k
CD118=cb_2023_us_cd118_500k
STATE=cb_2025_us_state_5m

echo "Downloading cartographic boundary files"
fetch "https://www2.census.gov/geo/tiger/GENZ2025/shp/$CD119.zip" "$CD119"
fetch "https://www2.census.gov/geo/tiger/GENZ2023/shp/$CD118.zip" "$CD118"
fetch "https://www2.census.gov/geo/tiger/GENZ2025/shp/$STATE.zip" "$STATE"

# The Census has not published generalized 120th Congress files yet, so use TIGER/Line
# (full detail, extends into water; clipped to the coastline below).
echo "Downloading 120th Congress TIGER/Line files"
for f in $(curl -sSf https://www2.census.gov/geo/tiger/TIGER2026/CD/ | grep -oE 'tl_2026_[0-9]{2}_cd120\.zip' | sort -u); do
  fp=$(echo "$f" | cut -d_ -f3)
  [ "$fp" -le 56 ] || continue
  fetch "https://www2.census.gov/geo/tiger/TIGER2026/CD/$f" "cd120/${f%.zip}"
done
$MAPSHAPER -i "$WORK"/cd120/*/*.shp merge-files -o "$WORK/cd120.shp" >/dev/null

echo "Finding states whose House lines changed"
$MAPSHAPER "$WORK/$CD119/$CD119.dbf" -each 'cd=CD119FP' -filter-fields STATEFP,cd,ALAND -o "$WORK/cd119.csv" >/dev/null
$MAPSHAPER "$WORK/$CD118/$CD118.dbf" -each 'cd=CD118FP' -filter-fields STATEFP,cd,ALAND -o "$WORK/cd118.csv" >/dev/null
$MAPSHAPER "$WORK/cd120.dbf" -each 'cd=CD120FP' -filter-fields STATEFP,cd,ALAND -o "$WORK/cd120.csv" >/dev/null

# Prints a JS array of state FIPS codes where any district's land area moved by more than 2%
# (annual TIGER corrections stay well under that) or the set of district numbers differs.
changed() {
  node -e '
    const fs = require("fs");
    const read = (f) => {
      const [head, ...rows] = fs.readFileSync(f, "utf8").trim().split(/\r?\n/);
      const keys = head.split(",");
      return rows.map((r) => Object.fromEntries(r.split(",").map((v, i) => [keys[i], v])));
    };
    const index = (rows) => {
      const out = {};
      for (const r of rows) if (r.cd !== "ZZ" && r.STATEFP <= "56") (out[r.STATEFP] ||= {})[r.cd] = +r.ALAND;
      return out;
    };
    const base = index(read(process.argv[1]));
    const other = index(read(process.argv[2]));
    const states = Object.keys(base).filter((s) => {
      const a = base[s], b = other[s] || {};
      const cds = new Set([...Object.keys(a), ...Object.keys(b)]);
      return [...cds].some((cd) => !(cd in a) || !(cd in b) || Math.abs(a[cd] - b[cd]) / Math.max(a[cd], 1) > 0.02);
    });
    console.log(JSON.stringify(states.sort()));
  ' "$1" "$2"
}
CHANGED118=$(changed "$WORK/cd119.csv" "$WORK/cd118.csv")
CHANGED120=$(changed "$WORK/cd119.csv" "$WORK/cd120.csv")
echo "  2022 map differs in: $CHANGED118"
echo "  2026 map differs in: $CHANGED120"

# Cut each changed state's districts to that state's outline from the 119th Congress file.
# Along the cut the new districts reuse the outline's exact vertices, so in the combined
# topology below they share borders and coastlines with every other layer.
$MAPSHAPER -i "$WORK/$CD119/$CD119.shp" -filter 'STATEFP <= "56"' -dissolve STATEFP -o "$WORK/land.shp" >/dev/null
for plan in 118 120; do
  if [ "$plan" = 118 ]; then src="$WORK/$CD118/$CD118.shp"; list="$CHANGED118"; else src="$WORK/cd120.shp"; list="$CHANGED120"; fi
  parts=""
  for fp in $(echo "$list" | tr -d '[]" ' | tr ',' ' '); do
    [ -f "$WORK/land-$fp.shp" ] || $MAPSHAPER -i "$WORK/land.shp" -filter "STATEFP == '$fp'" -o "$WORK/land-$fp.shp" >/dev/null
    # The generalized Census lines reuse a subset of the TIGER vertices, so TIGER lines would touch
    # them at thousands of points and chop every shared border into unsimplifiable bits. Simplify
    # and nudge the new lines by ~3 cm first; the outer edge still comes exactly from the clip.
    $MAPSHAPER -i "$src" -filter "STATEFP == '$fp' && CD${plan}FP != 'ZZ'" \
      -simplify interval="$SIMPLIFY_METERS" keep-shapes -affine shift=0.0000003,0.0000003 \
      -clip "$WORK/land-$fp.shp" \
      -o "$WORK/cd$plan-$fp.shp" >/dev/null
    parts="$parts $WORK/cd$plan-$fp.shp"
  done
  # shellcheck disable=SC2086
  $MAPSHAPER -i $parts merge-files -o "$WORK/cd$plan-changed.shp" >/dev/null
done

# All district layers are imported into one dataset so they share arcs; state outlines are
# dissolved from the 119th Congress layer, so every border lines up.
$MAPSHAPER \
  -i "$WORK/$CD119/$CD119.shp" "$WORK/cd118-changed.shp" "$WORK/cd120-changed.shp" combine-files \
  -rename-layers congress,congress118,congress120 \
  -filter 'STATEFP <= "56"' target=congress \
  -proj albersusa target=* \
  -dissolve STATEFP target=congress name=states + \
  -simplify interval="$SIMPLIFY_METERS" keep-shapes \
  -join "$WORK/$STATE/$STATE.dbf" keys=STATEFP,STATEFP fields=NAME,STUSPS target=states \
  -each 'cd=CD119FP' target=congress \
  -each 'cd=CD118FP' target=congress118 \
  -each 'cd=CD120FP' target=congress120 \
  -each 'lx=Math.round($.innerX/100), ly=Math.round($.innerY/100)' target=states,congress,congress118,congress120 \
  -filter-fields STATEFP,cd,lx,ly target=congress,congress118,congress120 \
  -filter-fields STATEFP,NAME,STUSPS,lx,ly target=states \
  -o format=topojson quantization=200000 target=states,congress,congress118,congress120 "$WORK/us-districts.json"

mkdir -p "$ROOT/data"
{
  printf '// Generated by scripts/build-data.sh from U.S. Census Bureau boundary files:\n'
  printf '// %s, %s and TIGER/Line 2026 cd120.\n' "$CD119" "$CD118"
  printf '// Coordinates are Albers USA meters; lx/ly are label points in hectometers.\n'
  printf 'window.US_DISTRICTS = {"topology":'
  cat "$WORK/us-districts.json"
  printf '};\n'
} > "$ROOT/data/us-districts.js"

echo "Wrote $ROOT/data/us-districts.js"
