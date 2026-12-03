{
const T = window.TUNNELS, W = window.WALK, AM = window.AMENITIES || [];
const SPEED = 1.3;          // m/s walking pace
const BIKE = 4.5;           // m/s riding pace (about 10 mph, with stops)
const STAIR_S = 12;         // seconds to get between street level and a tunnel
const PREFER = 3;           // with "prefer tunnels", each outdoor meter costs this much
const PREFER_CUT = 1.6;     // with cut-through set to "prefer", each outdoor meter costs this much
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const tun = Object.fromEntries(T.buildings.map((b) => [b.code, b]));
// every destination: 'b:CODE' for buildings, 'p:CODE' for stations, dining, open spaces and landmarks
const places = {};
const shut = Object.fromEntries(W.closures.filter((c) => c.station).map((c) => ['p:' + c.station, c]));   // closed stations
const KINDWORDS = { station: 'station t mbta train subway', dining: 'dining hall food eat lunch dinner breakfast meal', outdoor: 'outdoor park field quad green space outside', landmark: 'landmark' };
for (const b of W.buildings) {
  const key = 'b:' + b.code, t = tun[b.code];
  places[key] = { ...b, key, kind: 'building', short: t?.short || b.name, tunnel: !!t };
}
for (const p of W.places) {
  const key = 'p:' + p.code;
  places[key] = { ...p, key, short: p.kind === 'station' ? p.name.replace(' Station', '') + (shut[key] ? ' (T, closed)' : ' (T)') : p.name, station: p.kind === 'station', alias: p.kind === 'dining' };
}
for (const p of Object.values(places)) {
  const inB = p.building ? places['b:' + p.building] : null;
  p.where = p.where || (inB ? inB.short : '');
  p.search = ' ' + norm([p.short, p.name, p.code, p.where, p.tunnel ? 'tunnel' : '', KINDWORDS[p.kind] || 'building hall'].join(' ')) + ' ';
}

// ---------- map + basemap ----------
const map = L.map('map', { zoomSnap: 0.25, maxZoom: 21, minZoom: 14 });
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxNativeZoom: 19, maxZoom: 21,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · tunnel art: Northeastern News (2018) · buildings &amp; amenities: Northeastern PREF',
}).addTo(map);
const ob = L.latLngBounds(T.overlay.bounds);
map.fitBounds(ob, { padding: [10, 10] });
map.setMaxBounds(L.latLngBounds(W.nodes).pad(0.3));
// layers + key live in a collapsible control in the map's top-right corner
const MapCtl = L.Control.extend({ onAdd() { const el = $('mapctl'); L.DomEvent.disableClickPropagation(el); L.DomEvent.disableScrollPropagation(el); return el; } });
new MapCtl({ position: 'topright' }).addTo(map);
map.on('click', () => { $('mapctl').open = false; });
// the map changes size with the layout (phones shrink it while typing): keep Leaflet in step
if (window.ResizeObserver) new ResizeObserver(() => map.invalidateSize()).observe(map.getContainer());

// ---------- georeferenced tunnel art (original SVG, affine-warped) ----------
const NS = 'http://www.w3.org/2000/svg';
const svg = document.createElementNS(NS, 'svg');
svg.setAttribute('viewBox', T.overlay.viewBox.join(' '));
svg.setAttribute('preserveAspectRatio', 'none');
const st = document.createElementNS(NS, 'style');
st.textContent = T.overlay.style;
svg.appendChild(st);
const art = new DOMParser().parseFromString(
  `<svg xmlns="${NS}"><g class="tun-art" transform="matrix(${T.overlay.matrix.join(' ')})">${T.overlay.body}</g></svg>`,
  'image/svg+xml').documentElement.firstElementChild;
svg.appendChild(document.importNode(art, true));
const artLayer = L.svgOverlay(svg, ob, { interactive: false });
const showArt = store.get('wayfinder-art') === '1';   // tunnel art is off until switched on
if (showArt) artLayer.addTo(map);

