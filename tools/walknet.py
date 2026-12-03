"""Builds data/walk.js: the outdoor walking and cycling network (OpenStreetMap), building entry points
(official footprints + OSM entrances + accessible entrances) and closures, for routing in app.js.

argv: osm walk.json, buildings.geojson, AccessibleEntrance.geojson, TransitStations.geojson, closures.json, places.json,
      dir of OSM outlines for places.json (<type>-<id>.json from the OSM API), links.json, out.js
"""
import json, math, sys
import numpy as np
from shapely.geometry import shape, Point
from shapely.strtree import STRtree
from shapely import transform as _t

OSM, BLDG, ACC, TRANSIT, CLOSURES, PLACES, PLDIR, LINKS, OUT = sys.argv[1:10]
LAT0, LON0 = 42.3395, -71.089
KX = 111320 * math.cos(math.radians(LAT0)); KY = 110574
def m(lat, lon): return ((lon - LON0) * KX, (lat - LAT0) * KY)
def dist(a, b): return math.hypot(*(np.subtract(m(*a), m(*b))))
R6 = lambda v: round(float(v), 6)

ROAD = {'primary': 1.5, 'secondary': 1.5, 'tertiary': 1.3, 'unclassified': 1.15, 'residential': 1.15,
        'living_street': 1.0, 'service': 1.15, 'track': 1.1}
PATH = {'footway': 1.0, 'path': 1.0, 'pedestrian': 1.0, 'corridor': 1.0, 'cycleway': 1.05, 'steps': 1.25}

def walkable(t):
    h = t.get('highway')
    if h not in ROAD and h not in PATH: return None
    if t.get('foot') == 'no' or (t.get('access') == 'no' and t.get('foot') not in ('yes', 'designated')): return None
    if h in ROAD:
        sw = [t.get(k) for k in ('sidewalk', 'sidewalk:both', 'sidewalk:left', 'sidewalk:right')]
        if 'separate' in sw and t.get('sidewalk:left', 'separate') == 'separate' and t.get('sidewalk:right', 'separate') == 'separate':
            return None  # sidewalks are mapped as their own ways
        if h == 'service' and t.get('motor_vehicle') in ('private', 'no'): return 1.0   # closed to cars: a walkway
        return ROAD[h]
    return PATH[h]

YES = ('yes', 'designated', 'permissive')
def bikeable(t):
    """(cost factor, oneway) for riding a bike, or None where bikes aren't allowed. oneway: 1 along the way, -1 against."""
    h = t.get('highway')
    if h not in ROAD and h not in PATH or h in ('steps', 'corridor'): return None
    if t.get('bicycle') in ('no', 'dismount', 'use_sidepath'): return None
    if t.get('access') in ('no', 'private') and t.get('bicycle') not in YES: return None
    if h in ('footway', 'pedestrian') and t.get('bicycle') not in YES: return None   # sidewalks and plazas: only where signed for bikes
    lanes = any(str(v).startswith(('lane', 'track', 'shared_lane', 'share_busway')) for k, v in t.items() if k.startswith('cycleway'))
    f = {'primary': 1.35, 'secondary': 1.3, 'tertiary': 1.2}.get(h, 1.1 if h in ('footway', 'pedestrian') else 1.0)
    if lanes: f = 1.0
    ow = 0
    if t.get('oneway:bicycle') != 'no' and not any(str(v).startswith('opposite') for k, v in t.items() if k.startswith('cycleway')):
        ow = {'yes': 1, 'true': 1, '1': 1, '-1': -1}.get(t.get('oneway'), 0)
    return f, ow

d = json.load(open(OSM))
closures = json.load(open(CLOSURES))
closed_way = {w: c['id'] for c in closures for w in c.get('ways', [])}   # a closure is ways or a whole station
links = json.load(open(LINKS))
named_way = {w: ln['name'] for ln in links for w in ln.get('name_ways', [])}   # names for unnamed OSM ways

pos, segs = {}, []   # segs: (a, b, length, factor, way_id, closure_id, name)
entr = {}
for e in d['elements']:
    if e['type'] == 'node' and e.get('tags'):
        entr[e['id']] = (e['lat'], e['lon'])
def way_acc(t):
    if t.get('highway') == 'steps' or t.get('wheelchair') == 'no': return -1
    return 1 if t.get('wheelchair') in ('yes', 'designated') else 0
