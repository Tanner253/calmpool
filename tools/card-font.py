"""The letters of the fee replay's card as data: reads web/assets/fonts/inter-latin-wght-normal.woff2 (the site's
own Inter) and writes web-src/card-font.mjs, which web-src/raster.mjs draws from on the server. Run by hand, only
when the font changes; it needs Python with fontTools (and node on the path, to unpack the woff2 when Python has no
brotli). Nothing is downloaded.

    python tools/card-font.py

What is kept: every character the font has, but marks and invisible ones; its outline, its width and the pairs that
are kerned, at the lightest and the heaviest weight the card uses. The weights between lie on a straight line
between the two (checked here against the font itself). Left out: the font's optional touches (arrows from "->", a
raised hyphen between capitals), which change no word.
"""
import base64, copy, json, subprocess, sys, types, unicodedata, zlib
from pathlib import Path

try:
    import brotli  # noqa: F401
except ImportError:
    b = types.ModuleType('brotli')
    UNPACK = 'const c=[];process.stdin.on("data",x=>c.push(x)).on("end",()=>process.stdout.write(require("zlib").brotliDecompressSync(Buffer.concat(c))))'
    b.decompress = lambda d: subprocess.run(['node', '-e', UNPACK], input=d, capture_output=True, check=True).stdout
    b.error = Exception
    sys.modules['brotli'] = b

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'web' / 'assets' / 'fonts' / 'inter-latin-wght-normal.woff2'
OUT = ROOT / 'web-src' / 'card-font.mjs'
LIGHT, HEAVY = 450, 660
BETWEEN = (500, 600, 620, 640, 650)

font = TTFont(SRC)
cmap = {c: g for c, g in font.getBestCmap().items() if c == 32 or unicodedata.category(chr(c))[0] not in 'MCZ'}
chars = sorted(cmap)
names = [cmap[c] for c in chars]


def at(weight):
    return instancer.instantiateVariableFont(copy.deepcopy(font), {'wght': weight}, overlap=instancer.OverlapMode.KEEP_AND_DONT_SET_FLAGS)


def outline(f, name):
    """[(x, y, on the curve)] per contour, with a letter made of parts put together."""
    xy, ends, flags = f['glyf'][name].getCoordinates(f['glyf'])
    out, a = [], 0
    for e in ends:
        out.append([(int(round(xy[i][0])), int(round(xy[i][1])), flags[i] & 1) for i in range(a, e + 1)])
        a = e + 1
    return out


def kerns(f):
    """{(left, right): units} over the characters kept, the lookups of the kern feature one after the other."""
    gpos = f['GPOS'].table
    which = sorted({i for r in gpos.FeatureList.FeatureRecord if r.FeatureTag == 'kern' for i in r.Feature.LookupListIndex})
    total = {}
    for i in which:
        subs = [s.ExtSubTable if hasattr(s, 'ExtSubTable') else s for s in gpos.LookupList.Lookup[i].SubTable]
        assert all(s.LookupType == 2 for s in subs)
        for left in set(names):
            row = {}
            for s in subs:
                if left not in s.Coverage.glyphs:
                    continue
                if s.Format == 1:
                    for p in s.PairSet[s.Coverage.glyphs.index(left)].PairValueRecord:
                        row.setdefault(p.SecondGlyph, (p.Value1.XAdvance if p.Value1 and hasattr(p.Value1, 'XAdvance') else 0) or 0)
                else:
                    rec = s.Class1Record[s.ClassDef1.classDefs.get(left, 0)].Class2Record
                    for right in set(names):
                        v = rec[s.ClassDef2.classDefs.get(right, 0)].Value1
                        row.setdefault(right, (v.XAdvance if v and hasattr(v, 'XAdvance') else 0) or 0)
            for right, v in row.items():
                if v and 'space' not in (left, right):  # a browser sets each word on its own
                    total[left, right] = total.get((left, right), 0) + v
    return total


a, z = at(LIGHT), at(HEAVY)
worst = 0
for w in BETWEEN:
    f, t = at(w), (w - LIGHT) / (HEAVY - LIGHT)
    for n in names:
        for p, q, r in zip(outline(a, n), outline(z, n), outline(f, n)):
            for (x0, y0, _), (x1, y1, _), (x, y, _) in zip(p, q, r):
                worst = max(worst, abs(x0 + (x1 - x0) * t - x), abs(y0 + (y1 - y0) * t - y))
        worst = max(worst, abs(a['hmtx'][n][0] + (z['hmtx'][n][0] - a['hmtx'][n][0]) * t - f['hmtx'][n][0]))
assert worst <= 2, f'the weights between are {worst:.1f} units off a straight line'

glyphs = []
for n in names:
    p, q = outline(a, n), outline(z, n)
    assert [len(c) for c in p] == [len(c) for c in q]
    ends = [len(c) for c in p]
    flat = lambda k: [v for c0, c1 in zip(p, q) for i in range(len(c0)) for v in [c0[i][k] - (c0[i - 1][k] if i else 0)]]
    step = lambda k: [c1[i][k] - c0[i][k] for c0, c1 in zip(p, q) for i in range(len(c0))]
    on = [c0[i][2] for c0 in p for i in range(len(c0))]
    glyphs.append([a['hmtx'][n][0], z['hmtx'][n][0] - a['hmtx'][n][0], ends, ''.join(map(str, on)), flat(0), flat(1), step(0), step(1)])

# kerning by class: letters with the same row share it, and so do those with the same column
ka, kz = kerns(a), kerns(z)
cell = lambda l, r: (ka.get((l, r), 0), kz.get((l, r), 0))
rows, cols, left, right = {}, {}, [], []
for n in names:
    left.append(rows.setdefault(tuple(cell(n, m) for m in names), len(rows)))
for n in names:
    right.append(cols.setdefault(tuple(cell(m, n) for m in names), len(cols)))
pick = [left.index(i) for i in range(len(rows))], [right.index(i) for i in range(len(cols))]
grid = [[cell(names[i], names[j]) for j in pick[1]] for i in pick[0]]

data = {'em': font['head'].unitsPerEm, 'weights': [LIGHT, HEAVY], 'chars': ''.join(map(chr, chars)), 'glyphs': glyphs,
        'left': left, 'right': right, 'kern': [[c[0] for c in r] for r in grid], 'kernUp': [[c[1] - c[0] for c in r] for r in grid]}
raw = json.dumps(data, separators=(',', ':'), ensure_ascii=False).encode()
c = zlib.compressobj(9, zlib.DEFLATED, -15)
packed = base64.b64encode(c.compress(raw) + c.flush()).decode()
OUT.write_text(f"""// Made by tools/card-font.py from the site's own Inter (web/assets/fonts, SIL Open Font License: OFL-inter.txt there):
// {len(chars)} characters, outlines, widths and kerning at weights {LIGHT} and {HEAVY}. Deflated JSON; web-src/raster.mjs reads it.
export default '{packed}';
""", encoding='utf-8', newline='\n')
print(f'{len(chars)} characters, {len(rows)} x {len(cols)} kerning classes, {len(raw)} bytes, {OUT.stat().st_size} packed; the weights between are at most {worst:.2f} units off')