// ---------- places on the map ----------
const fpBase = { color: '#9aa0a6', weight: 1, opacity: 0.35, fillColor: '#c8102e', fillOpacity: 0 };
const fpOn = { color: '#ffffff', weight: 1.5, opacity: 0.95, fillOpacity: 0.2 };
const fp = {}, marks = {};
for (const p of W.places) {   // open spaces + landmarks: outline only
  if (!p.outline) continue;
  const key = 'p:' + p.code;
  const base = p.kind === 'outdoor' ? { color: '#3fae5a', weight: 1, opacity: 0.6, fillColor: '#3fae5a', fillOpacity: 0.08 } : { ...fpBase };
  fp[key] = L.polygon(p.outline, base).addTo(map).bindTooltip(esc(p.name), { sticky: true, className: 'tun-tip' }).on('click', () => select(key, false));
  fp[key].base = base;
}
for (const b of W.buildings) {
  const key = 'b:' + b.code;
  fp[key] = L.polygon(b.outline, fpBase).addTo(map)
    .bindTooltip(esc(places[key].short), { sticky: true, className: 'tun-tip' })
    .on('click', () => select(key, false));
  fp[key].base = fpBase;
}
// name labels, only where the OpenStreetMap tiles don't already show one (data/labels.js):
// open spaces and landmarks from zoom 16, buildings from zoom 18
const NEEDS_LABEL = new Set(window.LABELS || []);
const tag = (ll, text, cls) => L.marker(ll, { icon: L.divIcon({ className: 'plabel ' + cls, html: `<span>${esc(text)}</span>`, iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(map);
for (const p of W.places) if (p.outline && NEEDS_LABEL.has('p:' + p.code)) tag(p.ll, p.name, p.kind === 'outdoor' ? 'pl-green' : 'pl-land');
for (const b of W.buildings) if (NEEDS_LABEL.has('b:' + b.code)) tag(fp['b:' + b.code].getCenter(), places['b:' + b.code].short, 'pl-bld');
const FORK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6 2h1.5v6H9V2h1.5v6H12V2h1.5v7a3 3 0 0 1-2.5 3v10H8.5V12A3 3 0 0 1 6 9zm11.5 0C19.4 2 20 5 20 8v5h-2v9h-2.5V2z"/></svg>';
for (const p of W.places) {
  const key = 'p:' + p.code;
  if (p.kind === 'station') marks[key] = L.marker(p.ll, { icon: L.divIcon({ className: 'tmark' + (shut[key] ? ' shut' : ''), html: '<span>T</span>', iconSize: [24, 24] }), title: p.name });
  else if (p.kind === 'dining') marks[key] = L.marker(p.ll, { icon: L.divIcon({ className: 'dmark', html: `<span>${FORK}</span>`, iconSize: [24, 24] }), title: p.name });
  else continue;
  marks[key].bindTooltip(shut[key] ? `<b>${esc(shut[key].label)}</b><br>${esc(shut[key].detail)}` : esc(p.name), { direction: 'top', offset: [0, -12], className: shut[key] ? 'tun-tip wide' : 'tun-tip' }).on('click', () => select(key, true)).addTo(map);
}

// ---------- campus amenities (Northeastern campus map), one marker per kind per building ----------
const KIND = {
  water: { label: 'Bottle filling station', color: '#2f9bff', glyph: 'W', on: true },
  restroom: { label: 'All-gender restroom', color: '#9b5cff', glyph: 'R', on: true },
  lactation: { label: 'Lactation room', color: '#ff7ab8', glyph: 'L', on: true },
  study: { label: 'Study space', color: '#e8a400', glyph: 'S', on: true },
  phone: { label: 'Emergency blue-light phone', color: '#1a4fff', glyph: '☎', on: true },
  bluebikes: { label: 'Bluebikes station', color: '#0f9d58', glyph: 'B', on: false },
  bikerack: { label: 'Bike rack', color: '#6b7280', glyph: 'P', on: false },
  bikerepair: { label: 'Bike repair station', color: '#0f9d58', glyph: '⚙', on: false },
};
let layerPrefs = {};
try { layerPrefs = JSON.parse(store.get('wayfinder-layers') || '{}') || {}; } catch {}
const amLayers = {}, groups = {};
for (const a of AM) {
  const g = a.code ? a.k + '|' + a.code : a.k + '|' + a.ll.join(',');
  (groups[g] ||= []).push(a);
}
for (const [g, items] of Object.entries(groups)) {
  const k = items[0].k, kd = KIND[k];
  if (!kd) continue;
  const ll = [items.reduce((s, a) => s + a.ll[0], 0) / items.length, items.reduce((s, a) => s + a.ll[1], 0) / items.length];
  const title = items[0].code ? places['b:' + items[0].code]?.short || items[0].title : items[0].title;
  const rows = items.map((a) => a.lines.join(' · ')).filter(Boolean).sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
  const more = rows.length > 10 ? `<br>…and ${rows.length - 10} more` : '';
  const html = `<b>${esc(kd.label)}${items.length > 1 ? ' ×' + items.length : ''}</b><br>${esc(title)}${rows.slice(0, 10).map((r) => '<br>' + esc(r)).join('')}${more}`;
  const m = L.marker(ll, { icon: L.divIcon({ className: 'xmark', html: `<span style="background:${kd.color}">${kd.glyph}</span>`, iconSize: [20, 20] }), keyboard: false })
    .bindTooltip(html, { className: 'tun-tip wide', direction: 'top', offset: [0, -10] });
  if (items[0].code && places['b:' + items[0].code]) m.on('click', () => select('b:' + items[0].code, false));
  (amLayers[k] ||= L.layerGroup()).addLayer(m);
}
for (const k in amLayers) if (layerPrefs[k] ?? KIND[k].on) amLayers[k].addTo(map);
// amenity markers shrink when zoomed out and hide when far out, so routes stay readable
const zoomClass = () => { const z = map.getZoom(), c = map.getContainer().classList; c.toggle('am-small', z < 18); c.toggle('am-hide', z < 16); c.toggle('lb-bld-hide', z < 18); };
map.on('zoomend', zoomClass); zoomClass();
L.marker(T.hatch[0], { icon: L.divIcon({ className: 'bmark', html: '', iconSize: [22, 22] }), keyboard: false })
  .bindTooltip('Hatched segment on the source map (door or restricted section)', { className: 'tun-tip' }).addTo(map);

// ---------- one graph: sidewalks + building interiors + tunnels ----------
// node ids: walk nodes 0..n-1, then tunnel nodes
const NW = W.nodes.length;
const tIdx = Object.fromEntries(Object.keys(T.nodes).map((k, i) => [k, NW + i]));
const LL = W.nodes.concat(Object.values(T.nodes));
// acc: step-free flag. 1 = mapped as accessible, -1 = stairs / not accessible, 0 = unknown,
// 2 = stand-in entrance for buildings whose mapped doors are all up or down stairs (step-free and bike routes only)
const edges = []; // {a,b,len,f,mode,geom,closure,name,acc}
// bike: cost factor for riding (0 = bikes not allowed); ow: one-way for bikes (1 = a to b only, -1 = b to a only); walk: 0 for roads only bikes use
for (const [a, b, len, f, mode, geom, closure, n, acc, bike, ow, walk] of W.edges)
  edges.push({ a, b, len, f, mode, geom, closure, name: W.names[n || 0], acc: acc || 0, bike: bike ?? (mode === 'in' ? 1 : 0), ow: ow || 0, walk: walk ?? 1 });
for (const [a, b, len] of T.edges) edges.push({ a: tIdx[a], b: tIdx[b], len, f: 1, mode: 'tun', geom: [], closure: '', acc: 0, bike: 0, ow: 0, walk: 1 });
// street level <-> tunnel: step-free only where the tunnel map shows an elevator or an accessible entrance or exit
const LIFT = new Set(T.buildings.filter((b) => b.amenities.some((a) => /elevator|accessible/i.test(a))).map((b) => b.code));
const ELEV = new Set(T.buildings.filter((b) => b.amenities.includes('Elevator')).map((b) => b.code));
for (const b of T.buildings) {
  const h = places['b:' + b.code].hub, t = tIdx[b.code];
  edges.push({ a: h, b: t, len: L.latLng(LL[h]).distanceTo(LL[t]), f: 1, mode: 'stair', geom: [], closure: '', acc: LIFT.has(b.code) ? 1 : -1, lift: LIFT.has(b.code), elev: ELEV.has(b.code), bike: 0, ow: 0, walk: 1 });
}
const adj = Array.from({ length: LL.length }, () => []);
edges.forEach((e, i) => { adj[e.a].push(i); adj[e.b].push(i); });
// tunnel buildings can always be crossed; other buildings only with "cut through" on and 2+ mapped doors
const isHub = new Uint8Array(LL.length), passHub = new Uint8Array(LL.length), cutHub = new Uint8Array(LL.length);
for (const p of Object.values(places)) {
  isHub[p.hub] = 1;
  if (p.tunnel) passHub[p.hub] = 1;
  if (p.kind === 'building' && (p.tunnel || p.doors >= 2)) cutHub[p.hub] = 1;
}
const closedEdges = edges.filter((e) => e.closure);
// step-free routing: no stairs, and where a building has a mapped accessible entrance, only use those
const hasAccDoor = new Uint8Array(LL.length);
for (const e of edges) if (e.mode === 'in' && e.acc === 1) hasAccDoor[isHub[e.a] ? e.a : e.b] = 1;
const noStepFree = edges.map((e) => e.acc === -1 || (e.mode === 'in' && e.acc === 0 && hasAccDoor[isHub[e.a] ? e.a : e.b] === 1));

// cost in walking-meters (bike mode: in riding-meters, with the walk to the door scaled to match)
function cost(e, outF, bike) {
  // walking the bike (sidewalks, crosswalks, to the door) costs twice its walking time, so routes ride wherever riding is allowed
  if (bike) return e.mode === 'out' && e.bike ? e.len * e.bike : e.len * BIKE / SPEED * (e.mode === 'out' ? 2 : 1);
  const base = e.len * e.f + (e.mode === 'stair' ? STAIR_S * SPEED : 0);
  return e.mode === 'out' ? base * outF : base;
}
const noPass = new Uint8Array(LL.length);
// Dijkstra with a binary heap. Building interiors can only be crossed at tunnel buildings
// (or where the trip starts or ends) unless "cut through" is on ('yes' or 'prefer'). `pen` scales edge costs (for alternatives).
function route(src, dst, { prefer = false, cut = '', access = false, bike = false, ignoreClosures = false, pen = null } = {}) {
  const pass = bike ? noPass : cut ? cutHub : passHub;   // bikes never go through buildings
  const outF = prefer ? PREFER : cut === 'prefer' ? PREFER_CUT : 1;
  const dist = new Float64Array(LL.length).fill(Infinity), via = new Int32Array(LL.length).fill(-1);
  const heap = [[0, src]];
  dist[src] = 0;
  const push = (x) => { heap.push(x); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let s = i; if (l < heap.length && heap[l][0] < heap[s][0]) s = l; if (r < heap.length && heap[r][0] < heap[s][0]) s = r; if (s === i) break; [heap[s], heap[i]] = [heap[i], heap[s]]; i = s; } } return top; };
  while (heap.length) {
    const [d, u] = pop();
    if (d > dist[u]) continue;
    if (u === dst) break;
    if (isHub[u] && u !== src && !pass[u]) continue;
    for (const i of adj[u]) {
      const e = edges[i];
      if (e.closure && !ignoreClosures) continue;
      if (bike) {
        if (e.mode === 'out' && !e.bike) { if (!e.walk || e.acc === -1) continue; }   // push the bike on foot paths, never up stairs
        else if (!e.bike || (e.ow === 1 && u !== e.a) || (e.ow === -1 && u !== e.b)) continue;
      } else if (!e.walk || (access && noStepFree[i])) continue;
      const v = e.a === u ? e.b : e.a, nd = d + cost(e, outF, bike) * (pen ? pen[i] : 1);
      if (nd < dist[v]) { dist[v] = nd; via[v] = i; push([nd, v]); }
    }
  }
  if (!isFinite(dist[dst])) return null;
  const steps = [];
  for (let v = dst; v !== src;) { const i = via[v], e = edges[i]; const u = e.a === v ? e.b : e.a; steps.unshift({ e, i, from: u, to: v }); v = u; }
  let meters = 0, outM = 0, tunM = 0, stairs = 0, closed = false;
  for (const { e } of steps) {
    meters += e.len;
    if (e.mode === 'out') outM += e.len; else if (e.mode === 'tun') tunM += e.len;
    if (e.mode === 'stair') stairs++;
    if (e.closure) closed = true;
  }
  // buildings whose entrance on this route isn't mapped as accessible
  const unsure = [...new Set(steps.filter((s) => s.e.mode === 'in' && s.e.acc !== 1).map((s) => hubName[isHub[s.e.a] ? s.e.a : s.e.b]).filter(Boolean))];
  const secs = bike ? steps.reduce((t, { e }) => t + e.len / (e.mode === 'out' && e.bike ? BIKE : SPEED), 0) + 30   // + locking up
    : steps.reduce((t, { e }) => t + e.len * e.f, 0) / SPEED + stairs * STAIR_S;   // busy roads and steps count as slower, as in cost()
  return { steps, meters, outM, tunM, secs, closed, unsure, bike };
}
// share of a's length that also lies on b
function overlap(a, b) {
  const s = new Set(b.steps.map((x) => x.i));
  let m = 0;
  for (const x of a.steps) if (s.has(x.i)) m += x.e.len;
  return m / Math.max(a.meters, 1);
}
// the chosen route plus up to two clearly different ones: the other "prefer tunnels" setting,
// then routes found by making already-used edges more expensive
function alternatives(src, dst, opts) {
  const best = route(src, dst, opts);
  if (!best) return [];
  const rs = [best];
  const distinct = (r) => r && rs.every((x) => overlap(r, x) < 0.75 && overlap(x, r) < 0.75);
  const ok = (r) => r.secs <= best.secs * 1.5 + 60 && !r.closed;
  const other = opts.bike ? null : route(src, dst, { ...opts, prefer: !opts.prefer });
  if (distinct(other) && (opts.prefer ? other.secs < best.secs : other.tunM > best.tunM + 30) && ok(other)) rs.push(other);
  const pen = new Float64Array(edges.length).fill(1);
  let last = best;
  for (let k = 0; k < 8 && rs.length < 3; k++) {
    for (const s of last.steps) pen[s.i] *= 1.5;
    const r = route(src, dst, { ...opts, pen });
    if (!r) break;
    last = r;
    if (r.secs > best.secs * 1.5 + 60) break;
    if (distinct(r) && ok(r)) rs.push(r);
  }
  return rs;
}
function coords({ e, from }) {
  const pts = [];
  for (let i = 0; i < e.geom.length; i += 2) pts.push([e.geom[i], e.geom[i + 1]]);
  const line = [LL[e.a], ...pts, LL[e.b]];
  return from === e.a ? line : line.reverse();
}
const hubName = Object.fromEntries(Object.values(places).filter((p) => !p.alias).map((p) => [p.hub, p.short]));
const tunName = Object.fromEntries(T.buildings.map((b) => [tIdx[b.code], b.short]));

// legs: consecutive steps of the same kind (outside / tunnel / inside a building)
// outdoor staircases (OSM highway=steps: the only ways with walking factor 1.25)
const isSteps = (e) => e.mode === 'out' && e.acc === -1 && e.f === 1.25;
// how a route gets between street level and the tunnel at a building: [line kind, words]
function levelHow(e) {
  if (cur?.access) return e.elev ? ['lift', 'the elevator'] : ['lift', 'the step-free entrance'];
  if (e.elev) return ['both', 'the stairs or elevator'];
  return e.lift ? ['both', 'the stairs or step-free entrance'] : ['stairs', 'the stairs'];
}
function levelChanges(r) {   // every change of level on a route, in order, for the map and the step list
  const out = [];
  r.steps.forEach((s, j) => {
    if (s.e.mode === 'stair') {
      const down = !!tunName[s.to], t = down ? s.to : s.from, [kind, how] = levelHow(s.e);
      out.push({ kind, at: LL[t], text: `Take ${how} ${down ? 'down to the tunnel' : 'up from the tunnel'} in ${tunName[t]}`, j });
    } else if (isSteps(s.e) && !(j && isSteps(r.steps[j - 1].e))) {
      let k = j; while (k + 1 < r.steps.length && isSteps(r.steps[k + 1].e)) k++;
      const pts = r.steps.slice(j, k + 1).flatMap(coords), near = r.steps.slice(Math.max(0, j - 2), k + 3).map((x) => x.e.name).find(Boolean);
      out.push({ kind: 'stairs', at: pts[Math.floor(pts.length / 2)], text: `Take the stairs${near ? ' by ' + near : ''}`, j });
    }
  });
  return out;
}
function legs(r) {
  const out = [];
  for (const s of r.steps) {
    // bike mode: short walks across crosswalks count as part of the ride
    const kind = s.e.mode === 'out' ? (r.bike && !s.e.bike && s.e.len >= 25 ? 'push' : isSteps(s.e) ? 'stairs' : 'out') : s.e.mode === 'tun' ? 'tun' : 'in';
    const last = out[out.length - 1];
    if (last && last.kind === kind) { last.steps.push(s); last.m += s.e.len; } else out.push({ kind, steps: [s], m: s.e.len });
  }
  if (!r.bike) return out;
  // fold rides under 20 m that touch a walk-your-bike stretch into it
  const merged = [];
  out.forEach((l, i) => {
    if (l.kind === 'out' && l.m < 20 && (out[i - 1]?.kind === 'push' || out[i + 1]?.kind === 'push')) l = { ...l, kind: 'push' };
    const last = merged[merged.length - 1];
    if (last && last.kind === l.kind) { last.steps.push(...l.steps); last.m += l.m; } else merged.push({ ...l, steps: [...l.steps] });
  });
  return merged;
}
function legHubs(leg) {
  const seen = [];
  for (const s of leg.steps) for (const n of [s.from, s.to]) if (hubName[n] && !seen.includes(hubName[n])) seen.push(hubName[n]);
  return seen;
}
const legHub = (leg) => legHubs(leg)[0] || null;
const dur = (sec) => (sec < 60 ? `${Math.max(10, Math.round(sec / 10) * 10)} s` : `${Math.round(sec / 60)} min`);
const and = (xs) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
// named streets and paths along some steps, longest first, keeping those with at least `min` meters
function streets(steps, min = 25) {
  const m = new Map();
  for (const s of steps) if (s.e.name) m.set(s.e.name, (m.get(s.e.name) || 0) + s.e.len);
  return [...m].filter(([, v]) => v >= min).sort((a, b) => b[1] - a[1]).map(([k]) => k);
}
const label = (k) => (k === 'here' ? 'Your location' : places[k]?.short || '');
function directions(r, fromKey, toKey) {
  const L_ = legs(r), lines = [];
  L_.forEach((leg, i) => {
    const next = L_[i + 1], m = Math.round(leg.m);
    if (leg.kind === 'out') {
      const nx = next?.kind === 'stairs' ? L_[i + 2] : next, to = nx ? legHub(nx) : next ? null : label(toKey);
      const along = streets(leg.steps).slice(0, 3);
      const ordered = leg.steps.map((s) => s.e.name).filter((n, j, a) => along.includes(n) && a.indexOf(n) === j);
      lines.push(['out', `${r.bike ? 'Ride' : 'Walk'} ${m} m${r.bike ? '' : ' outside'}${ordered.length ? ' along ' + and(ordered) : ''}${to ? ' to ' + to : ''}${to && next?.kind === 'stairs' && nx?.kind === 'in' && !levelChanges({ steps: nx.steps }).length ? ', then take the stairs' : ''}`]);
    } else if (leg.kind === 'push') {
      const to = next ? legHub(next) : label(toKey);
      const along = streets(leg.steps, 15).slice(0, 2);
      lines.push(['push', `Walk your bike ${m} m${along.length ? ' along ' + and(along) : ''}${to ? ' to ' + to : ''}`]);
    } else if (leg.kind === 'stairs') {
      const lc = levelChanges({ steps: leg.steps })[0], to = next ? legHub(next) : label(toKey);
      // steps up to a door that the next line already sends you through: the map marker shows them
      if (next?.kind === 'in' && i > 0 && legHub(next)) return;
      lines.push(['stairs', lc && lc.text !== 'Take the stairs' ? lc.text : `Take the stairs${to ? ' toward ' + to : ''}`]);
    } else if (leg.kind === 'tun') {
      const end = leg.steps[leg.steps.length - 1].to;
      lines.push(['tun', `Take the tunnel ${m} m to ${tunName[end] || 'the next building'}`]);
    } else {
      const hs = legHubs(leg), h = hs[0];
      const down = leg.steps.some((s) => s.e.mode === 'stair' && tunName[s.to]);
      const up = leg.steps.some((s) => s.e.mode === 'stair' && tunName[s.from]);
      const dest = label(toKey);
      const lv = levelChanges({ steps: leg.steps }).map((x) => [x.kind, x.text]);
      if (i === 0) { lines.push(['in', down ? `Start in ${label(fromKey) || h}` : `Leave ${label(fromKey) || h}`]); lines.push(...lv); }
      else if (i === L_.length - 1) {
        lines.push(...lv);
        const via = hs.filter((x) => x !== dest && x !== places[toKey]?.where);
        if (up && via.length) lines.push(['in', `Walk through ${and(via)} to ${dest}`]);
        else if (!lines.length || !lines[lines.length - 1][1].includes(dest)) lines.push(['in', `Arrive at ${dest}`]);
      } else if (lv.length) { lines.push(...lv); if (up && !down) lines.push(['in', `Head outside from ${h}`]); }
      else lines.push(['in', `Go through ${and(hs)}`]);
    }
  });
  return lines;
}
// what sets an alternative apart from the main route, in a few words
function describe(r, base) {
  if (r.tunM > base.tunM + 30) return 'more tunnel';
  if (r.outM < base.outM - 30) return 'less outside';
  if (r.tunM < base.tunM - 30) return 'less tunnel';
  const mine = new Set(), theirs = new Set();
  for (const s of base.steps) if (hubName[s.to]) theirs.add(hubName[s.to]);
  for (const s of r.steps) if (hubName[s.to] && !theirs.has(hubName[s.to]) && s.to !== r.steps[r.steps.length - 1].to) mine.add(hubName[s.to]);
  if (mine.size) return 'through ' + and([...mine].slice(0, 2));
  const used = new Set(base.steps.map((s) => s.e.name));
  const own = streets(r.steps.filter((s) => !used.has(s.e.name)), 15);
  if (own.length) return 'via ' + own[0];
  // unnamed paths: name the building the longest new stretch passes
  const fresh = r.steps.filter((s) => s.e.mode === 'out' && !base.steps.some((b) => b.i === s.i)).sort((a, b) => b.e.len - a.e.len)[0];
  if (fresh) {
    const ends = new Set([r.steps[0].from, r.steps[r.steps.length - 1].to]);
    const pts = coords(fresh).map((q) => L.latLng(q));
    let nb = null, nd = 40;
    for (const p of Object.values(places)) {
      if (p.kind !== 'building' || ends.has(p.hub)) continue;
      const d = Math.min(...p.outline.filter((_, j) => j % 2 === 0).flatMap((o) => pts.map((q) => q.distanceTo(o))));
      if (d < nd) { nd = d; nb = p; }
    }
    if (nb) return 'past ' + nb.short;
  }
  return 'other way';
}

// ---------- drawing ----------
const closureLayer = L.layerGroup(closedEdges.map((e) => {
  const c = W.closures.find((x) => x.id === e.closure);
  return L.polyline(coords({ e, from: e.a }), { color: '#ff3b30', weight: 7, opacity: 0.95, dashArray: '2 8', lineCap: 'butt' })
    .bindTooltip(`<b>${esc(c.label)}</b><br>${esc(c.detail)}`, { className: 'tun-tip wide', sticky: true });
})).addTo(map);
for (const c of W.closures) {
  const e = closedEdges.find((x) => x.closure === c.id);
  if (e) L.marker(LL[e.b], { icon: L.divIcon({ className: 'cmark', html: '<span>!</span>', iconSize: [22, 22] }), keyboard: false })
    .bindTooltip(`<b>${esc(c.label)}</b><br>${esc(c.detail)}`, { className: 'tun-tip wide' }).addTo(closureLayer);
}

let routeLayer = null, hereNode = null, cur = null;
const STYLE = {
  out: [{ color: '#000', weight: 8, opacity: 0.5 }, { color: '#4dabff', weight: 5 }],
  tun: [{ color: '#000', weight: 9, opacity: 0.55 }, { color: '#ffd100', weight: 6 }, { color: '#000', weight: 3, opacity: 0.8, className: 'route-line' }],
  in: [{ color: '#fff', weight: 3, opacity: 0.85, dashArray: '1 6' }],
  push: [{ color: '#000', weight: 8, opacity: 0.5 }, { color: '#4dabff', weight: 5, dashArray: '6 8' }],
  stairs: [{ color: '#000', weight: 8, opacity: 0.5 }, { color: '#4dabff', weight: 5 }],
};
const STAIRS_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 20v-3h4v-4h4V9h4V5h6v3h-3v4h-4v4h-4v4z"/></svg>';
const LIFT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm4.5 4L6 11.5h7zm5 10 3.5-4.5h-7z"/></svg>';
const LVICON = { stairs: STAIRS_SVG, lift: LIFT_SVG, both: STAIRS_SVG + LIFT_SVG };
const ALT = [{ color: '#000', weight: 9, opacity: 0.35 }, { color: '#9aa3ad', weight: 6, opacity: 0.9 }];
// points along steps; where a route passes through a building, go door to door instead of via the building's middle
function stepPts(steps, first, last) {
  const pts = [];
  steps.forEach((s, i) => {
    const c = coords(s);
    pts.push(...(i ? c.slice(1) : c));
    if (isHub[s.to] && s.to !== last && i < steps.length - 1) pts.pop();
  });
  if (isHub[steps[0].from] && steps[0].from !== first && pts.length > 2) pts.shift();
  return pts;
}
const routePts = (r) => stepPts(r.steps, r.steps[0].from, r.steps[r.steps.length - 1].to);
const ALT_TUN = [{ color: '#000', weight: 9, opacity: 0.35 }, { color: '#9aa3ad', weight: 6, opacity: 0.9 }, { color: '#000', weight: 2, opacity: 0.75, dashArray: '4 6' }];
const ALT_IN = [{ color: '#9aa3ad', weight: 3, opacity: 0.9, dashArray: '1 6' }];
// where to put a route's time label: the point farthest from the other routes
function tagPoint(pts, others) {
  if (!others.length) return pts[Math.floor(pts.length / 2)];
  const sample = others.flat().filter((_, i, a) => a.length < 400 || i % Math.ceil(a.length / 400) === 0).map((p) => L.latLng(p));
  let best = pts[Math.floor(pts.length / 2)], bd = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const q = L.latLng(pts[i]);
    let d = Infinity;
    for (const o of sample) { d = Math.min(d, q.distanceTo(o)); if (d < bd) break; }
    if (d > bd) { bd = d; best = pts[i]; }
  }
  return best;
}
const diff = (d) => (Math.abs(d) < 10 ? 'same time' : `${d > 0 ? '+' : '−'}${dur(Math.abs(d))}`);
function draw(fit) {
  if (routeLayer) routeLayer.remove();
  routeLayer = L.layerGroup().addTo(map);
  const { routes, sel } = cur, sr = routes[sel];
  const allPts = routes.map(routePts);
  routes.forEach((r, i) => {
    if (i === sel) return;
    const a = r.steps[0].from, z = r.steps[r.steps.length - 1].to;
    for (const leg of legs(r)) {
      const pts = stepPts(leg.steps, a, z);
      if (pts.length < 2) continue;
      for (const o of leg.kind === 'in' ? ALT_IN : leg.kind === 'tun' ? ALT_TUN : ALT) L.polyline(pts, { ...o }).on('click', () => pick(i)).bindTooltip('Use this route', { sticky: true, className: 'tun-tip' }).addTo(routeLayer);
    }
  });
  const sa = sr.steps[0].from, sz = sr.steps[sr.steps.length - 1].to;
  for (const leg of legs(sr)) {
    const pts = stepPts(leg.steps, sa, sz);
    if (pts.length < 2) continue;
    for (const o of STYLE[leg.kind]) L.polyline(pts, { ...o, interactive: false }).addTo(routeLayer);
  }
  for (const lc of levelChanges(sr))
    L.marker(lc.at, { icon: L.divIcon({ className: 'lvmark', html: `<span>${LVICON[lc.kind]}</span>`, iconSize: [28, 28] }), keyboard: false, zIndexOffset: 800 })
      .bindTooltip(esc(lc.text), { direction: 'top', offset: [0, -14], className: 'tun-tip' }).addTo(routeLayer);
  if (routes.length > 1) routes.forEach((r, i) => {
    const at = tagPoint(allPts[i], allPts.filter((_, j) => j !== i));
    const txt = i === sel ? `${Math.max(1, Math.round(r.secs / 60))} min` : diff(r.secs - sr.secs);
    L.marker(at, { icon: L.divIcon({ className: 'rtag' + (i === sel ? ' on' : ''), html: `<span>${esc(txt)}</span>`, iconSize: null }), keyboard: false, zIndexOffset: i === sel ? 1000 : 500, title: i === sel ? 'Selected route' : 'Use this route' })
      .on('click', () => pick(i)).addTo(routeLayer);
  });
  if (fit) map.fitBounds(L.latLngBounds(allPts.flat()), { padding: [50, 50], maxZoom: 19 });
}

function placeNode(key) { return key === 'here' ? hereNode : places[key]?.hub; }
function run() {
  const from = P.from.value, to = P.to.value, out = $('result');
  if (routeLayer) { routeLayer.remove(); routeLayer = null; }
  cur = null;
  for (const k in marks) marks[k].getElement()?.classList.toggle('sel', k === from || k === to);
  for (const k in fp) fp[k].setStyle(k === from || k === to || k === 'b:' + places[from]?.building || k === 'b:' + places[to]?.building ? fpOn : fp[k].base);
  if (!from || !to) { out.innerHTML = '<p class="msg">Choose where you are starting and where you are going.</p>'; setHash(''); return; }
  if (placeNode(from) === placeNode(to)) { out.innerHTML = '<p class="msg">Pick two different places.</p>'; return; }
  const bike = $('m-bike').checked;
  const prefer = !bike && $('prefer').checked;
  const cut = bike ? '' : cutMode();
  const access = !bike && $('access').checked;
  cur = { access };
  const routes = alternatives(placeNode(from), placeNode(to), { prefer, cut, access, bike });
  if (!routes.length) { out.innerHTML = `<p class="msg">${bike ? 'No route on bike-legal paths found between these two.' : access ? 'No step-free route found between these two in the mapped data.' : 'No walking route found between these two.'}</p>`; cur = null; return; }
  const r = routes[0];
  let note = '';
  if (prefer) {
    const fast = route(placeNode(from), placeNode(to), { cut, access });
    if (fast && r.secs - fast.secs >= 30) note += `<p class="note">Staying in the tunnels adds about ${dur(r.secs - fast.secs)} over the quickest route.</p>`;
  } else if (cut === 'prefer') {
    const fast = route(placeNode(from), placeNode(to), { cut: 'yes', access });
    if (fast && r.secs - fast.secs >= 30) note += `<p class="note">Going through buildings adds about ${dur(r.secs - fast.secs)} over the quickest route.</p>`;
  }
  if (access) {
    const any = route(placeNode(from), placeNode(to), { prefer, cut });
    if (any && r.secs - any.secs >= 20) note += `<p class="note">Avoiding stairs adds about ${dur(r.secs - any.secs)}.</p>`;
    if (r.unsure.length) note += `<p class="note">The entrance used at ${esc(and(r.unsure))} isn't mapped as accessible; check before you go.</p>`;
  }
  if (bike) {
    const push = legs(r).filter((l) => l.kind === 'push').reduce((t, l) => t + l.m, 0);
    note += `<p class="note">Rides only on roads and paths where OpenStreetMap allows bikes, following one-way streets${push >= 25 ? `; about ${Math.round(push / 10) * 10} m is walking your bike on sidewalks` : ''}. Times include about 30 s to lock up.</p>`;
  }
  const naive = route(placeNode(from), placeNode(to), { prefer, cut, access, bike, ignoreClosures: true });
  if (naive && naive.closed && r.secs - naive.secs >= 20) {
    const c = W.closures.find((x) => naive.steps.some((s) => s.e.closure === x.id));
    note += `<p class="note warn"><b>${esc(c.label)}.</b> This route goes around it. <a href="${esc(c.source)}">Details</a></p>`;
  }
  for (const k of [from, to]) {
    const c = shut[k];
    if (c) note += `<p class="note warn"><b>${esc(c.label)}.</b> ${esc(c.detail)} <a href="${esc(c.source)}">Details</a></p>`;
  }
  cur = { from, to, routes, sel: 0, note, prefer, cut, access, bike };
  show(true);
  setHash(from === 'here' ? '' : `${from.slice(2)}-${to.slice(2)}`);
}
function pick(i) { if (cur && i !== cur.sel) { cur.sel = i; show(false); } }
function show(fit) {
  const { routes, sel, from, to, note } = cur, r = routes[sel];
  draw(fit);
  const min = Math.max(1, Math.round(r.secs / 60));
  const split = r.bike ? 'on bike-legal paths' : r.outM < 5 ? 'all indoors'
    : r.tunM > 1 ? `${Math.round(r.tunM)} m in tunnels, ${Math.round(r.outM)} m outside`
    : `${Math.round(r.outM)} m outside`;
  const tags = [];   // what sets each route apart from the first
  routes.forEach((x, i) => {
    let t = i === 0 ? (cur.prefer ? 'most indoors' : routes.every((y) => y.secs >= x.secs - 5) ? 'quickest' : 'suggested') : describe(x, routes[0]);
    if (tags.includes(t)) t = 'another way';
    tags.push(t);
  });
  const alts = routes.length < 2 ? '' : `<div class="alts" role="group" aria-label="Routes">${routes.map((x, i) => {
    const what = tags[i];
    const t = i === sel ? `${Math.max(1, Math.round(x.secs / 60))} min` : diff(x.secs - r.secs);
    return `<button type="button" data-i="${i}" aria-pressed="${i === sel}"><b>${esc(t)}</b> ${esc(what)}</button>`;
  }).join('')}</div>`;
  const out = $('result');
  out.innerHTML = `<div class="stat"><b>${min} min</b><span>${Math.round(r.meters)} m · ${split}</span></div>` + alts +
    `<ol class="steps">${directions(r, from, to).map(([k, t]) => `<li class="${k}">${LVICON[k] ? `<span class="lv">${LVICON[k]}</span>` : ''}${esc(t)}</li>`).join('')}</ol>` + note;
  const g = out.querySelector('.alts');
  if (g) g.onclick = (e) => { const b = e.target.closest('button'); if (b) pick(+b.dataset.i); };
}
function setHash(h) { try { history.replaceState(null, '', h ? '#' + h : location.pathname + location.search); } catch {} }

// ---------- searchable place pickers ----------
const GROUPS = [['Stations', (p) => p.station], ['Dining', (p) => p.kind === 'dining'], ['Buildings', (p) => p.kind === 'building'], ['Outdoor spaces and landmarks', (p) => p.kind === 'outdoor' || p.kind === 'landmark']];
const byShort = (a, b) => a.short.localeCompare(b.short, undefined, { numeric: true });
const all = Object.values(places).sort(byShort);
function picker(id, onchange) {
  const input = $(id), list = $(id + '-list');
  let value = '', shown = [], active = -1, here = false;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
  const setActive = (i) => {
    active = Math.max(-1, Math.min(shown.length - 1, i));
    list.querySelectorAll('[role=option]').forEach((li, j) => li.setAttribute('aria-selected', j === active));
    if (active < 0) { input.removeAttribute('aria-activedescendant'); return; }
    const li = $(`${id}-o${active}`);
    input.setAttribute('aria-activedescendant', li.id);
    li.scrollIntoView({ block: 'nearest' });
  };
  function open(q) {
    const words = norm(q).split(' ').filter(Boolean);
    const hit = (p) => words.every((w) => p.search.includes(' ' + w));
    const rank = (p) => {
      const nm = ' ' + norm(p.short + ' ' + p.name) + ' ';
      return (norm(p.short).startsWith(words.join(' ')) || norm(p.code) === words.join(' ') ? 0 : 1) + words.filter((w) => !nm.includes(' ' + w)).length;
    };
    let html = '';
    shown = [];
    const row = (k, p) => {
      const i = shown.push(k) - 1;
      const sub = k === 'here' ? 'from your phone or laptop' : p.kind === 'building' ? p.code : p.where ? 'in ' + p.where : '';
      return `<li role="option" id="${id}-o${i}" data-k="${esc(k)}" aria-selected="false"><span class="nm">${esc(label(k))}</span>${p?.tunnel ? '<span class="tb" title="Connected to the tunnels">tunnel</span>' : ''}<span class="cd">${esc(sub)}</span></li>`;
    };
    if (here && (!words.length || 'your location here'.includes(words.join(' ')))) html += row('here', null);
    for (const [g, test] of GROUPS) {
      const ps = all.filter((p) => test(p) && hit(p));
      if (g === 'Dining') ps.sort((a, b) => (b.about === 'Dining hall') - (a.about === 'Dining hall'));
      if (words.length) ps.sort((a, b) => rank(a) - rank(b));
      if (ps.length) html += `<li role="presentation" class="grp">${g}</li>` + ps.map((p) => row(p.key, p)).join('');
    }
    list.innerHTML = html || '<li role="presentation" class="none">No matches</li>';
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    setActive(words.length && shown.length ? 0 : -1);
  }
  const choose = (k) => { value = k; input.value = label(k); close(); input.blur(); onchange(); };
  input.addEventListener('focus', () => { input.select(); open(''); });
  input.addEventListener('input', () => open(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) open(input.value); else setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden && shown.length) choose(shown[Math.max(active, 0)]); }
    else if (e.key === 'Escape') { input.value = label(value); close(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) { input.value = label(value); close(); } }, 120));
  list.addEventListener('mousedown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => { const li = e.target.closest('[role=option]'); if (li) choose(li.dataset.k); });
  return {
    get value() { return value; },
    set value(k) { value = k || ''; input.value = label(value); },
    allowHere() { here = true; },
  };
}
const P = { from: picker('from', run), to: picker('to', run) };
$('route-form').onsubmit = (e) => e.preventDefault();
$('swap').onclick = () => {
  if (P.from.value === 'here') return;
  [P.from.value, P.to.value] = [P.to.value, P.from.value]; run();
};
$('prefer').checked = store.get('wayfinder-prefer') === '1';
$('prefer').onchange = () => { store.set('wayfinder-prefer', $('prefer').checked ? '1' : '0'); run(); };
// travel mode: walk or bike. Walking switches don't apply to bikes.
const setMode = (bike) => {
  $('m-bike').checked = bike; $('m-walk').checked = !bike;
  $('walk-opts').hidden = bike;
  store.set('wayfinder-mode', bike ? 'bike' : 'walk');
  for (const k of ['bluebikes', 'bikerack']) if (amLayers[k] && layerPrefs[k] === undefined) {   // bike layers follow the mode unless set by hand
    bike ? amLayers[k].addTo(map) : amLayers[k].remove();
    const box = document.querySelector(`#layers input[data-k="${k}"]`); if (box) box.checked = bike;
  }
};
$('m-walk').onchange = $('m-bike').onchange = () => { setMode($('m-bike').checked); run(); };
// route options fold away; their summary line says which are on
const OPTS = [['prefer', 'Prefer tunnels'], ['access', 'Step-free']];
const cutMode = () => document.querySelector('input[name="cut"]:checked')?.value || '';
const optsSummary = () => {
  const on = OPTS.filter(([id]) => $(id).checked).map(([, t]) => t);
  if (cutMode()) on.push(cutMode() === 'prefer' ? 'Through buildings' : 'Cut through');
  $('opts-sum').textContent = on.length ? on.join(' · ') : 'Off';
};
$('walk-opts').addEventListener('change', optsSummary);
$('access').checked = store.get('wayfinder-access') === '1';
$('access').onchange = () => { store.set('wayfinder-access', $('access').checked ? '1' : '0'); run(); };
{ const v = { 1: 'yes', yes: 'yes', prefer: 'prefer' }[store.get('wayfinder-cut')] || '';   // '1' was the old on/off setting
  document.querySelector(`input[name="cut"][value="${v}"]`).checked = true; }
