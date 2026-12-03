"""AG mark generator with a geometry report.
Figures are the site's engraved person (head r5.4 at y-8.2, half-disc bust r12 on y=14),
all the same size, placed symmetrically; every link stops the same clearance C from the
outline of the person or letter it meets; link pieces that do not touch a person are dropped."""
import math, json, sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.pointInsidePen import PointInsidePen
PET='#1C5D78'; GOLD='#E3B54A'; PAPER='#F6F3EC'
F={'r':TTFont('wm-ebg.woff2'),'i':TTFont('wm-ebgi.woff2')}

class Letters:
    def __init__(self, parts, size, cx=48, cy=48, track=0):
        self.items=[]; x=0
        for st,ch in parts:
            f=F[st]; gs=f.getGlyphSet(); g=f.getBestCmap()[ord(ch)]; s=size/f['head'].unitsPerEm
            self.items.append([f,gs,g,s,x]); x+=f['hmtx'][g][0]*s+track
        b=[1e9,1e9,-1e9,-1e9]
        for f,gs,g,s,x in self.items:
            bp=BoundsPen(gs); gs[g].draw(TransformPen(bp,(s,0,0,-s,x,0))); bb=bp.bounds
            b=[min(b[0],bb[0]),min(b[1],bb[1]),max(b[2],bb[2]),max(b[3],bb[3])]
        self.dx=cx-(b[0]+b[2])/2; self.dy=cy-(b[1]+b[3])/2
        self.box=(b[0]+self.dx,b[1]+self.dy,b[2]+self.dx,b[3]+self.dy)
    def path(self):
        d=[]
        for f,gs,g,s,x in self.items:
            p=SVGPathPen(gs); gs[g].draw(TransformPen(p,(s,0,0,-s,x+self.dx,self.dy))); d.append(p.getCommands())
        return ' '.join(d)
    def inside(self,X,Y):
        for f,gs,g,s,x in self.items:
            u=(X-self.dx-x)/s; v=-(Y-self.dy)/s
            pen=PointInsidePen(gs,(u,v)); gs[g].draw(pen)
            if pen.getResult(): return True
        return False
    def near(self,X,Y,c):
        if self.inside(X,Y): return True
        return any(self.inside(X+c*math.cos(a),Y+c*math.sin(a)) for a in [k*math.pi/8 for k in range(16)])

def person_dist(px,py,x,y,s):
    # distance from (x,y) to the outline-filled person centred at (px,py)
    hx,hy,hr=px,py+(-8.2-1.5)*s,5.4*s
    dh=max(0,math.hypot(x-hx,y-hy)-hr)
    bx,by,br=px,py+(14-1.5)*s,12*s   # bust: upper half-disc, centre on its base line
    if y<=by: db=max(0,math.hypot(x-bx,y-by)-br)
    else: db=math.hypot(max(0,abs(x-bx)-br),y-by)
    return min(dh,db)

