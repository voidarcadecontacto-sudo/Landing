"""Objetos, comida, pergamino y avatares en pixel art de Void Arcade.

Todo el arte es original y se dibuja con código: sin red y determinista.
Uso:  python herramientas/pixel/objetos.py [--hoja ruta.png] [prefijo ...]
Necesita Pillow y numpy. Escribe en public/img/pixel/.
"""
import argparse
import base64
import io
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

RAIZ = Path(__file__).resolve().parents[2]
SALIDA = RAIZ / "public/img/pixel"

# Rampas de oscuro a claro: luz desde arriba a la izquierda.
RAMPAS = {
    "negro": "0E0C0B 141110 1D1917 272220 322B28 4A3B34 6B5348",
    "carbon": "1D1917 322B28 4A3B34 6B5348 94776A A99D94",
    "metal": "1D1917 322B28 4A3B34 6B5348 94776A A99D94 D2C7BE",
    "gris": "322B28 4A3B34 6B5348 94776A A99D94 D2C7BE",
    "naranja": "5A1F10 8A3018 B9431F EB7C4C F69466 FFC79A",
    "crema": "6B5348 94776A A99D94 D2C7BE F6EFE9",
    "dorado": "5A1F10 7A4A12 C9862B F2C46B FFE9A8",
    "verde": "163B2B 2A7A57 46AD7C 6BD69C C4F5D9",
    "morado": "1F1526 3A2648 5B3B6E 8E5FA8 C39AD6",
    "rojo": "3B0F0C 6E1A12 A32A1A D04A2C F08058",
    "perg": "4E2E17 7A4A28 A06C42 C08A5E D6A679 EBC89C",
    "pan": "5A2A10 8F4A1C C9772F E8A04C F7C878 FFE3A8",
    "carne": "240F0A 3E1C11 5E2D1A 82442A",
    "pielA": "7A3B2A B5674A E39B73 F8C59C FFE4C8",
    "pielB": "5E2A1A 94502F C67D4D E5A671 F8CC9B",
    "pielC": "3A1A12 63301E 8F4E30 B87045 DA9A66",
    "pielD": "26110C 432015 683824 8D5537 B47A50",
}
RAMPAS = {k: [tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) for c in v.split()]
          for k, v in RAMPAS.items()}
NEGRO = "0E0C0B"
SS = 8  # sobremuestreo para decidir cada pixel de una silueta


# ---------- siluetas (máscaras booleanas) ----------
class Arte:
    """Lienzo que recuerda la rampa y el tono de cada pixel."""

    def __init__(s, w, h):
        s.w, s.h = w, h
        s.rampas = []
        s.oy = 0  # desplaza en vertical lo que se dibuje después
        s.R = np.full((h, w), -1)
        s.I = np.zeros((h, w), int)

    # --- formas ---
    def _ras(s, f):
        im = Image.new("L", (s.w * SS, s.h * SS))
        f(ImageDraw.Draw(im))
        a = np.asarray(im, float).reshape(s.h, SS, s.w, SS).mean((1, 3))
        return a > 127

    def poli(s, *p):
        q = [(x * SS, (y + s.oy) * SS) for x, y in p]
        return s._ras(lambda d: d.polygon(q, fill=255))

    def curva(s, *p, n=10):
        """Polígono cerrado suavizado (Catmull-Rom)."""
        return s.poli(*_suave(p, True, n))

    def elip(s, cx, cy, rx, ry=None, giro=0):
        ry = rx if ry is None else ry
        c, e = math.cos(math.radians(giro)), math.sin(math.radians(giro))
        t = np.linspace(0, 2 * math.pi, 72, endpoint=False)
        return s.poli(*[(cx + rx * math.cos(k) * c - ry * math.sin(k) * e,
                         cy + rx * math.cos(k) * e + ry * math.sin(k) * c) for k in t])

    def rect(s, x, y, w, h, r=0):
        """Rectángulo en pixeles con esquinas recortadas en escalón."""
        y += s.oy
        m = np.zeros((s.h, s.w), bool)
        m[max(0, y):y + h, max(0, x):x + w] = True
        for j in range(r):
            k = max(1, round(r - math.sqrt(max(0, r * r - (r - j - .5) ** 2))))
            for yy in (y + j, y + h - 1 - j):
                if 0 <= yy < s.h:
                    m[yy, max(0, x):max(0, x + k)] = False
                    m[yy, max(0, x + w - k):max(0, x + w)] = False
        return m

    def trazo(s, p, g=1.0, suave=True, g2=None):
        """Línea de grosor g (o de g a g2)."""
        q = _suave(p, False, 12) if suave and len(p) > 2 else _densa(p)
        n = len(q)

        def f(d):
            for i, (x, y) in enumerate(q):
                r = (g if g2 is None else g + (g2 - g) * i / max(1, n - 1)) / 2 * SS
                d.ellipse([x * SS - r, (y + s.oy) * SS - r, x * SS + r, (y + s.oy) * SS + r], fill=255)
        return s._ras(f)

    # --- pintura ---
    def _rid(s, r):
        if isinstance(r, str):
            r = RAMPAS[r] if r in RAMPAS else [hexa(r)]
        if r not in s.rampas:
            s.rampas.append(r)
        return s.rampas.index(r)

    def pinta(s, m, rampa, vol=0, base=.55, gan=.55, lin=None, tram=0, dx=-1, dy=-1.2,
              lo=0, hi=None, recorte=None):
        """Rellena m. vol = radio del abombado; lin = color del contorno exterior."""
        if recorte is not None:
            m = m & recorte
        if lin:
            c = _crece(m) & ~m
            if recorte is not None:
                c &= recorte
            s.R[c], s.I[c] = s._rid(lin), 0
        k = s._rid(rampa)
        n = len(s.rampas[k])
        hi = n - 1 if hi is None else min(hi, n - 1)
        if vol and m.any():
            v = base + gan * _luz(m, vol, dx, dy)
        else:
            v = np.full(m.shape, base)
        v = lo + v * (hi - lo + 1)
        if tram:
            yy, xx = np.indices(m.shape)
            v = v + ((xx + yy) % 2 - .5) * tram
        i = np.clip(np.floor(v), lo, hi).astype(int)
        if vol and not tram:
            i = _limpia(i, m)
        s.R[m], s.I[m] = k, i[m]
        return m

    def tono(s, m, d):
        """Sube o baja la rampa dentro de m (luces y sombras pintadas a mano)."""
        for y, x in zip(*np.nonzero(m & (s.R >= 0))):
            s.I[y, x] = min(max(s.I[y, x] + d, 0), len(s.rampas[s.R[y, x]]) - 1)

    def tex(s, x, y, filas, colores, espejo=False):
        """Estampa dibujada a mano: cada letra es un color; '.' no pinta."""
        y += s.oy
        for j, f in enumerate(filas.strip("\n").split("\n")):
            f = f.strip()
            for i, c in enumerate(f[::-1] if espejo else f):
                if c != "." and 0 <= y + j < s.h and 0 <= x + i < s.w:
                    v = colores[c]
                    if isinstance(v, int):
                        s.I[y + j, x + i] = np.clip(s.I[y + j, x + i] + v, 0,
                                                    len(s.rampas[s.R[y + j, x + i]]) - 1)
                    else:
                        s.R[y + j, x + i], s.I[y + j, x + i] = s._rid(v), 0

    def px(s, color, *pts):
        k = s._rid(color)
        for x, y in pts:
            y += s.oy
            if 0 <= x < s.w and 0 <= y < s.h:
                s.R[y, x], s.I[y, x] = k, 0

    def borra(s, m):
        s.R[m] = -1

    def lleno(s):
        return s.R >= 0

    def contorno(s, color=NEGRO):
        m = s.lleno()
        c = _crece(m) & ~m
        s.R[c], s.I[c] = s._rid(color), 0

    def filo(s, m, color="F69466", dx=1, dy=0):
        """Luz de borde: pixeles de m cuyo vecino (dx, dy) queda fuera."""
        c = m & ~_mueve(m, -dx, -dy)
        s.R[c], s.I[c] = s._rid(color), 0

    def img(s):
        a = np.zeros((s.h, s.w, 4), np.uint8)
        for y in range(s.h):
            for x in range(s.w):
                if s.R[y, x] >= 0:
                    a[y, x] = (*s.rampas[s.R[y, x]][s.I[y, x]], 255)
        return Image.fromarray(a).copy()


def hexa(c):
    return tuple(int(c.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4))


def _densa(p):
    q = []
    for (a, b), (c, d) in zip(p, p[1:]):
        n = max(2, int(math.hypot(c - a, d - b) * 3))
        q += [(a + (c - a) * i / n, b + (d - b) * i / n) for i in range(n)]
    return q + [p[-1]]


def _suave(p, cerrada, n):
    p = list(p)
    e = p[-1:] + p + p[:2] if cerrada else p[:1] + p + p[-1:]
    q = []
    for a, b, c, d in zip(e, e[1:], e[2:], e[3:]):
        for i in range(n):
            t = i / n
            q.append(tuple(.5 * (2 * b[k] + (c[k] - a[k]) * t
                                 + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t
                                 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3) for k in (0, 1)))
    return q if cerrada else q + [p[-1]]


def _mueve(m, dx, dy):
    o = np.zeros_like(m)
    h, w = m.shape
    o[max(0, dy):h + min(0, dy), max(0, dx):w + min(0, dx)] = \
        m[max(0, -dy):h + min(0, -dy), max(0, -dx):w + min(0, -dx)]
    return o


def _crece(m):
    return m | _mueve(m, 1, 0) | _mueve(m, -1, 0) | _mueve(m, 0, 1) | _mueve(m, 0, -1)


def _luz(m, r, dx, dy):
    """Lambert de una silueta abombada con radio r: de -1 a 1."""
    b = np.pad(m, r + 2)
    d = np.zeros(b.shape)
    fy, fx = np.nonzero(~b & (_crece(b)))
    iy, ix = np.nonzero(b)
    d[iy, ix] = np.sqrt(((iy[:, None] - fy) ** 2 + (ix[:, None] - fx) ** 2).min(1))
    t = np.clip(d, 0, r)
    z = np.sqrt(np.maximum(0, r * r - (r - t) ** 2))
    for _ in range(2):
        q = np.pad(z, 1, mode="edge")
        z = sum(q[1 + j:q.shape[0] - 1 + j, 1 + i:q.shape[1] - 1 + i]
                for j in (-1, 0, 1) for i in (-1, 0, 1)) / 9
    gy, gx = np.gradient(z)
    n = np.sqrt(gx ** 2 + gy ** 2 + 1)
    l = math.sqrt(dx * dx + dy * dy + 1)
    v = (-gx * dx - gy * dy + 1) / n / l
    return ((v - 1 / l) * 1.25)[r + 2:-r - 2, r + 2:-r - 2]


def _limpia(i, m):
    """Quita pixeles huérfanos: solo quedan manchas de color limpias."""
    i = i.copy()
    h, w = m.shape
    for _ in range(2):
        o = i.copy()
        for y, x in zip(*np.nonzero(m)):
            v = [o[b, a] for a, b in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
                 if 0 <= a < w and 0 <= b < h and m[b, a]]
            if v and v.count(o[y, x]) == 0:
                i[y, x] = max(set(v), key=lambda k: (v.count(k), -abs(k - o[y, x])))
    return i


def tira(cuadros):
    """Une cuadros iguales en fila."""
    w, h = cuadros[0].size
    t = Image.new("RGBA", (w * len(cuadros), h))
    for i, c in enumerate(cuadros):
        t.paste(c, (i * w, 0))
    return t


PIEZAS = {}  # nombre -> (función, cuadros, qué es)


def pieza(nombre, que, cuadros=1):
    def deco(f):
        PIEZAS[nombre] = (f, cuadros, que)
        return f
    return deco


# ---------- marca ----------
def esp(m):
    """Une una máscara con su reflejo."""
    return m | m[:, ::-1]


@pieza("mascara", "máscara del logo con volumen")
def mascara():
    """Laca negra, filos naranja y cuernos encendidos."""
    a = Arte(64, 64)
    cara = esp(a.curva((32, 11), (24, 12), (16, 18), (10, 27), (10, 34), (14, 40), (17, 48),
                       (25, 57), (29, 62), (32, 63)))
    a.pinta(cara, "negro", vol=13, base=.50, gan=.62, lo=2, hi=6, tram=.55)
    a.filo(cara, "EB7C4C", 1, 0)
    a.filo(cara, "F69466", -1, 0)
    a.filo(cara, "B9431F", 0, 1)
    # frente: casco con pliegue y gema
    casco = esp(a.curva((32, 9), (25, 11), (20, 17), (21, 26), (27, 31), (32, 33)))
    a.pinta(casco, "negro", vol=9, base=.58, gan=.65, lo=2, hi=6, lin="B9431F")
    a.tono(esp(a.trazo([(26, 14), (25, 20), (27, 27)], 1.4)) & casco, -1)
    a.tex(27, 12, """
        ....oo....
        ....oo....
        ...oyyo...
        .ooyyyyoo.
        oooyyyyooo
        ...oyyo...
        ....oo....
        ....rr....
        ..........
        ....oo....
        ....oo....
        ....oo....
        ....rr....""", {"o": "EB7C4C", "y": "FFC79A", "r": "B9431F"})
    # ceño y ojos
    cena = esp(a.curva((8.5, 24), (15, 27), (23, 31), (31, 37), (31, 40), (24, 37), (16, 33), (10, 30)))
    a.pinta(cena & cara, "negro", vol=3, base=.62, gan=.6, lo=2, hi=6)
    a.tono(esp(a.trazo([(13, 33.6), (20, 36.2), (27, 40)], 2)) & cara, -3)
    ojo = esp(a.poli((12.4, 31), (20, 34), (28.6, 39.3), (25, 41.6), (18, 41), (14, 37)))
    a.pinta(ojo, "naranja", base=.6, lin=NEGRO)
    a.tono(ojo & ~_mueve(ojo, 0, 1), -2)
    a.tono(ojo & ~_mueve(ojo, 0, -1), 1)
    pup = esp(a.poli((22, 36), (25, 37.4), (25, 41), (22, 41)))
    a.pinta(pup & ojo, "FFE9A8")
    # nariz y pómulos
    nariz = esp(a.curva((32, 39), (29, 42), (27, 46), (29, 48), (32, 47.4)))
    a.pinta(nariz, "negro", vol=4, base=.7, gan=.7, lo=2, hi=6)
    a.px(NEGRO, (29, 47), (30, 47), (33, 47), (34, 47), (28, 46), (35, 46))
    pom = esp(a.trazo([(12, 41), (19, 45), (25, 46), (28, 43)], 1.3))
    a.pinta(pom & cara, "EB7C4C")
    a.tono(esp(a.curva((15, 43), (20, 46.5), (24, 48), (20, 50), (17, 47))) & cara, 1)
    # boca con colmillos
    boca = esp(a.curva((32, 50), (26, 50.4), (21.5, 49), (22.5, 54), (26, 57), (32, 57)))
    a.pinta(boca, "5A1F10", lin="EB7C4C")
    a.pinta(esp(a.rect(27, 55, 5, 2)), "8A3018")
    for x, e in ((24, 0), (38, 1)):
        a.tex(x - (1 if e else 0), 50, "www\nwwc\n.wc\n.w.", {"w": "F6EFE9", "c": "D2C7BE"}, e)
    for x in (28, 31, 34):
        a.px("F6EFE9", (x, 50), (x + 1, 50), (x, 51), (x + 1, 51))
    for x in (26, 36):
        a.px("F6EFE9", (x, 56), (x + 1, 56), (x, 55) if x < 30 else (x + 1, 55))
    # cuernos
    cue = a.curva((6, 1), (3.4, 9), (4.4, 18), (10, 26), (19, 30.5), (21.5, 28), (14, 21), (9, 12), n=14)
    for m, b in ((cue, .62), (cue[:, ::-1], .5)):
        a.pinta(m, "naranja", vol=4, base=b, gan=.75, lin=NEGRO)
    for x, y in ((6, 13), (8, 18), (12, 23)):
        s = esp(a.trazo([(x - 3, y + 3), (x + 1, y + 1.6), (x + 4, y - 2)], 1)) & esp(cue)
        a.tono(s, -1)
    a.px("FFE9A8", (6, 2), (5, 3), (5, 4), (57, 2), (58, 3))
    a.contorno()
    return a