for (const el of document.querySelectorAll('input[name="cut"]')) el.onchange = () => { store.set('wayfinder-cut', cutMode()); run(); };

$('buildings').innerHTML = T.buildings.slice().sort((a, b) => a.short.localeCompare(b.short)).map((b) =>
  `<li><button type="button" data-key="b:${b.code}" aria-pressed="false"><span class="ring">${b.code}</span>${esc(b.short)}</button></li>`).join('');
$('buildings').onclick = (e) => { const btn = e.target.closest('button'); if (btn) select(btn.dataset.key, true); };

function select(key, fly) {
  const p = places[key];
  if (!p) return;
  for (const btn of $('buildings').querySelectorAll('button')) btn.setAttribute('aria-pressed', btn.dataset.key === key);
  const tb = key.startsWith('b:') ? tun[key.slice(2)] : null;
  const d = $('detail');
  d.hidden = false;
  let html = `<div class="dh"><h3>${esc(tb ? tb.name : p.name)}</h3><button type="button" class="x" aria-label="Close details">×</button></div>`;
  if (tb) {
    html += (tb.address ? `<p class="addr">${esc(tb.address)}</p>` : '') + (tb.about ? `<p>${esc(tb.about)}</p>` : '') +
      (tb.amenities.length
        ? `<p class="sub">At tunnel level (2018 map)</p><ul class="tags">${tb.amenities.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`
        : '<p>The tunnel ends at a doorway into the building.</p>');
  } else {
    html += `<p>${shut[key] ? `${esc(shut[key].label)}. ${esc(shut[key].detail)}` : p.station ? 'MBTA station' : p.kind === 'dining' ? `${esc(p.about || 'Dining')} in ${esc(p.where)}` : p.kind === 'outdoor' ? 'Outdoor space' : p.kind === 'landmark' ? 'Landmark' : 'Not connected to the tunnels'}.</p>`;
  }
  const code = p.kind === 'building' ? p.code : p.building;
  if (code) {
    const counts = {};
    for (const a of AM) if (a.code === code && KIND[a.k]) counts[a.k] = (counts[a.k] || 0) + 1;
    const study = AM.filter((a) => a.code === code && a.k === 'study');
    if (Object.keys(counts).length) html += `<p class="sub">In this building (campus map)</p><ul class="tags">${Object.entries(counts).map(([k, n]) => `<li>${esc(KIND[k].label)}${n > 1 ? ' ×' + n : ''}</li>`).join('')}</ul>`;
    for (const s of study) html += `<p>Study space: ${esc(s.lines.join(' · '))}</p>`;
  }
  html += `<div class="acts"><button type="button" data-k="from">Start here</button><button type="button" data-k="to">Go here</button></div>`;
  d.innerHTML = html;
  d.querySelector('.acts').onclick = (e) => { const k = e.target.dataset.k; if (k) { P[k].value = key; run(); } };
  d.querySelector('.x').onclick = () => { d.hidden = true; for (const btn of $('buildings').querySelectorAll('button')) btn.setAttribute('aria-pressed', 'false'); };
  if (fly) map.flyTo(p.ll || tb.label, Math.max(map.getZoom(), 18), { duration: 0.5 });
}

