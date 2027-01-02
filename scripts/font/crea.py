#!/usr/bin/env python3
"""Disegna «Sheep Agents Wool», il carattere di lana del gioco. Originale, licenza MIT.

Ogni lettera è uno scheletro di tratti (GLYPHS) ingrossato e coperto di batuffoli tutti calcolati qui.
I titoli sono un carattere a colori (COLR versione 0, letto anche da Safari): orlo, ombra e lana sono tre
strati sovrapposti. Chi non legge i colori vede la sagoma piena, nel colore del testo. I testi piccoli
hanno un disegno loro, in corsivo e senza orlo, che prende il colore del testo.

  pip install fonttools brotli shapely numpy
  python3 scripts/font/crea.py [cartella]     oltre al .woff2 del gioco scrive lì anche il .ttf da installare
"""
import math
import re
import sys
from pathlib import Path

import numpy as np
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from shapely.affinity import affine_transform, translate
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

VERSION = '1.000'
ROOT = Path(__file__).resolve().parents[2]

# Colori del gioco: nero degli occhiali, ombra della lana, lana.
INK, SHADE, WOOL = '#221d29', '#e3d5c1', '#fffaf0'
# Inclinazione del corsivo.
LEAN = math.tan(math.radians(10))


class Style:
    """Una versione del carattere. Misure: mezzo spessore del tratto, raggio dei batuffoli, distanza
    tra l'uno e l'altro, spostamento dell'ombra; per maiuscole, minuscole e accenti."""

    def __init__(self, file, family, style, weight, big, small, mark, edge, gap, lean=0.0, space=250, tight=12):
        self.file, self.family, self.style, self.weight = file, family, style, weight
        self.big, self.small, self.mark = big, small, mark
        self.edge = edge  # spessore dell'orlo; 0 = senza strati, prende il colore del testo
        self.gap = gap  # aria tra una lettera e l'altra
        self.lean, self.space = lean, space
        self.tight = tight  # accostamenti più piccoli di così non si scrivono, per non pesare


STYLES = [
    # Titoli: lana con orlo e ombra.
    Style('sheep-agents-wool', 'Sheep Agents Wool', 'Regular', 400, (82, 54, 84, 19), (65, 43, 65, 14), (45, 33, 50, 10), 27, 14),
    # Testi: niente orlo, batuffoli grandi per quanto il tratto è sottile, o a 14 px non si vedrebbero.
    Style('sheep-agents-wool-text', 'Sheep Agents Wool Text', 'Italic', 400, (50, 36, 62, 0), (47, 34, 58, 0), (34, 26, 44, 0), 0, 62, LEAN, 240, 25),
    Style('sheep-agents-wool-text-bold', 'Sheep Agents Wool Text', 'Bold Italic', 700, (64, 44, 75, 0), (58, 41, 69, 0), (40, 30, 48, 0), 0, 54, LEAN, 230, 25),
    # Titoli delle finestre e pulsanti principali.
    Style('sheep-agents-wool-text-black', 'Sheep Agents Wool Text', 'Black Italic', 900, (82, 51, 92, 0), (74, 46, 80, 0), (48, 35, 54, 0), 0, 46, LEAN, 230, 25),
]

