# Usage: python3 sito/tools/crop-constellation.py wide.svg 190 690  (wide.svg = the plot-wide <svg> from public/index.html; prints the plot-narrow <svg>)
# Build the narrow constellation by cropping the wide one: same scale, same spacing, fewer people.
import re, sys
w = open(sys.argv[1]).read(); a, b = float(sys.argv[2]), float(sys.argv[3]); H = 290
W = b - a
inner = w[w.index('>') + 1:w.rindex('</svg>')]
# split into top-level elements
els = re.findall(r'<g class="(?:flecks|medallion)".*?</g>(?=\s*<(?:path|circle|g)|\s*$)|<path[^>]*/>|<circle[^>]*/>', inner, re.S)
out = []
def inx(x, m=0): return a + m <= x <= b - m
for e in els:
    if 'class="trim"' in e or 'class="ticks"' in e: continue
    if e.startswith('<g class="flecks"'):
        keep = []
        for f in re.findall(r'<(?:path|circle)[^>]*/>', e):
            nums = [float(n) for n in re.findall(r'(?:cx="|d="M)([\d.]+)', f)]
            if nums and inx(nums[0], 14): keep.append(f)
        out.append('<g class="flecks">' + ''.join(keep) + '</g>'); continue
    if 'class="medallion"' in e:
        x = float(re.search(r'translate\(([\d.]+)', e).group(1)); s = float(re.search(r'scale\(([\d.]+)', e).group(1))
        if inx(x, 31 * s + 12): out.append(re.sub(r' style="--d:[^"]*"', '', e))
        continue
    if 'class="scribe"' in e or 'class="spark"' in e:
        x = float(re.search(r'(?:cx="|d="M)([\d.]+)', e).group(1))
        if inx(x, 10): out.append(e)
        continue
    m = re.search(r'd="M([\d.]+) [\d.]+Q[\d. ]+ ([\d.]+) [\d.]+"', e)
    if m and inx(float(m.group(1)), 6) and inx(float(m.group(2)), 6): out.append(e)
# a grain (the dashed shadow beside a thread) stays only if its thread stayed
import math
ends = [tuple(map(float, re.search(r'M([\d.]+) ([\d.]+)Q[\d. ]+ ([\d.]+) ([\d.]+)', e).groups())) for e in out if 'pathLength' in e]
def near(e):
    m = re.search(r'M([\d.]+) ([\d.]+)Q[\d. ]+ ([\d.]+) ([\d.]+)', e); x1, y1, x2, y2 = map(float, m.groups())
    return any(min(math.hypot(x1-a1, y1-b1)+math.hypot(x2-a2, y2-b2), math.hypot(x1-a2, y1-b2)+math.hypot(x2-a1, y2-b1)) < 90 for a1, b1, a2, b2 in ends)
out = [e for e in out if 'class="grain"' not in e or near(e)]
body = '\n'.join(out)
# shift every x by -a via a group transform; frame redrawn for the new width
ticks = []
for i, x in enumerate(range(24, int(W) - 10, 12)):
    t = 6 if (i + 2) % 4 == 0 else 3; ticks.append(f'M{x} 10v{t}M{x} 280v-{t}')
for i, y in enumerate(range(26, 270, 14)):
    t = 6 if i % 3 == 0 else 3; ticks.append(f'M10 {y}h{t}M{W-10:g} {y}h-{t}')
frame = f'<path class="trim" d="M1 1h{W-2:g}v288H1ZM10 10h{W-20:g}v270H10Z"/><path class="ticks" d="{"".join(ticks)}"/>'
print(f'<svg class="plate plot-narrow" viewBox="0 0 {W:g} {H}" aria-hidden="true" focusable="false">\n{frame}<g transform="translate({-a:g} 0)">\n{body}\n</g>\n</svg>')
