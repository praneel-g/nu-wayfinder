#!/usr/bin/env bash
# Regenerates data/tunnels.js, data/walk.js, data/amenities.js and data/labels.js from the source SVG, Northeastern's public campus
# map data (ArcGIS) and OpenStreetMap. Closures live in tools/closures.json, extra destinations in tools/places.json,
# and hand-added connections across gaps in OpenStreetMap in tools/links.json.
# Needs: python3 with svgelements, shapely>=2, numpy (pip install -r tools/requirements.txt)
# Downloads go to tools/build; the four data/*.js files are written only after every step has succeeded.
set -euo pipefail
cd "$(dirname "$0")"
W=build; mkdir -p "$W/out"
UA="nu-wayfinder-rebuild/1.0"
AG="https://services5.arcgis.com/S8KZ4xiwVgqpYP63/arcgis/rest/services"
curl -fsSL -A "$UA" -o "$W/map.svg" https://news.northeastern.edu/wp-content/uploads/2018/01/tunnels/map.svg
curl -fsS --retry 3 -A "$UA" -o "$W/buildings.geojson" \
  "$AG/Boston_Buildings_(Internal)_view/FeatureServer/0/query?where=1%3D1&outFields=Facility_ID,Name,Name_Long,Address,Description&outSR=4326&f=geojson"
for s in BottleFillingStations:0 AllGenderRestrooms:0 LactationRooms:0 BlueLightPhones:0 AccessibleEntrance:0 TransitStations:0 \
         StudentStudySpaces:11 BlueBikeStations:0 BikeRacks_Public:0 BikeRepairStations_Public:0; do
  curl -fsS --retry 3 -A "$UA" -o "$W/${s%:*}.geojson" "$AG/${s%:*}/FeatureServer/${s#*:}/query?where=1%3D1&outFields=*&outSR=4326&f=geojson"
done
for f in "$W"/*.geojson; do   # ArcGIS reports errors as JSON with a 200 status
  python3 -I -c "import json,sys;d=json.load(open(sys.argv[1]));sys.exit(None if d.get('features') else sys.argv[1]+': no features '+json.dumps(d)[:200])" "$f"
done
mkdir -p "$W/places"
for ref in $(python3 -I -c "import json;print(' '.join(r for p in json.load(open('places.json')) if 'osm' in p for r in (p['osm'] if isinstance(p['osm'], list) else [p['osm']])))"); do
  curl -fsS --retry 3 -A "$UA" -o "$W/places/${ref/\//-}.json" "https://api.openstreetmap.org/api/0.6/$ref/full.json"
done
mkdir -p "$W/osmmap"; i=0   # map data in four tiles (the OSM API caps each request): the walking network, and which places the tiles already name
for bb in -71.0975,42.3315,-71.0882,42.3390 -71.0882,42.3315,-71.0790,42.3390 -71.0975,42.3390,-71.0882,42.3465 -71.0882,42.3390,-71.0790,42.3465; do
  i=$((i+1)); curl -fsS -m 180 --retry 3 --retry-delay 30 -A "$UA" -o "$W/osmmap/$i.json" "https://api.openstreetmap.org/api/0.6/map.json?bbox=$bb"
done
python3 -I osmwalk.py "$W/osmmap" "$W/walk.json"
python3 -I extract.py "$W/map.svg" "$W/geom.json"
python3 -I fit.py "$W/geom.json" "$W/buildings.geojson" "$W/xf.json"
python3 -I build.py "$W/map.svg" "$W/geom.json" "$W/buildings.geojson" "$W/xf.json" "$W/out/tunnels.js" "$W"
python3 -I walknet.py "$W/walk.json" "$W/buildings.geojson" "$W/AccessibleEntrance.geojson" "$W/TransitStations.geojson" closures.json places.json "$W/places" links.json "$W/out/walk.js"
python3 -I amenities.py "$W" "$W/buildings.geojson" "$W/out/amenities.js"
python3 -I osmlabels.py "$W/osmmap" "$W/buildings.geojson" places.json "$W/out/labels.js"
mv "$W"/out/*.js ../data/