# Scheletri: M e L come in SVG, con y verso l'alto e lo zero sulla riga (al centro del tratto);
# A cx cy rx ry da a = arco in gradi, antiorario se «a» è maggiore di «da». O = punto.
CAPS = {
    'A': 'M0 0L205 560L410 0 M55 135L355 135',
    'B': 'M0 0L0 560L140 560A140 430 140 130 90 -90L0 300 M140 300A150 150 155 150 90 -90L0 0',
    'C': 'A215 280 215 280 48 312',
    'D': 'M0 0L0 560L120 560A120 280 240 280 90 -90L0 0',
    'E': 'M290 560L0 560L0 0L290 0 M0 285L235 285',
    'F': 'M290 560L0 560L0 0 M0 275L235 275',
    'G': 'A220 280 220 280 48 350L437 265L265 265',
    'H': 'M0 0L0 560 M320 0L320 560 M0 285L320 285',
    'I': 'M0 560L210 560 M105 560L105 0 M0 0L210 0',
    'J': 'M240 560L240 150A120 150 120 150 0 -165',
    'K': 'M0 0L0 560 M305 560L10 215 M115 335L325 0',
    'L': 'M0 560L0 0L275 0',
    'M': 'M0 0L0 560L215 175L430 560L430 0',
    'N': 'M0 0L0 560L330 0L330 560',
    'O': 'A230 280 230 280 90 450',
    'P': 'M0 0L0 560L140 560A140 405 160 155 90 -90L0 250',
    'Q': 'A230 280 230 280 90 450 M275 150L435 -25',
    'R': 'M0 0L0 560L140 560A140 412 160 148 90 -90L0 264 M160 264L310 0',
    'S': 'A170 423 165 137 28 270A170 143 175 143 90 -150',
    'T': 'M0 560L370 560 M185 560L185 0',
    'U': 'M0 560L0 180A170 180 170 180 180 360L340 560',
    'V': 'M0 560L190 0L380 560',
    'W': 'M0 560L140 0L280 420L420 0L560 560',
    'X': 'M0 560L330 0 M330 560L0 0',
    'Y': 'M0 560L180 260L360 560 M180 260L180 0',
    'Z': 'M0 560L320 560L0 0L330 0',
    'Æ': 'M0 0L250 560L540 560 M310 560L310 0L540 0 M90 165L310 165 M310 285L495 285',
    'Œ': 'M330 560L230 560A230 280 230 280 90 270L330 0 M350 560L350 0 M330 560L620 560 M350 285L575 285 M330 0L620 0',
    'Ø': 'A230 280 230 280 90 450 M50 -35L410 595',
    '0': 'A185 280 185 280 90 450',
    '1': 'M0 430L150 560L150 0 M10 0L290 0',
    '2': 'A160 405 160 155 165 -25L5 0L330 0',
    '3': 'A150 428 150 132 150 -90L110 296 M140 296A150 148 165 148 90 -150',
    '4': 'M260 0L260 560L0 165L375 165',
    '5': 'M295 560L40 560L20 310A150 180 165 180 125 -150',
    '6': 'M265 560A330 190 330 380 110 180 A170 175 170 175 180 540',
    '7': 'M0 560L330 560L110 0',
    '8': 'A165 425 140 135 90 450 M165 290A165 145 170 145 90 450',
    '9': 'M85 0A10 370 330 380 -70 0 A170 385 170 175 0 360',
    '!': 'M0 560L0 215 O0 5',
    '?': 'A150 420 150 140 160 -60L150 265L150 205 O150 5',
    '&': 'M350 0L90 395A165 445 105 115 205 -40L70 260A150 135 150 135 130 300L350 250',
    '/': 'M0 -40L240 600', '\\': 'M0 600L240 -40', '|': 'M0 -90L0 640',
    '(': 'A290 280 290 430 125 235', ')': 'A-150 280 290 430 55 -55',
    '[': 'M130 640L0 640L0 -80L130 -80', ']': 'M0 640L130 640L130 -80L0 -80',
    '{': 'M170 640L80 620L80 330L0 280L80 230L80 -60L170 -80', '}': 'M0 640L90 620L90 330L170 280L90 230L90 -60L0 -80',
    '€': 'A265 280 215 280 48 312 M-20 350L270 350 M-20 205L250 205',
    '£': 'M320 440A190 420 120 140 20 180L70 120L0 0L320 0 M0 260L240 260',
    '$': 'A170 423 165 137 28 270A170 143 175 143 90 -150 M170 650L170 -90',
    '%': 'A90 455 90 105 90 450 M390 560L90 0 A390 105 90 105 90 450',
    '¡': 'M0 345L0 0 O0 555', '¿': 'A150 140 150 140 340 120L150 295L150 355 O150 555',
    '@': 'M430 130L430 330A320 290 110 130 0 360 M430 200A520 200 90 110 180 360A320 280 290 330 -10 290',
    '#': 'M130 560L80 0 M330 560L280 0 M0 380L410 380 M0 180L410 180',
}
LOWS = {
    'a': 'M25 335A140 280 130 110 150 0L270 0 M270 215L130 215A130 108 130 108 90 270L270 20',
    'b': 'M0 0L0 585 A145 195 145 195 180 540',
    'c': 'A155 195 155 195 48 312',
    'd': 'M290 0L290 585 A145 195 145 195 0 360',
    'e': 'M0 190L305 190A155 195 155 195 0 310',
    'f': 'M85 0L85 470A190 470 105 115 180 65 M0 375L210 375',
    'g': 'M290 390L290 -60A150 -60 140 135 0 -150 M290 195A145 195 145 195 0 360',
    'h': 'M0 0L0 585 M0 240A135 240 135 150 180 0L270 0',
    'i': 'M0 0L0 390 O0 570',
    'j': 'M130 390L130 -70A30 -70 100 125 0 -130 O130 570',
    'k': 'M0 0L0 585 M235 390L10 155 M95 240L250 0',
    'l': 'M0 0L0 585',
    'm': 'M0 0L0 390 M0 260A110 260 110 130 180 0L220 0 M220 260A330 260 110 130 180 0L440 0',
    'n': 'M0 0L0 390 M0 240A135 240 135 150 180 0L270 0',
    'o': 'A158 195 158 195 90 450',
    'p': 'M0 -190L0 390 A145 195 145 195 180 540',
    'q': 'M290 -190L290 390 A145 195 145 195 0 360',
    'r': 'M0 0L0 390 M0 220A150 220 150 170 180 65',
    's': 'A130 292 125 98 28 270A130 97 135 97 90 -150',
    't': 'M95 530L95 100A190 100 95 100 180 290 M0 385L210 385',
    'u': 'M0 390L0 140A135 140 135 140 180 360 M270 390L270 0',
    'v': 'M0 390L140 0L280 390',
    'w': 'M0 390L110 0L220 300L330 0L440 390',
    'x': 'M0 390L255 0 M255 390L0 0',
    'y': 'M0 390L145 20 M285 390L120 -60A35 -65 90 125 0 -110',
    'z': 'M0 390L250 390L0 0L260 0',
    'æ': 'M25 335A140 280 130 110 150 0L270 190 M270 215L130 215A130 108 130 108 90 270A150 120 120 120 270 360 M270 190L560 190A415 195 145 195 0 310',
    'œ': 'A150 195 150 195 90 450 M300 190L595 190A448 195 147 195 0 310',
    'ø': 'A158 195 158 195 90 450 M35 -40L281 430',
    'ß': 'M0 0L0 440A125 440 125 145 180 -60L130 320A140 155 150 155 70 -120',
    'ı': 'M0 0L0 390', 'ȷ': 'M130 390L130 -70A30 -70 100 125 0 -130',
    '.': 'O0 5', ',': 'M15 10L-25 -95', ':': 'O0 5 O0 330', ';': 'M15 10L-25 -95 O15 330', '…': 'O0 5 O200 5 O400 5',
    "'": 'M0 590L0 470', '"': 'M0 590L0 470 M165 590L165 470', '’': 'M20 590L-20 480', '‘': 'M-20 590L20 480',
    '”': 'M20 590L-20 480 M185 590L145 480', '“': 'M-20 590L20 480 M145 590L185 480',
    '-': 'M0 220L170 220', '–': 'M0 220L330 220', '—': 'M0 220L560 220', '_': 'M0 -90L360 -90', '·': 'O0 240', '•': 'O0 240',
    '+': 'M0 240L310 240 M155 395L155 85', '−': 'M0 240L310 240', '=': 'M0 330L310 330 M0 140L310 140',
    '×': 'M0 365L250 115 M250 365L0 115', '÷': 'M0 240L310 240 O155 425 O155 55',
    '<': 'M270 410L0 240L270 70', '>': 'M0 410L270 240L0 70', '~': 'M0 200L90 275L210 205L300 280', '^': 'M0 400L120 570L240 400',
    '*': 'M120 590L120 330 M5 525L235 395 M5 395L235 525', '°': 'A85 500 85 85 90 450',
    '«': 'M150 360L0 205L150 50 M355 360L205 205L355 50', '»': 'M0 360L150 205L0 50 M205 360L355 205L205 50',
    '‹': 'M150 360L0 205L150 50', '›': 'M0 360L150 205L0 50',
}

