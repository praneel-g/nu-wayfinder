import sys, json
from svgelements import SVG, Shape, Text, Circle, Path, Color
from shapely.geometry import Polygon, Point
from shapely.ops import unary_union
svg = SVG.parse(sys.argv[1], reify=True)
shapes=[]; texts=[]; circles=[]
for el in svg.elements():
    if isinstance(el, Text):
        m=el.transform; texts.append((el.text, m.e if m else el.x, m.f if m else el.y)); continue
    if isinstance(el, Circle):
        circles.append((float(el.cx),float(el.cy),float(el.rx), str(el.stroke), str(el.fill)))
    if isinstance(el, Shape):
        p = Path(el)
        if len(p)==0: continue
        fill = str(el.fill) if el.fill is not None else 'none'
        stroke= str(el.stroke) if el.stroke is not None else 'none'
        for sub in p.as_subpaths():
            sp=Path(sub)
            try: pts=[(q.x,q.y) for q in sp.as_points()] if False else None
            except: pts=None
            pts=[]
            for seg in sp:
                if seg.end is None: continue
                n=8 if type(seg).__name__ in ('CubicBezier','QuadraticBezier','Arc') else 1
                for i in range(1,n+1):
                    q=seg.point(i/n); pts.append((round(q.x,2),round(q.y,2)))
            if len(pts)>=3: shapes.append(dict(id=el.id, fill=fill, stroke=stroke, pts=pts))
json.dump(dict(shapes=shapes,texts=texts,circles=circles), open(sys.argv[2],'w'))
from collections import Counter
print(len(shapes), Counter((s['fill'],s['stroke']) for s in shapes).most_common(25))
print(len(circles), Counter((c[3],c[4]) for c in circles))