wacc = {0: 0}   # way id -> step-free flag (0 = hand-added links)
wbike = {0: (1.0, 0)}   # way id -> (bike cost factor, oneway) or None
wwalk = {0: True}       # way id -> walking allowed
door_acc = {n: (1 if t.get('wheelchair') in ('yes', 'designated') else -1 if t.get('wheelchair') == 'no' else 0)
            for n, t in ((e['id'], e['tags']) for e in d['elements'] if e['type'] == 'node' and e.get('tags'))}
for w in d['elements']:
    if w['type'] != 'way': continue
    f = walkable(w.get('tags', {})); bk = bikeable(w.get('tags', {}))
    if f is None and bk is None: continue
    wacc[w['id']] = way_acc(w.get('tags', {})); wbike[w['id']] = bk; wwalk[w['id']] = f is not None
    f = f or 0.0   # 0: bikes only (a road whose sidewalks are mapped separately)
    for a, b, pa, pb in zip(w['nodes'], w['nodes'][1:], w['geometry'], w['geometry'][1:]):
        pos[a] = (pa['lat'], pa['lon']); pos[b] = (pb['lat'], pb['lon'])
        segs.append((a, b, dist(pos[a], pos[b]), f, w['id'], closed_way.get(w['id']), (w.get('tags', {}).get('name') or named_way.get(w['id'], '')).strip()))

# hand-added links between OSM nodes where the map has a gap you can walk across (tools/links.json)
for ln in links:
    if ln['a'] in pos and ln['b'] in pos:
        segs.append((ln['a'], ln['b'], max(dist(pos[ln['a']], pos[ln['b']]), 1.0), 1.0, 0, None, ln.get('name', '')))
        print('link', ln['id'], round(dist(pos[ln['a']], pos[ln['b']]), 1), 'm')
    else: print('link', ln['id'], 'skipped: node missing from OSM data')

# unnamed sidewalks take the name of the named street they run beside
from shapely.geometry import LineString as _LS
roads = [(w['tags']['name'], _LS([m(p['lat'], p['lon']) for p in w['geometry']])) for w in d['elements']
         if w['type'] == 'way' and w.get('tags', {}).get('name') and w['tags'].get('highway') in ROAD]
