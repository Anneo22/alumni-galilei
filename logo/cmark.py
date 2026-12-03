"""AG mark, Cinzel letters, links inside the ring.
Every link (ring or chord) stops the same clearance C from whatever it meets: a figure,
or the convex outline of a letter (so no link ever enters the G's mouth or a counter).
Chord pieces that would run between two letters are dropped; a chord shows only as
the two stubs that leave a figure and pass behind the letters."""
import math, json
exec(open('agmark.py').read().split("class Letters")[0])
F['c']=TTFont('cinzel.ttf')
exec("class Letters"+open('agmark.py').read().split("class Letters")[1].split("def person_dist")[0])
exec("def person_dist"+open('agmark.py').read().split("def person_dist")[1].split("def build")[0])

def hull(pts):
    pts=sorted(set(pts))
    def half(P):
        h=[]
        for p in P:
            while len(h)>=2 and (h[-1][0]-h[-2][0])*(p[1]-h[-2][1])-(h[-1][1]-h[-2][1])*(p[0]-h[-2][0])<=0: h.pop()
            h.append(p)
        return h
    lo=half(pts); up=half(pts[::-1]); return lo[:-1]+up[:-1]
def seg_d(px,py,a,b):
    (x1,y1),(x2,y2)=a,b; dx,dy=x2-x1,y2-y1; t=max(0,min(1,((px-x1)*dx+(py-y1)*dy)/(dx*dx+dy*dy or 1)))
    return math.hypot(px-x1-t*dx,py-y1-t*dy)
def poly_d(px,py,H):
    inside=all((H[(i+1)%len(H)][0]-H[i][0])*(py-H[i][1])-(H[(i+1)%len(H)][1]-H[i][1])*(px-H[i][0])>=0 for i in range(len(H)))
    return 0 if inside else min(seg_d(px,py,H[i],H[(i+1)%len(H)]) for i in range(len(H)))

def letter_hulls(L, step=0.2):
    hs=[]
    for f,gs,g,s,x in L.items:
        bp=BoundsPen(gs); gs[g].draw(TransformPen(bp,(s,0,0,-s,x+L.dx,L.dy))); b=bp.bounds
        pts=[]; X=b[0]
        while X<=b[2]:
            Y=b[1]
            while Y<=b[3]:
                u=(X-L.dx-x)/s; v=-(Y-L.dy)/s; pen=PointInsidePen(gs,(u,v)); gs[g].draw(pen)
                if pen.getResult(): pts.append((round(X,2),round(Y,2)))
                Y+=step
            X+=step
        hs.append(hull(pts))
    return hs

def build(parts=(('c','A'),('c','G')), size=40, n=7, R=37, s=0.4, C=3.2, chords=(), track=0, start=-90, chord_op=.55, min_stub=12, CL=None, halo=0, chord_w=.75):
    L=Letters(parts,size,track=track)
    # one symmetric envelope around both letters: their ink, plus its mirror image
    pts=[p for h in letter_hulls(L) for p in h]; H=[hull(pts+[(96-x,y) for x,y in pts])]
    P=[(48+R*math.cos(math.radians(start+i*360/n)),48+R*math.sin(math.radians(start+i*360/n))) for i in range(n)]
    ld=lambda x,y: min(poly_d(x,y,h) for h in H)
    pd=lambda x,y: min(person_dist(px,py,x,y,s) for px,py in P)
    def pieces(a,b):
        (x1,y1),(x2,y2)=P[a],P[b]; N=1200; runs=[]; cur=None
        for k in range(N+1):
            t=k/N; x=x1+(x2-x1)*t; y=y1+(y2-y1)*t
            ok=pd(x,y)>=C and (CL is None or ld(x,y)>=CL)
            if ok and cur is None: cur=[t,t]
            elif ok: cur[1]=t
            elif cur is not None: runs.append(cur); cur=None
        if cur: runs.append(cur)
        out=[]
        for t0,t1 in runs:
            p=(x1+(x2-x1)*t0,y1+(y2-y1)*t0); q=(x1+(x2-x1)*t1,y1+(y2-y1)*t1)
            atP=lambda z: pd(*z)<C+0.15; atL=lambda z: CL is not None and ld(*z)<CL+0.15
            if math.dist(p,q)<min_stub: continue
            if atL(p) and atL(q) and not (atP(p) or atP(q)): continue   # between letters: drop
            if atP(p) or atP(q): out.append((p,q))
        return out
    ring=[(i,(i+1)%n) for i in range(n)]
    segs={'ring':[x for a,b in ring for x in pieces(a,b)],'chord':[x for a,b in chords for x in pieces(a,b)]}
    ends=[round(min(pd(*z),ld(*z) if CL is not None else 99),2) for k in segs for p,q in segs[k] for z in (p,q)]
    def mirrored(kind):
        key=lambda p,q: tuple(sorted([(round(p[0],1),round(p[1],1)),(round(q[0],1),round(q[1],1))]))
        S=[key(p,q) for p,q in segs[kind]]
        return all(any(all(abs(m[i][j]-o[i][j])<=0.3 for i in range(2) for j in range(2)) for o in S) for m in [key((96-p[0],p[1]),(96-q[0],q[1])) for p,q in segs[kind]])
    person_clear=round(min(ld(x,y+dy*s) for x,y in P for dy in (-13.6,-8.2,0,12.5)),2)
    rep={'letters_centre':[round((L.box[0]+L.box[2])/2,2),round((L.box[1]+L.box[3])/2,2)],'letters_size':[round(L.box[2]-L.box[0],1),round(L.box[3]-L.box[1],1)],
         'end_clearance_min_max':[min(ends),max(ends)],'mirror':mirrored('ring') and mirrored('chord'),'pieces':{k:len(v) for k,v in segs.items()},'figure_to_letter_min':person_clear}
    line=lambda p,q,w,o: f'<line x1="{p[0]:.2f}" y1="{p[1]:.2f}" x2="{q[0]:.2f}" y2="{q[1]:.2f}" stroke-width="{w}" opacity="{o}"/>'
    hs=2.6*s*2.2
    body=[f'<defs><pattern id="h" width="{hs:.2f}" height="{hs:.2f}" patternUnits="userSpaceOnUse" patternTransform="rotate(-38)"><path d="M0 0V{hs:.2f}" stroke="{GOLD}" stroke-width="{0.75*s*2.4:.2f}"/></pattern></defs>',
          f'<circle cx="48" cy="48" r="47" fill="{PET}"/>',
          f'<g stroke="{GOLD}" stroke-linecap="round">'+''.join(line(p,q,chord_w,chord_op) for p,q in segs['chord'])+''.join(line(p,q,1.0,.9) for p,q in segs['ring'])+'</g>',
          (f'<path d="{L.path()}" fill="{PAPER}" stroke="{PET}" stroke-width="{2*halo}" stroke-linejoin="round" paint-order="stroke"/>' if halo else f'<path d="{L.path()}" fill="{PAPER}"/>')]
    for x,y in P:
        body.append(f'<g transform="translate({x:.2f} {y-1.5*s:.2f}) scale({s})"><circle cx="0" cy="-8.2" r="5.4" fill="{GOLD}"/><path d="M-12 14A12 12 0 0 1 12 14Z" fill="url(#h)" stroke="{GOLD}" stroke-width="{1.08/s:.2f}"/></g>')
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">'+''.join(body)+'</svg>', rep, L