@pieza("logo-pixel", "sello redondo: aro naranja y máscara")
def logo_pixel():
    a = Arte(64, 64)
    a.pinta(a.elip(32, 32, 31.8), NEGRO)
    aro = a.elip(32, 32, 30.8)
    a.pinta(aro, "naranja", vol=4, base=.62, gan=.55, hi=5, lo=1)
    a.pinta(a.elip(32, 32, 25.3), NEGRO)
    a.pinta(a.elip(32, 32, 24.3), "naranja", base=.5, hi=2, lo=1)
    f = a.elip(32, 32, 23.3)
    a.pinta(f, "141110")
    a.pinta(f & a.rect(0, 38, 64, 3), "272220")
    a.pinta(f & a.rect(0, 44, 64, 2), "272220")
    # máscara a 3/4 de tamaño, dibujada de nuevo para que no se emborrone
    c = esp(a.curva((32, 16), (26, 17), (20, 24), (17, 31), (19, 38), (23, 46), (28, 52), (32, 54)))
    a.pinta(c, "negro", vol=9, base=.5, gan=.6, lo=2, hi=6, lin="EB7C4C")
    k = esp(a.curva((32, 14), (27, 16), (24.5, 21), (26, 27), (32, 30)))
    a.pinta(k, "negro", vol=6, base=.6, gan=.6, lo=2, hi=6, lin="B9431F")
    a.tex(29, 17, "..oo..\n.oyyo.\noyyyyo\n.oyyo.\n..oo..\n......\n..oo..\n..oo..", {"o": "EB7C4C", "y": "FFC79A"})
    o = esp(a.poli((19.6, 28), (25, 30), (30.4, 34), (28, 36), (23, 35.4), (20.4, 32)))
    a.pinta(o, "F69466", lin=NEGRO)
    a.px("FFE9A8", (26, 33), (27, 33), (27, 34), (37, 33), (36, 33), (36, 34))
    a.pinta(esp(a.trazo([(19, 35), (24, 38.4), (28, 38.4), (32, 40)], 1)) & c, "EB7C4C")
    b = esp(a.curva((32, 43), (26, 42.4), (26, 46), (28, 48), (32, 48)))
    a.pinta(b, "5A1F10", lin="EB7C4C")
    a.px("F6EFE9", (27, 43), (28, 43), (27, 44), (35, 43), (36, 43), (36, 44), (30, 43), (31, 43), (32, 43), (33, 43))
    cu = a.curva((14.6, 8), (12.6, 14), (14, 21), (18, 25.4), (24, 28), (25, 25.6), (20, 20), (17, 14), n=14)
    for m, q in ((cu, .66), (cu[:, ::-1], .52)):
        a.pinta(m, "naranja", vol=3, base=q, gan=.7, lin=NEGRO)
    return a


