"""Production AG files: version 1 of round 9 with the smaller AG chosen on 3 Dec 2026 (Cinzel AG at 31, seven figures, ring and inner links passing behind the letters), EB Garamond wordmark."""
import json, re
exec(open('cmark.py').read())
CHOSEN=dict(size=31,n=7,R=38,chords=[(i,(i+2)%7) for i in range(7)],CL=None,halo=0,chord_op=.6,min_stub=1)
svg,rep,L=build(**CHOSEN)
assert rep['mirror'] and rep['end_clearance_min_max'][1]-rep['end_clearance_min_max'][0]<=0.1, rep
inner=svg[svg.index('>')+1:svg.rindex('</svg>')]
def word(parts,size,x0,base,fill):
    out=[]; x=x0
    for st,txt in parts:
        f=F[st]; gs=f.getGlyphSet(); cmap=f.getBestCmap(); s=size/f['head'].unitsPerEm
        for ch in txt:
            gn=cmap[ord(ch)]
            if ch!=' ':
                p=SVGPathPen(gs); gs[gn].draw(TransformPen(p,(s,0,0,-s,x,base))); out.append(p.getCommands())
            x+=f['hmtx'][gn][0]*s
    return f'<path fill="{fill}" d="{" ".join(out)}"/>', x
for name,fill in (('logo.svg','#17222A'),('logo-reverse.svg',PAPER)):
    w,xend=word((('r','Alumni '),('i','Galilei')),44,116,62,fill)
    open(name,'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {round(xend+6)} 96" role="img"><title>AG · Alumni Galilei</title>{inner}{w}</svg>')
open('mark.svg','w').write(svg)
Lf=Letters((("c","A"),("c","G")),36)
open('favicon.svg','w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="47" fill="{PET}"/><circle cx="48" cy="48" r="41" fill="none" stroke="{GOLD}" stroke-width="3.2"/><path d="{Lf.path()}" fill="{PAPER}"/></svg>')
json.dump(rep,open('chosen-report.json','w'),indent=1); print(json.dumps(rep))
