import json, sys, math
import numpy as np
from shapely.geometry import Polygon, Point, shape
from shapely.ops import unary_union
import shapely
# argv: geom.json (from extract.py), official buildings geojson (EPSG:4326), out xf.json
g=json.load(open(sys.argv[1])); o=json.load(open(sys.argv[2]))
LAT0, LON0 = 42.3395, -71.0890
kx = 111320*math.cos(math.radians(LAT0)); ky=110574
def ll2m(lat,lon): return ((lon-LON0)*kx, (lat-LAT0)*ky)
def m2ll(x,y): return (LAT0+y/ky, LON0+x/kx)
official={f['properties']['Facility_ID']:shapely.transform(shape(f['geometry']),lambda c:np.c_[(c[:,0]-LON0)*kx,(c[:,1]-LAT0)*ky]).buffer(0)
          for f in o['features'] if f['geometry']}
polys=[]
for s in g['shapes']:
    if s['fill'] in ('#cc0000','#ffffff','#ffbc00','#ff5e33','#4d8638'): continue
    try:
        P=Polygon(s['pts']).buffer(0)
        if 500<P.area<1e6: polys.append((s,P))
    except: pass
def svgpoly(x,y,minA=2000):
    c=sorted([P for s,P in polys if P.contains(Point(x,y)) and P.area>minA], key=lambda P:P.area); return c[0]
# official building code -> a point inside that building's outline on the SVG
pairs={'RI':(1500,830),'DG':(1760,900),'MU':(1830,1070),'HA':(1495,1100),'CB':(1290,990),'CH':(1310,1170),'RB':(1820,1272),
 'FR':(1140,1150),'SN':(1120,1300),'SL':(1430,1340),'EC':(1150,1445),'EL+CSC':(1645,1060)}
src=[];dst=[];nm=[]
for n,(x,y) in pairs.items():
    S=svgpoly(x,y,5000 if n=='SL' else 2000)
    O=unary_union([official[k] for k in n.split('+')])
    src.append(S.centroid.coords[0]); dst.append(O.centroid.coords[0]); nm.append(n)
src=np.array(src); dst=np.array(dst)
A=np.c_[src, np.ones(len(src))]
def fit(idx):
    M,_,_,_=np.linalg.lstsq(A[idx],dst[idx],rcond=None); return M
idx=list(range(len(src)))
for it in range(3):
    M=fit(idx); r=np.linalg.norm(A@M-dst,axis=1)
    print('iter',it,'rms(m)=%.1f'%np.sqrt((r[idx]**2).mean()))
    for i in range(len(nm)): print('  %-45s %6.1f m %s'%(nm[i][:45],r[i],'' if i in idx else '(excluded)'))
    worst=max(idx,key=lambda i:r[i])
    if r[worst]>12 and len(idx)>8: idx.remove(worst)
    else: break
M=fit(idx)
a,b=M[0],M[1]; print('scale x %.3f m/px, y %.3f m/px, rot %.2f deg'%(np.linalg.norm(a),np.linalg.norm(b),math.degrees(math.atan2(a[1],a[0]))))
json.dump(dict(M=M.tolist(),LAT0=LAT0,LON0=LON0,kx=kx,ky=ky),open(sys.argv[3],'w'))