$('locate').onclick = () => {
  const out = $('result');
  if (!navigator.geolocation) { out.innerHTML = '<p class="msg">Location is not available in this browser.</p>'; return; }
  out.innerHTML = '<p class="msg">Finding you…</p>';
  navigator.geolocation.getCurrentPosition((pos) => {
    const here = L.latLng(pos.coords.latitude, pos.coords.longitude);
    let best = -1, bd = Infinity;
    for (let i = 0; i < NW; i++) { if (isHub[i]) continue; const dd = here.distanceTo(LL[i]); if (dd < bd) { bd = dd; best = i; } }
    if (bd > 400) { out.innerHTML = '<p class="msg">You seem to be off campus. Pick a starting place instead.</p>'; return; }
    hereNode = best;
    P.from.allowHere();
    P.from.value = 'here';
    L.circleMarker(here, { radius: 7, color: '#fff', weight: 2, fillColor: '#1a73e8', fillOpacity: 1 }).addTo(map).bindTooltip('You');
    run();
  }, () => { out.innerHTML = '<p class="msg">Could not get your location.</p>'; }, { enableHighAccuracy: true, timeout: 10000 });
};

// ---------- legend + layer toggles ----------
const sw = (k) => { const l = T.legend[k]; return `<svg viewBox="${l.vb.join(' ')}"><style>${T.overlay.style}</style>${l.svg}</svg>`; };
const legend = [
  ['<span class="sw" style="background:#c8102e"></span>', 'Tunnel'],
  ['<span class="sw"><i class="bar" style="background:#ffd100"></i></span>', 'Route: tunnel'],
  ['<span class="sw"><i class="bar" style="background:#4dabff"></i></span>', 'Route: outside'],
  ['<span class="sw"><i class="bar push"></i></span>', 'Route: walk your bike'],
  [`<span class="sw lvmark"><span>${STAIRS_SVG}</span></span>`, 'Stairs on the route'],
  [`<span class="sw lvmark"><span>${LIFT_SVG}</span></span>`, 'Elevator on the route'],
  ['<span class="sw"><i class="bar" style="background:#9aa3ad"></i></span>', 'Other route (click to use)'],
  ['<span class="sw"><i class="bar dash"></i></span>', 'Closed for construction'],
  [`<span class="sw dmark"><span>${FORK}</span></span>`, 'Dining'],
  ['<span class="sw" style="background:color-mix(in srgb,#3fae5a 30%,transparent);border:1px solid #3fae5a"></span>', 'Outdoor space'],
  ...['Elevator', 'Restroom', 'Accessible', 'ATM', 'Vending', 'Lockers', 'Exit to street'].filter((k) => T.legend[k]).map((k) => [`<span class="sw">${sw(k)}</span>`, k + ' (tunnel level)']),
];
$('legend').innerHTML = legend.map(([s, t]) => `<li>${s}${t}</li>`).join('');
$('layers').innerHTML = Object.entries(KIND).filter(([k]) => amLayers[k]).map(([k, v]) =>
  `<label><input type="checkbox" data-k="${k}"${map.hasLayer(amLayers[k]) ? ' checked' : ''}> <span class="sw xmark"><span style="background:${v.color}">${v.glyph}</span></span>${esc(v.label === 'Emergency blue-light phone' ? 'Emergency phones' : v.label + 's')}</label>`).join('');