# Accenti: centrati su x = 0, con lo zero appena sopra la lettera.
MARKS = {
    'grave': 'M-60 95L45 15', 'acute': 'M60 95L-45 15', 'circumflex': 'M-95 15L0 100L95 15', 'caron': 'M-95 100L0 15L95 100',
    'tilde': 'M-110 30L-40 75L40 30L110 75', 'dieresis': 'O-85 45 O85 45', 'ring': 'A0 65 62 62 90 450',
    'cedilla': 'M0 -25L10 -80L-60 -120',
}
ACCENTS = {
    'grave': 'ÀÈÌÒÙàèìòù', 'acute': 'ÁÉÍÓÚÝáéíóúý', 'circumflex': 'ÂÊÎÔÛâêîôû', 'tilde': 'ÃÑÕãñõ',
    'dieresis': 'ÄËÏÖÜŸäëïöüÿ', 'ring': 'Åå', 'cedilla': 'Çç', 'caron': 'ŠŽšž',
}
PLAIN = str.maketrans('ÀÈÌÒÙàèìòùÁÉÍÓÚÝáéíóúýÂÊÎÔÛâêîôûÃÑÕãñõÄËÏÖÜŸäëïöüÿÅåÇçŠŽšž',
                      'AEIOUaeıouAEIOUYaeıouyAEIOUaeıouANOanoAEIOUYaeıouyAaCcSZsz')