@pieza("moneda", "moneda Void girando", 6)
def moneda():
    cara_v = """
        kk........kk
        kkk......kkk
        .kkk....kkk.
        .kkkk..kkkk.
        ..kkk..kkk..
        ....okko....
        ....oooo....
        ...oooooo...
        ...oooooo...
        ....oooo....
        .....oo.....
        ............"""
    filas = [f.strip() for f in cara_v.strip("\n").split("\n")]
    r = []
    for rx, lado in ((10.8, 1), (8.3, 1), (4.8, 1), (2, 0), (4.8, -1), (8.3, -1)):
        a = Arte(24, 24)
        if lado and rx < 10:  # canto visible por el lado contrario al giro
            a.pinta(a.elip(12 + lado * 2, 12, rx, 10.8), "dorado", base=.4, lo=1, hi=2)
        m = a.elip(12, 12, rx, 10.8)
        a.pinta(m, "dorado", base=.7, vol=2, gan=.9, lo=1, hi=4)
        if lado:
            d = a.elip(12, 12, max(1.6, rx - 2), 8.8)
            a.pinta(d, "dorado", base=.5, lo=2, hi=2)
            a.pinta(d & ~_mueve(d, 1, 1), "7A4A12")
            a.pinta(d & ~_mueve(d, -1, -1), "F2C46B")
            n = max(2, round(12 * rx / 10.8))  # emblema comprimido según el giro
            for j, f in enumerate(filas):
                for i in range(n):
                    c = f[int((i + .5) * 12 / n)]
                    if c != ".":
                        a.px({"k": "5A1F10", "o": "B9431F"}[c], (12 - n // 2 + i, 6 + j))
        else:
            a.pinta(a.rect(9, 1, 6, 22), "dorado", base=.5)
            a.pinta(a.rect(9, 1, 1, 22), "FFE9A8")
            a.pinta(a.rect(14, 1, 1, 22), "7A4A12")
            for y in range(3, 21, 2):
                a.px("7A4A12", (12, y), (11, y))
        if rx > 10:
            a.px("FFE9A8", (5, 7), (6, 6), (7, 5), (6, 5), (5, 6))
        a.contorno()
        r.append(a.img())
    return tira(r)


@pieza("trofeo", "trofeo dorado con rombo Void")
def trofeo():
    a = Arte(40, 40)
    asa = a.trazo([(11, 8), (5, 7), (3.6, 12), (7, 18), (14, 21)], 2.8)
    for m in (asa, asa[:, ::-1]):
        a.pinta(m, "dorado", vol=2, base=.55, gan=.8, lo=1, lin=NEGRO)
    copa = esp(a.curva((20, 4), (9.6, 4), (10, 12), (12, 19), (17, 24.5), (20, 25.6)))
    a.pinta(copa, "dorado", vol=8, base=.46, gan=.8, lo=1, hi=4, lin=NEGRO)
    a.pinta(a.trazo([(13, 9), (13.4, 14), (15, 18)], 1.8), "FFE9A8")
    a.tono(a.trazo([(28, 9), (27, 16), (23, 23)], 1.6) & copa, -1)
    a.pinta(a.elip(20, 5, 10.4, 2.6), "dorado", base=.8, lin=NEGRO)
    a.pinta(a.elip(20, 5, 8.2, 1.5), "7A4A12")
    a.pinta(a.rect(14, 5, 12, 1), "5A1F10")
    a.pinta(a.poli((20, 10.6), (23.6, 15), (20, 19.6), (16.4, 15)), "naranja", base=.4, lin="7A4A12")
    a.px("F69466", (19, 12), (18, 13), (18, 14), (17, 14), (19, 13))
    a.px("FFE9A8", (19, 13))
    a.pinta(a.rect(17, 26, 6, 2), "dorado", base=.55, lin=NEGRO)
    a.px("FFE9A8", (17, 26), (18, 26), (18, 27))
    a.pinta(a.rect(15, 28, 10, 2, 1), "dorado", base=.55, lin=NEGRO)
    a.px("FFE9A8", (16, 28), (17, 28), (18, 28), (19, 28))
    b = a.poli((12, 31), (28, 31), (30, 38), (10, 38))
    a.pinta(b, "negro", vol=3, base=.55, gan=.6, lo=3, hi=6, lin=NEGRO)
    a.pinta(a.rect(15, 33, 10, 3), "dorado", base=.5)
    a.px("FFE9A8", (15, 33), (16, 33), (17, 33), (15, 34))
    a.px("7A4A12", (18, 34), (19, 34), (20, 34), (22, 34))
    a.pinta(a.rect(10, 37, 20, 1), "B9431F")
    a.contorno()
    return a


@pieza("corazon", "corazón de vida")
def corazon():
    a = Arte(16, 14)
    a.tex(0, 0, """
        ..kkkk....kkkk..
        .kooook..kooook.
        kolyyookkooooork
        kolyoooooooooork
        koyoooooooooorrk
        kooooooooooorrdk
        koooooooooorrrdk
        .koooooooorrrdk.
        ..koooooorrrdk..
        ...koooorrrdk...
        ....koorrrdk....
        .....korrdk.....
        ......krdk......
        .......kk.......""",
          {"k": NEGRO, "o": "EB7C4C", "y": "FFC79A", "l": "F6EFE9", "r": "B9431F", "d": "8A3018"})
    return a


@pieza("barra-vida", "barra de vida por segmentos")
def barra_vida():
    a = Arte(64, 12)
    a.pinta(a.rect(0, 0, 64, 12, 2), NEGRO)
    a.pinta(a.rect(1, 1, 62, 10, 1), "A99D94")
    a.pinta(a.rect(1, 1, 62, 1) & a.rect(2, 1, 60, 1), "F6EFE9")
    a.pinta(a.rect(2, 10, 60, 1), "6B5348")
    a.pinta(a.rect(2, 2, 60, 8, 1), NEGRO)
    for i in range(10):
        x = 4 + i * 6 - 1
        viva = i < 7
        for y, c in enumerate(("FFC79A", "F69466", "EB7C4C", "EB7C4C", "B9431F", "8A3018") if viva
                              else ("272220", "322B28", "322B28", "272220", "272220", "1D1917")):
            a.pinta(a.rect(x, 3 + y, 5, 1), c)
        if viva:
            a.px("F6EFE9", (x, 3), (x + 1, 3), (x, 4))
    return a


@pieza("flechas", "tres galones que bajan", 3)
def flechas():
    r = []
    for f in range(3):
        a = Arte(24, 40)
        for i in range(3):
            y = 1 + i * 12
            on = {0: ("FFC79A", "F69466", "EB7C4C"), 1: ("B9431F", "8A3018", "8A3018"),
                  2: ("6B5348", "4A3B34", "322B28")}[(f - i) % 3]
            m = np.zeros((40, 24), bool)
            for k in range(5):  # escalera exacta de 2 en 2 pixeles
                m[y + k * 2:y + k * 2 + 5, [2 + 2 * k, 3 + 2 * k, 21 - 2 * k, 20 - 2 * k]] = True
            a.pinta(m, on[1], lin=NEGRO)
            a.pinta(m & ~_mueve(m, 0, 1), on[0])
            a.pinta(m & ~_mueve(m, 0, -1), on[2])
        r.append(a.img())
    return tira(r)


# ---------- estaciones (hardware genérico, sin marcas) ----------
def _mini_mando(a, x, y, cuerpo="crema"):
    """Mando pequeño de 20x13."""
    m = a.curva((x + 3, y + 1), (x + 10, y + 2), (x + 17, y + 1), (x + 20, y + 8), (x + 18, y + 13),
                (x + 14, y + 9), (x + 6, y + 9), (x + 2, y + 13), (x, y + 8), n=6)
    a.pinta(m, cuerpo, vol=4, base=.62, gan=.7, lo=1, lin=NEGRO)
    a.tex(x + 3, y + 3, """
        .kk.......o...
        kkkk..n..o.o..
        kkkk......o...
        .kk.k..kk.....
        ...kkk.kkk....
        ....k...k.....""", {"k": "322B28", "n": "EB7C4C", "o": "B9431F"})


@pieza("est-simulador", "volante de carreras con pedales")
def est_simulador():
    a = Arte(48, 48)
    # base y columna
    a.pinta(a.poli((18, 22), (30, 22), (33, 38), (15, 38)), "negro", vol=4, base=.5, gan=.6, lo=2, hi=6, lin=NEGRO)
    a.pinta(a.rect(5, 41, 38, 4, 1), "metal", base=.36, lin=NEGRO)
    a.pinta(a.rect(6, 41, 36, 1), "94776A")
    # pedales
    for x in (8, 18, 33):
        p = a.poli((x, 31), (x + 6, 31), (x + 7, 41), (x - 1, 41))
        a.pinta(p, "metal", vol=2, base=.62, gan=.6, lo=2, lin=NEGRO)
        for y in (33, 35, 37, 39):
            a.pinta(a.rect(x + 1, y, 4, 1), "322B28")
    a.pinta(a.poli((33, 31), (39, 31), (40, 34), (32, 34)), "F69466")
    # aro
    ext, inn = a.elip(24, 17, 16.3, 14.8), a.elip(24, 17, 12, 10.6)
    aro = ext & ~inn
    a.pinta(_crece(ext) & ~inn, NEGRO)
    a.pinta(aro, "carbon", vol=3, base=.5, gan=.8, lo=0, hi=4)
    for m in (a.rect(6, 12, 7, 9), a.rect(35, 12, 7, 9)):
        a.pinta(aro & m, "naranja", vol=3, base=.5, gan=.7, lo=1, hi=4)
    a.pinta(aro & a.rect(21, 0, 6, 9), "naranja", base=.7)
    a.px("FFC79A", (21, 3), (22, 3), (23, 3), (21, 4))
    # radios y centro
    for m in (a.poli((12, 14), (21, 13), (21, 20), (12, 18)), a.poli((36, 14), (27, 13), (27, 20), (36, 18)),
              a.poli((20, 20), (28, 20), (26.6, 28.4), (21.4, 28.4))):
        a.pinta(m, "metal", vol=2, base=.6, gan=.7, lo=2, lin=NEGRO)
    a.pinta(a.rect(17, 11, 14, 12, 2), "carbon", vol=3, base=.4, gan=.7, lo=0, hi=4, lin=NEGRO)
    a.pinta(a.elip(24, 17, 3.4), "naranja", vol=3, base=.62, gan=.8, lin="5A1F10")
    a.px("FFE9A8", (22, 15), (23, 15))
    a.px("6BD69C", (19, 13), (19, 14)), a.px("8E5FA8", (28, 13), (28, 14))
    a.px("F2C46B", (19, 19), (19, 20)), a.px("D2C7BE", (28, 19), (28, 20))
    a.contorno()
    return a


@pieza("est-switch", "consola portátil híbrida")
def est_switch():
    a = Arte(48, 48)
    # soporte trasero en sombra
    a.pinta(a.poli((13, 33), (35, 33), (39, 39), (9, 39)), "carbon", base=.5, lo=0, hi=1, lin=NEGRO)
    a.pinta(a.rect(10, 38, 28, 1), "EB7C4C")
    iz = a.curva((10, 11), (5, 12), (2, 16), (2, 29), (5, 33), (10, 34), (14, 34), (14, 11), n=4) & a.rect(0, 12, 10, 21)
    a.pinta(iz, "naranja", vol=4, base=.62, gan=.65, lo=1, lin=NEGRO)
    a.pinta(iz[:, ::-1], "crema", vol=4, base=.6, gan=.6, lo=1, lin=NEGRO)
    a.pinta(a.rect(10, 12, 28, 21), "322B28", lin=NEGRO)
    a.pinta(a.rect(10, 12, 28, 1), "94776A")
    a.pinta(a.rect(10, 32, 28, 1), "1D1917")
    # pantalla: carrera al atardecer
    v = a.rect(12, 14, 24, 17)
    for y, k in enumerate("3A2648 3A2648 5B3B6E 5B3B6E 8E5FA8 B9431F EB7C4C".split()):
        a.pinta(a.rect(12, 14 + y, 24, 1), k)
    a.pinta(a.elip(24, 20.5, 4.6) & a.rect(12, 14, 24, 7), "FFE9A8")
    a.pinta(a.rect(20, 19, 8, 1), "F2C46B")
    a.pinta((a.poli((12, 21), (12, 18), (16, 16), (20, 21)) | a.poli((36, 21), (36, 17), (32, 15.6), (28, 21))) & v, "1F1526")
    a.pinta(a.rect(12, 21, 24, 10), "2A7A57")
    a.pinta(a.rect(12, 23, 24, 2) | a.rect(12, 28, 24, 3), "46AD7C")
    a.pinta(a.poli((22, 21), (26, 21), (34, 31), (14, 31)), "4A3B34")
    a.pinta(a.poli((23, 21), (25, 21), (25, 31), (23, 31)) & a.rect(0, 21, 48, 3), "F6EFE9")
    a.tex(20, 24, "..rrrr..\n.rwwwwr.\noooooooo\norroorro\nkkrrrrkk\nkk....kk", {"r": "B9431F", "w": "FFE9A8", "o": "F69466", "k": NEGRO})
    # controles
    for x, y in ((4, 15), (39, 23)):
        a.tex(x, y, ".kkk.\nkmggk\nkgggk\nkggdk\n.kkk.", {"k": NEGRO, "m": "94776A", "g": "4A3B34", "d": "272220"})
    for x, y, k in ((5, 24, "5A1F10"), (41, 16, "322B28")):
        a.px(k, (x + 1, y), (x, y), (x + 1, y - 1), (x, y - 1), (x - 2, y + 1), (x - 2, y + 2), (x - 1, y + 1),
             (x - 1, y + 2), (x + 2, y + 1), (x + 3, y + 1), (x + 2, y + 2), (x + 3, y + 2), (x, y + 3), (x + 1, y + 3),
             (x, y + 4), (x + 1, y + 4))
    a.contorno()
    return a


@pieza("est-xbox-s", "consola blanca con rejilla redonda")
def est_xbox_s():
    a = Arte(48, 48)
    a.pinta(a.rect(6, 42, 36, 3, 1), "1D1917")
    cara = a.poli((8, 5), (31, 5), (31, 42), (8, 42))
    a.pinta(a.poli((31, 5), (39, 8), (39, 41), (31, 42)), "crema", base=.35, lin=NEGRO)
    a.pinta(a.poli((36, 7), (39, 8), (39, 41), (36, 41.4)), "94776A")
    a.pinta(cara, "F6EFE9", lin=NEGRO)
    a.pinta(a.rect(8, 39, 23, 3), "D2C7BE")
    a.pinta(a.rect(29, 6, 2, 36), "D2C7BE")
    a.pinta(a.rect(8, 41, 23, 1), "A99D94")
    # rejilla
    r = a.elip(18.5, 17, 9.3)
    a.pinta(a.elip(18.5, 17, 10.2), "A99D94")
    a.pinta(r, "141110")
    yy, xx = np.indices(r.shape)
    a.pinta(r & (xx % 2 == 0) & (yy % 2 == 0), "4A3B34")
    a.pinta(r & (xx % 2 == 0) & (yy % 2 == 0) & a.elip(16, 13, 5), "94776A")
    # frente: ranura, botón y puerto
    a.pinta(a.rect(33, 12, 1, 14), "322B28")
    a.pinta(a.rect(33, 31, 2, 3), "F69466")
    a.px("322B28", (33, 37), (33, 38))
    _mini_mando(a, 22, 31)
    a.contorno()
    return a


@pieza("est-xbox-360", "consola clara de lados curvos")
def est_xbox_360():
    a = Arte(48, 48)
    a.pinta(a.rect(8, 43, 32, 3, 1), "1D1917")
    cur = lambda x, k: _suave([(x, 3), (x + k, 13), (x + k * 1.4, 23.5), (x + k, 34), (x, 44)], False, 10)
    a.pinta(a.poli(*cur(39, -3), (30, 44), (30, 3)), "94776A", lin=NEGRO)
    a.filo(a.poli(*cur(39, -3), (30, 44), (30, 3)), "F69466")
    c = a.poli(*cur(9, 3), *cur(33, -3)[::-1])
    a.pinta(c, "F6EFE9", lin=NEGRO)
    a.pinta(a.poli(*cur(28.6, -2.4), *cur(33, -3)[::-1]), "D2C7BE")
    a.pinta(a.poli(*cur(31.4, -3), *cur(33, -3)[::-1]), "A99D94")
    a.pinta(c & a.rect(9, 42, 24, 2), "D2C7BE")
    # franja central con bandeja
    f = a.rect(18, 3, 6, 41)
    a.pinta(f & c, "D2C7BE")
    a.pinta(a.rect(18, 3, 1, 41) & c, "A99D94")
    a.pinta(a.rect(23, 3, 1, 41) & c, "F6EFE9")
    a.pinta(a.rect(19, 6, 3, 18), "A99D94", lin="6B5348")
    a.pinta(a.rect(19, 6, 1, 18), "F6EFE9")
    a.px("EB7C4C", (20, 26), (21, 26))
    # botón con anillo de luz
    a.pinta(a.elip(21, 34, 5.8), "94776A")
    a.pinta(a.elip(21, 34, 4.8), "322B28")
    an = a.elip(21, 34, 4.8) & ~a.elip(21, 34, 3.4)
    a.pinta(an, "6B5348")
    a.pinta(an & a.rect(15, 28, 6, 6), "F69466")
    a.pinta(a.elip(21, 34, 2.8), "crema", vol=2, base=.8, gan=.6, lo=2)
    # rejilla lateral
    for y in range(12, 36, 3):
        a.px("322B28", (33, y), (34, y))
    a.contorno()
    return a


@pieza("est-pc", "torre gamer con luces, teclado y mouse")
def est_pc():
    a = Arte(48, 48)
    # monitor detrás
    a.pinta(a.rect(21, 26, 8, 8), "negro", base=.5, lo=2, hi=4, lin=NEGRO)
    a.pinta(a.rect(3, 6, 28, 21, 1), "272220", lin=NEGRO)
    a.pinta(a.rect(4, 6, 26, 1), "6B5348")
    for y in range(17):
        k = "1F1526 3A2648 3A2648 5B3B6E 5B3B6E 8E5FA8".split()[min(5, y // 2)]
        a.pinta(a.rect(5, 8 + y, 24, 1), k)
    a.pinta(a.poli((5, 25), (5, 20), (10, 15), (15, 21), (19, 17), (29, 24), (29, 25)), "1F1526")
    a.pinta(a.elip(20, 13, 2.8), "FFC79A")
    a.tex(8, 18, "..o..\n.ooo.\nooyoo\n.r.r.", {"o": "EB7C4C", "y": "FFE9A8", "r": "B9431F"})
    a.px("F6EFE9", (14, 10), (8, 12), (25, 10), (11, 9))
    a.px("6BD69C", (6, 9), (7, 9), (8, 9), (9, 9))
    # torre
    t = a.rect(29, 3, 15, 37, 1)
    a.pinta(t, "322B28", lin=NEGRO)
    a.pinta(a.rect(29, 3, 1, 37), "6B5348"), a.pinta(a.rect(30, 3, 13, 1), "94776A")
    a.pinta(a.rect(43, 4, 1, 35), "B9431F")
    a.pinta(a.rect(31, 6, 11, 29), NEGRO)
    for i, k in enumerate(("naranja", "morado", "naranja")):
        y = 11 + i * 9
        a.pinta(a.elip(36.5, y - .5, 4.6), k, vol=0, base=.72)
        a.pinta(a.elip(36.5, y - .5, 3.4), "1D1917")
        c = {"naranja": "F69466", "morado": "8E5FA8"}[k]
        a.tex(34, y - 3, "o..oo\n.o.o.\n..o..\n.o.o.\noo..o", {"o": c})
        a.px("F6EFE9", (36, y - 1), (33, y - 4))
    a.px("6BD69C", (31, 37)), a.px("94776A", (33, 37), (34, 37), (36, 37), (37, 37))
    # teclado y mouse
    a.pinta(a.poli((4, 35), (30, 35), (32, 44), (1, 44)), "negro", base=.5, lo=3, hi=4, lin=NEGRO)
    a.pinta(a.rect(1, 43, 31, 1), "B9431F")
    for j, (x0, n) in enumerate(((5, 12), (4, 13), (3, 14))):
        for i in range(n):
            k = ("F69466", "EB7C4C", "8E5FA8", "C39AD6")[(i + j) // 4 % 4]
            a.px(k, (x0 + i * 2, 36 + j * 2), (x0 + i * 2, 36 + j * 2))
    a.pinta(a.rect(10, 41, 12, 1), "D2C7BE")
    a.pinta(a.curva((37, 39), (42, 39), (43, 43), (41, 46), (38, 46), (36, 43)), "crema", vol=3, base=.7, gan=.6, lo=1, lin=NEGRO)
    a.px("B9431F", (39, 39), (39, 40))
    a.contorno()
    return a


@pieza("est-mesa", "tablero, dados y ficha")
def est_mesa():
    a = Arte(48, 48)
    # tablero en isométrico
    a.pinta(a.poli((24, 17), (46, 28), (46, 33), (24, 44), (2, 33), (2, 28)), "perg", base=.2, lin=NEGRO)
    a.pinta(a.poli((24, 17), (46, 28), (24, 39), (2, 28)), "D6A679")
    yy, xx = np.indices((48, 48))
    u, v = ((xx + .5 - 24) / 2 + (yy + .5 - 18)), (-(xx + .5 - 24) / 2 + (yy + .5 - 18))
    cas = (u >= 0) & (u < 20) & (v >= 0) & (v < 20)
    a.pinta(cas, "EBC89C")
    a.pinta(cas & ((u // 5 + v // 5) % 2 == 0), "8A3018")
    # dados
    def dado(x, y, pt):
        a.pinta(a.poli((x, y - 6), (x + 7, y - 2.5), (x + 7, y + 5), (x, y + 8.5), (x - 7, y + 5), (x - 7, y - 2.5)),
                "D2C7BE", lin=NEGRO)
        a.pinta(a.poli((x, y - 6), (x + 7, y - 2.5), (x, y + 1), (x - 7, y - 2.5)), "F6EFE9")
        d = a.poli((x, y + 1), (x + 7, y - 2.5), (x + 7, y + 5), (x, y + 8.5))
        a.pinta(d, "A99D94")
        a.filo(d, "F69466")
        for px, py in pt[0]:
            a.pinta(a.rect(x + px - 1, y + py, 2, 1), "B9431F")
        for px, py in pt[1]:
            a.px("322B28", (x + px, y + py), (x + px, y + py + 1))
        for px, py in pt[2]:
            a.px("1D1917", (x + px, y + py), (x + px, y + py + 1))
    dado(14, 13, ([(0, -3)], [(-6, -1), (-2, 4), (-4, 1)], [(1, 1), (5, -1), (1, 5), (5, 3)]))
    dado(34, 34, ([(-3, -3), (3, -3)], [(-5, 0), (-3, 4)], [(1, 1), (5, 3), (3, 1)]))
    # ficha
    a.pinta(a.poli((21, 22), (25, 22), (28, 30), (18, 30)), "naranja", vol=4, base=.5, gan=.7, lin=NEGRO)
    a.pinta(a.elip(23, 18.6, 4.2), "naranja", vol=4, base=.6, gan=.8, lin=NEGRO)
    a.pinta(a.elip(23, 30.4, 6, 2), "naranja", vol=2, base=.45, gan=.5, hi=4, lin=NEGRO)
    a.px("FFE9A8", (21, 16), (22, 16), (21, 17))
    a.contorno()
    return a


@pieza("est-mando", "mando con palancas")
def est_mando():
    a = Arte(48, 48)
    a.pinta(a.trazo([(24, 12), (24, 5), (32, 3), (38, 6)], 1.6), "6B5348", lin=NEGRO)
    gat = esp(a.curva((8, 12), (12, 8.4), (18, 9), (19, 14), (9, 16)))
    a.pinta(gat, "carbon", vol=3, base=.6, gan=.7, lo=2, hi=6, lin=NEGRO)
    m = esp(a.curva((24, 13), (17, 11.6), (10, 12), (6, 19), (3, 29), (3, 38), (7, 41), (12, 37),
                    (16, 31), (24, 30.4)))
    a.pinta(m, "carbon", vol=9, base=.5, gan=.7, lo=0, hi=4, lin=NEGRO)
    g = esp(a.curva((2, 27), (9, 30), (13, 35), (12, 39), (6, 43), (1, 40)))
    a.pinta(m & g, "naranja", vol=4, base=.5, gan=.7, lo=1)
    a.filo(m & a.rect(30, 0, 18, 30), "F69466", 1, 0)
    # panel central y palancas
    a.pinta(a.rect(19, 15, 10, 6, 1), "1D1917")
    a.pinta(a.poli((24, 15), (27, 18), (24, 21), (21, 18)), "F69466")
    a.px("FFE9A8", (23, 17), (23, 16))
    for x in (17, 31):
        a.pinta(a.elip(x, 27, 4.8), NEGRO)
        a.pinta(a.elip(x, 26.4, 3.8), "negro", vol=3, base=.66, gan=.8, lo=2, hi=6)
        a.pinta(a.elip(x, 26.4, 2), "272220")
    a.tex(9, 17, "..cc..\n..cc..\ncccccc\ndccccd\n..cc..\n..dd..", {"c": "D2C7BE", "d": "94776A"})
    for x, y, k, l in ((35, 16, "F2C46B", "FFE9A8"), (35, 22, "6BD69C", "C4F5D9"),
                       (32, 19, "8E5FA8", "C39AD6"), (38, 19, "EB7C4C", "FFC79A")):
        a.px(k, (x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1)), a.px(l, (x, y))
    a.contorno()
    return a


@pieza("est-audifonos", "audífonos gamer con micrófono")
def est_audifonos():
    a = Arte(48, 48)
    arco = a.trazo([(9, 28), (8, 15), (15, 6.4), (24, 4.6), (33, 6.4), (40, 15), (39, 28)], 5)
    a.pinta(arco, "carbon", vol=3, base=.55, gan=.8, lo=0, hi=5, lin=NEGRO)
    a.pinta(a.trazo([(13, 18), (17, 11), (24, 9), (31, 11), (35, 18)], 3), "naranja", vol=2, base=.5, gan=.7, lo=1, hi=4)
    a.tono(a.trazo([(13, 10), (18, 6), (24, 5)], 1.2) & arco, 1)
    # copas
    for s in (0, 1):
        co = a.curva((6, 23), (12, 22), (15, 28), (15, 35), (11, 41), (5, 40), (2.6, 33), (3, 27))
        al = a.curva((13, 22), (18, 24), (19.4, 31), (18, 38), (13, 40), (12, 31))
        if s:
            co, al = co[:, ::-1], al[:, ::-1]
        a.pinta(al, "naranja", vol=3, base=.46, gan=.75, lo=0, hi=4, lin=NEGRO)
        a.pinta(co, "carbon", vol=5, base=.52, gan=.75, lo=0, hi=4, lin=NEGRO)
        x = 38 if s else 9
        a.pinta(a.poli((x + .5, 27), (x + 3.4, 31.5), (x + .5, 36), (x - 2.4, 31.5)), "F69466", lin="5A1F10")
        a.px("FFE9A8", (x - 1, 30), (x, 29))
    # micrófono
    a.pinta(a.trazo([(9, 39), (12, 44), (20, 44.5)], 1.8), "94776A", lin=NEGRO)
    a.pinta(a.elip(24, 43, 4.2, 2.8), "carbon", vol=3, base=.7, gan=.7, lin=NEGRO)
    a.px("6BD69C", (26, 43))
    a.contorno()
    return a


@pieza("est-silla", "silla gamer")
def est_silla():
    a = Arte(48, 48)
    # base
    for p in ([(24, 38), (10, 43)], [(24, 38), (38, 43)], [(24, 38), (24, 44)], [(24, 38), (16, 40)], [(24, 38), (32, 40)]):
        a.pinta(a.trazo(p, 2.4), "metal", base=.5, lin=NEGRO)
    for x, y in ((9, 44), (39, 44), (24, 45)):
        a.pinta(a.elip(x, y, 2.3, 1.8), "322B28", lin=NEGRO)
        a.px("94776A", (x - 1, y - 1))
    a.pinta(a.rect(22, 32, 4, 7), "metal", vol=2, base=.6, gan=.6, lin=NEGRO)
    # respaldo
    r = esp(a.curva((27, 2.2), (19, 2.2), (15.6, 7), (13, 13), (11.6, 20), (14, 30), (24, 31)))
    a.pinta(r, "carbon", vol=5, base=.4, gan=.7, lo=0, hi=4, lin=NEGRO)
    f = esp(a.curva((17, 4), (19, 12), (17, 20), (18, 30), (13, 30), (10, 20), (14, 9)))
    a.pinta(f & r, "naranja", vol=3, base=.5, gan=.65, lo=1, hi=4)
    a.pinta(a.rect(18, 5, 12, 6, 2), "272220", lin=NEGRO)
    a.pinta(a.rect(19, 5, 9, 1), "6B5348")
    a.pinta(a.poli((24, 5.4), (26.6, 8), (24, 10.6), (21.4, 8)), "F69466")
    for y in (15, 18, 21, 24):
        a.tono(a.rect(20, y, 8, 1), -2)
        a.tono(a.rect(20, y + 1, 8, 1), 1)
    # asiento y brazos
    s = a.curva((11, 28), (24, 26.6), (37, 28), (39, 32), (34, 35), (24, 35.6), (14, 35), (9, 32))
    a.pinta(s, "carbon", vol=4, base=.5, gan=.7, lo=0, hi=4, lin=NEGRO)
    a.pinta(s & (a.rect(9, 27, 6, 10) | a.rect(33, 27, 6, 10)), "naranja", vol=3, base=.5, gan=.7, lo=1, hi=4)
    a.pinta(s & a.rect(14, 34, 20, 1), "B9431F")
    for x in (6, 37):
        a.pinta(a.rect(x + 1, 22, 3, 8), "metal", base=.4, lin=NEGRO)
        a.pinta(a.rect(x - 1, 19, 7, 3, 1), "negro", base=.8, lo=2, hi=5, lin=NEGRO)
        a.pinta(a.rect(x, 19, 5, 1), "94776A")
    a.contorno()
    return a


# ---------- comida ----------
def _vapor(a, *xs):
    for x, y in xs:
        a.px("A99D94", (x, y), (x, y + 1), (x + 1, y + 2), (x + 1, y + 3), (x, y + 4), (x, y + 5))


@pieza("com-ramen", "tazón de ramen con huevo, maíz y palillos")
def com_ramen():
    a = Arte(48, 48)
    # palillos apoyados por detrás
    for x, y in ((1, 12), (4, 6)):
        m = a.trazo([(x, y), (19 + (x > 1) * 5, 21)], 2.2, g2=1.6)
        a.pinta(m, "E8A04C", lin=NEGRO)
        a.pinta(m & ~_mueve(m, 0, -1), "8F4A1C")
        a.pinta(m & a.rect(0, 0, 9, 48) & _mueve(m, 0, -1), "B9431F")
    # nori y carne que asoman
    for x, y in ((27, 9), (33, 7)):
        m = a.poli((x, y + 2), (x + 5, y), (x + 8, y + 18), (x, y + 18))
        a.pinta(m, "163B2B", lin=NEGRO)
        a.filo(m, "2A7A57", -1, 0), a.filo(m, "2A7A57", 0, -1)
        a.px("2A7A57", (x + 3, y + 5), (x + 4, y + 9), (x + 2, y + 8), (x + 5, y + 12))
    # caldo y fideos
    boca = a.elip(24, 23, 20.2, 6.6)
    a.pinta(boca, "pan", base=.35, lin=NEGRO)
    a.pinta(a.elip(24, 24, 18.4, 5.4), "C9772F")
    sopa = a.elip(24, 24, 18.4, 5.4)
    yy, xx = np.indices(sopa.shape)
    onda = (yy + np.round(1.2 * np.sin(xx / 2.6)).astype(int)) % 3
    fid = sopa & a.elip(22, 25, 15, 5)
    a.pinta(fid, "F7C878")
    a.pinta(fid & (onda == 0), "FFE3A8")
    a.pinta(fid & (onda == 2), "8F4A1C")
    # chashu
    c = a.elip(31.5, 20.5, 5.4, 4)
    a.pinta(c, "carne", vol=3, base=.6, gan=.6, lin=NEGRO)
    a.pinta(a.elip(31, 20.2, 3.6, 2.5), "E39B73")
    a.pinta(a.trazo([(29, 21), (31, 19), (33, 20.4)], 1), "8F4A1C")
    # huevo
    a.pinta(a.elip(18.5, 20, 6, 4.6), "crema", vol=4, base=.85, gan=.6, lo=2, lin=NEGRO)
    a.pinta(a.elip(18.5, 20, 3.2, 2.6), "EB7C4C")
    a.pinta(a.elip(18, 19.6, 2, 1.6), "F2C46B")
    a.px("FFE9A8", (17, 18), (18, 18))
    # maíz y cebolla larga
    for x, y in ((26, 25), (29, 26), (24, 23)):
        a.px("F2C46B", (x, y), (x + 1, y)), a.px("C9862B", (x + 1, y + 1), (x, y + 1)), a.px("FFE9A8", (x, y))
    for x, y in ((9, 23), (38, 23), (35, 26), (14, 26), (20, 26)):
        a.px("6BD69C", (x, y), (x + 1, y)), a.px("2A7A57", (x + 1, y + 1))
    # tazón
    t = a.poli((3.4, 22), *_suave([(4, 26), (8, 35), (15, 41), (24, 42), (33, 41), (40, 35), (44, 26)], False, 8),
               (44, 22.6), *_suave([(44, 24), (38, 28.6), (24, 30.6), (10, 28.6), (4, 24)], False, 8))
    a.pinta(t, "naranja", vol=7, base=.46, gan=.7, lo=0, hi=4, lin=NEGRO)
    borde = t & ~_mueve(t, 0, 2)
    a.pinta(borde, "crema", base=.9)
    a.pinta(t & _mueve(t, 0, 1) & ~_mueve(t, 0, 2) & a.rect(30, 0, 18, 48), "D2C7BE")
    for x in (11, 18, 25, 32):  # cenefa de rombos
        y = 33 + (1 if x in (18, 25) else 0)
        a.px("F6EFE9", (x + 2, y), (x + 1, y + 1), (x + 3, y + 1), (x + 2, y + 2), (x + 2, y + 1))
    a.pinta(a.poli((16, 42), (32, 42), (31, 45), (17, 45)), "naranja", base=.3, hi=3, lin=NEGRO)
    a.pinta(a.rect(17, 42, 5, 1), "EB7C4C")
    _vapor(a, (17, 5), (22, 8))
    a.contorno()
    return a


@pieza("com-hamburguesa", "hamburguesa con queso")
def com_hamburguesa():
    a = Arte(48, 48)
    b = a.curva((6, 37), (24, 36), (42, 37), (42, 41), (38, 45), (24, 45.6), (10, 45), (6, 41))
    a.pinta(b, "pan", vol=4, base=.5, gan=.6, lo=0, hi=4, lin=NEGRO)
    c = a.rect(4, 31, 40, 7, 3)
    a.pinta(c, "carne", vol=3, base=.6, gan=.8, lin=NEGRO)
    for x, y in ((9, 33), (15, 35), (21, 33), (28, 35), (34, 33), (39, 35), (12, 36), (25, 36)):
        a.px("240F0A", (x, y), (x + 1, y)), a.px("A86038", (x, y - 1))
    q = a.poli((4, 28.4), (44, 28.4), (44, 31), (38, 32), (34, 37), (29, 32), (20, 31.6), (14, 35), (9, 31.6), (4, 31))
    a.pinta(q, "F2C46B", lin=NEGRO)
    a.pinta(q & ~_mueve(q, 0, -1), "C9862B")
    a.pinta(a.rect(5, 29, 22, 1), "FFE9A8")
    t = a.rect(6, 25, 36, 4, 1)
    a.pinta(t, "rojo", vol=2, base=.6, gan=.9, lo=1, lin=NEGRO)
    for x in (10, 18, 27, 35):
        a.px("F08058", (x, 26), (x + 1, 26), (x + 2, 26))
    # lechuga ondulada
    lp = [(3, 21)] + [(3 + i * 3.5, 26.6 if i % 2 else 23.4) for i in range(13)] + [(45, 21)]
    l = a.curva(*lp, n=5)
    a.pinta(l, "verde", vol=2, base=.62, gan=.8, lo=1, lin=NEGRO)
    a.tono(l & a.rect(0, 21, 48, 1), -1)
    # pan de arriba
    p = a.poli((4.6, 22.4), *_suave([(4.6, 18), (8, 9.4), (16, 4), (24, 3), (32, 4), (40, 9.4), (43.4, 18)], False, 8),
               (43.4, 22.4))
    a.pinta(p, "pan", vol=12, base=.46, gan=.72, lo=1, hi=5, lin=NEGRO)
    a.pinta(p & a.rect(0, 21, 48, 2), "8F4A1C")
    for x, y in ((12, 11), (18, 7), (25, 9), (32, 8), (20, 13), (28, 14), (36, 14), (13, 17), (33, 18), (23, 18)):
        a.px("F6EFE9", (x, y), (x + 1, y)), a.px("8F4A1C", (x, y + 1), (x + 1, y + 1), (x + 2, y))
    a.filo(p, "F69466")
    a.contorno()
    return a


def _vaso(a, x, y, w, h, caja=1.5):
    """Silueta de vaso que se estrecha abajo."""
    return a.poli((x, y), (x + w, y), (x + w - caja, y + h - 1.5), (x + w - caja - 1.5, y + h),
                  (x + caja + 1.5, y + h), (x + caja, y + h - 1.5))


@pieza("com-bubble", "bubble tea con crema y perlas")
def com_bubble():
    a = Arte(48, 48)
    a.pinta(a.trazo([(33, 2), (27, 16)], 4), "naranja", vol=2, base=.6, gan=.8, lo=1, lin=NEGRO)
    a.pinta(a.trazo([(32, 3), (27, 14)], 1), "FFC79A")
    # vidrio tipo lata
    v = a.poli((15, 15), (33, 15), (33, 18), (35, 20), (36, 22), (36, 41), (35, 43), (33, 45), (15, 45), (13, 43), (12, 41), (12, 22), (13, 20), (15, 18))
    a.pinta(v, "crema", base=.5, lin=NEGRO)
    te = v & a.rect(0, 19, 48, 30)
    a.pinta(te, "FFE4C8")
    a.pinta(te & a.rect(12, 19, 24, 8), "F6EFE9")
    yy, xx = np.indices(te.shape)
    a.pinta(te & a.rect(12, 26, 24, 2) & ((xx + yy) % 2 == 0), "FFE4C8")
    a.pinta(te & a.rect(12, 34, 24, 2) & ((xx + yy) % 2 == 0), "E5A671")
    a.pinta(te & a.rect(12, 36, 24, 10), "E5A671")
    a.pinta(te & a.rect(32, 19, 4, 28), "C67D4D")
    a.pinta(te & a.rect(31, 19, 1, 28) & (yy % 2 == 0), "C67D4D")
    # crema batida
    for x, y, r in ((17, 16, 3.6), (24, 14.6, 4.4), (30, 16, 3.6), (21, 19, 3.4), (27, 19, 3.4)):
        a.pinta(a.elip(x, y, r, r * .85), "crema", vol=4, base=.82, gan=.7, lo=2)
    a.px("C9772F", (20, 13), (21, 13), (25, 12), (18, 16), (29, 15), (24, 16), (23, 13))
    # perlas
    for x, y in ((16, 41), (20, 42), (24, 41), (28, 42), (31, 40), (18, 37), (23, 37), (28, 38), (14, 38)):
        a.tex(x, y, "mk.\nkkk\n.kk", {"m": "94776A", "k": "240F0A"})
    # vidrio: brillos, boca y rombo
    a.pinta(a.rect(14, 22, 2, 13), "F6EFE9"), a.pinta(a.rect(14, 37, 1, 3), "F6EFE9")
    a.filo(v, "F69466")
    a.pinta(a.poli((24, 25.6), (28, 30), (24, 34.4), (20, 30)), "EB7C4C", lin="8A3018")
    a.px("FFC79A", (23, 28), (22, 29), (23, 27))
    a.contorno()
    return a


@pieza("com-gaseosa", "gaseosa con hielo y pitillo")
def com_gaseosa():
    a = Arte(48, 48)
    a.pinta(a.trazo([(38, 3), (30, 4), (27, 17)], 3.4, suave=False), "crema", vol=2, base=.8, gan=.7, lo=1, lin=NEGRO)
    for y in (7, 11):
        a.pinta(a.rect(26, y, 5, 2) & a.trazo([(30, 4), (27, 17)], 3.4), "EB7C4C")
    v = _vaso(a, 11, 17, 26, 28, 4)
    a.pinta(v, "naranja", vol=6, base=.5, gan=.6, lo=0, hi=4, lin=NEGRO)
    f = v & a.rect(0, 23, 48, 14)
    a.pinta(f, "F6EFE9")
    a.pinta(f & a.poli((32, 20), (38, 20), (36, 44), (31, 44)), "D2C7BE")
    a.pinta(a.rect(11, 23, 26, 1) & v, "FFC79A")
    # cuernos y rombo del Void
    a.tex(18, 25, """
        oo........oo
        ooo......ooo
        .ooo....ooo.
        ..oook.ooo..
        ....kkkk....
        ...kkkkkk...
        ...kkkkkk...
        ....kkkk....
        .....kk.....""", {"o": "B9431F", "k": "1D1917"})
    # tapa
    a.pinta(a.rect(12, 12, 24, 4, 2), "crema", vol=2, base=.75, gan=.7, lo=1, lin=NEGRO)
    a.pinta(a.rect(9, 15, 30, 3, 1), "crema", base=.75, lin=NEGRO)
    a.pinta(a.rect(10, 15, 20, 1), "F6EFE9"), a.pinta(a.rect(10, 17, 28, 1), "94776A")
    a.pinta(a.rect(25, 11, 6, 2), "94776A")
    # gotas frías
    for x, y in ((14, 39), (18, 41), (30, 40), (15, 21), (33, 20)):
        a.px("FFC79A", (x, y)), a.px("F6EFE9", (x, y + 1))
    a.contorno()
    return a


@pieza("com-snack", "bolsa de papas")
def com_snack():
    a = Arte(48, 48)
    # papas detrás
    for x, y, g, b in ((23, 7, 80, .5), (14, 9.6, 55, .6), (34, 9.4, -60, .5), (28, 8.4, 20, .66), (19, 11, -30, .74), (31, 13, 8, .7)):
        p = a.elip(x, y, 7, 4.2, g)
        a.pinta(p, "pan", vol=4, base=b, gan=.75, lo=1, lin="5A2A10")
        a.px("C9772F", (int(x) - 1, int(y)), (int(x) + 2, int(y) - 1), (int(x), int(y) + 1))
    b = a.poli((9, 13), (39, 13), (37, 19), (38, 30), (40, 44), (8, 44), (10, 30), (11, 19))
    a.pinta(b, "naranja", vol=7, base=.5, gan=.62, lo=0, hi=4, lin=NEGRO)
    for y, x0 in ((13, 9), (43, 8)):  # sellos dentados
        for i in range(x0, 48 - x0, 2):
            a.px("8A3018", (i, y + (0 if y > 20 else 1)), (i, y - 1 if y > 20 else y))
            a.px("FFC79A", (i + 1, y - 1 if y > 20 else y))
    a.pinta(a.trazo([(13, 18), (14, 26), (12, 36)], 1.4), "FFC79A")
    a.tono(a.trazo([(34, 18), (33, 26), (36, 38)], 1.8) & b, -1)
    # etiqueta con papa y cuernos
    a.pinta(a.elip(24, 28.6, 9.4, 8.4), "1D1917", lin="F2C46B")
    a.pinta(a.elip(24, 30, 6, 4.6, -12), "pan", vol=3, base=.75, gan=.7, lo=2)
    a.px("8F4A1C", (21, 30), (22, 29), (26, 29), (27, 30), (23, 32), (24, 33), (25, 32))
    a.tex(17, 21, "o...........o\noo.........oo\n.oo.......oo.\n.ooo.....ooo.\n..oo.....oo..", {"o": "EB7C4C"})
    a.pinta(a.rect(16, 39, 16, 2), "F2C46B"), a.px("7A4A12", (19, 40), (23, 40), (24, 40), (28, 40))
    # papa suelta
    a.pinta(a.elip(38, 42, 5.6, 3.4, -12), "pan", vol=3, base=.78, gan=.7, lo=2, lin=NEGRO)
    a.px("C9772F", (37, 42), (40, 41))
    a.contorno()
    return a


@pieza("com-dulce", "colombina en espiral y caramelo")
def com_dulce():
    a = Arte(48, 48)
    a.pinta(a.trazo([(21, 24), (33, 45)], 2.6), "crema", vol=1, base=.8, gan=.4, lin=NEGRO)
    m = a.elip(19, 18, 15.3)
    a.pinta(m, "F6EFE9", lin=NEGRO)
    yy, xx = np.indices(m.shape)
    r = np.hypot(xx + .5 - 19, yy + .5 - 18)
    g = (np.arctan2(yy + .5 - 18, xx + .5 - 19) / (2 * math.pi) + r / 13) * 4
    a.pinta(m & (g % 2 < 1), "naranja", vol=12, base=.55, gan=.6, lo=1, hi=4)
    a.pinta(m & (g % 2 >= 1), "crema", vol=12, base=.75, gan=.6, lo=2)
    a.pinta(a.elip(19, 18, 2), "EB7C4C")
    a.pinta(a.trazo([(8, 16), (10, 11), (14, 8)], 1.6), "F6EFE9")
    # lazo
    for p in ([(26, 31), (21, 29), (20, 34)], [(26, 31), (32, 28), (33, 33)]):
        a.pinta(a.poli(*p), "morado", base=.62, lin=NEGRO)
    a.pinta(a.elip(26, 31.4, 1.8), "C39AD6")
    # caramelo envuelto
    for p in ([(8, 39), (2, 34), (2, 45)], [(18, 39), (24, 34), (24, 45)]):
        a.pinta(a.poli(*p), "dorado", base=.62, lin=NEGRO)
    a.px("FFE9A8", (3, 37), (4, 38), (22, 37)), a.px("7A4A12", (3, 42), (4, 41), (22, 42), (21, 41))
    c = a.elip(13, 39.5, 6.4, 5.4)
    a.pinta(c, "dorado", vol=5, base=.6, gan=.7, lo=1, lin=NEGRO)
    a.pinta(c & (((xx + yy) // 2) % 4 == 0), "B9431F")
    a.px("FFE9A8", (10, 36), (11, 36), (10, 37))
    a.contorno()
    return a


@pieza("com-mani", "dos maníes con cáscara y dos granos")
def com_mani():
    a = Arte(48, 48)

    def cascara(x, y, g, largo=8.4, r=7.6):
        dx, dy = math.cos(math.radians(g)) * largo, math.sin(math.radians(g)) * largo
        m = a.elip(x - dx, y - dy, r) | a.elip(x + dx, y + dy, r * .92) | a.trazo([(x - dx, y - dy), (x + dx, y + dy)], r * 1.35)
        a.pinta(m, "pan", vol=6, base=.5, gan=.75, lo=1, lin=NEGRO)
        # surcos a lo largo y hoyitos de la cáscara
        yy, xx = np.indices(m.shape)
        u = (xx + .5 - x) * math.cos(math.radians(g)) + (yy + .5 - y) * math.sin(math.radians(g))
        v = -(xx + .5 - x) * math.sin(math.radians(g)) + (yy + .5 - y) * math.cos(math.radians(g))
        dentro = m & ~_crece(~m)
        a.tono(dentro & (np.floor(u).astype(int) % 5 == 0) & (np.floor(v).astype(int) % 4 == 1), -2)
        return m

    cascara(27, 16, 38, 9.4, 8.4)
    cascara(20, 29, -32, 9.8, 8.8)
    # granos pelados
    for x, y, g in ((37, 37, -25), (27.5, 42, 15)):
        a.pinta(a.elip(x, y, 5.4, 3.9, g), "pielB", vol=4, base=.6, gan=.7, lo=1, lin=NEGRO)
        a.px("FFC79A", (int(x) - 2, int(y) - 1))
    a.contorno()
    return a


# ---------- pergamino ----------
@pieza("perg-rollo", "rollo vertical del pergamino (sirve espejado)")
def perg_rollo():
    a = Arte(34, 150)
    # varilla de madera con remates
    for y0, d in ((1, 1), (148, -1)):
        y = min(y0, y0 + d * 9)
        a.pinta(a.rect(13, y, 8, 10, 2), "dorado", vol=3, base=.5, gan=.8, lo=0, hi=4, lin=NEGRO)
        a.pinta(a.rect(9, 9 if d > 0 else 138, 16, 3, 1), "naranja", vol=2, base=.5, gan=.7, lo=1, lin=NEGRO)
    # borde roto arriba y abajo, en bloques de 2 pixeles
    arr = (3, 1, 0, 2, 4, 1, 0, 0, 1, 3, 2, 0, 1, 5, 3)
    aba = (1, 0, 2, 4, 2, 0, 1, 3, 1, 0, 0, 2, 5, 2, 1)
    m = np.zeros((150, 34), bool)
    for i in range(15):
        m[12 + arr[i]:138 - aba[i], 2 + i * 2:4 + i * 2] = True
    for y, n in ((30, 2), (32, 4), (34, 2), (71, 2), (73, 2), (112, 4), (114, 2)):
        m[y:y + 2, 32 - n:32] = False
    for y, n in ((52, 2), (54, 2), (92, 2), (94, 4), (96, 2)):
        m[y:y + 2, 2:2 + n] = False
    c = _crece(m) & ~m
    a.R[c], a.I[c] = a._rid(NEGRO), 0
    # cilindro: bandas verticales con tramado entre tonos
    k = a._rid("perg")
    pase = (2, 3, 3, 4, 4, 5, 5, 5, 5, 4, 4, 4, 4, 4, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 2, 2, 1)
    for y, x in zip(*np.nonzero(m)):
        i = pase[x - 2]
        v = pase[min(29, x - 1)]
        a.R[y, x], a.I[y, x] = k, (v if (x + y) % 2 else i)
    # luz de borde, sombra de los extremos y fibras
    a.filo(m, "F69466")
    a.tono(m & ~_mueve(m, 0, 1), 1)
    for t in (1, 2, 3):
        a.tono(m & ~_mueve(m, 0, -t), -1)
    for x, y, n in ((8, 24, 7), (12, 44, 4), (6, 63, 5), (15, 80, 8), (9, 104, 6), (18, 33, 6), (20, 60, 4), (17, 121, 5), (11, 128, 4)):
        a.tono(a.rect(x, y, 1, n), -1)
    for x, y in ((22, 48), (23, 49), (22, 49), (14, 95), (15, 95), (14, 96), (7, 118), (8, 118)):
        a.tono(a.rect(x, y, 1, 1), -1)
    return a


@pieza("perg-fondo", "pergamino para border-image de 24 px")
def perg_fondo():
    a = Arte(96, 96)
    # Cuánto se come cada bloque de 2 px. El tramo central (24..72) encaja consigo mismo.
    esq = (0, 0, 8, 6, 2, 2, 4, 2, 0, 0, 2, 2)
    cen = {"ar": (2, 2, 0, 0, 2, 6, 8, 4, 2, 0, 0, 0, 2, 2, 4, 2, 0, 0, 0, 2, 2, 0, 2, 2),
           "ab": (2, 0, 0, 2, 2, 0, 0, 4, 6, 6, 2, 0, 0, 2, 2, 0, 0, 2, 8, 4, 2, 0, 0, 2),
           "iz": (2, 2, 4, 2, 0, 0, 0, 2, 2, 0, 0, 2, 6, 4, 2, 0, 0, 0, 2, 2, 0, 0, 2, 2),
           "de": (2, 0, 0, 2, 4, 8, 4, 2, 0, 0, 2, 2, 0, 0, 0, 2, 2, 6, 2, 0, 0, 2, 2, 2)}
    m = np.zeros((96, 96), bool)
    m[4:92, 4:92] = True
    for lado, c in cen.items():
        for i, n in enumerate(esq + c + esq[::-1]):
            s, f = slice(i * 2, i * 2 + 2), n + 4
            if lado == "ar":
                m[:f, s] = False
            elif lado == "ab":
                m[96 - f:, s] = False
            elif lado == "iz":
                m[s, :f] = False
            else:
                m[s, 96 - f:] = False
    m[:10, :6] = m[:6, :10] = m[-10:, :6] = m[-6:, :10] = False
    m[:10, -6:] = m[:6, -10:] = m[-10:, -6:] = m[-6:, -10:] = False
    k = a._rid("perg")
    b = m
    prof = np.zeros(m.shape, int)  # distancia al borde roto
    for _ in range(14):
        prof += b
        b = b & _mueve(b, 1, 0) & _mueve(b, -1, 0) & _mueve(b, 0, 1) & _mueve(b, 0, -1)
    yy, xx = np.indices(m.shape)
    cuadro = (xx + yy) % 2 == 0
    t = np.full(m.shape, 3)
    t[(prof <= 9) & (xx % 4 == 0) & (yy % 4 == 0) | (prof <= 9) & (xx % 4 == 2) & (yy % 4 == 2)] = 2
    t[(prof <= 6) & cuadro] = 2
    t[prof <= 4] = 2
    t[prof <= 2] = 1
    t[(24 <= xx) & (xx < 72) & (24 <= yy) & (yy < 72)] = 3
    a.R[m], a.I[m] = k, t[m]
    # canto iluminado arriba e izquierda, quemado abajo y a la derecha
    luz = m & (~_mueve(m, 0, 1) | ~_mueve(m, 1, 0))
    a.I[luz] = 4
    som = m & (~_mueve(m, 0, -1) | ~_mueve(m, -1, 0) | ~_mueve(m, 0, -2))
    a.I[som] = 0
    for x, y, n in ((32, 15, 6), (54, 17, 5), (34, 82, 5), (60, 80, 4)):
        a.I[y, x:x + n] = 2
    for x, y, n in ((15, 36, 5), (17, 58, 4), (80, 34, 4), (82, 56, 5)):
        a.I[y:y + n, x] = 2
    a.contorno()
    return a


# ---------- sellos de la tarjeta ----------
def _lacre(tinta="naranja"):
    a = Arte(32, 32)
    t = np.linspace(0, 2 * math.pi, 160, endpoint=False)
    a.pinta(a.poli(*[(16 + (14.3 + .5 * math.sin(k * 9 + 1)) * math.cos(k),
                      16 + (14.3 + .5 * math.sin(k * 9 + 1)) * math.sin(k)) for k in t]),
            tinta, vol=4, base=.52, gan=.75, lo=0, hi=5)
    a.pinta(a.elip(16, 16, 10.8), "5A1F10")
    a.pinta(a.elip(16.4, 16.4, 10.3) & a.elip(16, 16, 10.8), "B9431F")
    return a


@pieza("sello-horas", "sello de horas jugadas (mando)")
def sello_horas():
    a = _lacre()
    a.tex(7, 11, """
        ...kkkk....kkkk...
        ..kwwwwkkkkwwwwk..
        .kwwwwwwwwwwwwwck.
        .kwwkwwwwwwwwowck.
        .kwkkkwwwwwwowock.
        kwwwkwwwwwwwwowcck
        kwwwwwwwwwwwwwwcck
        kwwwwwckkkkkcwwcck
        kwwwwck.....kcwcck
        .kwwck.......kcck.
        ..kkk.........kk..""", {"k": "3B0F0C", "w": "F6EFE9", "c": "D2C7BE", "o": "EB7C4C"})
    a.contorno()
    return a


@pieza("sello-comida", "sello de comida (tazón y palillos)")
def sello_comida():
    a = _lacre("dorado")
    a.pinta(a.elip(16, 16, 10.8), "5A1F10")
    a.pinta(a.elip(16.4, 16.4, 10.3) & a.elip(16, 16, 10.8), "8A3018")
    a.tex(8, 7, """
        ..........kk..kk
        .........kyk.kyk
        ........kyk.kyk.
        .......kyk.kyk..
        ......kyk.kyk...
        ..kkkkykkkykkk..
        .knnpnnpnnpnnnk.
        kwwwwwwwwwwwwwck
        kwwwwwwwwwwwwcck
        .kwwoowwoowwcck.
        .kwwwwwwwwwwcck.
        ..kwwwwwwwwcck..
        ...kkwwwwcckk...
        ....kcccccck....
        .....kkkkkk.....""", {"k": "3B0F0C", "w": "F6EFE9", "c": "D2C7BE", "o": "EB7C4C",
                              "y": "F2C46B", "n": "FFE9A8", "p": "C9862B"})
    a.contorno()
    return a


@pieza("sello-vacio", "casilla sin sellar")
def sello_vacio():
    a = Arte(32, 32)
    d = a.elip(16, 16, 14.3)
    a.pinta(d, "1D1917")
    aro = d & ~a.elip(16, 16, 12.6)
    yy, xx = np.indices(d.shape)
    ang = np.floor((np.arctan2(yy + .5 - 16, xx + .5 - 16) / (2 * math.pi) + .5) * 24)
    a.pinta(aro, "272220")
    a.pinta(aro & (ang % 2 == 0), "94776A")
    a.pinta(a.poli((16, 10), (21, 16), (16, 22), (11, 16)), "94776A")
    a.pinta(a.poli((16, 12), (19.4, 16), (16, 20), (12.6, 16)), "272220")
    a.contorno()
    return a


# ---------- decoración ----------
@pieza("bonsai", "bonsái en maceta arcade")
def bonsai():
    a = Arte(64, 72)
    # tronco retorcido
    tr = a.curva((26, 53), (28, 47), (34, 42), (36, 36), (32, 29), (26, 25), (29, 22), (36, 25), (42, 32), (42, 41),
                 (37, 47), (38, 53))
    a.pinta(a.trazo([(40, 34), (47, 30), (52, 27)], 4, g2=2.4), "pan", vol=2, base=.3, gan=.5, hi=3, lin=NEGRO)
    a.pinta(a.trazo([(34, 43), (24, 40), (15, 37)], 4.4, g2=2.4), "pan", vol=2, base=.4, gan=.6, hi=3, lin=NEGRO)
    a.pinta(tr, "pan", vol=5, base=.42, gan=.7, hi=3, lin=NEGRO)
    for p in ([(31, 51), (34, 45), (38, 40), (38, 34)], [(35, 51), (37, 46)], [(34, 30), (37, 35)]):
        a.tono(a.trazo(p, 1) & tr, -1)

    def copa(x, y, w, n, s):
        """Nube de hojas: bolas superpuestas, luz arriba y motas de hoja."""
        al = [(0, -.34), (-.34, -.1), (.34, -.08), (-.62, .16), (.62, .18), (-.2, .16), (.24, .2)]
        m = np.zeros((72, 64), bool)
        for i, (dx, dy) in enumerate(al[:n]):
            m |= a.elip(x + dx * w, y + dy * w * .72, w * (.42 if i < 3 else .34), w * (.3 if i < 3 else .24))
        a.pinta(m, "verde", vol=7, base=.46, gan=.9, lo=0, hi=3, lin=NEGRO)
        g = np.random.default_rng(s)
        for _ in range(int(w * 2.4)):
            px, py = int(x + g.uniform(-w, w)), int(y + g.uniform(-.6, .5) * w)
            t = a.rect(px, py, 2, 1) | a.rect(px + 1, py + 1, 1, 1)
            if (t & m).sum() == 3:
                a.tono(t, 1 if py < y else -1)
        a.pinta(m & ~_mueve(m, 0, -1), "163B2B")
        return m
    copa(53, 24, 11, 7, 1)
    copa(12, 33, 12, 7, 2)
    copa(28, 16, 19, 7, 3)
    copa(43, 12, 11, 7, 8)
    # flores naranjas
    for x, y in ((20, 12), (31, 8), (38, 19), (47, 10), (11, 30), (17, 35), (54, 21), (57, 27), (26, 21), (14, 20)):
        a.px("EB7C4C", (x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)), a.px("FFE9A8", (x, y))
    for x, y in ((8, 47), (54, 43), (20, 48)):
        a.px("EB7C4C", (x, y), (x + 1, y)), a.px("B9431F", (x + 1, y + 1))
    # maceta: tablero de arcade con palanca y botones
    a.pinta(a.poli((11, 54), (53, 54), (49, 68), (15, 68)), "carbon", vol=4, base=.5, gan=.6, lo=0, hi=4, lin=NEGRO)
    a.pinta(a.rect(8, 51, 48, 5, 1), "naranja", vol=2, base=.5, gan=.7, lo=1, lin=NEGRO)
    a.pinta(a.rect(12, 51, 40, 1), "7A4A28")
    for x in (17, 45):
        a.pinta(a.rect(x - 1, 68, 5, 3), "272220", lin=NEGRO)
    a.pinta(a.rect(21, 60, 2, 5), "A99D94", lin=NEGRO)
    a.pinta(a.rect(18, 64, 8, 2), "1D1917")
    a.pinta(a.elip(22, 59.6, 2.8), "rojo", vol=2, base=.65, gan=.8, lo=2, lin=NEGRO)
    for x, y, k, l in ((33, 59, "F2C46B", "FFE9A8"), (38, 59, "6BD69C", "C4F5D9"), (43, 59, "8E5FA8", "C39AD6"),
                       (33, 63, "EB7C4C", "FFC79A"), (38, 63, "D2C7BE", "F6EFE9")):
        a.pinta(a.rect(x, y, 3, 3), k, lin="1D1917")
        a.px(l, (x, y), (x + 1, y))
    a.contorno()
    return a


@pieza("pocion-1", "bubble tea flotante")
def pocion_1():
    a = Arte(24, 32)
    a.pinta(a.trazo([(17, 2), (13, 12)], 2.8), "naranja", base=.6, lin=NEGRO)
    a.px("FFC79A", (16, 2), (16, 3), (15, 4), (15, 5), (14, 6), (14, 7))
    v = _vaso(a, 5, 11, 14, 19, 2)
    a.pinta(v, "FFE4C8", lin=NEGRO)
    a.pinta(v & a.rect(0, 11, 24, 4), "F6EFE9")
    a.pinta(v & a.rect(0, 20, 24, 12), "E5A671")
    yy, xx = np.indices(v.shape)
    a.pinta(v & a.rect(0, 18, 24, 2) & ((xx + yy) % 2 == 0), "E5A671")
    a.pinta(v & a.rect(15, 13, 5, 20), "C67D4D")
    a.pinta(a.rect(7, 13, 1, 10), "F6EFE9")
    for x, y in ((8, 26), (11, 26), (14, 26), (9, 23), (13, 23)):
        a.px("240F0A", (x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1)), a.px("94776A", (x, y))
    a.pinta(a.rect(4, 9, 16, 3, 1), "crema", base=.75, lin=NEGRO)
    a.pinta(a.rect(5, 9, 9, 1), "F6EFE9"), a.pinta(a.rect(5, 11, 14, 1), "94776A")
    a.pinta(a.trazo([(14, 8), (13.4, 10)], 2.8) & a.rect(0, 8, 24, 2), "EB7C4C")
    a.contorno()
    return a


@pieza("pocion-2", "soda de limón escarchada")
def pocion_2():
    a = Arte(24, 32)
    a.pinta(a.trazo([(4, 2), (12, 18)], 2.8), "morado", base=.62, lin=NEGRO)
    a.px("C39AD6", (4, 2), (4, 3), (5, 4), (5, 5), (6, 6), (6, 7))
    v = _vaso(a, 4, 11, 16, 19, 2.6)
    a.pinta(v, "verde", vol=5, base=.6, gan=.6, lo=1, hi=3, lin=NEGRO)
    a.pinta(v & a.rect(0, 11, 24, 4), "C4F5D9")
    a.pinta(a.trazo([(9, 12), (12, 18)], 2.6) & v & a.rect(0, 13, 24, 6), "5B3B6E")
    a.pinta(a.elip(14.6, 21, 3), "C4F5D9")
    a.px("46AD7C", (14, 19), (14, 20), (14, 21), (14, 22), (12, 21), (13, 21), (15, 21), (16, 21))
    a.px("F6EFE9", (7, 16), (7, 17), (7, 18), (7, 19), (9, 24), (11, 27), (15, 26), (9, 21), (17, 16))
    # borde escarchado
    a.pinta(a.rect(3, 9, 18, 4, 1), "naranja", vol=2, base=.5, gan=.7, lo=1, lin=NEGRO)
    a.px("FFC79A", (5, 10), (8, 9), (11, 10), (15, 9), (18, 10)), a.px("8A3018", (6, 11), (9, 11), (13, 11), (16, 11))
    a.contorno()
    return a


# ---------- avatares ----------
def _fondo(color):
    a = Arte(72, 72)
    a.marco = a.rect(0, 0, 72, 72, 5)
    a.pinta(a.marco, color)
    return a


def _fin(a):
    a.borra(~a.marco)
    return a


def _cabeza(a, piel, orejas=True, ancho=0, base=.62):
    """Cuello, orejas y cara con luz desde la izquierda."""
    k = RAMPAS[piel]
    osc = "%02X%02X%02X" % k[0]
    a.pinta(a.poli((29, 44), (43, 44), (45, 62), (27, 62)), piel, base=.45, hi=2, lin=osc)
    a.tono(a.curva((28, 47), (36, 54), (45, 48), (45, 58), (38, 58), (30, 54)), -1)
    if orejas:
        for x in (21.6, 50.4):
            a.pinta(a.elip(x, 34.5, 3.2, 4.4), piel, vol=2, base=.6 if x < 36 else .4, gan=.6, lin=osc)
            a.px(osc, (int(x), 33), (int(x), 34), (int(x), 35))
    w = ancho
    c = a.curva((22 - w, 27), (22.6 - w, 36), (26 - w, 44.6), (32, 50.6), (39, 50.6), (46 + w, 44.6),
                (49.4 + w, 36), (50 + w, 27), (46, 17), (36, 13), (26, 17))
    a.pinta(c, piel, vol=11, base=base, gan=.62, lo=1, lin=osc)
    a.osc = osc
    return c


def _ojos(a, y=31, iris="B9431F", xi=25, xd=39, parpado=None, izq=True, der=True):
    o = """
        .kkkkkk.
        kkkkkkkk
        kwwhikwk
        .wwiikw.
        .wwiiiw.
        ..ssss.."""
    c = {"k": NEGRO, "w": "F6EFE9", "h": "FFFFFF", "i": iris, "s": -1}
    if izq:
        a.tex(xi, y, o, c)
        a.px("D2C7BE", (xi + 2, y + 2), (xi + 1, y + 2))
    if der:
        a.tex(xd, y, o, c)
        a.px("D2C7BE", (xd + 2, y + 2), (xd + 1, y + 2))


def _nariz(a, x=35, y=36, d=-1):
    a.tex(x - 2, y, "...s..\n...s..\n.l.ss.\n.l..s.\n.ssss.", {"s": d, "l": 1})


def _rubor(a, color, y=39, xs=(24, 43)):
    for x in xs:
        a.px(color, (x, y), (x + 1, y), (x + 2, y), (x + 3, y), (x + 1, y + 1), (x + 2, y + 1), (x + 3, y + 1), (x + 4, y))


def _audifono(a, x, y, color="naranja", espejo=False):
    """Copa de audífono grande de frente."""
    m = a.elip(x, y, 5.6, 8)
    a.pinta(m, "carbon", vol=4, base=.5, gan=.7, hi=4, lin=NEGRO)
    a.pinta(a.elip(x + (.8 if espejo else -.8), y, 3.4, 5.4), color, vol=3, base=.55, gan=.75, lo=1, lin=NEGRO)
    r = int(x)
    a.px("FFE9A8", (r - 2, int(y) - 3), (r - 2, int(y) - 2))


@pieza("avatar-1", "jugadora de afro y audífonos naranja")
def avatar_1():
    a = _fondo("3A2648")
    # afro de bolas con rizos
    m = np.zeros((72, 72), bool)
    for x, y, r in ((36, 17, 14), (22, 21, 11), (50, 21, 11), (16, 33, 10), (56, 33, 10), (19, 44, 8.6), (53, 44, 8.6)):
        m |= a.elip(x, y, r)
    a.pinta(m, "carne", vol=12, base=.42, gan=.8, hi=3, lin=NEGRO)
    for i, (x, y) in enumerate(((14, 24), (22, 12), (31, 7), (41, 8), (50, 14), (58, 25), (10, 34), (14, 43), (60, 36), (57, 45),
                                (27, 15), (45, 15), (19, 19), (36, 12), (54, 20), (18, 32), (20, 50), (52, 50))):
        a.tex(x, y, ".ll.\nl..l\n..ld" if i % 2 else ".ll.\nl..d\nl.d.", {"l": 1, "d": -1})
    a.filo(m & a.rect(40, 0, 32, 60), "EB7C4C")
    # buzo morado con capucha
    a.oy = -4
    a.pinta(a.curva((4, 82), (8, 64), (20, 58), (36, 60), (52, 58), (64, 64), (68, 82)), "morado", vol=8, base=.55, gan=.6, lo=1, lin=NEGRO)
    a.oy = 0
    _cabeza(a, "pielD", orejas=False, base=.7)
    a.oy = -4
    a.pinta(a.curva((18, 58), (27, 55), (30, 62), (36, 66), (42, 62), (45, 55), (54, 58), (48, 69), (36, 73), (24, 69)),
            "morado", vol=4, base=.62, gan=.7, lo=1, lin=NEGRO)
    a.pinta(a.rect(31, 66, 2, 9), "F6EFE9"), a.pinta(a.rect(40, 66, 2, 7), "F6EFE9")
    a.oy = 0
    # cara
    _ojos(a, 31, "8F4E30")
    a.px(NEGRO, (24, 31), (23, 30), (47, 31), (48, 30))  # pestañas
    a.tex(25, 26, ".kkkkk.\nkk...kk", {"k": "26110C"}), a.tex(40, 25, ".kkkkk.\nkk...kk", {"k": "26110C"})
    _nariz(a)
    _rubor(a, "A8482A")
    a.tex(29, 43, """
        kk.........k.
        .kwwwwwwwwkk.
        .rkwwwwwwkr..
        ..rrkkkkrr...
        ...rrlrr.....""", {"k": "26110C", "w": "F6EFE9", "r": "B9431F", "l": "F69466"})
    # nacimiento del pelo
    f = a.curva((20, 30), (22, 20), (29, 12), (36, 10), (43, 12), (50, 20), (52, 30), (47, 23), (41, 21), (36, 22), (30, 21), (25, 23))
    a.pinta(f, "carne", vol=5, base=.4, gan=.6, hi=2)
    # audífonos y micrófono
    ar = a.trazo([(17, 32), (18, 14), (36, 4.6), (54, 14), (55, 32)], 4.6)
    a.pinta(ar, "naranja", vol=3, base=.55, gan=.8, lo=1, lin=NEGRO)
    a.pinta(a.trazo([(22, 12), (28, 7.4), (35, 5.4)], 1.2), "FFE9A8")
    _audifono(a, 17, 36), _audifono(a, 55, 36, espejo=True)
    a.pinta(a.trazo([(17, 44), (20, 49), (27, 49.6)], 1.6), "94776A", lin=NEGRO)
    a.pinta(a.elip(28, 49.4, 2.8, 2), "carbon", base=.5, hi=3, lin=NEGRO)
    a.px("6BD69C", (29, 49))
    return _fin(a)


@pieza("avatar-2", "barbudo de gorra hacia atrás que guiña")
def avatar_2():
    a = _fondo("5A1F10")
    a.oy = -2
    a.pinta(a.curva((2, 82), (7, 64), (20, 59), (36, 61), (52, 59), (65, 64), (70, 82)), "carbon", vol=8, base=.42, gan=.6, hi=4, lin=NEGRO)
    a.oy = 0
    c = _cabeza(a, "pielB", ancho=1)
    a.oy = -2
    a.pinta(a.trazo([(25, 58), (30, 63), (36, 64.4), (42, 63), (47, 58)], 2.4), "naranja", base=.55, lin=NEGRO)
    a.pinta(a.poli((36, 66), (39, 69.4), (36, 73), (33, 69.4)), "F69466")
    a.px("FFE9A8", (35, 68), (35, 69))
    a.oy = 0
    # barba con borde recortado
    b = a.curva((20.4, 33), (24, 38), (28, 41.4), (33, 41), (36, 42), (39, 41), (44, 41.4), (48, 38), (51.6, 33), (51, 43),
                (45, 51), (39, 55), (33, 55), (27, 51), (21, 43))
    a.pinta(b, "carne", vol=8, base=.5, gan=.8, hi=3, lin="240F0A")
    for x, y in ((25, 44), (28, 48), (33, 51), (39, 51), (44, 47), (47, 42), (23, 40), (36, 53)):
        a.tex(x, y, "l.\n.l\n.l", {"l": 1})
    a.tex(29, 43, """
        .kkkkkkkkkkk.
        kwwwwwwwwwwwk
        .kwwwwwwwwck.
        ..kkrrrrkkk..
        ....kkkk.....""", {"k": "240F0A", "w": "F6EFE9", "c": "D2C7BE", "r": "D04A2C"})
    # ojos: uno abierto y un guiño
    _ojos(a, 31, "46AD7C", der=False)
    a.tex(39, 32, "........\nkk....kk\n.kkkkkk.\n..s..s..", {"k": NEGRO, "s": -1})
    a.tex(24, 26, "..kkkkk.\n.kkkkkkk\nkk......", {"k": "3E1C11"})
    a.tex(39, 28, "kkkkkk..\n.kkkkkkk\n......kk", {"k": "3E1C11"})
    _nariz(a)
    # gorra hacia atrás
    g = a.curva((19, 27), (19, 17), (26, 8.4), (36, 6), (46, 8.4), (53, 17), (53, 27), (45, 23.6), (36, 22.6), (27, 23.6))
    a.pinta(g, "naranja", vol=12, base=.5, gan=.75, lo=0, hi=5, lin=NEGRO)
    a.tono(a.trazo([(36, 6), (35, 14), (36, 23)], 1) & g, -1)
    a.tono(a.trazo([(27, 9), (24, 16), (24, 24)], 1) & g, -1), a.tono(a.trazo([(45, 9), (48, 16), (48, 24)], 1) & g, -1)
    h = a.curva((29, 24), (30, 17), (36, 14.6), (42, 17), (43, 24), (36, 23)) & g
    a.pinta(h, "carne", vol=4, base=.5, gan=.8, hi=3, lin="5A1F10")
    a.pinta(a.poli((19, 24), (27, 21), (36, 20), (45, 21), (53, 24), (53, 28), (45, 25), (36, 24), (27, 25), (19, 28)), "naranja",
            vol=2, base=.45, gan=.7, lo=0, hi=4, lin=NEGRO)
    for x in (31, 34, 37, 40):
        a.px("5A1F10", (x, 22))
    a.pinta(a.elip(36, 6, 2.4, 1.4), "F69466", lin=NEGRO)
    a.tono(a.trazo([(22, 29), (30, 26), (42, 26), (50, 29)], 1.4) & c, -1)
    # arete
    a.px("F2C46B", (21, 39), (20, 40), (22, 40), (21, 41)), a.px("FFE9A8", (20, 40))
    a.filo(g & a.rect(36, 0, 36, 22), "C39AD6")
    return _fin(a)


@pieza("avatar-3", "pelirrojo de gafas con reflejo de pantalla")
def avatar_3():
    a = _fondo("322B28")
    # camiseta a rayas
    a.oy = -5
    s = a.curva((4, 84), (9, 66), (22, 60), (36, 62), (50, 60), (62, 65), (66, 82))
    a.pinta(s, "crema", vol=7, base=.7, gan=.6, lo=1, lin=NEGRO)
    yy, xx = np.indices(s.shape)
    a.pinta(s & ((yy + np.abs(xx - 36) // 12) % 6 < 3), "verde", vol=7, base=.4, gan=.6, lo=0, hi=2)
    a.oy = 0
    # pelo de atrás
    a.pinta(a.curva((16, 30), (18, 14), (28, 6), (44, 5), (55, 14), (56, 30), (52, 42), (20, 42)), "naranja", base=.3, lin=NEGRO)
    c = _cabeza(a, "pielA")
    cu = a.curva((25, 54), (30, 58), (36, 59.4), (42, 58), (47, 54), (50, 57), (44, 64), (36, 66), (28, 64), (22, 57))
    a.pinta(cu, "verde", vol=3, base=.4, gan=.7, hi=3, lin=NEGRO)
    a.pinta(a.curva((27, 66), (36, 67.6), (45, 66), (45, 70), (27, 70)), "crema", base=.9)
    _nariz(a, y=37)
    for x, y in ((26, 43), (28, 44), (30, 42), (40, 43), (43, 44), (45, 42), (42, 41), (28, 41), (33, 41), (37, 42)):
        a.px("E39B73" if x < 36 else "B5674A", (x, y))
    # boca abierta de emoción
    a.tex(30, 44, """
        kkkkkkkkkkk
        kwwwwwwwwwk
        .kwwwwwwwk.
        .krrrrrrrk.
        ..krllllk..
        ...kkkkk...""", {"k": "3B0F0C", "w": "F6EFE9", "r": "8A3018", "l": "F08058"})
    # gafas enormes con juego reflejado
    for x in (27.6, 44.4):
        a.pinta(a.elip(x, 32.6, 8, 7.4), NEGRO)
        l = a.elip(x, 32.6, 6.6, 6)
        a.pinta(l, "2A7A57")
        a.pinta(l & a.rect(0, 20, 72, 11), "3A2648")
        a.pinta(l & a.rect(0, 30, 72, 2), "8E5FA8")
        a.pinta(l & a.rect(0, 35, 72, 1), "46AD7C")
        xi = int(x)
        a.tex(xi - 2, 31, "..oo.\n.oyyo\nooooo\nk...k", {"o": "EB7C4C", "y": "FFE9A8", "k": NEGRO})
        a.pinta(l & (a.trazo([(x - 1, 25), (x - 8, 36)], 2, suave=False)), "C4F5D9")
        a.px("F6EFE9", (xi + 3, 28), (xi + 4, 29))
    a.pinta(a.rect(34, 31, 4, 2), NEGRO)
    a.pinta(a.rect(21, 25, 10, 1) | a.rect(39, 25, 9, 1), "6B5348")
    # mechones
    p = a.curva((15, 30), (14, 20), (17, 14), (15, 9), (23, 9), (27, 4), (33, 6), (40, 2), (44, 6), (53, 6), (52, 11), (58, 16),
                (55, 22), (57, 30), (51, 27), (49, 20), (45, 25), (41, 19), (36, 25), (31, 19), (27, 25), (23, 20), (20, 27), n=5)
    a.pinta(p, "naranja", vol=6, base=.52, gan=.85, lo=1, lin=NEGRO)
    for q in ([(22, 11), (20, 17), (20, 24)], [(30, 8), (27, 14), (27, 22)], [(39, 6), (36, 13), (36, 22)], [(48, 9), (46, 14), (45, 22)], [(54, 14), (52, 19), (53, 26)]):
        a.tono(a.trazo(q, 1.3) & p, -1)
    for q in ([(25, 10), (23, 15)], [(34, 8), (32, 13)], [(43, 7), (41, 12)]):
        a.tono(a.trazo(q, 1.4) & p, 1)
    a.tono(_mueve(p, 0, 2) & c & (a.R != a._rid("naranja")) & a.rect(22, 18, 28, 8), -1)
    return _fin(a)


@pieza("avatar-4", "encapuchado de ojos encendidos")
def avatar_4():
    a = _fondo("1F1526")
    a.pinta(a.curva((0, 82), (5, 62), (17, 55), (36, 58), (55, 55), (67, 62), (72, 82)), "carbon", vol=9, base=.4, gan=.65, hi=4, lin=NEGRO)
    # capucha con cuernos cosidos
    for e in (0, 1):
        cu = a.curva((17, 16), (12, 8), (13, 2), (18, 6), (26, 10), (24, 17))
        a.pinta(cu[:, ::-1] if e else cu, "naranja", vol=3, base=.5, gan=.8, lo=0, hi=4, lin=NEGRO)
    cap = a.curva((36, 5), (25, 7), (16, 16), (12, 30), (13, 44), (18, 56), (27, 64), (36, 67), (45, 64), (54, 56), (59, 44),
                  (60, 30), (56, 16), (47, 7))
    a.pinta(cap, "carbon", vol=11, base=.46, gan=.75, hi=5, lin=NEGRO)
    cv = cap & a.rect(0, 0, 72, 60)
    a.filo(cv, "F69466"), a.filo(cv, "8E5FA8", -1, 0)
    for q in ([(20, 18), (17, 30), (18, 44)], [(52, 18), (55, 32), (53, 46)], [(27, 10), (24, 14)], [(22, 50), (28, 59)]):
        a.tono(a.trazo(q, 1.4) & cap, -1)
    hue = a.curva((36, 14), (27, 17), (21, 26), (20, 38), (24, 50), (36, 58), (48, 50), (52, 38), (51, 26), (45, 17))
    a.pinta(hue, "0E0C0B", lin="6B5348")
    ca = a.curva((36, 19), (28, 21), (24, 29), (25, 40), (36, 50), (47, 40), (48, 29), (44, 21))
    a.pinta(ca, "pielC", vol=8, base=.2, gan=.5, hi=2)
    # flequillo
    a.pinta(a.curva((25, 30), (26, 20), (36, 17), (46, 20), (47, 29), (43, 25), (40, 30), (35, 25), (31, 30), (28, 26), n=5),
            "morado", vol=3, base=.5, gan=.8, lo=0, hi=4, lin=NEGRO)
    # ojos encendidos
    for x, e in ((25, 0), (38, 1)):
        m = a.poli((x, 31), (x + 9, 34.6), (x + 8, 38), (x + 3, 37)) if not e else a.poli((x + 9, 31), (x, 34.6), (x + 1, 38), (x + 6, 37))
        a.pinta(m, "F69466", lin="8A3018")
        a.pinta(m & a.rect(x + (4 if not e else 2), 33, 3, 4), "FFE9A8")
    # tapabocas con colmillos
    t = a.curva((23, 39), (30, 39.6), (36, 37), (42, 39.6), (49, 39), (48, 48), (42, 55), (36, 57), (30, 55), (24, 48))
    a.pinta(t, "morado", vol=7, base=.5, gan=.75, lo=1, hi=4, lin=NEGRO)
    a.tex(28, 45, """
        kkkkkkkkkkkkkkkk
        kwwkwwkwwkwwkwwk
        .kwwkwkwwkwkwwk.
        ..kwkkkkkkkkwk..
        ...k........k...""", {"k": "1F1526", "w": "F6EFE9"})
    a.tono(a.trazo([(27, 42), (31, 43)], 1) | a.trazo([(41, 43), (45, 42)], 1), 1)
    # cordones
    for x in (29, 42):
        a.pinta(a.rect(x, 62, 2, 8), "F69466", lin=NEGRO)
        a.pinta(a.rect(x, 69, 2, 2), "FFE9A8")
    return _fin(a)


def _mini_oni(a, cx, cy, g, z=1.0):
    """Máscara Void pequeña girada g grados."""
    c, s = math.cos(math.radians(g)) * z, math.sin(math.radians(g)) * z

    def q(*p):
        return [(cx + x * c - y * s, cy + x * s + y * c) for x, y in p]

    def par(*p):
        return a.poli(*_suave(q(*p), True, 8)) | a.poli(*_suave(q(*[(-x, y) for x, y in p]), True, 8))
    cara = a.poli(*_suave(q((0, -11), (-9, -9), (-13, -2), (-11, 6), (-5, 13), (0, 15), (5, 13), (11, 6), (13, -2), (9, -9)), True, 8))
    a.pinta(cara, "rojo", vol=7, base=.55, gan=.8, lo=1, lin=NEGRO)
    a.pinta(par((0, -11), (-5, -10), (-6, -4), (0, -1)), "naranja", vol=4, base=.55, gan=.7, lo=1, hi=4)
    for e in (1, -1):
        a.pinta(a.poli(*q((-11 * e, -3.6), (-2.6 * e, .8), (-3.4 * e, 3), (-9.4 * e, 2))), "FFE9A8", lin="3B0F0C")
        cu = a.poli(*_suave(q((-5 * e, -8), (-9 * e, -10), (-12 * e, -16), (-16.6 * e, -11), (-12 * e, -4)), True, 8))
        a.pinta(cu, "crema", vol=3, base=.75, gan=.8, lo=1, lin=NEGRO)
    a.pinta(a.poli(*q((-8, 6), (8, 6), (6.4, 11), (-6.4, 11))), "3B0F0C", lin="3B0F0C")
    for x, n in ((-5.6, 4), (-2, 2), (2, 2), (5.6, 4)):
        a.pinta(a.poli(*q((x - 1.2, 5.6), (x + 1.2, 5.6), (x + 1, 6 + n), (x - 1, 6 + n))), "F6EFE9")
    a.pinta(a.poli(*q((-1, -8.6), (1.4, -8.6), (1, -2.6), (-1, -2.6))), "FFE9A8")
    return cara


@pieza("avatar-5", "jugador de pelo plateado con máscara oni a medio poner")
def avatar_5():
    a = _fondo("272220")
    # cinta de la máscara al viento
    a.pinta(a.trazo([(52, 34), (61, 38), (64, 47), (69, 51)], 3), "naranja", base=.5, lin=NEGRO)
    a.pinta(a.trazo([(52, 33), (63, 31), (71, 36)], 3), "naranja", base=.35, lin=NEGRO)
    # melena de atrás
    a.pinta(a.curva((17, 24), (27, 10), (45, 10), (55, 24), (56, 38), (59, 46), (52, 46), (50, 53), (44, 48), (27, 48), (22, 53),
                    (20, 45), (13, 46), (16, 38), n=5), "crema", vol=8, base=.4, gan=.7, hi=3, lin=NEGRO)
    # kimono oscuro con solapa naranja
    a.oy = -4
    a.pinta(a.curva((2, 82), (8, 63), (21, 58), (36, 60), (51, 58), (64, 63), (70, 82)), "carbon", vol=8, base=.4, gan=.6, hi=4, lin=NEGRO)
    a.oy = 0
    _cabeza(a, "pielA")
    a.oy = -4
    for p, b in (([(46, 57), (41, 64), (33, 78)], .4), ([(26, 57), (31, 64), (41, 78)], .62)):
        a.pinta(a.trazo(p, 5), "naranja", base=b, lin=NEGRO)
        a.pinta(a.trazo([(x - 1.4 if b > .5 else x + 1.4, y) for x, y in p], 1), "FFC79A" if b > .5 else "5A1F10")
    a.oy = 0
    # cara confiada
    _ojos(a, 32, "EB7C4C")
    a.tex(25, 33, "kkkkkkkk", {"k": NEGRO}), a.tex(39, 33, "kkkkkkkk", {"k": NEGRO})
    a.tex(25, 28, "kk......\nkkkkkk..\n..kkkkk.", {"k": "6B5348"}), a.tex(39, 28, "......kk\n..kkkkkk\n.kkkkk..", {"k": "6B5348"})
    _nariz(a)
    a.tex(30, 44, """
        k.........kk
        kkkkkkkkkkk.
        ..wwk....s..
        ...w........
        ....sss.....""", {"k": "5E2A1A", "w": "F6EFE9", "s": -1})
    a.px("5E2A1A", (41, 43), (42, 42))
    # curita en el pómulo
    a.pinta(a.rect(41, 40, 6, 3, 1), "FFE9A8")
    a.px("C9862B", (43, 41), (44, 41))
    # mechones por delante
    for m, b in ((a.curva((38, 12), (50, 16), (56, 27), (56, 40), (51, 35), (48, 28), (42, 25.6)), .6),
                 (a.curva((40, 12), (26, 13), (17, 22), (15, 40), (21, 36), (24, 30), (31, 27.6), (38, 23)), .78)):
        a.pinta(m, "crema", vol=5, base=b, gan=.8, lo=1, lin="4A3B34")
    for q in ([(27, 20), (21, 27), (19, 35)], [(31, 22), (26, 26)], [(48, 20), (52, 27), (53, 35)]):
        a.tono(a.trazo(q, 1.2) & (a.R == a._rid("crema")), -1)
    # máscara subida sobre la cabeza
    a.pinta(a.trazo([(18, 22), (27, 17), (54, 22)], 2.6), "naranja", base=.4, lin=NEGRO)
    _mini_oni(a, 41, 16.4, 8, .94)
    return _fin(a)


@pieza("avatar-6", "abuela gamer con gafas y diadema")
def avatar_6():
    a = _fondo("4A2A3A")
    # moño
    m = a.elip(36, 9, 10.4, 8)
    a.pinta(m, "crema", vol=6, base=.6, gan=.8, lo=0, lin=NEGRO)
    for q in ([(29, 6), (36, 4), (43, 7)], [(28, 11), (35, 8), (43, 12)]):
        a.tono(a.trazo(q, 1) & m, -1)
    a.pinta(a.trazo([(24, 3), (48, 13)], 1.6), "naranja", base=.6, lin=NEGRO)
    a.pinta(a.elip(24, 3.4, 2.2), "F2C46B", lin=NEGRO)
    # ruana tejida
    r = a.curva((0, 82), (6, 64), (20, 58), (36, 60), (52, 58), (66, 64), (72, 82))
    a.pinta(r, "naranja", vol=8, base=.42, gan=.6, lo=0, hi=4, lin=NEGRO)
    c = _cabeza(a, "pielB", ancho=1.4)
    k = a.curva((18, 60), (27, 56), (36, 62), (45, 56), (54, 60), (48, 67), (36, 71), (24, 67))
    a.pinta(k, "crema", vol=4, base=.68, gan=.7, lo=1, lin=NEGRO)
    for x in range(20, 54, 4):
        a.tono(a.trazo([(x, 57), (x + (36 - x) * .12, 70)], 1) & k, -1)
    for x in range(3, 70, 6):
        if not 20 < x < 50:
            a.px("F2C46B", (x, 69), (x + 1, 68), (x + 2, 69), (x + 1, 70))
    # pelo peinado con raya
    p = a.curva((19, 35), (18, 22), (25, 13), (36, 11), (47, 13), (54, 22), (53, 35), (50, 29), (46, 22), (37, 18), (27, 22), (23, 29))
    a.pinta(p, "crema", vol=6, base=.64, gan=.8, lo=0, lin="4A3B34")
    for q in ([(36, 13), (27, 18), (21, 28)], [(34, 16), (28, 19)], [(38, 13), (46, 18), (51, 28)], [(40, 17), (46, 20)]):
        a.tono(a.trazo(q, 1) & p, -1)
    # arrugas
    for q in ([(23, 43), (25, 42)], [(48, 43), (46, 42)], [(30, 25), (36, 24), (41, 25)], [(22, 36), (23, 38)], [(49, 36), (48, 38)]):
        a.tono(a.trazo(q, 1) & c, -1)
    a.tono(a.trazo([(29, 41), (27.6, 45)], 1) | a.trazo([(43, 41), (44.4, 45)], 1), -1)
    _rubor(a, "EB7C4C", 41, (23, 44))
    # ojos sonrientes y gafas doradas
    for x in (25, 39):
        a.tex(x, 32, "..kkkk..\n.kkkkkk.\nkk....kk\nk......k", {"k": "3E1C11"})
        e = a.elip(x + 4, 34, 6.6, 6) & ~a.elip(x + 4, 34, 5.4, 4.8)
        a.pinta(e, "F2C46B")
        a.pinta(e & a.rect(x + 4, 34, 9, 9), "C9862B")
        a.px("F6EFE9", (x + 1, 31), (x + 2, 30))
    a.px("F2C46B", (35, 33), (36, 33)), a.px("7A4A12", (35, 34), (36, 34))
    a.tex(25, 26, ".gggggg.\ng......g", {"g": "A99D94"}), a.tex(39, 26, ".gggggg.\ng......g", {"g": "A99D94"})
    a.tex(33, 37, "...s\n..ss\nl..s\nssss", {"s": -1, "l": 1})
    a.tex(29, 44, """
        kk.........kk
        .kkkkkkkkkkk.
        .rkwwwwwwwkr.
        ..rkkkkkkkr..
        ....rrrrr....""", {"k": "5E2A1A", "w": "F6EFE9", "r": "C0553C"})
    # diadema gamer
    ar = a.trazo([(18, 32), (20, 18), (36, 10.6), (52, 18), (54, 32)], 3.4)
    a.pinta(ar, "carbon", vol=2, base=.55, gan=.8, hi=4, lin=NEGRO)
    _audifono(a, 17.4, 36, "morado"), _audifono(a, 54.6, 36, "morado", True)
    a.pinta(a.trazo([(17, 44), (19, 49), (26, 51)], 1.6), "94776A", lin=NEGRO)
    a.pinta(a.elip(27, 51, 2.8, 2), "carbon", base=.5, hi=3, lin=NEGRO)
    a.px("6BD69C", (28, 51))
    return _fin(a)


@pieza("avatar-7", "niña de moños con mando")
def avatar_7():
    a = _fondo("163B2B")
    # dos moños altos
    for e in (0, 1):
        m = a.elip(14.6, 16, 10.4, 10)
        m = m[:, ::-1] if e else m
        a.pinta(m, "negro", vol=8, base=.55, gan=.9, lo=2, hi=6, lin=NEGRO)
        for q in ([(8, 14), (14, 10), (21, 14)], [(8, 20), (14, 16), (21, 20)]):
            t = a.trazo(q, 1)
            a.tono((t[:, ::-1] if e else t) & m, -1)
    a.pinta(a.curva((8, 82), (12, 64), (24, 58), (36, 60), (48, 58), (60, 64), (64, 82)), "dorado", vol=7, base=.5, gan=.65, lo=1, lin=NEGRO)
    _cabeza(a, "pielC", ancho=1.6, base=.66)
    # ojos grandes
    for x in (24, 39):
        a.tex(x, 30, """
            ..kkkkkk..
            .kkkkkkkk.
            kkwhhiikwk
            ..whhikkw.
            ..wiikkkw.
            ..wiiiikw.
            ...iiiiw..
            ....ss....""", {"k": NEGRO, "w": "F6EFE9", "h": "FFFFFF", "i": "8A3018", "s": -1})
    a.tex(25, 25, ".kkkkk.\nk......", {"k": "26110C"}), a.tex(40, 25, ".kkkkk.\n......k", {"k": "26110C"})
    a.tex(34, 38, "..s\nlss\nsss", {"s": -1, "l": 1})
    _rubor(a, "D04A2C", 40, (23, 44))
    a.tex(29, 42, """
        k...........k
        kkkkkkkkkkkkk
        .kwwwwkkwwwk.
        .kwwwwkkwwwk.
        ..krrrrrrrk..
        ...kklllkk...""", {"k": "3A1A12", "w": "F6EFE9", "r": "8A3018", "l": "F08058"})
    # pelo: raya al medio y flequillo
    p = a.curva((19, 36), (18, 24), (24, 14), (36, 10.4), (48, 14), (54, 24), (53, 36), (50, 31), (49, 24), (43, 23), (36, 16),
                (29, 23), (23, 24), (22, 31))
    a.pinta(p, "negro", vol=6, base=.5, gan=.9, lo=2, hi=6, lin=NEGRO)
    for q in ([(35, 12), (28, 17), (21, 22)], [(37, 12), (44, 17), (51, 22)], [(33, 16), (26, 21)], [(39, 16), (46, 21)]):
        a.tono(a.trazo(q, 1) & p, 1)
    # lazos naranjas
    for e in (0, 1):
        for q in ([(22, 21), (13, 17), (13, 27)], [(22, 21), (30, 12), (32, 21)]):
            m = a.poli(*q)
            a.pinta(m[:, ::-1] if e else m, "naranja", vol=3, base=.55, gan=.7, lo=1, lin=NEGRO)
        m = a.elip(22, 20.6, 2.4)
        a.pinta(m[:, ::-1] if e else m, "naranja", vol=2, base=.75, gan=.7, lo=2, lin="5A1F10")
    # mando en las manos
    a.oy = -5
    m = a.curva((19, 61), (28, 59.6), (36, 60.6), (44, 59.6), (53, 61), (58, 70), (56, 76), (48, 71), (36, 70), (24, 71), (16, 76), (14, 70))
    a.pinta(m, "crema", vol=5, base=.7, gan=.6, lo=1, lin=NEGRO)
    a.tex(29, 63, "......\n..oo..\n.oyyo.\n..oo..", {"o": "EB7C4C", "y": "FFE9A8"})
    a.tex(22, 63, "..k..\n..k..\nkkkkk\n..k..\n..k..", {"k": "322B28"})
    for x, y, k in ((47, 62, "F2C46B"), (44, 65, "8E5FA8"), (50, 65, "EB7C4C"), (47, 68, "46AD7C")):
        a.px(k, (x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1))
    a.oy = -4
    for e in (0, 1):  # mangas, dedos por delante y pulgar arriba
        g = a.curva((0, 82), (2, 68), (9, 65), (14, 70), (14, 82))
        a.pinta(g[:, ::-1] if e else g, "dorado", vol=4, base=.55 if not e else .4, gan=.65, lo=1, lin=NEGRO)
        for q in ((14.6, 74, 5, 2.8), (15, 69.6, 4.6, 2.8)):
            f = a.elip(*q)
            a.pinta(f[:, ::-1] if e else f, "pielC", vol=3, base=.66 if not e else .55, gan=.7, lo=1, lin="3A1A12")
        d = a.elip(18.6, 64.6, 4.2, 2.4, 15)
        a.pinta(d[:, ::-1] if e else d, "pielC", vol=2, base=.7 if not e else .6, gan=.7, lo=1, lin="3A1A12")
    return _fin(a)


@pieza("avatar-8", "piloto con casco y visor levantado")
def avatar_8():
    a = _fondo("3B2417")
    # overol con cuello
    s = a.curva((2, 82), (7, 64), (20, 58), (36, 60), (52, 58), (65, 64), (70, 82))
    a.pinta(s, "naranja", vol=8, base=.46, gan=.62, lo=0, hi=4, lin=NEGRO)
    for e in (0, 1):
        t = a.poli((13, 60), (19, 58), (23, 82), (15, 82))
        a.pinta((t[:, ::-1] if e else t) & s, "crema", base=.8 if not e else .6)
    a.pinta(a.poli((24, 56), (48, 56), (51, 66), (36, 69), (21, 66)), "carbon", vol=3, base=.45, gan=.6, hi=3, lin=NEGRO)
    # casco
    h = a.curva((36, 5), (24, 7), (14, 16), (10.4, 30), (11, 44), (15, 54), (25, 60), (36, 61.4), (47, 60), (57, 54), (61, 44),
                (61.6, 30), (58, 16), (48, 7))
    a.pinta(h, "crema", vol=14, base=.66, gan=.75, lo=0, lin=NEGRO)
    f = a.poli(*_suave([(30, 3), (28, 14), (27, 26)], False, 8), *_suave([(45, 26), (44, 14), (42, 3)], False, 8)) & h
    a.pinta(f, "naranja", vol=0, base=.55)
    a.pinta(f & a.poli(*_suave([(30, 3), (28, 14), (27, 26)], False, 8), (30, 26), (31, 14), (33, 3)), "FFC79A")
    a.pinta(f & a.poli((40, 3), (42, 3), (44, 14), (45, 26), (41.6, 26), (41, 14)), "B9431F")
    # abertura y cara con pasamontañas
    v = a.curva((17, 27), (26, 24.6), (36, 24), (46, 24.6), (55, 27), (56, 36), (52, 44), (44, 46.6), (36, 47), (28, 46.6), (20, 44), (16, 36))
    a.pinta(v, "carbon", vol=4, base=.2, gan=.5, hi=2, lin=NEGRO)
    c = a.curva((21, 30), (28, 28), (36, 28.6), (44, 28), (51, 30), (51, 38), (46, 42), (36, 43), (26, 42), (21, 38))
    a.pinta(c, "pielB", vol=5, base=.62, gan=.6, lo=1, lin="1D1917")
    _ojos(a, 32, "2A7A57", 25, 39)
    a.tex(24, 29, "kkk......\nkkkkkkk..\n..kkkkkk.", {"k": "3E1C11"}), a.tex(39, 29, "......kkk\n..kkkkkkk\n.kkkkkk..", {"k": "3E1C11"})
    a.tex(34, 35, "..s.\n..s.\nl.ss\n.sss\n....", {"s": -1, "l": 1})
    # visor levantado
    vi = a.curva((12, 24), (22, 14.6), (36, 12.4), (50, 14.6), (60, 24), (58, 29), (47, 25.4), (36, 24.4), (25, 25.4), (14, 29))
    a.pinta(vi, "morado", vol=6, base=.5, gan=.8, lo=0, hi=4, lin=NEGRO)
    a.pinta(a.trazo([(18, 23), (26, 18.4), (35, 16.6)], 2) & vi, "FFE9A8")
    a.pinta(a.trazo([(40, 17), (46, 18.4)], 1.4) & vi, "C39AD6")
    a.pinta(a.trazo([(17, 27), (27, 23.6), (36, 22.8), (45, 23.6), (55, 27)], 1) & vi, "EB7C4C")
    for x in (12.6, 59.4):
        a.pinta(a.elip(x, 29, 3.4), "dorado", vol=2, base=.6, gan=.8, lo=1, lin=NEGRO)
        a.px("5A1F10", (int(x), 28), (int(x), 29))
    # mentonera con rejilla
    a.tono(a.trazo([(16, 47), (26, 50), (36, 50.6), (46, 50), (56, 47)], 1) & h, -1)
    a.pinta(a.poli((27, 52), (45, 52), (42, 57.6), (30, 57.6)), "322B28", lin=NEGRO)
    for x in range(29, 44, 3):
        a.pinta(a.rect(x, 53, 1, 4), "94776A")
    a.pinta(a.poli((13, 46), (23, 51), (22, 56), (16, 52)) & h, "EB7C4C"), a.pinta(a.poli((59, 46), (49, 51), (50, 56), (56, 52)) & h, "B9431F")
    a.filo(h & a.rect(36, 0, 36, 60), "F69466")
    return _fin(a)


# ---------- imagen para compartir ----------
# Rótulos ya rasterizados (PNG de 1 bit): Pixelify Sans y, en la dirección, Jersey 10
# porque sus números se leen mejor. Ambas fuentes son OFL. Si cambia un texto, se rehacen.
TEXTOS = {
    "void": (
        "iVBORw0KGgoAAAANSUhEUgAAAGUAAAAgAQAAAAAjkou9AAAAbklEQVR42mP4w1DHUP+fwf5/8/8fDEwMyIAQj72B4QMDAwMD"
        "ewNBfQ9ZGI58bPiogM/MCtxyj0h0GS4ew//j/9gfMH9g/sD8gfEHmkoBhkfEmCKHz4YOdDkLBgb5Pww2/A38D9DdwvCPgdyQ"
        "RwAATJYgxMkGD2MAAAAASUVORK5CYII="),
    "arcade": (
        "iVBORw0KGgoAAAANSUhEUgAAAKgAAAAgAQAAAACu0w6sAAAAtklEQVR42q2SMQrCUBBE35rAL+MJjNcQhHgWb2Bnpb/UziN9"
        "O4/x4wliFyE6FipYJCQBtxqWZWZ3ZuEJe5GoxhoyRZyqCW01pkum6KSqkHyukOnJXhrHe4EyBZvDCc4e2apjtmL2gRZZgsVu"
        "3sfCf/F9AxyA8+DNTL0+lL7vtjSRjnlzg3zt9Bji7/SnJRuaxRYounwwz/WtfTdA854dkoAiAIXHFDqSb9i5mIVEtdU0f/uo"
        "drUX7+tEy9ZeK9kAAAAASUVORK5CYII="),
    "sala": (
        "iVBORw0KGgoAAAANSUhEUgAAAKYAAAAKAQAAAAAWLRhPAAAAnklEQVR42mMoYGRgaGCAAEYGBgUGBwYGBiYGbIBJAonzHy76"
        "44EMOx+jkkXBw4cCldaCzM3tfDI2TB8N2BiZGRh4JA0VGDheNjAebGxmY2GawcDAwM3AoMPw/wDDB4g5Yj+YGhgYGL5yMFz5"
        "8D/+wQyIqa/OMD2/8ft/7d9fX/ovL1B4wfD3f7x9w68SuP0dDIwCCJfBGC8Y/l+AuxEA2GItldlR8CUAAAAASUVORK5CYII="),
    "faca": (
        "iVBORw0KGgoAAAANSUhEUgAAAFYAAAAIAQAAAABLqTXdAAAAXUlEQVR42j3BsRFAQBBA0b9L7ohkrgKjBqMIZdCRUBEiHYik"
        "d0YgMONCIjLvAQEEUazysxGYCUFenPbudn7289Z0cV4tlSS+8HWuLQMBYEdHwGAwEB+863OlV1aeH/b6GgRv9Be5AAAAAElF"
        "TkSuQmCC"),
    "dir": (
        "iVBORw0KGgoAAAANSUhEUgAAAMYAAAANAQAAAADazyyHAAAA3ElEQVR42nXLLUtDYQBA4ee9k92BkxkNgw0M1okwDeJH9F+Y"
        "Fkz7ARu8QbQtmv0RRsO1WQSDZe0KiklRMFy/dg2bsOKp5xwDXQ6r66+KXAG8gFKXvLrxHSZ5mMybp53uIOStr2YYHYZRmo0z"
        "ekvZOFsY728enMbnx2ld6zRSJJ1Gmjh2XcFdeUT/Ld5E/MSbmJgRCjLQykFi2xZLeTucKZfT+FdK7BEiizX21HDfnpq1B1f0"
        "ViHEn7lnpWn3I16c5/r0KyfqqJyoJ8NLQ0zey0/lZzF7bv1DHcl/0i8JHUM16PjqQwAAAABJRU5ErkJggg=="),
}


def _texto(k):
    b = np.array(Image.open(io.BytesIO(base64.b64decode(TEXTOS[k]))).convert("1"))
    if k == "arcade":  # abre la C, que se confundía con una O
        b[12:20, 64:82] = False
    if k == "faca":  # quita el gancho de la F, que parecía una P
        b[2, 20] = b[1, 17:20] = False
        b[:, 18:23] = b[:, 16:21].copy()
        b[:, 16:18] = False
    return b


def og():
    """1200x630: escena de 300x158 ampliada x4."""
    w, h, suelo = 300, 158, 134
    a = Arte(w, h)
    yy, xx = np.indices((h, w))
    # cielo en bandas con tramado
    cielo = [hexa(c) for c in "0E0C0B 141110 1D1917 2A1B17 3B1A12 5A1F10".split()]
    k = a._rid(cielo)
    bayer = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]])[yy % 4, xx % 4] / 16 - .47
    v = np.clip(yy / suelo, 0, 1) ** 1.5 * 5.2 + bayer * .8
    a.R[:], a.I[:] = k, np.clip(np.round(v), 0, 5).astype(int)
    g = np.random.default_rng(7)
    for _ in range(90):
        x, y = int(g.integers(0, w)), int(g.integers(0, 90))
        a.px(("6B5348", "94776A", "F6EFE9")[int(g.integers(0, 3))], (x, y))
    for x, y in ((188, 12), (283, 22), (120, 20), (286, 78), (186, 70)):
        a.px("FFC79A", (x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)), a.px("F6EFE9", (x, y))
    # luna
    luna = a.elip(240, 46, 45)
    a.pinta(a.elip(240, 46, 47.5), "5A1F10")
    a.pinta(luna, [hexa(c) for c in "8A3018 B9431F D9602F EB7C4C F69466".split()], vol=44, base=.34, gan=.95, tram=.5)
    for x, y, q in ((268, 30, 6), (211, 68, 7), (272, 62, 4), (230, 84, 4), (204, 40, 3.4)):
        m = a.elip(x, y, q, q * .9) & luna
        a.tono(m, -1), a.tono(m & ~_mueve(m, 1, 1), -1)
    # nubes y ciudad de Facatativá en silueta
    for cx, cy, z, c in ((196, 92, 1, "8A3018"), (292, 98, 1.1, "8A3018"), (20, 116, 1.2, "5A1F10"), (120, 120, 1.3, "5A1F10"),
                         (225, 112, 1.5, "5A1F10")):
        m = np.zeros((h, w), bool)
        for dx, dy, q in ((-24, 3, 7), (-12, -2, 10), (2, -6, 12), (15, -1, 9), (26, 4, 6)):
            m |= a.elip(cx + dx * z, cy + dy * z, q * z, q * .7 * z)
        m &= a.rect(0, 0, w, int(cy + 5 * z))
        a.pinta(m, c)
        a.pinta(m & ~_mueve(m, 0, 1), "B9431F" if c == "8A3018" else "8A3018")
    x = 0
    while x < w:
        n, t = int(g.integers(9, 22)), int(g.integers(6, 22))
        a.pinta(a.rect(x, suelo - t, n, t), "141110")
        a.pinta(a.rect(x, suelo - t, n, 1), "4A2016")
        for vx in range(x + 2, x + n - 2, 4):
            for vy in range(suelo - t + 3, suelo - 2, 5):
                if g.random() < .3:
                    a.px("F2C46B", (vx, vy), (vx, vy + 1))
        x += n
    # rótulo con degradado escalonado
    esc = [hexa(c) for c in "F6EFE9 FFE9D4 FFC79A F69466 EB7C4C D9602F B9431F".split()]
    for t, x, y in (("void", 12, 10), ("arcade", 12, 47)):
        m = np.zeros((h, w), bool)
        b = _texto(t)
        m[y:y + b.shape[0], x:x + b.shape[1]] = b
        som = np.zeros_like(m)
        for i in range(1, 4):
            som |= _mueve(m, i, i)
        c = m | som
        for _ in range(2):
            c = _crece(c)
        a.pinta(c, NEGRO)
        a.pinta(som, "8A3018")
        a.pinta(_mueve(m, 3, 3) & ~_mueve(m, 2, 2), "5A1F10")
        k = a._rid(esc)
        a.R[m], a.I[m] = k, np.clip((yy - y) * 7 // b.shape[0], 0, 6)[m]
        a.pinta(m & ~_mueve(m, 0, 1), "FFFFFF")
    for t, x, y, c in (("sala", 13, 90, "F6EFE9"), ("faca", 13, 105, "F69466")):
        m = np.zeros((h, w), bool)
        b = _texto(t)
        m[y:y + b.shape[0], x:x + b.shape[1]] = b
        a.pinta(_crece(_crece(m)), NEGRO)
        a.pinta(m, c)
    # cinta con la dirección
    a.pinta(a.rect(0, suelo, w, h - suelo), "F69466")
    a.pinta(a.rect(0, suelo, w, 1), NEGRO), a.pinta(a.rect(0, suelo + 1, w, 1), "FFC79A")
    a.pinta(a.rect(0, h - 4, w, 4), "B9431F")
    b = _texto("dir")
    m = np.zeros((h, w), bool)
    m[suelo + 5:suelo + 5 + b.shape[0], 13:13 + b.shape[1]] = b
    a.pinta(m, "1A0E08")
    im = a.img()
    for s, x, y in ((mascara(), 208, 12), (est_pc(), 196, suelo - 46), (com_ramen(), 247, suelo - 45)):
        im.alpha_composite(s.img(), (x, y))
    mon = moneda()
    for i, x in enumerate((222, 246, 270)):
        im.alpha_composite(mon.crop((i * 24, 0, i * 24 + 24, 24)), (x, suelo - 1))
    im = im.resize((1200, 632), 0).crop((0, 0, 1200, 630)).convert("RGB")
    r = RAIZ / "public/img/og.jpg"
    im.save(r, quality=90, subsampling=0, optimize=True, progressive=True)
    print(f"og.jpg | 1200x630 | 1 | {r.stat().st_size / 1024:.1f} KB | imagen para compartir")


# ---------- salida ----------
def hoja(nombres, ruta, z=4):
    """Hoja de contacto ampliada sobre el fondo de la web."""
    ims = [Image.open(SALIDA / f"{n}.webp").convert("RGBA") for n in nombres]
    x = y = alto = 0
    sitios = []
    for im in ims:
        if x and x + im.width > 440:
            x, y, alto = 0, y + alto + 6, 0
        sitios.append((x, y))
        x, alto = x + im.width + 6, max(alto, im.height)
    t = Image.new("RGBA", (440, y + alto), (*hexa(NEGRO), 255))
    for im, p in zip(ims, sitios):
        t.alpha_composite(im, p)
    t.resize((t.width * z, t.height * z), 0).convert("RGB").save(ruta)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--hoja")
    ap.add_argument("--zoom", type=int, default=4)
    ap.add_argument("prefijos", nargs="*")
    a = ap.parse_args()
    SALIDA.mkdir(parents=True, exist_ok=True)
    n = [k for k in PIEZAS if not a.prefijos or k.startswith(tuple(a.prefijos))]
    for k in n:
        f, cuadros, que = PIEZAS[k]
        im = f()
        im = im.img() if isinstance(im, Arte) else im
        r = SALIDA / f"{k}.webp"
        im.save(r, lossless=True, quality=100, method=6, exact=False)
        print(f"{k}.webp | {im.width}x{im.height} | {cuadros} | {r.stat().st_size / 1024:.1f} KB | {que}")
    if not a.prefijos or "og" in a.prefijos:
        og()
    if a.hoja and n:
        hoja(n, a.hoja, a.zoom)


if __name__ == "__main__":
    main()