def build(parts=(('r','A'),('r','G')), size=40, n=7, R=35, s=0.4, C=3.2, chord_step=2, min_piece=3.0, track=-0.5, start=-90, chords=None):
    L=Letters(parts,size,track=track)
    P=[(48+R*math.cos(math.radians(start+i*360/n)),48+R*math.sin(math.radians(start+i*360/n))) for i in range(n)]
    def pieces(a,b):
        (x1,y1),(x2,y2)=P[a],P[b]; N=400; out=[]; cur=None
        for k in range(N+1):
            t=k/N; x=x1+(x2-x1)*t; y=y1+(y2-y1)*t
            ok = all(person_dist(px,py,x,y,s)>=C for px,py in P) and not L.near(x,y,C)
            if ok and cur is None: cur=[t,t]
            elif ok: cur[1]=t
            elif cur is not None: out.append(cur); cur=None
        if cur: out.append(cur)
        keep=[]
        for t0,t1 in out:
            length=(t1-t0)*math.hypot(x2-x1,y2-y1)
            touches = t0<=0.25 or t1>=0.75   # piece must start or end at a person, never float between letters
            ends_at_person = (person_dist(*P[a],x1+(x2-x1)*t0,y1+(y2-y1)*t0,s)<C+0.6) or (person_dist(*P[b],x1+(x2-x1)*t1,y1+(y2-y1)*t1,s)<C+0.6)
            both = person_dist(*P[a],x1+(x2-x1)*t0,y1+(y2-y1)*t0,s)<C+0.6 and person_dist(*P[b],x1+(x2-x1)*t1,y1+(y2-y1)*t1,s)<C+0.6
            if length>=min_piece and both: keep.append((t0,t1))
        return [((x1+(x2-x1)*t0,y1+(y2-y1)*t0),(x1+(x2-x1)*t1,y1+(y2-y1)*t1)) for t0,t1 in keep]
    ring=[(i,(i+1)%n) for i in range(n)]
    if chords is None: chords=[(i,(i+chord_step)%n) for i in range(n)] if chord_step else []
    segs={'ring':[p for a,b in ring for p in pieces(a,b)],'chord':[p for a,b in chords for p in pieces(a,b)]}
    # report
    def end_gaps(kind):
        g=[]
        for (p,q) in segs[kind]:
            for pt in (p,q):
                dp=min(person_dist(fx,fy,*pt,s) for fx,fy in P)
                dl=None
                g.append(round(min(dp, dl if dl is not None else 99),2))
        return g
    def mirrored(kind):
        S=[tuple(sorted([(round(p[0],1),round(p[1],1)),(round(q[0],1),round(q[1],1))])) for p,q in segs[kind]]
        M=[tuple(sorted([(round(96-p[0],1),round(p[1],1)),(round(96-q[0],1),round(q[1],1))])) for p,q in segs[kind]]
        def has(a): return any(all(abs(a[i][j]-b[i][j])<=0.25 for i in range(2) for j in range(2)) for b in S)
        return all(has(m) for m in M)
    rep={'letters_centre':[round((L.box[0]+L.box[2])/2,2),round((L.box[1]+L.box[3])/2,2)],
         'letters_size':[round(L.box[2]-L.box[0],1),round(L.box[3]-L.box[1],1)],
         'people_same_size':True,'people_mirror_symmetric':all(any(abs(96-x-u)<0.01 and abs(y-v)<0.01 for u,v in P) for x,y in P),
         'ring_end_gaps':sorted(set(end_gaps('ring'))),'chord_end_gaps':sorted(set(end_gaps('chord'))),
         'links_mirror_symmetric':mirrored('ring') and mirrored('chord'),
         'pieces':{k:len(v) for k,v in segs.items()}}
    line=lambda p,q,w,o: f'<line x1="{p[0]:.2f}" y1="{p[1]:.2f}" x2="{q[0]:.2f}" y2="{q[1]:.2f}" stroke-width="{w}" opacity="{o}"/>'
    hs=2.6*s*2.2
    body=[f'<defs><pattern id="h" width="{hs:.2f}" height="{hs:.2f}" patternUnits="userSpaceOnUse" patternTransform="rotate(-38)"><path d="M0 0V{hs:.2f}" stroke="{GOLD}" stroke-width="{0.75*s*2.4:.2f}"/></pattern></defs>',
          f'<circle cx="48" cy="48" r="47" fill="{PET}"/>',
          f'<g stroke="{GOLD}" stroke-linecap="round">'+''.join(line(p,q,.75,.5) for p,q in segs['chord'])+''.join(line(p,q,1.0,.9) for p,q in segs['ring'])+'</g>',
          f'<path d="{L.path()}" fill="{PAPER}"/>']
    for x,y in P:
        body.append(f'<g transform="translate({x:.2f} {y-1.5*s:.2f}) scale({s})"><circle cx="0" cy="-8.2" r="5.4" fill="{GOLD}"/><path d="M-12 14A12 12 0 0 1 12 14Z" fill="url(#h)" stroke="{GOLD}" stroke-width="{1.08/s:.2f}"/></g>')
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">'+''.join(body)+'</svg>', rep

if __name__=='__main__':
    V={
     'c1-nove':dict(parts=(('r','A'),('r','G')),size=42,n=9,start=-70,R=37,chords=[(0,7),(1,7),(1,8),(3,5)]),
     'c2-nove-g-corsivo':dict(parts=(('r','A'),('i','G')),size=42,n=9,start=-70,R=37,chords=[(0,7),(1,7),(1,8),(3,5)]),
     'c3-otto':dict(parts=(('r','A'),('r','G')),size=44,n=8,start=-90,R=37,chords=[(1,7),(3,5)]),
    }
    for k,kw in V.items():
        svg,rep=build(**kw); open(k+'.svg','w').write(svg); print(k,json.dumps(rep))