def strokes(path, lean):
    """Da uno scheletro alle linee spezzate e ai punti, inclinati se serve."""
    lines, dots, now = [], [], None
    for op, args in re.findall(r'([MLAO])([^MLAO]*)', path):
        n = [float(v) for v in args.split()]
        if op == 'O':
            dots.append((n[0], n[1]))
            continue
        if op == 'M':
            now = [(n[0], n[1])]
            lines.append(now)
        elif op == 'L':
            now.append((n[0], n[1]))
        else:
            cx, cy, rx, ry, a, b = n
            steps = max(2, round(abs(b - a) / 5))
            arc = [(cx + rx * math.cos(math.radians(a + (b - a) * i / steps)), cy + ry * math.sin(math.radians(a + (b - a) * i / steps))) for i in range(steps + 1)]
            if now and math.dist(now[-1], arc[0]) < 90:
                now.extend(arc)
            else:
                now = arc
                lines.append(now)
    tilt = lambda pts: [(x + y * lean, y) for x, y in pts]
    return [tilt(l) for l in lines], tilt(dots)


def fluff(path, size, lean):
    """Ingrossa i tratti e mette i batuffoli lungo tutto il bordo."""
    r, puff, step, _ = size
    lines, dots = strokes(path, lean)
    base = r - 7
    thick = lambda w: unary_union([LineString(l).buffer(w, quad_segs=24) for l in lines] + [Point(p).buffer(w * 1.08, quad_segs=24) for p in dots])
    body = thick(base)
    # L'anima è più stretta, così tra un batuffolo e l'altro resta la fessura.
    tufts = [thick(base - puff * 0.3)]
    for poly in parts(body):
        for hole, ring in enumerate([poly.exterior, *poly.interiors]):
            count = max(5, round(ring.length / step))
            side = (1 if ring.is_ccw else -1) * (-1 if hole else 1)
            for i in range(count):
                # Un po' di irregolarità, sempre la stessa: la lana fatta col righello non sembra lana.
                wob = math.sin(i * 2.4 + len(path)) * 0.09
                d = (i + 0.5 + wob) * ring.length / count
                p, a, b = ring.interpolate(d), ring.interpolate((d - 3) % ring.length), ring.interpolate((d + 3) % ring.length)
                tx, ty = b.x - a.x, b.y - a.y
                long = math.hypot(tx, ty) or 1
                k = puff * (1 + math.sin(i * 1.7 + len(path)) * 0.05)
                deep = k - 7
                tufts.append(Point(p.x - side * ty / long * deep, p.y + side * tx / long * deep).buffer(k, quad_segs=24))
    shape = unary_union(tufts)
    # Buchi minuscoli tra un batuffolo e l'altro: non sono lettere.
    return unary_union([Polygon(p.exterior, [h for h in p.interiors if Polygon(h).area > 500]) for p in parts(shape)])


def parts(shape):
    if shape.is_empty:
        return []
    return [g for g in (shape.geoms if hasattr(shape, 'geoms') else [shape]) if isinstance(g, Polygon)]


def layers(shape, shift, width):
    edge = unary_union([Polygon(p.exterior, [h for h in p.interiors if Polygon(h).area > 300]) for p in parts(shape.buffer(width, quad_segs=16))])
    lit = shape.intersection(translate(shape, -shift * 0.55, shift))
    return edge, shape, MultiPolygon([p for p in parts(lit.buffer(-1).buffer(1)) if p.area > 400])


