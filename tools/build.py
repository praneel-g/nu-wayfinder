import sys, json, math, re, io
import numpy as np, xml.etree.ElementTree as ET
from svgelements import SVG, Circle, Text
from shapely.geometry import Polygon, Point, LineString
from shapely.ops import unary_union
from shapely.geometry import shape
# argv: map.svg, geom.json, official buildings geojson, xf.json, output js, dir with amenity geojson files
SRC, GEOM, BLDG, XF, OUT, AMDIR = sys.argv[1:7]
ns='http://www.w3.org/2000/svg'; ET.register_namespace('',ns); ET.register_namespace('xlink','http://www.w3.org/1999/xlink')
xf=json.load(open(XF)); M=np.array(xf['M']); LAT0,LON0,kx,ky=xf['LAT0'],xf['LON0'],xf['kx'],xf['ky']
def s2ll(x,y):
    X,Y=np.array([x,y,1])@M; return (LAT0+Y/ky, LON0+X/kx)
def ll2m(lat,lon): return ((lon-LON0)*kx,(lat-LAT0)*ky)
R=lambda v,n=6: round(float(v),n)

# ---------- overlay svg (tunnel art + icons) ----------
tree=ET.parse(SRC); root=tree.getroot()
DROP_G={'Layer_13','BuildOutside','road','T','subway_station','name'}
DROP_CLS={'st1','st3','st38','st0','st5','st39','st11','st4','st8','st2'}
def prune(p):
    for e in list(p):
        tag=e.tag.split('}')[1]; cls=(e.get('class') or '').split()
        if (tag=='g' and e.get('id') in DROP_G) or tag in ('text','title','image') or (cls and cls[0] in DROP_CLS): p.remove(e); continue
        prune(e)
prune(root)
style=root.find('{%s}style'%ns).text
# drop font rules, keep fills/strokes
style=re.sub(r'\s*\.st\d+\{font-[^}]*\}','',style).strip()
body=''.join(ET.tostring(e,encoding='unicode') for e in root if e.tag!='{%s}style'%ns)
body=re.sub(r'\s+xmlns(:\w+)?="[^"]*"','',body); body=re.sub(r'\s+',' ',body)
# prefix classes so they cannot collide with page css
body=re.sub(r'class="([^"]*)"',lambda m:'class="%s"'%' '.join('t'+c for c in m.group(1).split()),body)
style=re.sub(r'\.st(\d+)',r'.tst\1',style); style=re.sub(r'\s+',' ',style)

# bounds of the overlay content in lat/lng (svg region around the tunnels, padded)
x0,x1,y0,y1=1100,1850,860,1400
corners=[s2ll(x,y) for x in (x0,x1) for y in (y0,y1)]
S=min(c[0] for c in corners); N=max(c[0] for c in corners); W=min(c[1] for c in corners); E=max(c[1] for c in corners)
VW=1000.0; merc=lambda lat: math.log(math.tan(math.pi/4+math.radians(lat)/2))
VH=VW*(merc(N)-merc(S))/math.radians(E-W)
# fit svg(x,y) -> overlay viewBox (u,v), least squares on a grid (mercator is ~linear at this scale)
P=[];Q=[]
for x in np.linspace(x0,x1,12):
    for y in np.linspace(y0,y1,12):
        lat,lon=s2ll(x,y); P.append([x,y,1]); Q.append([(lon-W)/(E-W)*VW,(merc(N)-merc(lat))/(merc(N)-merc(S))*VH])
G,res,_,_=np.linalg.lstsq(np.array(P),np.array(Q),rcond=None)
err=np.abs(np.array(P)@G-np.array(Q)).max(); print('overlay affine max err (viewBox units):',err)
mat=[G[0,0],G[0,1],G[1,0],G[1,1],G[2,0],G[2,1]]

