"""Builds the walking-network input for walknet.py (Overpass-style JSON: ways with geometry, entrance nodes)
from OpenStreetMap API map tiles, so a rebuild doesn't depend on an Overpass server being up.

argv: dir with OSM API map.json tiles, out.json
"""
import json, glob, sys

MAPDIR, OUT = sys.argv[1:3]
S, W, N, E = 42.3315, -71.0975, 42.3465, -71.0790
HW = {'footway', 'path', 'pedestrian', 'steps', 'living_street', 'residential', 'service', 'unclassified', 'tertiary',
      'secondary', 'primary', 'cycleway', 'corridor', 'track'}
nodes, ways = {}, {}
for f in sorted(glob.glob(MAPDIR + '/*.json')):
    for e in json.load(open(f))['elements']:
        if e['type'] == 'node': nodes[e['id']] = e
        elif e['type'] == 'way': ways[e['id']] = e
inbox = lambda n: S <= n['lat'] <= N and W <= n['lon'] <= E
out = []
for w in sorted(ways.values(), key=lambda w: w['id']):
    if w.get('tags', {}).get('highway') not in HW or not all(n in nodes for n in w['nodes']): continue
    if not any(inbox(nodes[n]) for n in w['nodes']): continue
    out.append(dict(type='way', id=w['id'], nodes=w['nodes'], tags=w['tags'],
                    geometry=[dict(lat=nodes[n]['lat'], lon=nodes[n]['lon']) for n in w['nodes']]))
for n in sorted(nodes.values(), key=lambda n: n['id']):
    t = n.get('tags', {})
    if inbox(n) and ('entrance' in t or t.get('railway') == 'subway_entrance'):
        out.append(dict(type='node', id=n['id'], lat=n['lat'], lon=n['lon'], tags=t))
if sum(e['type'] == 'way' for e in out) < 1000: sys.exit('too few walkable ways (%d); the map download looks incomplete' % len(out))
print('walk ways', sum(e['type'] == 'way' for e in out), 'entrances', sum(e['type'] == 'node' for e in out))
json.dump(dict(elements=out), open(OUT, 'w'))