def quads(ring):
    """Da un contorno fitto di punti a poche curve, tenendo gli spigoli tra i batuffoli."""
    pts = np.array(ring.coords[:-1])
    pts = pts[np.linalg.norm(pts - np.roll(pts, 1, 0), axis=1) > 0.4]
    a, b = pts - np.roll(pts, 1, 0), np.roll(pts, -1, 0) - pts
    turn = np.abs(np.degrees(np.arctan2(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0], (a * b).sum(1))))
    sharp = np.flatnonzero(turn > 16)
    if len(sharp) < 2:
        sharp = np.array([0, len(pts) // 3, 2 * len(pts) // 3])
    out = []

    def fit(run):
        p, q = run[0], run[-1]
        if len(run) == 2:
            out.append((None, q))
            return
        d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(run, axis=0), axis=1))])
        t = (d / d[-1])[:, None]
        w = 2 * t * (1 - t)
        c = (w * (run - (1 - t) ** 2 * p - t ** 2 * q)).sum(0) / (w ** 2).sum()
        if np.linalg.norm((1 - t) ** 2 * p + w * c + t ** 2 * q - run, axis=1).max() > 1.3:
            m = len(run) // 2
            fit(run[:m + 1])
            fit(run[m:])
        else:
            out.append((c, q))

    for s, e in zip(sharp, [*sharp[1:], sharp[0] + len(pts)]):
        fit(pts[np.arange(s, e + 1) % len(pts)])
    return pts[sharp[0]], out


def draw(shape):
    pen = TTGlyphPen(None)
    whole = lambda p: (round(float(p[0])), round(float(p[1])))
    for poly in parts(shape):
        poly = orient(poly, -1)
        for ring in [poly.exterior, *poly.interiors]:
            start, curves = quads(ring)
            pen.moveTo(whole(start))
            for c, p in curves:
                pen.lineTo(whole(p)) if c is None else pen.qCurveTo(whole(c), whole(p))
            pen.closePath()
    return pen.glyph()


def profiles(edge, lo=-320, hi=1000, row=12):
    """Per ogni riga, dove comincia e dove finisce la lettera: serve ad accostarle."""
    left, right = [], []
    x0, _, x1, _ = edge.bounds
    for y in range(lo, hi, row):
        cut = edge.intersection(LineString([(x0 - 9, y), (x1 + 9, y)]))
        left.append(1e5 if cut.is_empty else cut.bounds[0])
        right.append(-1e5 if cut.is_empty else cut.bounds[2])
    spread = lambda v, f: f([np.roll(v, k) for k in range(-3, 4)], axis=0)
    return spread(np.array(left), np.min), spread(np.array(right), np.max)


def upright(shape, lean):
    """Ingombro della lettera come se fosse dritta: nel corsivo la punta in alto sporge sulla vicina."""
    return skewed(shape, lean).bounds


def skewed(shape, lean):
    return affine_transform(shape, [1, -lean, 0, 1, 0, 0])