# ---------- buildings ----------
g=json.load(open(GEOM))
codes={t[0].strip():(t[1],t[2]) for t in g['texts'] if t[0].strip() in ('SN','CB','RI','HA','EL','DG','MU','CSC','FR','SL','CH')}
circ=[(c[0],c[1]) for c in g['circles'] if 20<c[2]<30]
INFO={
 'RI':('Richards Hall',['Stairs','Elevator','Restroom','Lockers']),
 'CB':('Cabot Physical Education Center',['Stairs','Lockers']),
 'HA':('Hayden Hall',['Stairs','Elevator']),
 'EL':('Ell Hall',['Stairs','Elevator','Restrooms','Vending','FedEx']),
 'CSC':('Curry Student Center',['Stairs','Elevator','Restrooms','ATM','Accessible exit']),
 'DG':('Dodge Hall',[]),
 'MU':('Mugar Life Sciences Building',['Stairs','Elevator']),
 'CH':('Churchill Hall',['Stairs','Lockers','Accessible entrance']),
 'FR':('Forsyth Building',['Elevator','Vending']),
 'SN':('Snell Engineering Center',['Stairs','Elevator','Restroom','Exit toward Ruggles']),
 'SL':('Snell Library',['Stairs','Elevator','Restrooms','Water fountain','Lockers']),
}
SHORT={'CB':'Cabot Gym','MU':'Mugar Hall','FR':'Forsyth Hall','SN':'Snell Engineering','CSC':'Curry Student Center'}
official={f['properties']['Facility_ID']:f for f in json.load(open(BLDG))['features'] if f['geometry']}
buildings=[]
for code,(tx,ty) in codes.items():
    cx,cy=min(circ,key=lambda c:(c[0]-tx)**2+(c[1]-ty)**2)
    am=INFO[code][1]; f=official[code]; p=f['properties']
    geom=shape(f['geometry']); geom=max(geom.geoms,key=lambda q:q.area) if geom.geom_type=='MultiPolygon' else geom
    ring=[[R(y),R(x)] for x,y in geom.exterior.coords]
    lat,lon=s2ll(cx,cy)
    inside=Polygon([ll2m(*q) for q in ring]).contains(Point(ll2m(lat,lon)))
    buildings.append(dict(code=code,name=p['Name_Long'].strip(),short=SHORT.get(code,p['Name_Long'].strip()),label=[R(lat),R(lon)],outline=ring,
                          address=(p.get('Address') or '').strip(),about=(p.get('Description') or '').strip(),amenities=am))
    print('%-4s circle inside official footprint: %s'%(code,inside))

# ---------- current campus data: basement-level amenities + tunnel emergency phones ----------
name2code={official[b['code']]['properties']['Name_Long'].strip():b['code'] for b in buildings}
BASEMENT=('basement','0')
extra=[]
for fn,kind in (('BottleFillingStations','Bottle filling station'),('AllGenderRestrooms','All-gender restroom'),('LactationRooms','Lactation room')):
    for f in json.load(open('%s/%s.geojson'%(AMDIR,fn)))['features']:
        p=f['properties']; code=name2code.get((p.get('BldgName') or '').strip())
        if not code or not f['geometry'] or str(p.get('FloorName') or '').strip().lower() not in BASEMENT: continue
        x,y=f['geometry']['coordinates'][:2]
        room=(p.get('RoomNum') or '').strip(); where=(p.get('Name') or '').strip()
        extra.append(dict(kind=kind,code=code,ll=[R(y),R(x)],where=where if where and not where.startswith('Room') else ('Room '+room if room and not room.startswith('000') else '')))
for f in json.load(open('%s/BlueLightPhones.geojson'%AMDIR))['features']:
    d=(f['properties'].get('Description') or '').strip()
    if 'tunnel' in d.lower() and 'exp' not in d.lower():  # EXP tunnel is not on the 2018 map
        x,y=f['geometry']['coordinates'][:2]; extra.append(dict(kind='Emergency blue-light phone',code='',ll=[R(y),R(x)],where=d))
print('campus extras:',len(extra),sorted(set((e['kind'],e['code']) for e in extra)))

# ---------- tunnel graph (centerline, svg px) ----------
red=unary_union([Polygon(s['pts']).buffer(0) for s in g['shapes'] if s['fill']=='#cc0000'])
NODES={
 'CB':(1327,973),'hatch':(1362,971),'bendN':(1420,981),'jRI':(1496,981),'RIa':(1497,928),'RI':(1497,906),'RIb':(1428,930),
 'jEL':(1557,983),'jE':(1707,983),'DGa':(1733,960),'DG':(1733,921),'MUa':(1713,1017),'MU':(1770,1021),
 'EL':(1557,1000),'jCSC':(1560,1127),'CSCa':(1630,1130),'CSCb':(1667,1140),'CSC':(1648,1150),'CSCw':(1565,1150),
 'jHA':(1496,1010),'HA':(1505,1007),'h1':(1442,1017),'h2':(1442,1097),'jSL':(1397,1097),
 'c1':(1360,1117),'CHe':(1335,1118),'CHb':(1335,1145),'CHw':(1265,1118),'CH':(1265,1145),'c2':(1247,1118),'jFR':(1212,1131),'FRj':(1207,1163),'FR':(1176,1158),
 's1':(1207,1210),'s2':(1229,1247),'SNa':(1236,1266),'SN':(1232,1300),'SNb':(1236,1337),
 'l1':(1403,1113),'l2':(1403,1187),'l3':(1413,1194),'l4':(1413,1262),'SL':(1372,1262),
}
EDGES=[('CB','hatch'),('hatch','bendN'),('bendN','jRI'),('jRI','RIa'),('RIa','RI'),('RIa','RIb'),('jRI','jEL'),('jEL','jE'),('jE','DGa'),('DGa','DG'),
 ('jE','MUa'),('MUa','MU'),('jEL','EL'),('EL','jCSC'),('jCSC','CSCw'),('jCSC','CSCa'),('CSCa','CSC'),('CSCa','CSCb'),('jRI','jHA'),('jHA','HA'),('jHA','h1'),('h1','h2'),('h2','jSL'),
 ('jSL','c1'),('c1','CHe'),('CHe','CHb'),('CHe','CHw'),('CHw','CH'),('CHw','c2'),('c2','jFR'),('jFR','FRj'),('FRj','FR'),('FRj','s1'),('s1','s2'),('s2','SNa'),('SNa','SN'),('SN','SNb'),
 ('jSL','l1'),('l1','l2'),('l2','l3'),('l3','l4'),('l4','SL')]