$('layers').onchange = (e) => {
  const k = e.target.dataset.k;
  if (!k) return;
  e.target.checked ? amLayers[k].addTo(map) : amLayers[k].remove();
  layerPrefs[k] = e.target.checked;
  store.set('wayfinder-layers', JSON.stringify(layerPrefs));
};

$('t-art').checked = showArt;
$('t-art').onchange = (e) => { e.target.checked ? artLayer.addTo(map) : artLayer.remove(); store.set('wayfinder-art', e.target.checked ? '1' : '0'); };
// colour theme for the page and the basemap: light, dark, or auto (follow the system)
const sysDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = document.querySelector('input[name="theme"]:checked').value, on = t === 'dark' || (t === 'auto' && sysDark.matches);
  if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  map.getContainer().classList.toggle('dark-tiles', on);
  map.getContainer().classList.toggle('light-tiles', !on);
}
{ const t = store.get('wayfinder-theme');
  document.querySelector(`input[name="theme"][value="${['light', 'dark'].includes(t) ? t : 'auto'}"]`).checked = true; }
for (const el of document.querySelectorAll('input[name="theme"]')) el.onchange = () => { store.set('wayfinder-theme', el.value); applyTheme(); };
sysDark.addEventListener('change', applyTheme);
applyTheme();

// deep link: #SL-CSC or #Ruggles-RI (building codes, station names or place codes)
const keyFor = (code) => (places['b:' + code] ? 'b:' + code : places['p:' + code] ? 'p:' + code : null);
function fromHash() {
  const m = /^#([A-Za-z0-9]+)-([A-Za-z0-9]+)$/.exec(location.hash);
  const a = m && keyFor(m[1]), b = m && keyFor(m[2]);
  if (a && b) { P.from.value = a; P.to.value = b; run(); return true; }
  return false;
}
window.addEventListener('hashchange', fromHash);
setMode(store.get('wayfinder-mode') === 'bike');
optsSummary();
if (!fromHash()) { P.from.value = 'p:Ruggles'; P.to.value = 'b:RI'; run(); }
window.__wayfinder = { route, alternatives, places, run, P, pick, get cur() { return cur; } }; // handy for testing from the console
}