def build(st):
    shapes = {}
    for table, size in ((CAPS, st.big), (LOWS, st.small)):
        for ch, path in table.items():
            shapes[ch] = (translate(fluff(path, size, st.lean), size[0] * st.lean, size[0]), size[3])
    for mark, letters in ACCENTS.items():
        for ch in letters:
            base, shift = shapes[ch.translate(PLAIN)]
            x0, y0, x1, y1 = upright(base, st.lean)
            top = 0 if mark == 'cedilla' else y1 + max(st.edge * 0.6, 14) + st.mark[0]
            sign = translate(fluff(MARKS[mark], st.mark, st.lean), (x0 + x1) / 2 + top * st.lean, top)
            shapes[ch] = (unary_union([base, sign]), shift)
    del shapes['ȷ']

    glyphs, metrics, cmap, colors, sides = {}, {}, {}, {}, {}
    order = ['.notdef', 'space']
    empty = TTGlyphPen(None).glyph()
    box = Polygon([(60, 0), (400, 0), (400, 700), (60, 700)], [[(110, 50), (350, 50), (350, 650), (110, 650)]])
    glyphs['.notdef'], metrics['.notdef'] = draw(box), 460
    glyphs['space'], metrics['space'] = empty, st.space
    cmap[32] = cmap[160] = 'space'
    extra = []
    spans = [upright(shapes[c][0], st.lean) for c in '0123456789']
    digit = max(b[2] - b[0] for b in spans)
    for ch in sorted(shapes):
        shape, shift = shapes[ch]
        x0, _, x1, _ = upright(shape, st.lean)
        room = st.edge + st.gap / 2
        # Nei testi le cifre sono larghe uguali, o il tempo che scorre ballerebbe.
        wide = digit if not st.edge and ch.isdigit() else x1 - x0
        shape = translate(shape, room - x0 + (wide - (x1 - x0)) / 2, 0)
        name = f'uni{ord(ch):04X}'
        edge, shade, lit = layers(shape, shift, st.edge) if st.edge else (shape, shape, None)
        order.append(name)
        cmap[ord(ch)] = name
        glyphs[name], metrics[name] = draw(shade), round(wide + room * 2)
        sides[ch] = (*profiles(edge), metrics[name])
        if not st.edge:
            continue
        for tag, layer in (('edge', edge), ('lit', lit)):
            extra.append(f'{name}.{tag}')
            glyphs[extra[-1]], metrics[extra[-1]] = draw(layer), metrics[name]
        colors[name] = [(f'{name}.edge', 0), (name, 1), (f'{name}.lit', 2)]
    order += extra

    # Accostamento: due lettere si avvicinano finché gli orli distano quanto quelli di due aste.
    pairs = []
    letters = [c for c in shapes if c.isalpha() or c in '.,’-']
    for a in letters:
        for b in letters:
            k = min(0, max(-110, round(st.gap - float((sides[b][0] + sides[a][2] - sides[a][1]).min()))))
            if k <= -st.tight:
                pairs.append(f'pos uni{ord(a):04X} uni{ord(b):04X} {k};')

    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    glyf = fb.font['glyf']
    fb.setupHorizontalMetrics({n: (metrics[n], getattr(glyf[n], 'xMin', 0)) for n in order})
    # Nei testi la riga è alta un filo meno che con Figtree (1,2), contando il `size-adjust` di style.css: le finestre sono misurate su quella.
    up, down = (930, 270) if st.edge else (868, 246)
    fb.setupHorizontalHeader(ascent=up, descent=-down)
    fb.setupOS2(version=4, sTypoAscender=up, sTypoDescender=-down, sTypoLineGap=0, usWinAscent=1010, usWinDescent=330, sxHeight=512, sCapHeight=708,
                usWeightClass=st.weight, achVendID='SHEP', fsType=0, fsSelection=0x80 | (0x01 if st.lean else 0x40) | (0x20 if st.weight == 700 else 0))
    full = st.family if st.style == 'Regular' else f'{st.family} {st.style}'
    fb.setupNameTable({
        'copyright': 'Copyright (c) 2026 Umberto Cicero', 'familyName': st.family, 'styleName': st.style, 'uniqueFontIdentifier': f'{full} {VERSION}',
        'fullName': full, 'version': f'Version {VERSION}', 'psName': st.family.replace(' ', '') + '-' + st.style.replace(' ', ''),
        'licenseDescription': 'MIT License', 'licenseInfoURL': 'https://opensource.org/license/mit',
    })
    fb.font['head'].macStyle = (1 if st.weight == 700 else 0) | (2 if st.lean else 0)
    fb.setupPost(italicAngle=-10 if st.lean else 0)
    rgba = lambda h: tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)) + (1,)
    if st.edge:
        fb.setupCOLR(colors, version=0)
        fb.setupCPAL([[rgba(INK), rgba(SHADE), rgba(WOOL)]])
    addOpenTypeFeaturesFromString(fb.font, 'languagesystem DFLT dflt; languagesystem latn dflt; feature kern {\n' + '\n'.join(pairs) + '\n} kern;')
    # Stessa data ogni volta: rifacendolo senza cambiare nulla il file resta identico.
    fb.font['head'].created = fb.font['head'].modified = 3881779200
    fb.font.recalcTimestamp = False
    if len(sys.argv) > 1:
        out = Path(sys.argv[1])
        out.mkdir(parents=True, exist_ok=True)
        fb.font.save(out / (fb.font['name'].getDebugName(6) + '.ttf'))
    fb.font.flavor = 'woff2'
    target = ROOT / f'src/assets/font/{st.file}.woff2'
    fb.font.save(target)
    print(f'{full}: {len(shapes)} caratteri, {len(pairs)} coppie accostate, {target.stat().st_size // 1024} KB')


for st in STYLES:
    build(st)