bad=[]
for a,b in EDGES:
    L=LineString([NODES[a],NODES[b]])
    out=L.difference(red.buffer(4)).length
    if out>3: bad.append((a,b,round(out,1)))
print('edges leaving tunnel polygons (px):',bad)
nodes={k:[R(v) for v in s2ll(*p)] for k,p in NODES.items()}
def dist(a,b):
    A=ll2m(*nodes[a]);B=ll2m(*nodes[b]); return math.hypot(A[0]-B[0],A[1]-B[1])
edges=[[a,b,round(dist(a,b),1)] for a,b in EDGES]
print('graph length m: %.0f'%sum(e[2] for e in edges))
hatch=[[R(v) for v in s2ll(*NODES['hatch'])]]

# ---------- legend icons: smallest group containing a probe point ----------
PROBES={'Elevator':(1462,909),'Restroom':(1611,1112),'Accessible':(1338,1167),'ATM':(1631,1154),'Vending':(1551,1023),'Lockers':(1436,993),'Exit to street':(1519,1006)}
over_root=root
def gbbox(el):
    s='<svg xmlns="%s"><style>%s</style>%s</svg>'%(ns,root.find('{%s}style'%ns).text,ET.tostring(el,encoding='unicode'))
    try: bb=SVG.parse(io.StringIO(s)).bbox()
    except Exception: return None
    return bb
legend={}
cands=[]
for el in root.iter():
    tag=el.tag.split('}')[1]
    if tag in ('g','path','rect','polygon'):
        bb=gbbox(el)
        if bb: cands.append((el,bb))
for name,(px,py) in PROBES.items():
    hits=[(el,bb) for el,bb in cands if bb[0]-1<=px<=bb[2]+1 and bb[1]-1<=py<=bb[3]+1 and (bb[2]-bb[0])*(bb[3]-bb[1])<900 and not ('st37' in (el.get('class') or ''))]
    if not hits: print('legend miss',name); continue
    el,bb=max(hits,key=lambda h:(h[1][2]-h[1][0])*(h[1][3]-h[1][1]))
    frag=re.sub(r'\s+xmlns(:\w+)?="[^"]*"','',ET.tostring(el,encoding='unicode'))
    frag=re.sub(r'class="([^"]*)"',lambda m:'class="%s"'%' '.join('t'+c for c in m.group(1).split()),re.sub(r'\s+',' ',frag))
    pad=1.5; legend[name]=dict(vb=[R(bb[0]-pad,1),R(bb[1]-pad,1),R(bb[2]-bb[0]+2*pad,1),R(bb[3]-bb[1]+2*pad,1)],svg=frag)
    print('legend',name,[round(v) for v in bb])

data=dict(source='https://news.northeastern.edu/wp-content/uploads/2018/01/tunnels/map.svg',
  overlay=dict(bounds=[[R(S),R(W)],[R(N),R(E)]],viewBox=[0,0,VW,R(VH,2)],matrix=[R(v,8) for v in mat],style=style,body=body),
  buildings=sorted(buildings,key=lambda b:b['short']),nodes=nodes,edges=edges,hatch=hatch,legend=legend,extra=extra)
open(OUT,'w').write('// Generated by tools/build.py from the 2018 Northeastern News tunnel map + Northeastern campus map data. Do not edit by hand.\nwindow.TUNNELS = '+json.dumps(data,separators=(',',':'))+';\n')
print('wrote',OUT, len(open(OUT).read())//1024,'KB')