rtree = STRtree([g for _, g in roads])
borrowed = {}
def side_name(a, b):
    pa, pb = m(*pos[a]), m(*pos[b]); mid = Point((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2)
    best_ = None
    for i in rtree.query(mid.buffer(14)):
        dd = roads[i][1].distance(mid)
        if dd < 14 and (best_ is None or dd < best_[0]): best_ = (dd, roads[i][0])
    return best_[1] if best_ else ''
for k, (a, b, L, f, wid, cl, nm) in enumerate(segs):
    if not nm and f == 1.0:
        segs[k] = (a, b, L, f, wid, cl, side_name(a, b))

# keep the largest connected component of open segments
adj = {}
for a, b, *_ in segs:
    adj.setdefault(a, set()).add(b); adj.setdefault(b, set()).add(a)
seen, best = set(), set()
for s in adj:
    if s in seen: continue
    comp, stack = set(), [s]
    while stack:
        u = stack.pop()
        if u in comp: continue
        comp.add(u); stack.extend(adj[u] - comp)
    seen |= comp
    if len(comp) > len(best): best = comp
segs = [s for s in segs if s[0] in best]
walk_nodes = {n for s in segs if wwalk[s[4]] for n in s[:2]}   # doors and places attach to walkable nodes only
print('segments', len(segs), 'nodes', len(best), 'walkable nodes', len(walk_nodes))

# ---- buildings and attachment points ----
bfeat = [f for f in json.load(open(BLDG))['features'] if f['geometry']]
lats = [p[0] for p in pos.values()]; lons = [p[1] for p in pos.values()]
S, N, W, E = min(lats), max(lats), min(lons), max(lons)
node_ids = [n for n in best if n in walk_nodes]
node_pts = [Point(m(*pos[n])) for n in node_ids]
tree = STRtree(node_pts)
# nodes on at least one walkable step-free segment: accessible entrances must attach to one of these
flat_nodes = {n for sg in segs if wwalk[sg[4]] and wacc[sg[4]] != -1 for n in sg[:2]}
fadj = {}
for sg in segs:
    if wwalk[sg[4]] and wacc[sg[4]] != -1:
        fadj.setdefault(sg[0], set()).add(sg[1]); fadj.setdefault(sg[1], set()).add(sg[0])
flat_main, seen_ = set(), set()   # the largest step-free connected piece of the walking network
for st in fadj:
    if st in seen_: continue
    comp, stack = set(), [st]
    while stack:
        u = stack.pop()
        if u in comp: continue
        comp.add(u); stack.extend(fadj[u] - comp)
    seen_ |= comp
    if len(comp) > len(flat_main): flat_main = comp
flat_nodes = flat_main
flat_ids = [n for n in node_ids if n in flat_nodes]
flat_pts = [Point(m(*pos[n])) for n in flat_ids]
flat_tree = STRtree(flat_pts)
acc = {}
for f in json.load(open(ACC))['features']:
    if f['geometry']:
        x, y = f['geometry']['coordinates'][:2]
        acc.setdefault((f['properties'].get('Label') or '').strip(), []).append((y, x))

extra_nodes = {}   # synthetic id -> (lat, lon)
extra_edges = []   # (a, b, len, mode)
buildings = []
def nearest_nodes(pt, k, maxd):
    idx = tree.query(pt.buffer(maxd))
    c = sorted(((node_pts[i].distance(pt), node_ids[i]) for i in idx))
    return c[:k]
for f in bfeat:
    p = f['properties']; code = (p.get('Facility_ID') or '').strip(); name = (p.get('Name_Long') or p.get('Name') or '').strip()
    if not code or not name: continue
    g = shape(f['geometry'])
    c = g.representative_point()
    if not (S < c.y < N and W < c.x < E): continue
    gm = shape({'type': f['geometry']['type'], 'coordinates': f['geometry']['coordinates']})
    gm = _t(gm, lambda a: np.c_[(a[:, 0] - LON0) * KX, (a[:, 1] - LAT0) * KY])
    hub = 'b:' + code
    hub_ll = (c.y, c.x)
    extra_nodes[hub] = hub_ll
    doors = []
    for nid, ll in entr.items():   # OSM entrance nodes on the outline that are on the network
        if nid in walk_nodes and gm.buffer(4).contains(Point(m(*ll))): doors.append(nid)
    for ll in acc.get(code, []):    # accessible entrances: snap to the nearest step-free path
        pt = Point(m(*ll)); near = sorted((flat_pts[i].distance(pt), flat_ids[i]) for i in flat_tree.query(pt.buffer(30)))[:1]
        if near:
            did = 'a:%s:%d' % (code, len(extra_nodes)); extra_nodes[did] = ll
            extra_edges.append((did, near[0][1], max(near[0][0], 0.5), 'out'))
            doors.append(did); door_acc[did] = 1   # listed as accessible on the campus map
    real = len(doors)               # doors that are actually mapped
    real_doors = set(doors)
    if not doors:                   # fall back to the closest network points around the outline
        cands = sorted(((node_pts[i].distance(gm), node_ids[i]) for i in tree.query(gm.buffer(35))))
        picked = []
        for dd, nid in cands:
            if all(dist(pos[nid], pos[q]) > 20 for q in picked): picked.append(nid)
            if len(picked) == 3: break
        doors = picked
    if not doors: continue
    # no door reaches the step-free network: add step-free-only attachments to the nearest step-free paths (flag 2)
    def reaches_flat(dn):
        if dn in flat_nodes: return True
        return any((a2 == dn and b2 in flat_nodes) or (b2 == dn and a2 in flat_nodes) for a2, b2, *_ in extra_edges)
    if not any(reaches_flat(dn) for dn in doors):
        picked = []
        for dd, n in sorted((flat_pts[i].distance(gm), flat_ids[i]) for i in flat_tree.query(gm.buffer(35))):
            if all(dist(pos[n], pos[q]) > 20 for q in picked): picked.append(n)
            if len(picked) == 2: break
        for n in picked: extra_edges.append((hub, n, max(dist(hub_ll, pos[n]), 1.0), 'in', 2))
        if picked: print('step-free fallback', code, len(picked))
    for dn in doors:
        ll = extra_nodes.get(dn) or pos[dn]
        extra_edges.append((hub, dn, max(dist(hub_ll, ll), 1.0), 'in', door_acc.get(dn, 0) if dn in real_doors else 0))
    outline = list(g.geoms)[0] if g.geom_type == 'MultiPolygon' else g
    buildings.append(dict(code=code, name=name, hub=hub, doors=real, ll=[R6(hub_ll[0]), R6(hub_ll[1])],
                          outline=[[R6(y), R6(x)] for x, y in outline.exterior.coords]))
print('buildings attached', len(buildings))

places = []
for f in json.load(open(TRANSIT))['features']:
    x, y = f['geometry']['coordinates'][:2]
    near = nearest_nodes(Point(m(y, x)), 2, 60)
    if not near: continue
    pid = 'p:' + f['properties']['Label'].strip()
    extra_nodes[pid] = (y, x)
    for dd, nid in near: extra_edges.append((pid, nid, max(dd, 1.0), 'out'))
    places.append(dict(code=pid[2:].replace(' ', '').replace('.', ''), name=f['properties']['Name'].strip(), kind='station', hub=pid, ll=[R6(y), R6(x)]))

# ---- curated places (tools/places.json): dining inside buildings, open spaces and landmarks ----
from shapely.ops import polygonize, unary_union
def osm_shape(ref):
    els = json.load(open('%s/%s.json' % (PLDIR, ref.replace('/', '-'))))['elements']
    nd = {e['id']: (e['lon'], e['lat']) for e in els if e['type'] == 'node'}
    ways = {e['id']: [nd[n] for n in e['nodes']] for e in els if e['type'] == 'way'}
    rel = [e for e in els if e['type'] == 'relation']
    lines = [ways[m['ref']] for m in rel[0]['members'] if m['type'] == 'way' and m['role'] == 'outer'] if rel else list(ways.values())
    from shapely.geometry import LineString
    return unary_union(list(polygonize([LineString(l) for l in lines])))
hubs = {b['code']: b['hub'] for b in buildings}
for q in json.load(open(PLACES)):
    pid = 'p:' + q['code']
    if q['kind'] == 'dining':   # an alias for the building it is in
        if q['building'] not in hubs: print('skip', q['code'], 'no building', q['building']); continue
        places.append(dict(code=q['code'], name=q['name'], kind='dining', about=q.get('about', ''), building=q['building'], where=q.get('in', ''), hub=hubs[q['building']], ll=q['ll']))
        continue
    refs = q['osm'] if isinstance(q['osm'], list) else [q['osm']]
    g = unary_union([osm_shape(r) for r in refs])
    if len(refs) > 1: g = g.convex_hull   # several lawns with paths between them: one outline around all of them
    gm = _t(g, lambda a: np.c_[(a[:, 0] - LON0) * KX, (a[:, 1] - LAT0) * KY])
    c = g.representative_point(); cm = Point(m(c.y, c.x))
    doors = [n for n, ll in entr.items() if n in walk_nodes and gm.buffer(4).contains(Point(m(*ll)))] if q['kind'] == 'landmark' else []
    if not doors:   # network points on or inside the outline, spread out, nearest the middle first
        cands = sorted((node_pts[i].distance(cm), node_ids[i]) for i in tree.query(gm.buffer(8)) if node_pts[i].within(gm.buffer(8)))
        if not cands: cands = sorted((node_pts[i].distance(gm), node_ids[i]) for i in tree.query(gm.buffer(40)))
        for dd, n in cands:
            if all(dist(pos[n], pos[o]) > 40 for o in doors): doors.append(n)
            if len(doors) == 4: break
    if not doors: print('skip', q['code'], 'not near the network'); continue
    extra_nodes[pid] = (c.y, c.x)
    for n in doors: extra_edges.append((pid, n, max(dist((c.y, c.x), pos[n]), 1.0), 'in' if q['kind'] == 'landmark' else 'out', door_acc.get(n, 0) if q['kind'] == 'landmark' else 0))
    poly = max(g.geoms, key=lambda x: x.area) if g.geom_type == 'MultiPolygon' else g
    poly = poly.simplify(0.00001)
    places.append(dict(code=q['code'], name=q['name'], kind=q['kind'], hub=pid, ll=[R6(c.y), R6(c.x)],
                       outline=[[R6(y), R6(x)] for x, y in poly.exterior.coords]))
    print('place', q['code'], len(doors), 'attachments')

# ---- compress degree-2 chains (keep junctions, attachment points and closure boundaries) ----
deg = {}
for a, b, *_ in segs:
    deg[a] = deg.get(a, 0) + 1; deg[b] = deg.get(b, 0) + 1
keep = {n for n, k in deg.items() if k != 2}
keep |= {x[1] for x in extra_edges if not str(x[1]).startswith(('b:', 'a:', 'p:'))}
keep |= {x[0] for x in extra_edges if not str(x[0]).startswith(('b:', 'a:', 'p:'))}
# chains only merge segments that route the same way; one-way segments only within their own way
def ckey(sg):
    wid = sg[4]; bk = wbike[wid]
    return (sg[3], sg[5], sg[6], wacc[wid], wwalk[wid], bk, wid if bk and bk[1] else 0)
nbr = {}
for i, (a, b, L, f, wid, cl, nm) in enumerate(segs):
    nbr.setdefault(a, []).append((b, i)); nbr.setdefault(b, []).append((a, i))
for n, lst in nbr.items():   # a chain must not merge segments with different cost, closure, street name or step-free flag
    if n not in keep and len({ckey(segs[i]) for _, i in lst}) > 1: keep.add(n)
used = set(); chains = []
for start in keep:
    for nxt, i in nbr.get(start, []):
        if i in used: continue
        path = [start]; L = 0.0; f = segs[i][3]; cl = segs[i][5]; nm = segs[i][6]; wid = segs[i][4]; ac = wacc[wid]; cur, ci = start, i
        bk = wbike[wid]; bf, ow = bk if bk else (0, 0)
        if ow and segs[i][0] != start: ow = -ow   # make the one-way direction relative to this chain
        while True:
            used.add(ci); a, b, l, *_ = segs[ci]; other = b if a == cur else a
            path.append(other); L += l; cur = other
            if cur in keep: break
            nx_ = [(o, j) for o, j in nbr[cur] if j not in used]
            if not nx_: break
            ci = nx_[0][1]
        chains.append((path, L, f, cl, nm, ac, bf, ow, wwalk[wid]))

ids = {}
nodes = []
def nid(k, ll):
    if k not in ids: ids[k] = len(nodes); nodes.append([R6(ll[0]), R6(ll[1])])
    return ids[k]
edges, names = [], ['']
def name_id(nm):
    if nm not in names: names.append(nm)
    return names.index(nm)
for path, L, f, cl, nm, ac, bf, ow, wk in chains:
    a = nid(path[0], pos[path[0]]); b = nid(path[-1], pos[path[-1]])
    geom = [v for q in path[1:-1] for v in (R6(pos[q][0]), R6(pos[q][1]))]
    # [a, b, length, walk factor, mode, geometry, closure, name, step-free, bike factor (0 = no bikes), bike oneway, walkable]
    edges.append([a, b, round(L, 1), f, 'out', geom, cl or '', name_id(nm), ac, bf, ow, 1 if wk else 0])
for a, b, L, mode, *ac in extra_edges:   # ac: door step-free flag (1 accessible, -1 not, 0 unknown)
    la = extra_nodes.get(a) or pos[a]; lb = extra_nodes.get(b) or pos[b]
    edges.append([nid(a, la), nid(b, lb), round(L, 1), 1.0, mode, [], '', 0, ac[0] if ac else 0, 1.0, 0, 1])
for x in buildings + places: x['hub'] = ids[x['hub']] if isinstance(x['hub'], str) else x['hub']
print('graph nodes', len(nodes), 'edges', len(edges), 'closed edges', sum(1 for e in edges if e[6]))
print('street names', len(names), 'named edges', sum(1 for e in edges if e[7]))
print('bike edges', sum(1 for e in edges if e[9] and e[4] == 'out'), 'one-way for bikes', sum(1 for e in edges if e[10]), 'bike-only', sum(1 for e in edges if not e[11]))
print('step edges', sum(1 for e in edges if e[8] == -1 and e[4] == 'out'), 'accessible doors', sum(1 for e in edges if e[4] == 'in' and e[8] == 1),
      'non-accessible doors', sum(1 for e in edges if e[4] == 'in' and e[8] == -1))
out = dict(nodes=nodes, edges=edges, names=names, buildings=sorted(buildings, key=lambda x: x['name']), places=places,
           closures=[{k: c[k] for k in ('id', 'label', 'detail', 'source', 'station') if k in c} for c in closures])
open(OUT, 'w').write('// Generated by tools/walknet.py from OpenStreetMap + Northeastern campus map data. Do not edit by hand.\nwindow.WALK = ' + json.dumps(out, separators=(',', ':')) + ';\n')
print('wrote', OUT, len(open(OUT).read()) // 1024, 'KB')
