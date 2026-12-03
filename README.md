# Northeastern Wayfinder

Quickest walking routes between Northeastern University (Boston) buildings, dining halls, open spaces and nearby T stations, using the tunnel system when it helps. A "Prefer tunnels" switch keeps you indoors where that makes sense, "Step-free" avoids stairs and uses accessible entrances and tunnel elevators, and "Cut through buildings" (no, if faster, or prefer) allows shortcuts through any building with two or more mapped doors. Bike mode rides only where OpenStreetMap allows bikes. Known closures that other map apps miss are built in, currently the Ruggles Columbus Ave entrance and Symphony station.

## Run

Serve the folder over HTTP. OpenStreetMap tiles don't load from `file://`.

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000. After changing `app.js`, `style.css` or `data/`, bump the `?v=` stamp in `index.html` so browsers don't keep the old copy. Routes can be linked with a hash of building codes, station names or place codes from `tools/places.json`, e.g. `#FR-CSC` or `#Ruggles-RI`.

## Data

`data/tunnels.js`, `data/walk.js`, `data/amenities.js` and `data/labels.js` are generated. To rebuild them, run `tools/rebuild.sh`. To add or remove a closure, edit `tools/closures.json`, which lists OpenStreetMap way IDs or a station, and rebuild. A GitHub Action reruns the rebuild every Monday and commits any changes to the map data. Dining halls, open spaces and landmarks are listed in `tools/places.json`. Walkable gaps that OpenStreetMap is missing, like the path behind Columbus Parking Garage, are joined in `tools/links.json`.

Sources:
- **Tunnels:** the [2018 Northeastern News tunnel map](https://news.northeastern.edu/2018/01/16/northeastern-tunnel-system), aligned to official building outlines (about 3 m RMS). The tunnel art belongs to Northeastern.
- **Buildings, entrances and amenities:** Northeastern's [campus map](https://experience.arcgis.com/experience/b24181de18b74d20a369865de2a44ef3/page/Boston-Campus), provided as-is by Planning, Real Estate, and Facilities.
- **Walking network, street names, places and basemap:** © OpenStreetMap contributors (ODbL).
